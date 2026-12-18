import { describe, expect, test } from 'bun:test';
import { parseConfig, type Ref, type StandcastConfig } from '@standcast/core';
import {
  getConnection,
  rotateConnectionSecret,
  saveConnection,
  setIdentity,
  upsertMember,
} from '@standcast/db';
import type { JiraTokens } from '@standcast/jira';
import { db, useCleanDb } from '../../db/test/setup';
import { PRIORITY_CACHE_MS, type ProjectTracker, sitePriorities } from '../src';
import {
  fakeDeps,
  fakeJira,
  INST,
  type JiraCall,
  type JiraReply,
  seedOrg,
} from './use-cases/fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const ALICE = 'acct-alice-0001';
const BRUNO = 'acct-bruno-0002';
const CHRIS = 'acct-chris-0003';
const NOW = new Date('2026-12-01T12:00:00Z');
const URL_42 = 'https://acme.atlassian.net/browse/ENG-42';
const EXPIRES = new Date(NOW.getTime() + 60 * 60 * 1000);
const AFTER_EXPIRY = new Date(EXPIRES.getTime() + 1000);
const REFRESHABLE: JiraTokens = {
  accessToken: 'jira_at_1',
  refreshToken: 'jira_rt_1',
  expiresAt: EXPIRES.toISOString(),
};

function jiraConfig(extra = '') {
  const parsed = parseConfig(`
teams:
  - name: Alpha
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice, bruno-dev, chris]
    chat: { provider: slack, channel: "#alpha" }
    tracker: { provider: jira, team: ENG }
${extra}`);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.config;
}

const card = (url = URL_42): Ref => ({ kind: 'card', url });

const json = (body: unknown, status = 200) => ({ status, body: JSON.stringify(body) });

async function link(login: string, accountId: string, githubUserId: number) {
  const member = await upsertMember(db, { githubUserId, login, email: `${login}@acme.com` });
  await setIdentity(db, INST, member.id, 'jira', accountId);
}

async function setup(
  cloudId: string,
  reply: Parameters<typeof fakeJira>[0] = {},
  cfg: StandcastConfig = jiraConfig(),
  tokens: JiraTokens = { accessToken: 'jira_at_1', refreshToken: null, expiresAt: null },
) {
  await seedOrg(cfg);
  await saveConnection(
    db,
    INST,
    'jira',
    cloudId,
    JSON.stringify(tokens),
    KEY,
    'Acme',
    'acme.atlassian.net',
  );
  await link('alice', ALICE, 1);
  await link('bruno-dev', BRUNO, 2);
  await link('chris', CHRIS, 3);
  const fake = fakeDeps();
  fake.setNow(NOW);
  const jira = fakeJira(reply);
  fake.deps.jira = jira.deps;
  const team = cfg.teams[0] as StandcastConfig['teams'][number];
  const build = (): Promise<ProjectTracker> => fake.deps.trackerFor(INST, 'acme', cfg, team);
  return { ...fake, jira, build, cfg };
}

const searches = (calls: { url: URL }[]) =>
  calls.filter((c) => c.url.pathname.endsWith('/search/jql'));

const tokenCalls = (calls: { url: URL }[]) =>
  calls.filter((c) => c.url.pathname === '/oauth/token');

const invalidatedAt = async () => (await getConnection(db, INST, 'jira', KEY))?.invalidatedAt;

const rotating = (call: JiraCall): JiraReply => {
  if (call.url.pathname === '/oauth/token') {
    return json({ access_token: 'jira_at_2', refresh_token: 'jira_rt_2' });
  }
  return call.headers.get('authorization') === 'Bearer jira_at_1'
    ? { status: 401 }
    : json({ issues: [] });
};

describe('jira tracker', () => {
  test('a person without a Jira link gets no issues and Jira is not called', async () => {
    const s = await setup('cloud-t1');
    const tracker = await s.build();
    expect(tracker.provider).toBe('jira');
    expect(await tracker.listActivity('nobody', NOW)).toEqual([]);
    expect(await tracker.listStaleInProgress('nobody')).toEqual({ cards: [], truncated: false });
    expect(await tracker.listAssignedOpen('nobody')).toEqual({ items: [], truncated: false });
    expect(
      await tracker.lookupCards('nobody', [{ key: 'k', identifier: 'ENG-42', url: URL_42 }], NOW),
    ).toEqual(new Map());
    expect(s.jira.calls).toHaveLength(0);
  });

  test('the config override account id is used in searches', async () => {
    const override = 'acct-override-9';
    const cfg = parseConfig(`
teams:
  - name: Alpha
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice]
    chat: { provider: slack, channel: "#alpha" }
    tracker: { provider: jira, team: ENG }
members:
  alice: { jira: ${override} }
`);
    if (!cfg.ok) throw new Error(JSON.stringify(cfg.errors));
    const t = await setup('cloud-t2', json({ issues: [] }), cfg.config);
    const tracker = await t.build();
    await tracker.listStaleInProgress('alice');
    const jql = searches(t.jira.calls)[0]?.url.searchParams.get('jql') ?? '';
    expect(jql).toContain(`assignee = "${override}"`);
    expect(jql).toContain('project = "ENG"');
  });

  test('blocker owners map account ids to logins and fall back to the reporter', async () => {
    const s = await setup('cloud-t3', (call) => {
      if (call.url.pathname.endsWith('/issue/bulkfetch')) {
        return json({ issues: [{ key: 'ENG-7', fields: { assignee: { accountId: BRUNO } } }] });
      }
      return json({
        key: 'ENG-42',
        fields: {
          assignee: { accountId: ALICE },
          reporter: { accountId: CHRIS },
          issuelinks: [
            { type: { name: 'Blocks', inward: 'is blocked by' }, inwardIssue: { key: 'ENG-7' } },
          ],
        },
      });
    });
    const tracker = await s.build();
    expect(await tracker.cardOwners(card())).toEqual({
      blockers: ['bruno-dev'],
      assignee: 'alice',
      creator: 'chris',
    });
  });

  test('refs on another site are not read', async () => {
    const s = await setup('cloud-t4', json({}));
    const tracker = await s.build();
    expect(await tracker.cardOwners(card('https://other.atlassian.net/browse/ENG-42'))).toBeNull();
    expect(await tracker.cardOwners(card('https://other.atlassian.net/browse/OPS-12'))).toBeNull();
    expect(await tracker.cardOwners(card('https://linear.app/acme/issue/ENG-42/x'))).toBeNull();
    const refs = [
      { key: 'k', identifier: 'ENG-42', url: 'https://other.atlassian.net/browse/ENG-42' },
      { key: 'o', identifier: 'OPS-12', url: 'https://other.atlassian.net/browse/OPS-12' },
    ];
    expect(await tracker.lookupCards('alice', refs, NOW)).toEqual(new Map());
    expect(await tracker.cardText('ENG-42', 'other.atlassian.net')).toBeNull();
    expect(s.jira.calls).toHaveLength(0);
  });

  test('a planned issue from another project of the site is looked up', async () => {
    const changed = '2026-12-01T10:00:00.000Z';
    const s = await setup(
      'cloud-t11',
      json({
        issues: [
          {
            key: 'OPS-12',
            fields: {
              assignee: { accountId: ALICE },
              statuscategorychangedate: changed,
              comment: { total: 0, comments: [] },
            },
          },
        ],
      }),
    );
    const tracker = await s.build();
    const url = 'https://acme.atlassian.net/browse/OPS-12';
    const since = new Date('2026-11-30T00:00:00Z');
    expect(
      await tracker.lookupCards('alice', [{ key: 'k', identifier: 'OPS-12', url }], since),
    ).toEqual(
      new Map([['k', { ok: true, evidence: [{ kind: 'state_changed', url, at: changed }] }]]),
    );
  });

  test('priorities are read once a day per site', async () => {
    const s = await setup('cloud-t5', (call) =>
      call.url.pathname.endsWith('/priority')
        ? json([{ id: '1', name: 'High' }])
        : json({ issues: [] }),
    );
    const tracker = await s.build();
    await tracker.listAssignedOpen('alice');
    await tracker.listAssignedOpen('alice');
    const priorityCalls = () =>
      s.jira.calls.filter((c) => c.url.pathname.endsWith('/priority')).length;
    expect(priorityCalls()).toBe(1);
    s.setNow(new Date(NOW.getTime() + PRIORITY_CACHE_MS + 1));
    await tracker.listAssignedOpen('alice');
    expect(priorityCalls()).toBe(2);
  });

  test('sitePriorities reuses the cache until it expires', async () => {
    const s = await setup('cloud-t5b', json([{ id: '1', name: 'High' }]));
    const { jiraClientFor } = await import('../src');
    const access = await jiraClientFor(s.deps, INST);
    if (!access) throw new Error('expected access');
    expect(await sitePriorities(access, NOW)).toEqual([{ id: '1', name: 'High' }]);
    await sitePriorities(access, new Date(NOW.getTime() + PRIORITY_CACHE_MS));
    expect(s.jira.calls).toHaveLength(1);
  });

  test('an expired grant invalidates the connection', async () => {
    const s = await setup(
      'cloud-t6',
      (call) =>
        call.url.pathname === '/oauth/token'
          ? json({ error: 'invalid_grant' }, 400)
          : { status: 401 },
      jiraConfig(),
      REFRESHABLE,
    );
    const tracker = await s.build();
    await expect(tracker.listStaleInProgress('alice')).rejects.toThrow();
    expect(tokenCalls(s.jira.calls)).toHaveLength(1);
    expect(await invalidatedAt()).toBeInstanceOf(Date);
    expect(await (await s.build()).cardText('ENG-1')).toBeNull();
  });

  test('a 401 after the token expired refreshes it once and keeps the connection', async () => {
    const s = await setup('cloud-t9', rotating, jiraConfig(), REFRESHABLE);
    const tracker = await s.build();
    s.setNow(AFTER_EXPIRY);
    await expect(tracker.listStaleInProgress('alice')).rejects.toThrow();
    expect(await invalidatedAt()).toBeNull();
    expect(tokenCalls(s.jira.calls)).toHaveLength(1);
    const next = await s.build();
    expect(await next.listStaleInProgress('alice')).toEqual({ cards: [], truncated: false });
    expect(s.jira.calls.at(-1)?.headers.get('authorization')).toBe('Bearer jira_at_2');
    expect(tokenCalls(s.jira.calls)).toHaveLength(1);
  });

  test('a 401 after another process rotated the token neither refreshes nor invalidates', async () => {
    const s = await setup('cloud-t10', rotating, jiraConfig(), REFRESHABLE);
    const tracker = await s.build();
    await rotateConnectionSecret(db, INST, 'jira', KEY, async () =>
      JSON.stringify({ accessToken: 'jira_at_3', refreshToken: 'jira_rt_3', expiresAt: null }),
    );
    s.setNow(AFTER_EXPIRY);
    await expect(tracker.listStaleInProgress('alice')).rejects.toThrow();
    expect(await invalidatedAt()).toBeNull();
    expect(tokenCalls(s.jira.calls)).toEqual([]);
    await (await s.build()).listStaleInProgress('alice');
    expect(s.jira.calls.at(-1)?.headers.get('authorization')).toBe('Bearer jira_at_3');
  });

  test('card text of another project is not read', async () => {
    const s = await setup(
      'cloud-t7',
      json({ key: 'ENG-1', fields: { summary: 'Export', description: null, labels: [] } }),
    );
    const tracker = await s.build();
    expect(await tracker.cardText('OPS-1')).toBeNull();
    expect(await tracker.cardText('ENG-1', 'other.atlassian.net')).toBeNull();
    expect(s.jira.calls).toHaveLength(0);
    const text = await tracker.cardText('ENG-1', 'acme.atlassian.net');
    expect(text?.title).toBe('Export');
  });

  test('card text of a moved issue from another project is not returned', async () => {
    const s = await setup(
      'cloud-t8',
      json({ key: 'SEC-3', fields: { summary: 'Rotate keys', description: null, labels: [] } }),
    );
    const tracker = await s.build();
    expect(await tracker.cardText('ENG-42')).toBeNull();
    expect(s.jira.calls).toHaveLength(1);
  });
});
