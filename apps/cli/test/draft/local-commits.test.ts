import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readLocalCommits } from '../../src/draft/local-commits';
import type { GitRunner } from '../../src/draft/repo';

const since = new Date('2026-10-31T00:00:00.000Z');
const until = new Date('2026-11-01T00:00:00.000Z');
const temps: string[] = [];

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[], date = '2026-10-31T12:00:00Z'): void {
  const result = Bun.spawnSync(['git', ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
}

function commit(cwd: string, message: string, date?: string, email = 'dev@acme.com'): void {
  git(
    cwd,
    [
      '-c',
      'user.name=Dev',
      '-c',
      `user.email=${email}`,
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      message,
    ],
    date,
  );
}

function cloneInto(origin: string, clone: string): void {
  git(dirname(origin), ['clone', '-q', origin, clone]);
  git(clone, ['config', 'user.name', 'Dev']);
  git(clone, ['config', 'user.email', 'dev@acme.com']);
  git(clone, ['remote', 'set-url', 'origin', 'git@github.com:acme/app.git']);
  git(clone, ['config', 'remote.origin.pushurl', origin]);
}

type Answers = Record<'log' | 'local' | 'remote' | 'tracking', string | null>;

function fakeGit(checkouts: Record<string, Partial<Answers>>): GitRunner {
  return async (args) => {
    const answers: Answers = {
      log: '',
      local: '',
      remote: 'origin\n',
      tracking: '',
      ...checkouts[args[1] ?? ''],
    };
    if (args.includes('--git-common-dir')) return `${args[1]}\n`;
    if (args.includes('user.email')) return 'dev@acme.com\n';
    if (args.includes('get-url')) return 'git@github.com:acme/app.git\n';
    if (args.includes('--source')) return answers.log;
    if (args.includes('--not')) return answers.local;
    if (args.includes('for-each-ref')) return answers.tracking;
    return answers.remote;
  };
}

function entry(sha: string, branch: string, at: string): string {
  return [sha, at, `refs/heads/${branch}`, `Subject ${sha}`].join('\x1f');
}

async function repos(): Promise<{ origin: string; clone: string }> {
  const root = await mkdtemp(join(tmpdir(), 'standcast-git-'));
  temps.push(root);
  const origin = join(root, 'origin');
  const clone = join(root, 'clone');
  git(root, ['init', '-q', '-b', 'main', origin]);
  git(origin, ['config', 'user.name', 'Dev']);
  commit(origin, 'initial', '2026-10-20T12:00:00Z');
  cloneInto(origin, clone);
  return { origin, clone };
}

describe('readLocalCommits', () => {
  test('commits of a branch merged and deleted on the remote are not counted as unpushed', async () => {
    const { clone } = await repos();
    git(clone, ['checkout', '-q', '-b', 'feat/export']);
    commit(clone, 'Export the report', '2026-10-31T10:00:00Z');
    git(clone, ['push', '-q', '-u', 'origin', 'feat/export']);
    git(clone, ['push', '-q', 'origin', '--delete', 'feat/export']);
    git(clone, ['checkout', '-q', '-b', 'feat/draft']);
    commit(clone, 'Draft the import', '2026-10-31T11:00:00Z');

    const commits = await readLocalCommits({ cwds: [clone], since, until });
    expect(commits.map((c) => [c.branch, c.count, c.unpushed])).toEqual([
      ['feat/draft', 1, 1],
      ['feat/export', 1, null],
    ]);
  });

  test('a commit made after its remote branch was deleted is not reported as pushed', async () => {
    const { clone } = await repos();
    git(clone, ['checkout', '-q', '-b', 'feat/export']);
    commit(clone, 'Export the report', '2026-10-31T10:00:00Z');
    git(clone, ['push', '-q', '-u', 'origin', 'feat/export']);
    git(clone, ['push', '-q', 'origin', '--delete', 'feat/export']);
    commit(clone, 'Export the totals', '2026-10-31T12:00:00Z');

    const commits = await readLocalCommits({ cwds: [clone], since, until });
    expect(commits.map((c) => [c.branch, c.count, c.unpushed])).toEqual([['feat/export', 2, null]]);
  });

  test('groups the commits of the person per branch, counting the ones not pushed', async () => {
    const { clone } = await repos();
    git(clone, ['checkout', '-q', '-b', 'eng-4-login']);
    commit(clone, 'Too old', '2026-10-30T23:00:00Z');
    commit(clone, 'Add login form', '2026-10-31T10:00:00Z');
    commit(clone, 'Validate the password', '2026-10-31T11:00:00Z');
    git(clone, ['push', '-q', 'origin', 'eng-4-login']);
    commit(clone, 'Show the error', '2026-10-31T15:00:00Z');
    commit(clone, 'Someone else', '2026-10-31T16:00:00Z', 'other@acme.com');
    git(clone, ['checkout', '-q', 'main']);
    commit(clone, 'Fix typo on main', '2026-10-31T09:00:00Z');

    const commits = await readLocalCommits({ cwds: [clone, join(clone, '.')], since, until });
    expect(commits).toEqual([
      {
        repo: 'acme/app',
        branch: 'eng-4-login',
        count: 3,
        unpushed: 1,
        subjects: ['Show the error', 'Validate the password', 'Add login form'],
        at: '2026-10-31T15:00:00.000Z',
      },
      {
        repo: 'acme/app',
        branch: 'main',
        count: 1,
        unpushed: 1,
        subjects: ['Fix typo on main'],
        at: '2026-10-31T09:00:00.000Z',
      },
    ]);
  });

  test('reads the commits at both ends of the window and none outside it', async () => {
    const { clone } = await repos();
    git(clone, ['checkout', '-q', '-b', 'feat/edges']);
    commit(clone, 'Just before', '2026-10-30T23:59:59Z');
    commit(clone, 'At the start', '2026-10-31T00:00:00Z');
    commit(clone, 'At the end', '2026-11-01T00:00:00Z');
    commit(clone, 'Just after', '2026-11-01T00:00:01Z');

    const commits = await readLocalCommits({ cwds: [clone], since, until });
    expect(commits.map((c) => [c.count, c.subjects])).toEqual([
      [2, ['At the end', 'At the start']],
    ]);
  });

  test('keeps the 5 newest subjects of a branch and counts every commit', async () => {
    const lines = Array.from({ length: 6 }, (_, n) =>
      entry(`s${n + 1}`, 'feat/many', `2026-10-31T1${n}:00:00Z`),
    );
    const read = async (log: string[]) =>
      (
        await readLocalCommits(
          { cwds: ['/work/a'], since, until },
          fakeGit({ '/work/a': { log: log.join('\n') } }),
        )
      ).map((c) => [c.count, c.subjects]);

    expect(await read(lines.slice(0, 5))).toEqual([
      [5, ['Subject s5', 'Subject s4', 'Subject s3', 'Subject s2', 'Subject s1']],
    ]);
    expect(await read(lines)).toEqual([
      [6, ['Subject s6', 'Subject s5', 'Subject s4', 'Subject s3', 'Subject s2']],
    ]);
  });

  test('reads at most 20 distinct checkouts', async () => {
    const cwds = Array.from({ length: 21 }, (_, n) => `/work/${n + 1}`);
    const git = fakeGit(
      Object.fromEntries(
        cwds.map((cwd, n) => [
          cwd,
          { log: entry(`c${n + 1}`, `b${n + 1}`, '2026-10-31T10:00:00Z') },
        ]),
      ),
    );
    const first20 = Array.from({ length: 20 }, (_, n) => `b${n + 1}`);
    const branches = async (list: string[]) =>
      (await readLocalCommits({ cwds: list, since, until }, git)).map((c) => c.branch);

    expect(await branches([cwds[0] as string, ...cwds.slice(0, 20)])).toEqual(first20);
    expect(await branches(cwds)).toEqual(first20);
  });

  test('reads remote branches under their own name and leaves stashes out', async () => {
    const { origin, clone } = await repos();
    git(origin, ['checkout', '-q', '-b', 'from-laptop']);
    commit(origin, 'Pushed from another machine', '2026-10-31T08:00:00Z');
    git(clone, ['remote', 'set-url', 'origin', origin]);
    git(clone, ['fetch', '-q', 'origin']);
    git(clone, ['remote', 'set-url', 'origin', 'git@github.com:acme/app.git']);
    await Bun.write(join(clone, 'wip.txt'), 'wip');
    git(clone, ['add', 'wip.txt']);
    git(clone, ['-c', 'user.email=dev@acme.com', 'stash', '-q']);

    const commits = await readLocalCommits({ cwds: [clone], since, until });
    expect(commits.map((c) => [c.branch, c.count, c.unpushed])).toEqual([['from-laptop', 1, 0]]);
  });

  test('keeps a local branch named like a remote one apart from the remote branch', async () => {
    const { origin, clone } = await repos();
    git(origin, ['checkout', '-q', '-b', 'topic']);
    commit(origin, 'Pushed from another machine', '2026-10-31T08:00:00Z');
    git(origin, ['checkout', '-q', 'main']);
    commit(origin, 'Merged on main', '2026-10-31T07:00:00Z');
    git(clone, ['checkout', '-q', '-b', 'origin/topic']);
    commit(clone, 'Local work', '2026-10-31T09:00:00Z');
    git(clone, ['push', '-q', '-u', 'origin', 'origin/topic']);
    git(clone, ['push', '-q', 'origin', '--delete', 'origin/topic']);
    git(clone, ['fetch', '-q', origin, '+refs/heads/*:refs/remotes/origin/*']);

    const commits = await readLocalCommits({ cwds: [clone], since, until });
    expect(commits.map((c) => [c.branch, c.count, c.unpushed])).toEqual([
      ['origin/topic', 1, null],
      ['topic', 1, 0],
      ['main', 1, 0],
    ]);
  });

  test('counts a commit once when two clones of the repository have it', async () => {
    const { origin, clone } = await repos();
    const other = join(dirname(clone), 'other');
    cloneInto(origin, other);
    git(clone, ['checkout', '-q', '-b', 'feat/share']);
    commit(clone, 'Share the report', '2026-10-31T10:00:00Z');
    git(clone, ['push', '-q', '-u', 'origin', 'feat/share']);
    git(other, ['fetch', '-q', origin, '+refs/heads/*:refs/remotes/origin/*']);
    git(other, ['checkout', '-q', '-b', 'feat/share', 'origin/feat/share']);
    commit(other, 'Polish the report', '2026-10-31T11:00:00Z');

    const commits = await readLocalCommits({ cwds: [clone, other], since, until });
    expect(commits).toEqual([
      {
        repo: 'acme/app',
        branch: 'feat/share',
        count: 2,
        unpushed: 1,
        subjects: ['Polish the report', 'Share the report'],
        at: '2026-10-31T11:00:00.000Z',
      },
    ]);
  });

  test('reports the push state as unknown when git could not check it', async () => {
    const log = [
      entry('a1', 'feat/a', '2026-10-31T10:00:00Z'),
      entry('b1', 'feat/b', '2026-10-31T09:00:00Z'),
    ].join('\n');
    const read = async (checkouts: Record<string, Partial<Answers>>) =>
      (
        await readLocalCommits({ cwds: Object.keys(checkouts), since, until }, fakeGit(checkouts))
      ).map((c) => [c.branch, c.unpushed]);

    expect(await read({ '/work/a': { log, local: null } })).toEqual([
      ['feat/a', null],
      ['feat/b', null],
    ]);
    expect(await read({ '/work/a': { log, local: 'a1\n', tracking: null } })).toEqual([
      ['feat/a', null],
      ['feat/b', 0],
    ]);
    expect(await read({ '/work/a': { log, remote: null } })).toEqual([]);
    expect(
      await read({ '/work/a': { log, local: null }, '/work/b': { log, local: 'a1\n' } }),
    ).toEqual([
      ['feat/a', null],
      ['feat/b', 0],
    ]);
  });

  test('skips folders that are not a GitHub checkout or have no email', async () => {
    const root = await mkdtemp(join(tmpdir(), 'standcast-git-'));
    temps.push(root);
    const plain = join(root, 'plain');
    git(root, ['init', '-q', '-b', 'main', plain]);
    git(plain, ['config', 'user.email', 'dev@acme.com']);
    commit(plain, 'no remote');
    let failures = 0;
    const onFailure = () => {
      failures += 1;
    };
    expect(
      await readLocalCommits({ cwds: [plain, join(root, 'missing'), ''], since, until, onFailure }),
    ).toEqual([]);
    expect(failures).toBe(0);
  });

  test('reports a checkout that git could not read and keeps the others', async () => {
    const log = entry('a1', 'feat/a', '2026-10-31T10:00:00Z');
    let failures = 0;
    const onFailure = () => {
      failures += 1;
    };
    const checkouts = {
      '/work/a': { log: null },
      '/work/b': { log, remote: null },
      '/work/c': { log },
    };
    const commits = await readLocalCommits(
      { cwds: Object.keys(checkouts), since, until, onFailure },
      fakeGit(checkouts),
    );
    expect(commits.map((c) => [c.branch, c.count])).toEqual([['feat/a', 1]]);
    expect(failures).toBe(2);
    const throwing: GitRunner = async () => {
      throw new Error('spawn failed');
    };
    expect(
      await readLocalCommits({ cwds: ['/work/a'], since, until, onFailure }, throwing),
    ).toEqual([]);
    expect(failures).toBe(3);
  });
});
