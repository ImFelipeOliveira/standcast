import { describe, expect, test } from 'bun:test';
import { parseConfig, type StandcastConfig } from '@standcast/core';
import {
  claimDelivery,
  completeDelivery,
  getIdentities,
  getWebhookDelivery,
  insertWebhookEndpoint,
  listDailies,
  listMemberInstallations,
  listPendingSuggestions,
  resolveSession,
  saveConnection,
  setInstallationConfig,
  syncSuggestions,
  upsertDaily,
  upsertInstallation,
  upsertMember,
} from '@standcast/db';
import { type Deps, nullTracker } from '@standcast/orchestrator';
import { createMemoryQueue } from '@standcast/queue';
import { ChatDeliveryError } from '@standcast/slack';
import { db, useCleanDb } from '../../../packages/db/test/setup';
import { createApp } from '../src/app';
import { DraftSchema } from '../src/openapi/schemas';

const KEY = new Uint8Array(32).fill(7);
const INST = 11;

function config(extra = ''): StandcastConfig {
  const parsed = parseConfig(`
teams:
  - name: Alpha
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice, bob]
    chat: { provider: slack, channel: "#alpha" }
${extra}`);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.config;
}

function outsider(): StandcastConfig {
  const base = config();
  return { ...base, teams: base.teams.map((t) => ({ ...t, members: ['zed'] })) };
}

type Harness = {
  deps: Deps;
  app: ReturnType<typeof createApp>;
  queue: ReturnType<typeof createMemoryQueue>;
  activityCalls: Date[];
  membershipCalls: string[];
  members: Set<string>;
  setNow: (d: Date) => void;
};

function harness(
  opts: {
    slackUser?: string | null;
    hasSlack?: boolean;
    findUserError?: Error;
    profileError?: unknown;
  } = {},
): Harness {
  const membershipCalls: string[] = [];
  const members = new Set(['alice']);
  const queue = createMemoryQueue();
  const activityCalls: Date[] = [];
  let now = new Date('2026-10-28T15:00:00Z');
  const deps: Deps = {
    db,
    queue,
    now: () => now,
    encryptionKey: KEY,
    github: {
      app: {} as Deps['github']['app'],
      installationOctokit: async () =>
        ({
          request: async (
            route: string,
            params: { org: string; username: string; account_id: number },
          ) => {
            if (route === 'GET /user/{account_id}' && params.account_id === 1) {
              return { status: 200, data: { id: 1, login: 'Alice' } };
            }
            if (route !== 'GET /orgs/{org}/members/{username}') throw new Error(route);
            membershipCalls.push(`${params.org}/${params.username}`);
            if (!members.has(params.username.toLowerCase())) {
              throw Object.assign(new Error('not found'), { status: 404 });
            }
            return { status: 204 };
          },
        }) as never,
      getUserProfile: async () => {
        if (opts.profileError) throw opts.profileError;
        return {
          githubUserId: 1,
          login: 'Alice',
          email: 'alice@acme.com',
          verifiedEmails: ['alice@acme.com'],
          installationIds: [INST, 999],
        };
      },
      listActivity: async (_o, _owner, _login, since) => {
        activityCalls.push(since);
        return [];
      },
      resolveTeamMembers: async (_o, _owner, members) => ({
        logins: members.map((m) => m.toLowerCase()),
        missingTeams: [],
        truncatedTeams: [],
      }),
      fetchConfigSource: async () => ({ found: false, reason: 'no_repo', repository: null }),
      fetchRepositorySelection: async () => null,
      getPullRequest: async () => null,
      pullRequestMerged: async () => null,
      listPullRequestFiles: async () => [],
      listOpenPullRequestSnapshots: async () => [],
      listPendingPullRequests: async () => ({ items: [], truncated: false }),
      listUserNames: async () => new Map(),
      lookupPlannedPullRequests: async () => new Map(),
      fetchCodeowners: async () => null,
      createCheckRun: async () => {},
      exchangeWebCode: async () => {
        throw new Error('unused');
      },
    },
    slack: {
      exchangeCode: async () => {
        throw new Error('unused');
      },
    },
    jira: null,
    linear: {
      exchangeCode: async () => {
        throw new Error('unused');
      },
      refreshToken: async () => {
        throw new Error('unused');
      },
    },
    chatFor: async () =>
      opts.hasSlack === false
        ? null
        : ({
            findUserByEmail: async () => {
              if (opts.findUserError) throw opts.findUserError;
              return opts.slackUser === undefined ? 'U9' : opts.slackUser;
            },
            checkChannel: async () => 'ok',
          } as never),
    trackerFor: async () => nullTracker,
    env: {
      publicUrl: 'https://sw.test',
      supportEmail: 'help@sw.test',
      docsUrl: 'https://docs.sw.test',
      landingUrl: 'https://landing.sw.test',
      appUrl: 'https://app.test',
      githubClientId: 'cid',
      githubClientSecret: 'secret',
      sessionSecret: 'sess',
      slackClientId: 'sid',
      slackClientSecret: 'ssecret',
      linearClientId: 'lid',
      linearClientSecret: 'lsecret',
      appId: '1',
      webhookSecret: 'whsec',
    },
  };
  return {
    deps,
    app: createApp(deps, { getClientIp: () => '192.0.2.1' }),
    queue,
    activityCalls,
    membershipCalls,
    members,
    setNow: (d) => {
      now = d;
    },
  };
}

async function seed(cfg: StandcastConfig | null = config()): Promise<void> {
  await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
  await setInstallationConfig(
    db,
    INST,
    cfg ? { status: 'configured', config: cfg } : { status: 'unconfigured', reason: 'no_repo' },
  );
  await saveConnection(db, INST, 'slack', 'T1', 'xoxb-1', KEY, 'Acme Workspace');
}

async function login(h: Harness): Promise<string> {
  const res = await h.app.request('/v1/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ githubToken: 'gho_x' }),
  });
  return ((await res.json()) as { token: string }).token;
}

const daily = {
  org: 'acme',
  yesterday: [{ text: 'did a thing' }],
  today: [{ text: 'do another' }],
  blockers: [],
};

function post(h: Harness, token: string, body: unknown) {
  return h.app.request('/v1/dailies', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function get(h: Harness, token: string | null, path: string) {
  return h.app.request(path, token ? { headers: { authorization: `Bearer ${token}` } } : {});
}

useCleanDb();

describe('meta', () => {
  test('health and meta', async () => {
    const h = harness();
    expect(await (await h.app.request('/health')).json()).toEqual({ ok: true });
    expect(await (await h.app.request('/v1/meta')).json()).toEqual({
      githubClientId: 'cid',
      supportEmail: 'help@sw.test',
    });
  });
});

describe('sessions', () => {
  test('sessions creates member and links slack by email', async () => {
    await seed();
    const h = harness();
    const res = await h.app.request('/v1/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ githubToken: 'gho_x' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; login: string; orgs: unknown[] };
    expect(body.token.startsWith('sc_')).toBe(true);
    expect(body.login).toBe('Alice');
    expect(body.orgs).toEqual([{ installationId: INST, login: 'acme' }]);
    expect((await getIdentities(db, INST, 'slack')).get('alice')).toBe('U9');
  });

  test('config override wins over email', async () => {
    await seed(config('members:\n  alice:\n    slack: U0CONF\n'));
    const h = harness();
    await login(h);
    expect((await getIdentities(db, INST, 'slack')).get('alice')).toBe('U0CONF');
  });

  test('sessions link slack with the last valid config while standcast.yml is invalid', async () => {
    await seed();
    await setInstallationConfig(db, INST, {
      status: 'invalid',
      errors: [{ path: 'teams', message: 'bad' }],
    });
    await login(harness());
    expect((await getIdentities(db, INST, 'slack')).get('alice')).toBe('U9');
  });

  test('sessions without slack connection links nothing', async () => {
    await seed();
    const h = harness({ hasSlack: false });
    await login(h);
    expect((await getIdentities(db, INST, 'slack')).size).toBe(0);
  });

  test('sessions rejects missing token', async () => {
    const h = harness();
    const res = await h.app.request('/v1/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(422);
  });
});

describe('end session', () => {
  test('DELETE /v1/sessions/current revokes the token', async () => {
    const h = harness();
    await seed();
    const token = await login(h);
    const res = await h.app.request('/v1/sessions/current', {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(204);
    expect((await get(h, token, '/v1/draft?org=acme')).status).toBe(401);
  });

  test('DELETE /v1/sessions/current requires a session', async () => {
    const h = harness();
    const res = await h.app.request('/v1/sessions/current', { method: 'DELETE' });
    expect(res.status).toBe(401);
  });
});

describe('sessions resilience', () => {
  test('slack failure does not block login', async () => {
    await seed();
    const h = harness({ findUserError: new ChatDeliveryError('token_revoked', 'revoked') });
    const res = await h.app.request('/v1/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ githubToken: 'gho_x' }),
    });
    expect(res.status).toBe(200);
    expect((await getIdentities(db, INST, 'slack')).size).toBe(0);
  });

  test('invalid github token is 401', async () => {
    for (const status of [401, 403]) {
      const h = harness({ profileError: Object.assign(new Error('bad'), { status }) });
      const res = await h.app.request('/v1/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ githubToken: 'gho_x' }),
      });
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
    }
  });
});

describe('org access', () => {
  test('removed member gets 404 and loses the installation', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    h.members.delete('alice');
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('org_not_found');
    const me = await resolveSession(db, token, 'cli');
    expect(await listMemberInstallations(db, me?.id ?? '')).toEqual([]);
  });

  test('removed member cannot submit', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    h.members.delete('alice');
    expect((await post(h, token, daily)).status).toBe(404);
  });

  test('positive membership is cached for ten minutes', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    await get(h, token, '/v1/draft?org=acme');
    await get(h, token, '/v1/draft?org=acme');
    expect(h.membershipCalls).toHaveLength(1);
    h.setNow(new Date('2026-10-28T15:11:00Z'));
    await get(h, token, '/v1/draft?org=acme');
    expect(h.membershipCalls).toHaveLength(2);
  });

  test('user account requires login match without github call', async () => {
    await upsertInstallation(db, { id: INST, accountLogin: 'ALICE', accountType: 'User' });
    await setInstallationConfig(db, INST, { status: 'configured', config: config() });
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=alice');
    expect(res.status).toBe(200);
    expect(h.membershipCalls).toHaveLength(0);
  });

  test('other tenant is not reachable', async () => {
    await seed();
    await upsertInstallation(db, { id: 22, accountLogin: 'globex', accountType: 'Organization' });
    await setInstallationConfig(db, 22, { status: 'configured', config: config() });
    const h = harness();
    const token = await login(h);
    const draft = await get(h, token, '/v1/draft?org=globex');
    expect(draft.status).toBe(404);
    const submit = await post(h, token, { ...daily, org: 'globex' });
    expect(submit.status).toBe(404);
  });

  test('missing org is invalid request', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft');
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('invalid_request');
  });
});

describe('today', () => {
  test('returns the standup date for the org without fetching activity', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    h.setNow(new Date('2026-10-31T15:00:00Z'));
    const res = await get(h, token, '/v1/today?org=acme');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ org: 'acme', date: '2026-11-02', teams: ['Alpha'] });
    expect(h.activityCalls).toEqual([]);
    expect((await get(h, null, '/v1/today?org=acme')).status).toBe(401);
    expect((await get(h, token, '/v1/today')).status).toBe(422);
  });
});

describe('people', () => {
  test('lists the people of the org teams without the caller', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/people?org=acme');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      org: 'acme',
      people: [{ login: 'bob', name: null, teams: ['Alpha'] }],
    });
    expect((await get(h, null, '/v1/people?org=acme')).status).toBe(401);
    const missing = await get(h, token, '/v1/people');
    expect(missing.status).toBe(422);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      'invalid_request',
    );
  });
});

describe('draft', () => {
  test('draft requires auth', async () => {
    const h = harness();
    const res = await get(h, null, '/v1/draft?org=acme');
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
  });

  test('draft unknown org', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=other');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('org_not_found');
  });

  test('draft not configured', async () => {
    await seed(null);
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'org_not_configured',
    );
  });

  test('draft and submit use the last valid config while standcast.yml is invalid', async () => {
    await seed();
    await setInstallationConfig(db, INST, {
      status: 'invalid',
      errors: [{ path: 'teams', message: 'bad' }],
    });
    const h = harness();
    const token = await login(h);
    expect((await get(h, token, '/v1/draft?org=acme')).status).toBe(200);
    const res = await post(h, token, daily);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ date: '2026-10-28', teams: ['Alpha'], late: false });
  });

  test('draft is not configured when an invalid push follows a removed file', async () => {
    await seed();
    await setInstallationConfig(db, INST, { status: 'unconfigured', reason: 'no_file' });
    await setInstallationConfig(db, INST, {
      status: 'invalid',
      errors: [{ path: 'teams', message: 'bad' }],
    });
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'org_not_configured',
    );
  });

  test('draft is not configured when standcast.yml was never valid', async () => {
    await seed(null);
    await setInstallationConfig(db, INST, {
      status: 'invalid',
      errors: [{ path: 'teams', message: 'bad' }],
    });
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'org_not_configured',
    );
    const submit = await post(h, token, daily);
    expect(submit.status).toBe(409);
    expect(((await submit.json()) as { error: { code: string } }).error.code).toBe(
      'org_not_configured',
    );
  });

  test('draft window', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      org: string;
      date: string;
      since: string;
      teams: string[];
      activity: unknown[];
      suggestions: unknown[];
    };
    expect(body.date).toBe('2026-10-28');
    expect(body.teams).toEqual(['Alpha']);
    expect(body.since).toBe('2026-10-27T03:00:00.000Z');
    expect(h.activityCalls[0]?.toISOString()).toBe('2026-10-27T03:00:00.000Z');
    expect(body.suggestions).toEqual([]);
  });

  test('GET /v1/draft returns plan, pending and warnings', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const alice = await upsertMember(db, {
      githubUserId: 1,
      login: 'Alice',
      email: 'alice@acme.com',
    });
    const url = 'https://github.com/acme/api/pull/7';
    await upsertDaily(db, {
      installationId: INST,
      memberId: alice.id,
      date: '2026-10-27',
      payload: { ...daily, today: [{ text: 'ship the api', ref: { kind: 'pull_request', url } }] },
      submittedAt: new Date('2026-10-27T20:00:00Z'),
    });
    h.deps.github.lookupPlannedPullRequests = async (_o, input) =>
      new Map(
        input.targets.map((t) => [
          t.key,
          {
            ok: true as const,
            evidence: [{ kind: 'merged' as const, url, at: '2026-10-28T10:00:00.000Z' }],
          },
        ]),
      );
    h.deps.github.listPendingPullRequests = async () => ({
      items: [
        {
          kind: 'review_requested',
          ref: {
            kind: 'pull_request',
            url: 'https://github.com/acme/api/pull/9',
            title: 'Review me',
          },
          title: 'Review me',
          repo: 'acme/api',
          since: '2026-10-26T09:00:00.000Z',
        },
      ],
      truncated: false,
    });
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(200);
    const body = await res.json();
    const parsed = DraftSchema.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data).toEqual(body);
    const draft = body as {
      plan: { date: string; items: { status: string }[] };
      pending: { items: { title: string }[]; truncated: boolean };
      warnings: unknown[];
    };
    expect(draft.plan.date).toBe('2026-10-27');
    expect(draft.plan.items.map((i) => i.status)).toEqual(['moved']);
    expect(draft.pending.items.map((i) => i.title)).toEqual(['Review me']);
    expect(draft.pending.truncated).toBe(false);
    expect(draft.warnings).toEqual([]);
  });

  test('draft not in team', async () => {
    await seed(outsider());
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/draft?org=acme');
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_in_team');
  });
});

describe('my links', () => {
  const mineOf = async (res: Response) =>
    (await res.json()) as {
      login: string;
      teams: string[];
      chat: { provider: string; status: string }[];
      tracker: unknown[];
    };

  test("GET /v1/me/links returns the caller's own links", async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/me/links?org=acme');
    expect(res.status).toBe(200);
    const body = await mineOf(res);
    expect(body.login).toBe('alice');
    expect(body.teams.length).toBeGreaterThan(0);
    expect(body.chat[0]?.provider).toBe('slack');
  });

  test('GET /v1/me/links works for a member in no team', async () => {
    await seed(outsider());
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/me/links?org=acme');
    expect(res.status).toBe(200);
    const body = await mineOf(res);
    expect(body.teams).toEqual([]);
    expect(body.tracker).toEqual([]);
  });

  test('GET /v1/me/links without org is 422 invalid_request', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await get(h, token, '/v1/me/links');
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('invalid_request');
  });

  test('GET /v1/me/links requires a session', async () => {
    await seed();
    expect((await get(harness(), null, '/v1/me/links?org=acme')).status).toBe(401);
  });
});

describe('dailies', () => {
  test('records how the daily was confirmed from the confirmation header', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const send = (value?: string) =>
      h.app.request('/v1/dailies', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          ...(value ? { 'x-standcast-confirmation': value } : {}),
        },
        body: JSON.stringify(daily),
      });
    const stored = async () => (await listDailies(db, INST, '2026-10-28'))[0]?.payload;
    expect((await send('agent')).status).toBe(200);
    expect(await stored()).toEqual({ ...daily, support: [], confirmation: 'agent' });
    expect((await send('human')).status).toBe(200);
    expect(await stored()).toEqual({ ...daily, support: [], confirmation: 'human' });
    expect((await send('robot')).status).toBe(200);
    expect(await stored()).toEqual({ ...daily, support: [] });
    expect((await send()).status).toBe(200);
    expect(await stored()).toEqual({ ...daily, support: [] });
  });

  test('rejects control and bidi characters', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await post(h, token, { ...daily, today: [{ text: 'a\u202eb' }] });
    expect(res.status).toBe(422);
    expect(await listDailies(db, INST, '2026-10-28')).toEqual([]);
  });

  test('events emitted', async () => {
    await seed();
    const h = harness();
    await insertWebhookEndpoint(
      db,
      {
        installationId: INST,
        url: 'https://hooks.example.com/',
        events: ['daily.submitted', 'blocker.opened'],
        secret: 'whsec_x',
      },
      KEY,
    );
    const token = await login(h);
    const events = async () => {
      const out: { type: string; data: Record<string, unknown> }[] = [];
      for (const job of h.queue.enqueued.filter((j) => j.name === 'deliver-webhook')) {
        const row = await getWebhookDelivery(db, (job.data as { deliveryId: string }).deliveryId);
        out.push(row?.payload as { type: string; data: Record<string, unknown> });
      }
      h.queue.enqueued.length = 0;
      return out;
    };
    const withBlocker = { ...daily, blockers: [{ text: 'Waiting for the DB' }] };
    expect((await post(h, token, withBlocker)).status).toBe(200);
    const first = await events();
    expect(first.map((e) => e.type)).toEqual(['daily.submitted', 'blocker.opened']);
    expect(first[0]?.data.replaced).toBe(false);
    expect(first[1]?.data.text).toBe('Waiting for the DB');
    expect((await post(h, token, withBlocker)).status).toBe(200);
    const second = await events();
    expect(second.map((e) => e.type)).toEqual(['daily.submitted']);
    expect(second[0]?.data.replaced).toBe(true);
    expect(second[0]?.data.support).toEqual([]);
    const support = [{ text: 'Need a review on the migration' }];
    expect((await post(h, token, { ...daily, support })).status).toBe(200);
    const third = await events();
    expect(third.map((e) => e.type)).toEqual(['daily.submitted']);
    expect(third[0]?.data.support).toEqual(support);
  });

  test('submit not in team', async () => {
    await seed(outsider());
    const h = harness();
    const token = await login(h);
    const res = await post(h, token, daily);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_in_team');
  });

  test('submit invalid daily', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await post(h, token, { ...daily, today: [] });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; issues: unknown[] } };
    expect(body.error.code).toBe('invalid_daily');
    expect(body.error.issues.length).toBeGreaterThan(0);
  });

  test('submit requires auth', async () => {
    const h = harness();
    expect((await post(h, 'sc_nope', daily)).status).toBe(401);
  });

  test('submit replaces same day', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const first = await post(h, token, daily);
    expect(first.status).toBe(200);
    await post(h, token, { ...daily, today: [{ text: 'changed' }] });
    const rows = await listDailies(db, INST, '2026-10-28');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload.today[0]?.text).toBe('changed');
    expect(await first.json()).toEqual({ date: '2026-10-28', teams: ['Alpha'], late: false });
  });

  test('submit on saturday', async () => {
    await seed();
    const h = harness();
    h.setNow(new Date('2026-10-31T15:00:00Z'));
    const token = await login(h);
    const res = await post(h, token, daily);
    expect(((await res.json()) as { date: string }).date).toBe('2026-11-02');
  });

  test('submit after digest is late', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const key = {
      installationId: INST,
      teamName: 'Alpha',
      date: '2026-10-28',
      kind: 'digest' as const,
    };
    const claim = await claimDelivery(db, key);
    if (claim.status !== 'claimed') throw new Error('not claimed');
    await completeDelivery(db, key, claim.token, { channel: 'C1', id: '1.1' });
    const res = await post(h, token, daily);
    const body = (await res.json()) as { late: boolean };
    expect(body.late).toBe(true);
    expect(h.queue.enqueued).toHaveLength(1);
    expect(h.queue.enqueued[0]?.name).toBe('send-late-daily');
    expect(h.queue.enqueued[0]?.data).toMatchObject({
      installationId: INST,
      date: '2026-10-28',
    });
  });
});

describe('suggestions', () => {
  async function seedSuggestion(memberId: string, n: number) {
    const { created } = await syncSuggestions(
      db,
      INST,
      memberId,
      [],
      [
        {
          kind: 'ci_failing',
          ref: { kind: 'pull_request', url: `https://github.com/acme/api/pull/${n}` },
          fingerprint: `fp-${n}`,
          since: new Date('2026-10-26T00:00:00Z'),
        },
      ],
    );
    const [row] = created;
    if (!row) throw new Error('seed failed');
    return row;
  }

  function decide(h: Harness, token: string | null, id: string, body: unknown) {
    return h.app.request(`/v1/suggestions/${id}/decision`, {
      method: 'POST',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async function codeOf(res: Response): Promise<string> {
    return ((await res.json()) as { error: { code: string } }).error.code;
  }

  test('draft lists pending suggestions and ignore removes them', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const alice = await upsertMember(db, {
      githubUserId: 1,
      login: 'Alice',
      email: 'alice@acme.com',
    });
    const row = await seedSuggestion(alice.id, 1);
    const draft = (await (await get(h, token, '/v1/draft?org=acme')).json()) as {
      suggestions: unknown[];
    };
    expect(draft.suggestions).toEqual([
      {
        id: row.id,
        kind: 'ci_failing',
        ref: { kind: 'pull_request', url: 'https://github.com/acme/api/pull/1' },
        since: row.createdAt.toISOString(),
      },
    ]);
    const res = await decide(h, token, row.id, { org: 'acme', decision: 'ignored' });
    expect(res.status).toBe(204);
    expect(await listPendingSuggestions(db, INST, alice.id)).toEqual([]);
    expect((await decide(h, token, row.id, { org: 'acme', decision: 'ignored' })).status).toBe(204);
    const conflict = await decide(h, token, row.id, { org: 'acme', decision: 'confirmed' });
    expect(conflict.status).toBe(409);
    expect(await codeOf(conflict)).toBe('suggestion_already_decided');
  });

  test('another member suggestion and an unknown id are not found', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: 'bob@acme.com' });
    const foreign = await seedSuggestion(bob.id, 2);
    const res = await decide(h, token, foreign.id, { org: 'acme', decision: 'ignored' });
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe('not_found');
    expect(await listPendingSuggestions(db, INST, bob.id)).toHaveLength(1);
    const unknown = await decide(h, token, 'nope', { org: 'acme', decision: 'ignored' });
    expect(unknown.status).toBe(404);
    expect(await codeOf(unknown)).toBe('not_found');
  });

  test('decision requires a session and a valid body', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await decide(h, null, id, { org: 'acme', decision: 'ignored' })).status).toBe(401);
    const bad = await decide(h, token, id, { org: 'acme', decision: 'maybe' });
    expect(bad.status).toBe(422);
    expect(await codeOf(bad)).toBe('invalid_request');
    const noOrg = await decide(h, token, id, { decision: 'ignored' });
    expect(noOrg.status).toBe(422);
    const notJson = await h.app.request(`/v1/suggestions/${id}/decision`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{',
    });
    expect(notJson.status).toBe(422);
    expect(await codeOf(notJson)).toBe('invalid_request');
  });
});

describe('away', () => {
  function awayPost(h: Harness, token: string | null, path: string, body: unknown) {
    return h.app.request(path, {
      method: 'POST',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async function codeOf(res: Response): Promise<string> {
    return ((await res.json()) as { error: { code: string } }).error.code;
  }

  test('mark, list and cancel for the caller', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const created = await awayPost(h, token, '/v1/away', { org: 'acme', until: '2026-10-30' });
    expect(created.status).toBe(201);
    const period = (await created.json()) as { id: string; login: string; from: string };
    expect(period).toMatchObject({
      login: 'alice',
      from: '2026-10-28',
      until: '2026-10-30',
      markedBy: 'alice',
      mine: true,
    });
    const listed = await get(h, token, '/v1/away?org=acme');
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { data: { id: string }[] }).data.map((p) => p.id)).toEqual([
      period.id,
    ]);
    const overlap = await awayPost(h, token, '/v1/away', { org: 'acme', until: '2026-10-29' });
    expect(overlap.status).toBe(422);
    expect(await codeOf(overlap)).toBe('away_overlap');
    const cancelled = await awayPost(h, token, `/v1/away/${period.id}/cancel`, { org: 'acme' });
    expect(cancelled.status).toBe(204);
    const again = await awayPost(h, token, `/v1/away/${period.id}/cancel`, { org: 'acme' });
    expect(again.status).toBe(404);
    expect(await codeOf(again)).toBe('not_found');
    expect(
      ((await (await get(h, token, '/v1/away?org=acme')).json()) as { data: [] }).data,
    ).toEqual([]);
  });

  test('the CLI route refuses a login field', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    const res = await awayPost(h, token, '/v1/away', {
      org: 'acme',
      until: '2026-10-30',
      login: 'bob',
    });
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe('invalid_request');
  });

  test('requires a session, an org and a valid period', async () => {
    await seed();
    const h = harness();
    const token = await login(h);
    expect((await get(h, null, '/v1/away?org=acme')).status).toBe(401);
    expect((await awayPost(h, null, '/v1/away', { org: 'acme', until: '2026-10-30' })).status).toBe(
      401,
    );
    const noOrg = await get(h, token, '/v1/away');
    expect(noOrg.status).toBe(422);
    expect(await codeOf(noOrg)).toBe('invalid_request');
    const unknown = await get(h, token, '/v1/away?org=nope');
    expect(unknown.status).toBe(404);
    const bad = await awayPost(h, token, '/v1/away', { org: 'acme', until: 'tomorrow' });
    expect(bad.status).toBe(422);
    expect(await codeOf(bad)).toBe('invalid_request');
    const past = await awayPost(h, token, '/v1/away', { org: 'acme', until: '2026-10-20' });
    expect(past.status).toBe(422);
    expect(await codeOf(past)).toBe('invalid_away_period');
    const notJson = await h.app.request('/v1/away', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{',
    });
    expect(notJson.status).toBe(422);
    expect(await codeOf(notJson)).toBe('invalid_request');
    const cancelNoOrg = await awayPost(
      h,
      token,
      `/v1/away/${'0'.repeat(8)}-0000-4000-8000-000000000000/cancel`,
      {},
    );
    expect(cancelNoOrg.status).toBe(422);
    expect(await codeOf(cancelNoOrg)).toBe('invalid_request');
  });
});
