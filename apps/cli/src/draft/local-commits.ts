import { clampTitle } from '@standcast/core';
import { redact, redactPath } from './redact';
import { type GitRunner, gitRunner, resolveRepo } from './repo';

export type LocalCommits = {
  repo: string;
  branch: string;
  count: number;
  unpushed: number;
  subjects: string[];
  at: string;
};

type ReadInput = { cwds: string[]; since: Date; until: Date };

type Commit = { sha: string; at: string; branch: string; subject: string };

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

function goneBranches(output: string | null): Set<string> {
  return new Set(
    (output ?? '').split('\n').flatMap((line) => {
      const [branch, track] = line.split('\t');
      return branch && track === '[gone]' ? [branch] : [];
    }),
  );
}

function group(repo: string, commits: Commit[], unpushed: Set<string>): LocalCommits[] {
  const byBranch = new Map<string, Commit[]>();
  for (const commit of commits) {
    const list = byBranch.get(commit.branch);
    if (list) list.push(commit);
    else byBranch.set(commit.branch, [commit]);
  }
  return [...byBranch].map(([branch, list]) => ({
    repo,
    branch: redactPath(branch),
    count: list.length,
    unpushed: list.filter((commit) => unpushed.has(commit.sha)).length,
    subjects: list.slice(0, MAX_SUBJECTS).map((commit) => clampTitle(redact(commit.subject))),
    at:
      list
        .map((commit) => commit.at)
        .sort()
        .at(-1) ?? '',
  }));
}

async function readCheckout(
  cwd: string,
  input: ReadInput,
  run: GitRunner,
): Promise<{ gitDir: string; commits: LocalCommits[] } | null> {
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
  if (log === null) return null;
  const remoteNames = (remotes ?? '').split('\n').filter((name) => name.length > 0);
  const commits = parseCommits(log, remoteNames);
  const gone = goneBranches(tracking);
  const notOnRemote = new Set((local ?? '').split('\n').filter((sha) => sha.length > 0));
  const unpushed = new Set(
    commits.filter((c) => notOnRemote.has(c.sha) && !gone.has(c.branch)).map((c) => c.sha),
  );
  return { gitDir, commits: group(repo, commits, unpushed) };
}

export async function readLocalCommits(
  input: ReadInput,
  run: GitRunner = runLog,
): Promise<LocalCommits[]> {
  const cwds = [...new Set(input.cwds.filter((cwd) => cwd.length > 0))].slice(0, MAX_CHECKOUTS);
  const results = await Promise.all(
    cwds.map((cwd) => readCheckout(cwd, input, run).catch(() => null)),
  );
  const seen = new Set<string>();
  const commits: LocalCommits[] = [];
  for (const result of results) {
    if (!result || seen.has(result.gitDir)) continue;
    seen.add(result.gitDir);
    commits.push(...result.commits);
  }
  return commits.sort((a, b) => b.at.localeCompare(a.at));
}
