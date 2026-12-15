import { describe, expect, test } from 'bun:test';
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

function fakeGit(source: string, seen: string[][] = []) {
  return async (args: string[]) => {
    seen.push(args);
    if (args.includes('--git-common-dir')) return '/work/app/.git\n';
    if (args.includes('user.email')) return 'dev@acme.com\n';
    if (args.includes('get-url')) return 'git@github.com:acme/api.git\n';
    if (args.includes('remote')) return 'origin\n';
    if (args.includes('--source'))
      return `1234\x1f2026-10-31T15:00:00Z\x1f${source}\x1fAdd limits\n`;
    return '';
  };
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
    const git = fakeGit('refs/heads/feat/limits', seen);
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
    const git = fakeGit('refs/heads/feat/ghp_abcdefghijklmnopqrstuvwxyz0123');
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
});
