import { describe, expect, spyOn, test } from 'bun:test';
import { getConnection, saveConnection } from '@standcast/db';
import type { JiraTokens } from '@standcast/jira';
import { db, useCleanDb } from '../../../db/test/setup';
import { jiraClientFor } from '../../src';
import { fakeDeps, fakeJira, INST, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);

const stored: JiraTokens = {
  accessToken: 'jira_at_1',
  refreshToken: 'jira_rt_1',
  expiresAt: '2026-10-29T15:00:00.000Z',
};

const tokenReply = (call: { url: URL }) =>
  call.url.pathname === '/oauth/token'
    ? {
        body: JSON.stringify({
          access_token: 'jira_at_2',
          refresh_token: 'jira_rt_2',
          expires_in: 3600,
        }),
      }
    : {};

async function setup(fake = fakeJira(tokenReply)) {
  await seedOrg();
  await saveConnection(
    db,
    INST,
    'jira',
    'cloud-1',
    JSON.stringify(stored),
    KEY,
    'Acme',
    'acme.atlassian.net',
  );
  const built = fakeDeps();
  built.deps.jira = fake.deps;
  built.setNow(new Date('2026-10-29T14:56:00Z'));
  return { ...built, fake };
}

const savedTokens = async () =>
  JSON.parse((await getConnection(db, INST, 'jira', KEY))?.secret ?? 'null') as JiraTokens;

const tokenCalls = (fake: ReturnType<typeof fakeJira>) =>
  fake.calls.filter((c) => c.url.pathname === '/oauth/token');

describe('jiraClientFor', () => {
  test('a token close to expiry is refreshed once and the rotated refresh token is stored', async () => {
    const { deps, fake } = await setup();
    const access = await jiraClientFor(deps, INST);
    if (!access) throw new Error('expected access');
    expect(tokenCalls(fake)).toHaveLength(1);
    expect(JSON.parse(tokenCalls(fake)[0]?.body ?? '{}')).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'jira_rt_1',
      client_id: 'jid',
      client_secret: 'jsecret',
    });
    expect(await savedTokens()).toMatchObject({
      accessToken: 'jira_at_2',
      refreshToken: 'jira_rt_2',
    });
    expect({ cloudId: access.cloudId, name: access.name, host: access.host }).toEqual({
      cloudId: 'cloud-1',
      name: 'Acme',
      host: 'acme.atlassian.net',
    });
    await access.client.get('/myself');
    await access.reports.get('/me');
    const [, mine, me] = fake.calls;
    expect(mine?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/myself');
    expect(mine?.headers.get('authorization')).toBe('Bearer jira_at_2');
    expect(me?.url.pathname).toBe('/me');
  });

  test('two concurrent reads refresh once', async () => {
    const { deps, fake } = await setup();
    const inner = fake.deps.fetch as typeof fetch;
    fake.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await Bun.sleep(20);
      return inner(input, init);
    }) as typeof fetch;
    const results = await Promise.all([jiraClientFor(deps, INST), jiraClientFor(deps, INST)]);
    expect(results.every((r) => r !== null)).toBe(true);
    expect(tokenCalls(fake)).toHaveLength(1);
  });

  test('a rejected refresh marks the connection invalid', async () => {
    const { deps } = await setup(fakeJira({ status: 400, body: '{"error":"invalid_grant"}' }));
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await jiraClientFor(deps, INST)).toBeNull();
    } finally {
      spy.mockRestore();
    }
    expect((await getConnection(db, INST, 'jira', KEY))?.invalidatedAt).toBeInstanceOf(Date);
    expect(await savedTokens()).toEqual(stored);
  });

  test('without Jira credentials on the server there is no access', async () => {
    const { deps } = await setup();
    deps.jira = null;
    expect(await jiraClientFor(deps, INST)).toBeNull();
  });

  test('the near-limit header is logged', async () => {
    const { deps } = await setup(
      fakeJira((call) =>
        call.url.pathname === '/oauth/token'
          ? tokenReply(call)
          : { headers: { 'x-ratelimit-nearlimit': 'true' } },
      ),
    );
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    let logged = '';
    try {
      const access = await jiraClientFor(deps, INST);
      if (!access) throw new Error('expected access');
      await access.client.get('/myself');
      logged = JSON.stringify(spy.mock.calls);
    } finally {
      spy.mockRestore();
    }
    expect(logged).toContain('jira rate limit near');
  });
});
