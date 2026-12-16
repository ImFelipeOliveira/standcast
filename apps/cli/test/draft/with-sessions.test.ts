import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draftWithWork } from '../../src/draft/with-sessions';

const fixtures = join(import.meta.dir, '..', 'fixtures', 'claude');
const now = new Date('2026-11-01T00:00:00.000Z');

const DRAFT = {
  org: 'acme',
  date: '2026-11-01',
  since: '2026-10-31T00:00:00.000Z',
  teams: ['backend'],
  activity: [
    {
      kind: 'pr_opened' as const,
      title: 'Add rate limits',
      url: 'https://github.com/acme/api/pull/7',
      repo: 'acme/api',
      at: '2026-10-31T12:00:00.000Z',
    },
  ],
  suggestions: [],
};

const SECRET_DIR = 'q8Zx3kP0vLmN7wR2tYb9HcJ4sDfGa1eUoI5nQ';
const SECRET_BRANCH = 'feat/ghp_abcdefghijklmnopqrstuvwxyz0123';
const OTHER_SECRET_BRANCH = 'feat/ghp_zyxwvutsrqponmlkjihgfedcba9876';
const temps: string[] = [];

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

function fakeGit(sources: string[], seen: string[][] = [], root = '/work/app') {
  return async (args: string[]) => {
    seen.push(args);
    if (args[1] !== root && args[1] !== `${root}/.git`) return null;
    if (args.includes('--git-common-dir')) return `${root}/.git\n`;
    if (args.includes('user.email')) return 'dev@acme.com\n';
    if (args.includes('get-url')) return 'git@github.com:acme/api.git\n';
    if (args.includes('remote')) return 'origin\n';
    if (args.includes('--source')) {
      return sources
        .map((source, n) => `${n}abc\x1f2026-10-31T15:00:00Z\x1f${source}\x1fAdd limits\n`)
        .join('');
    }
    return '';
  };
}

async function sessionIn(cwd: string, branch: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'standcast-claude-'));
  temps.push(dir);
  await mkdir(join(dir, 'proj'));
  const line = JSON.stringify({
    type: 'user',
    sessionId: 's1',
    timestamp: '2026-10-31T10:00:00.000Z',
    cwd,
    gitBranch: branch,
    message: { role: 'user', content: 'Ship the export' },
  });
  await writeFile(join(dir, 'proj', 's1.jsonl'), `${line}\n`);
  return dir;
}

describe('draftWithWork', () => {
  test('adds work items with the sessions in the draft window', async () => {
    const result = await draftWithWork(DRAFT, { now, env: {}, dir: join(fixtures, 'basic') });
    expect(result).toMatchObject(DRAFT);
    const sessions = result.work.flatMap((item) => item.sessions.map((s) => s.id));
    expect(sessions).toEqual(['a1']);
    const pr = result.work.find((item) => item.key === 'pr:https://github.com/acme/api/pull/7');
    expect(pr?.title).toBe('Add rate limits');
    expect(pr?.refs).toEqual([
      { kind: 'pull_request', url: 'https://github.com/acme/api/pull/7', title: 'Add rate limits' },
    ]);
  });

  test('sessions off builds work from activity only', async () => {
    const result = await draftWithWork(DRAFT, {
      now,
      env: { STANDCAST_SESSIONS: 'off' },
      dir: join(fixtures, 'basic'),
    });
    expect(result.work.map((item) => item.key)).toEqual(['pr:https://github.com/acme/api/pull/7']);
    expect(result.work.flatMap((item) => item.sessions)).toEqual([]);
  });

  test('reads STANDCAST_CLAUDE_DIR when no dir is given', async () => {
    const result = await draftWithWork(DRAFT, {
      now,
      env: { STANDCAST_CLAUDE_DIR: join(fixtures, 'basic') },
    });
    expect(result.work.flatMap((item) => item.sessions.map((s) => s.id))).toEqual(['a1']);
  });

  test('skips activity entries that are not activity items', async () => {
    const draft = {
      ...DRAFT,
      activity: [...DRAFT.activity, { kind: 'pull_request', title: 'odd' }, null, 'text'],
    };
    const result = await draftWithWork(draft, { now, env: { STANDCAST_SESSIONS: 'off' } });
    expect(result.activity).toEqual(draft.activity);
    expect(result.work.map((item) => item.key)).toEqual(['pr:https://github.com/acme/api/pull/7']);
  });
  test('reads local commits from the working directory unless sessions are off', async () => {
    const seen: string[][] = [];
    const git = fakeGit(['refs/heads/feat/limits'], seen);
    const on = await draftWithWork(DRAFT, { now, env: {}, dir: '/nowhere', cwd: '/work/app', git });
    expect(on.work.flatMap((item) => item.commits.map((c) => c.branch))).toEqual(['feat/limits']);
    expect(seen.length).toBeGreaterThan(0);
    seen.length = 0;
    const off = await draftWithWork(DRAFT, {
      now,
      env: { STANDCAST_SESSIONS: 'off' },
      cwd: '/work/app',
      git,
    });
    expect(off.work.flatMap((item) => item.commits)).toEqual([]);
    expect(seen).toEqual([]);
  });

  test('masks a secret in the branch of local commits', async () => {
    const git = fakeGit([`refs/heads/${SECRET_BRANCH}`]);
    const result = await draftWithWork(DRAFT, {
      now,
      env: {},
      dir: '/nowhere',
      cwd: '/work/app',
      git,
    });
    const item = result.work.find((entry) => entry.commits.length > 0);
    expect(item?.key).toBe('branch:acme/api#feat/[redacted]');
    expect(item?.title).toBe('feat/[redacted]');
    expect(item?.commits.map((c) => c.branch)).toEqual(['feat/[redacted]']);
    expect(JSON.stringify(result)).not.toContain('ghp_');
  });

  test('keeps two branches that mask to the same name apart and joins each by its real name', async () => {
    const git = fakeGit([`refs/heads/${SECRET_BRANCH}`, `refs/heads/${OTHER_SECRET_BRANCH}`]);
    const draft = { ...DRAFT, activity: [{ ...DRAFT.activity[0], branch: SECRET_BRANCH }] };
    const result = await draftWithWork(draft, {
      now,
      env: {},
      dir: '/nowhere',
      cwd: '/work/app',
      git,
    });
    expect(result.work.map((item) => [item.key, item.title, item.commits.length])).toEqual([
      ['branch:acme/api#feat/[redacted]', 'feat/[redacted]', 1],
      ['pr:https://github.com/acme/api/pull/7', 'Add rate limits', 1],
    ]);
    const local = result.work.map(({ commits, sessions }) => ({ commits, sessions }));
    expect(JSON.stringify(local)).not.toContain('ghp_');
  });

  test('reads Git from the real folder of a session and masks it in the draft', async () => {
    const root = `/work/${SECRET_DIR}`;
    const dir = await sessionIn(root, SECRET_BRANCH);
    const git = fakeGit([`refs/heads/${SECRET_BRANCH}`], [], root);
    const result = await draftWithWork(DRAFT, { now, env: {}, dir, git });
    const item = result.work.find((entry) => entry.commits.length > 0);
    expect(item?.key).toBe('branch:acme/api#feat/[redacted]');
    expect(item?.commits.map((c) => c.branch)).toEqual(['feat/[redacted]']);
    expect(item?.sessions.map((s) => [s.cwd, s.branch])).toEqual([
      ['/work/[redacted]', 'feat/[redacted]'],
    ]);
    const text = JSON.stringify(result);
    expect(text).not.toContain(SECRET_DIR);
    expect(text).not.toContain('ghp_');
  });

  test('warns in the draft when git could not read a checkout', async () => {
    const git = fakeGit(['refs/heads/feat/limits']);
    const broken = async (args: string[]) => (args.includes('log') ? null : git(args));
    const draft = { ...DRAFT, warnings: [{ source: 'linear_activity', code: 'timeout' }] };
    const result = await draftWithWork(draft, {
      now,
      env: {},
      dir: '/nowhere',
      cwd: '/work/app',
      git: broken,
    });
    expect(result.warnings).toEqual([
      { source: 'linear_activity', code: 'timeout' },
      { source: 'local_commits', code: 'unavailable' },
    ]);
    const fine = await draftWithWork(DRAFT, {
      now,
      env: {},
      dir: '/nowhere',
      cwd: '/work/app',
      git,
    });
    expect('warnings' in fine).toBe(false);
  });

  test('masks the folder of a session outside a GitHub checkout in the draft', async () => {
    const dir = await sessionIn(`/work/${SECRET_DIR}`, 'main');
    const result = await draftWithWork(DRAFT, { now, env: {}, dir, git: fakeGit([]) });
    const item = result.work.find((entry) => entry.sessions.length > 0);
    expect([item?.key, item?.title]).toEqual(['project:[redacted]', '[redacted]']);
    expect(item?.sessions.map((s) => s.cwd)).toEqual(['/work/[redacted]']);
    expect(JSON.stringify(result)).not.toContain(SECRET_DIR);
  });
});
