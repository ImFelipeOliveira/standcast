import { clampTitle } from '@standcast/core';
import { redact } from './redact';
import { type GitRunner, gitRunner, resolveRepo } from './repo';

export type LocalCommits = {
  repo: string;
  branch: string;
  count: number;
  unpushed: number | null;
  subjects: string[];
  at: string;
};

type ReadInput = { cwds: string[]; since: Date; until: Date; onFailure?: () => void };

type Commit = { sha: string; at: string; branch: string; subject: string };

type RepoCommit = Commit & { repo: string; pushed: boolean | null };

const LOG_TIMEOUT_MS = 10_000;
const MAX_CHECKOUTS = 20;
const MAX_SUBJECTS = 5;
const FIELD = '\x1f';
const HEADS = 'refs/heads/';
const REMOTES = 'refs/remotes/';

const runLog = gitRunner(LOG_TIMEOUT_MS);

function authorAndWindow(email: string, input: ReadInput): string[] {
  return [
    '--no-merges',
    '--fixed-strings',
    `--author=<${email}>`,
    `--since=${input.since.toISOString()}`,
    `--until=${input.until.toISOString()}`,
  ];
}

function branchOf(source: string, remotes: string[]): string {
  if (source.startsWith(HEADS)) return source.slice(HEADS.length);
  const name = source.slice(REMOTES.length);
  const remote = remotes.find((prefix) => name.startsWith(`${prefix}/`));
  return remote ? name.slice(remote.length + 1) : name;
}

function parseCommits(output: string, remotes: string[]): Commit[] {
  return output.split('\n').flatMap((line) => {
    const [sha, date, source, subject] = line.split(FIELD);
    const at = new Date(date ?? '');
    if (!sha || !source || Number.isNaN(at.getTime())) return [];
    return [
      { sha, at: at.toISOString(), branch: branchOf(source, remotes), subject: subject ?? '' },
    ];
  });
}

function goneBranches(output: string): Set<string> {
  return new Set(
    output.split('\n').flatMap((line) => {
      const [branch, track] = line.split('\t');
      return branch && track === '[gone]' ? [branch] : [];
    }),
  );
}

function pushedOf(
  commit: Commit,
  notOnRemote: Set<string> | null,
  gone: Set<string> | null,
): boolean | null {
  if (!notOnRemote) return null;
  if (!notOnRemote.has(commit.sha)) return true;
  return gone && !gone.has(commit.branch) ? false : null;
}

function either(a: boolean | null, b: boolean | null): boolean | null {
  if (a || b) return true;
  return a === null || b === null ? null : false;
}

function group(commits: RepoCommit[]): LocalCommits[] {
  const byBranch = new Map<string, RepoCommit[]>();
  for (const commit of commits) {
    const key = `${commit.repo}\n${commit.branch}`;
    const list = byBranch.get(key);
    if (list) list.push(commit);
    else byBranch.set(key, [commit]);
  }
  return [...byBranch.values()].map((list) => {
    list.sort((a, b) => b.at.localeCompare(a.at));
    const newest = list[0] as RepoCommit;
    return {
      repo: newest.repo,
      branch: newest.branch,
      count: list.length,
      unpushed: list.some((commit) => commit.pushed === null)
        ? null
        : list.filter((commit) => commit.pushed === false).length,
      subjects: list.slice(0, MAX_SUBJECTS).map((commit) => clampTitle(redact(commit.subject))),
      at: newest.at,
    };
  });
}

async function readCheckout(
  cwd: string,
  input: ReadInput,
  run: GitRunner,
): Promise<RepoCommit[] | null> {
  const gitDir = (
    await run(['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'])
  )?.trim();
  const email = (await run(['-C', cwd, 'config', 'user.email']))?.trim();
  const repo = await resolveRepo(cwd, run);
  if (!gitDir || !email || !repo) return null;
  const filters = authorAndWindow(email, input);
  const [log, local, remotes, tracking] = await Promise.all([
    run([
      '--git-dir',
      gitDir,
      'log',
      `--glob=${HEADS}*`,
      `--exclude=${REMOTES}*/HEAD`,
      `--glob=${REMOTES}*`,
      '--source',
      ...filters,
      `--format=%H${FIELD}%cI${FIELD}%S${FIELD}%s`,
    ]),
    run([
      '--git-dir',
      gitDir,
      'log',
      '--branches',
      '--not',
      '--remotes',
      ...filters,
      '--format=%H',
    ]),
    run(['--git-dir', gitDir, 'remote']),
    run([
      '--git-dir',
      gitDir,
      'for-each-ref',
      '--format=%(refname:lstrip=2)%09%(upstream:track)',
      'refs/heads',
    ]),
  ]);
  if (log === null || remotes === null) throw new Error('git could not read the checkout');
  const remoteNames = remotes.split('\n').filter((name) => name.length > 0);
  const gone = tracking === null ? null : goneBranches(tracking);
  const notOnRemote =
    local === null ? null : new Set(local.split('\n').filter((sha) => sha.length > 0));
  return parseCommits(log, remoteNames).map((commit) => ({
    ...commit,
    repo,
    pushed: pushedOf(commit, notOnRemote, gone),
  }));
}

export async function readLocalCommits(
  input: ReadInput,
  run: GitRunner = runLog,
): Promise<LocalCommits[]> {
  const cwds = [...new Set(input.cwds.filter((cwd) => cwd.length > 0))].slice(0, MAX_CHECKOUTS);
  const results = await Promise.all(
    cwds.map((cwd) =>
      readCheckout(cwd, input, run).catch(() => {
        input.onFailure?.();
        return null;
      }),
    ),
  );
  const unique = new Map<string, RepoCommit>();
  for (const commit of results.flatMap((result) => result ?? [])) {
    const key = `${commit.repo}\n${commit.branch}\n${commit.sha}`;
    const known = unique.get(key);
    unique.set(key, known ? { ...known, pushed: either(known.pushed, commit.pushed) } : commit);
  }
  return group([...unique.values()]).sort((a, b) => b.at.localeCompare(a.at));
}
