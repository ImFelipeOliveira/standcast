import { describe, expect, test } from 'bun:test';
import {
  getConnection,
  getIdentities,
  getPendingConnection,
  saveConnection,
  savePendingConnection,
  setIdentity,
  setMemberInstallations,
} from '@standcast/db';
import { db, useCleanDb } from '../../../db/test/setup';
import {
  chooseJiraSite,
  completeJiraConnect,
  createMembershipCheck,
  type DomainError,
  disconnectJira,
  hashSessionToken,
  signState,
  startJiraConnect,
  startSlackConnect,
} from '../../src';
import { fakeDeps, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const stateOf = (url: string) => new URL(url).searchParams.get('state') ?? '';
const codeOf = async (run: Promise<unknown>) =>
  ((await run.catch((e: unknown) => e)) as DomainError).code;

const SITES = [
  { id: 'cloud-1', name: 'Acme', url: 'https://acme.atlassian.net', scopes: ['read:jira-work'] },
  {
    id: 'cloud-2',
    name: 'Acme Labs',
    url: 'https://acme-labs.atlassian.net',
    scopes: ['read:jira-work'],
  },
];

async function setup(sites = SITES.slice(0, 1)) {
  await seedOrg();
  const member = await seedMember();
  await setMemberInstallations(db, member.id, [INST]);
  const harness = fakeDeps();
  harness.roles.set('alice', { role: 'admin', state: 'active' });
  const exchanges: unknown[] = [];
  harness.deps.jira = {
    clientId: 'jid',
    clientSecret: 'jsecret',
    fetch: (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/oauth/token')) {
        exchanges.push(JSON.parse(String(init?.body)));
        return Response.json({ access_token: 'jat_1', refresh_token: 'jrt_1', expires_in: 3600 });
      }
      return Response.json(sites);
    }) as typeof fetch,
  };
  return { ...harness, exchanges, member, isMember: createMembershipCheck(harness.deps) };
}

type Harness = Awaited<ReturnType<typeof setup>>;

async function connect(h: Harness, sessionToken = 'tok') {
  const { url } = await startJiraConnect(h.deps, h.isMember, h.member, {
    sessionToken: 'tok',
    installationId: INST,
  });
  return completeJiraConnect(h.deps, h.isMember, h.member, {
    sessionToken,
    code: 'c1',
    state: stateOf(url),
  });
}

describe('jira connect', () => {
  test('one site connects and starts linking', async () => {
    const h = await setup();
    const { url } = await startJiraConnect(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      installationId: INST,
    });
    const parsed = new URL(url);
    expect(parsed.searchParams.get('prompt')).toBe('consent');
    expect(parsed.searchParams.get('redirect_uri')).toBe('https://sw.test/oauth/jira/callback');
    expect(await connect(h)).toEqual({ installationId: INST, outcome: 'connected' });
    expect(await getConnection(db, INST, 'jira', KEY)).toMatchObject({
      externalId: 'cloud-1',
      externalName: 'Acme',
      externalKey: 'acme.atlassian.net',
    });
    expect(JSON.parse((await getConnection(db, INST, 'jira', KEY))?.secret ?? '')).toMatchObject({
      accessToken: 'jat_1',
      refreshToken: 'jrt_1',
    });
    expect(h.queue.enqueued).toEqual([
      { name: 'link-tracker-identities', data: { installationId: INST } },
    ]);
  });

  test('several sites wait for a choice and keep the tokens out of the redirect', async () => {
    const h = await setup(SITES);
    const { url } = await startJiraConnect(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      installationId: INST,
    });
    const outcome = await completeJiraConnect(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      code: 'c1',
      state: stateOf(url),
    });
    expect(outcome).toEqual({ installationId: INST, outcome: 'choose_site' });
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
    const pending = await getPendingConnection(db, INST, 'jira', KEY, h.deps.now());
    expect(pending?.choices.map((c) => c.cloudId)).toEqual(['cloud-1', 'cloud-2']);
    expect(JSON.parse(pending?.secret ?? '{}')).toMatchObject({ accessToken: 'jat_1' });
    expect(h.queue.enqueued).toEqual([]);
    await chooseJiraSite(h.deps, h.isMember, h.member, {
      installationId: INST,
      cloudId: 'cloud-2',
    });
    expect(await getConnection(db, INST, 'jira', KEY)).toMatchObject({
      externalId: 'cloud-2',
      externalKey: 'acme-labs.atlassian.net',
    });
    const saved = await getConnection(db, INST, 'jira', KEY);
    expect(JSON.parse(saved?.secret ?? '{}')).toMatchObject({ accessToken: 'jat_1' });
    expect(await getPendingConnection(db, INST, 'jira', KEY, h.deps.now())).toBeNull();
    expect(h.queue.enqueued).toHaveLength(1);
  });

  test('a one site connect clears an older site choice', async () => {
    const h = await setup();
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: '{}',
        choices: [{ cloudId: 'cloud-2', name: 'Acme Labs', host: 'acme-labs.atlassian.net' }],
        expiresAt: new Date(h.deps.now().getTime() + 60_000),
      },
      KEY,
    );
    await connect(h);
    expect(await getConnection(db, INST, 'jira', KEY)).toMatchObject({ externalId: 'cloud-1' });
    expect(await getPendingConnection(db, INST, 'jira', KEY, h.deps.now())).toBeNull();
  });

  test('a site that was not offered cannot be chosen', async () => {
    const h = await setup();
    const choose = (cloudId: string) =>
      chooseJiraSite(h.deps, h.isMember, h.member, { installationId: INST, cloudId });
    expect(await codeOf(choose('cloud-1'))).toBe('invalid_request');
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: '{}',
        choices: [{ cloudId: 'cloud-1', name: 'Acme', host: 'acme.atlassian.net' }],
        expiresAt: new Date(h.deps.now().getTime() + 60_000),
      },
      KEY,
    );
    expect(await codeOf(choose('cloud-9'))).toBe('invalid_request');
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: '{}',
        choices: [{ cloudId: 'cloud-1', name: 'Acme', host: 'acme.atlassian.net' }],
        expiresAt: new Date(h.deps.now().getTime() - 1),
      },
      KEY,
    );
    expect(await codeOf(choose('cloud-1'))).toBe('invalid_request');
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
  });

  test('a denied consent and a forged state are refused', async () => {
    const h = await setup();
    const run = (input: { code?: string; state?: string; error?: string }, sessionToken = 'tok') =>
      codeOf(completeJiraConnect(h.deps, h.isMember, h.member, { sessionToken, ...input }));
    expect(await run({ error: 'access_denied' })).toBe('access_denied');
    expect(await run({ code: 'c', state: 'forged.state' })).toBe('invalid_state');
    expect(await run({ code: 'c' })).toBe('invalid_state');
    const { url } = await startJiraConnect(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      installationId: INST,
    });
    expect(await run({ state: stateOf(url) })).toBe('invalid_state');
    expect(await run({ code: 'c', state: stateOf(url) }, 'other')).toBe('invalid_state');
    const slack = await startSlackConnect(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      installationId: INST,
    });
    expect(await run({ code: 'c', state: stateOf(slack.url) })).toBe('invalid_state');
    expect(h.exchanges).toEqual([]);
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
  });

  test('a failed exchange and an account without sites are reported', async () => {
    const failing = await setup();
    failing.deps.jira = {
      clientId: 'jid',
      clientSecret: 'jsecret',
      fetch: (async () => new Response('{}', { status: 400 })) as unknown as typeof fetch,
    };
    expect(await codeOf(connect(failing))).toBe('jira_oauth_failed');
    const empty = await setup([]);
    expect(await codeOf(connect(empty))).toBe('jira_no_site');
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
  });

  test('Jira is unavailable without server credentials', async () => {
    const h = await setup();
    h.deps.jira = null;
    expect(
      await codeOf(
        startJiraConnect(h.deps, h.isMember, h.member, {
          sessionToken: 'tok',
          installationId: INST,
        }),
      ),
    ).toBe('jira_unavailable');
    const state = signState(
      h.deps.env.sessionSecret,
      { kind: 'jira', installationId: INST, sessionHash: hashSessionToken('tok') },
      h.deps.now(),
    );
    expect(
      await codeOf(
        completeJiraConnect(h.deps, h.isMember, h.member, {
          sessionToken: 'tok',
          code: 'c',
          state,
        }),
      ),
    ).toBe('jira_unavailable');
  });

  test('disconnecting removes the connection and every Jira link', async () => {
    const h = await setup();
    await saveConnection(db, INST, 'jira', 'cloud-1', '{}', KEY, 'Acme', 'acme.atlassian.net');
    await setIdentity(db, INST, h.member.id, 'jira', 'acct-alice');
    await setIdentity(db, INST, h.member.id, 'slack', 'U1');
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: '{}',
        choices: [],
        expiresAt: new Date('2027-01-01'),
      },
      KEY,
    );
    await disconnectJira(h.deps, h.isMember, h.member, INST);
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
    expect((await getIdentities(db, INST, 'jira')).size).toBe(0);
    expect((await getIdentities(db, INST, 'slack')).get('alice')).toBe('U1');
    expect(await getPendingConnection(db, INST, 'jira', KEY, new Date('2026-01-01'))).toBeNull();
  });

  test('only admins connect, choose a site or disconnect', async () => {
    const h = await setup();
    h.roles.set('alice', { role: 'member', state: 'active' });
    expect(
      await codeOf(
        startJiraConnect(h.deps, h.isMember, h.member, {
          sessionToken: 'tok',
          installationId: INST,
        }),
      ),
    ).toBe('forbidden');
    expect(
      await codeOf(
        chooseJiraSite(h.deps, h.isMember, h.member, { installationId: INST, cloudId: 'cloud-1' }),
      ),
    ).toBe('forbidden');
    expect(await codeOf(disconnectJira(h.deps, h.isMember, h.member, INST))).toBe('forbidden');
  });
});
