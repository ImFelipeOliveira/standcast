import { describe, expect, test } from 'bun:test';
import {
  createSession,
  getConnection,
  getPendingConnection,
  setInstallationConfig,
  setMemberInstallations,
  upsertInstallation,
  upsertMember,
} from '@standcast/db';
import { csrfToken } from '@standcast/orchestrator';
import { db, useCleanDb } from '../../../packages/db/test/setup';
import { createTestApp } from './support';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const INST = 11;
const APP = 'https://app.test';

const SITES = [
  { id: 'cloud-1', name: 'Acme', url: 'https://acme.atlassian.net', scopes: ['read:jira-work'] },
  {
    id: 'cloud-2',
    name: 'Acme Labs',
    url: 'https://acme-labs.atlassian.net',
    scopes: ['read:jira-work'],
  },
];

async function harness(sites = SITES) {
  const { app, deps } = createTestApp({
    request: async (route) => {
      if (route === 'GET /user/{account_id}') return { status: 200, data: { login: 'alice' } };
      if (route === 'GET /orgs/{org}/members/{username}') return { status: 204 };
      if (route === 'GET /orgs/{org}/memberships/{username}') {
        return { status: 200, data: { role: 'admin', state: 'active' } };
      }
      throw Object.assign(new Error('not found'), { status: 404 });
    },
  });
  deps.jira = {
    clientId: 'jid',
    clientSecret: 'jsecret',
    fetch: (async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/oauth/token')) {
        return Response.json({ access_token: 'jat_1', refresh_token: 'jrt_1', expires_in: 3600 });
      }
      if (String(url).endsWith('/me'))
        return Response.json({ account_id: '712020:self-account-1' });
      return Response.json(sites);
    }) as typeof fetch,
  };
  deps.github.getUserProfile = async () => ({
    githubUserId: 1,
    login: 'alice',
    email: null,
    verifiedEmails: [],
    installationIds: [INST],
  });
  await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
  await setInstallationConfig(db, INST, { status: 'configured', config: null as never });
  const member = await upsertMember(db, { githubUserId: 1, login: 'alice', email: null });
  await setMemberInstallations(db, member.id, [INST]);
  const token = await createSession(db, member.id, 'web');
  return { app, deps, cookie: `sc_web=${token}`, csrf: csrfToken('sess', token) };
}

type Harness = Awaited<ReturnType<typeof harness>>;

const location = (res: Response) => res.headers.get('location') ?? '';

async function start(h: Harness) {
  const res = await h.app.request(`/connect/jira?installation_id=${INST}`, {
    headers: { cookie: h.cookie },
  });
  return { res, state: new URL(location(res)).searchParams.get('state') ?? '' };
}

const callback = (h: Harness, state: string) =>
  h.app.request(`/oauth/jira/callback?code=c1&state=${encodeURIComponent(state)}`, {
    headers: { cookie: h.cookie },
  });

const appCall = (h: Harness, method: string, path: string, body?: unknown) =>
  h.app.request(`/v1/app/orgs/${INST}/${path}`, {
    method,
    headers: {
      cookie: h.cookie,
      origin: APP,
      'x-standcast-csrf': h.csrf,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe('jira connection', () => {
  test('connecting redirects to Atlassian with consent and the admin scopes', async () => {
    const h = await harness();
    const { res, state } = await start(h);
    expect(res.status).toBe(302);
    const url = new URL(location(res));
    expect(url.origin + url.pathname).toBe('https://auth.atlassian.com/authorize');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('scope')).toBe(
      'read:jira-work read:jira-user read:me offline_access',
    );
    expect(url.searchParams.get('redirect_uri')).toBe('https://sw.test/oauth/jira/callback');
    expect(state).toContain('.');
    const anonymous = await h.app.request(`/connect/jira?installation_id=${INST}`);
    expect(location(anonymous)).toContain('/auth/github/login');
  });

  test('the callback sends the admin back to the settings page', async () => {
    const one = await harness(SITES.slice(0, 1));
    const connected = await callback(one, (await start(one)).state);
    expect(connected.status).toBe(302);
    expect(location(connected)).toBe(`${APP}/orgs/${INST}/settings?connected=jira`);
    expect(await getConnection(db, INST, 'jira', KEY)).toMatchObject({ externalId: 'cloud-1' });

    const many = await harness();
    const choose = await callback(many, (await start(many)).state);
    expect(location(choose)).toBe(`${APP}/orgs/${INST}/settings?jira=choose_site`);
    expect(location(choose)).not.toContain('jat_1');
    expect(location(choose)).not.toContain('jrt_1');

    expect((await callback(many, 'forged')).status).toBe(400);
  });

  test('choosing a site and disconnecting answer 204', async () => {
    const h = await harness();
    await callback(h, (await start(h)).state);
    const wrong = await appCall(h, 'POST', 'jira/site', { cloudId: 'cloud-9' });
    expect(wrong.status).toBe(422);
    const chosen = await appCall(h, 'POST', 'jira/site', { cloudId: 'cloud-2' });
    expect(chosen.status).toBe(204);
    expect(await getConnection(db, INST, 'jira', KEY)).toMatchObject({ externalId: 'cloud-2' });
    expect(await getPendingConnection(db, INST, 'jira', KEY, h.deps.now())).toBeNull();
    const removed = await appCall(h, 'DELETE', 'jira');
    expect(removed.status).toBe(204);
    expect(await getConnection(db, INST, 'jira', KEY)).toBeNull();
  });
});

describe('jira self link', () => {
  test('linking my Jira account without a session goes through sign-in and back', async () => {
    const h = await harness(SITES.slice(0, 1));
    const anonymous = await h.app.request('/connect/jira/me?org=acme');
    expect(anonymous.status).toBe(302);
    expect(location(anonymous)).toBe(
      `/auth/github/login?next=${encodeURIComponent('/connect/jira/me?org=acme')}`,
    );
    await callback(h, (await start(h)).state);
    const signedIn = await h.app.request('/connect/jira/me?org=acme', {
      headers: { cookie: h.cookie },
    });
    expect(signedIn.status).toBe(302);
    const url = new URL(location(signedIn));
    expect(url.origin + url.pathname).toBe('https://auth.atlassian.com/authorize');
    expect(url.searchParams.get('prompt')).toBe('consent');
  });

  test('a self-link callback sends the person to their account page', async () => {
    const h = await harness(SITES.slice(0, 1));
    await callback(h, (await start(h)).state);
    const begin = await h.app.request('/connect/jira/me?org=acme', {
      headers: { cookie: h.cookie },
    });
    const state = new URL(location(begin)).searchParams.get('state') ?? '';
    const res = await h.app.request(
      `/oauth/jira/callback?code=c2&state=${encodeURIComponent(state)}`,
      { headers: { cookie: h.cookie } },
    );
    expect(res.status).toBe(302);
    expect(location(res)).toBe(`${APP}/orgs/${INST}/account?linked=jira`);
    expect(location(res)).not.toContain('jat_1');
  });
});
