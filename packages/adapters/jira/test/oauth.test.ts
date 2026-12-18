import { expect, test } from 'bun:test';
import {
  exchangeJiraCode,
  getMyAccountId,
  JIRA_ADMIN_SCOPES,
  JiraAuthError,
  jiraAuthorizeUrl,
  listJiraSites,
  refreshJiraToken,
} from '../src';
import { fakeFetch } from './helpers';

const creds = { clientId: 'cid', clientSecret: 'sec' };

test('the authorize URL asks for consent with the given scopes', () => {
  const u = new URL(
    jiraAuthorizeUrl({
      clientId: 'cid',
      redirectUri: 'https://app/cb',
      state: 's1',
      scopes: JIRA_ADMIN_SCOPES,
    }),
  );
  expect(u.origin + u.pathname).toBe('https://auth.atlassian.com/authorize');
  expect(Object.fromEntries(u.searchParams)).toEqual({
    audience: 'api.atlassian.com',
    client_id: 'cid',
    scope: 'read:jira-work read:jira-user read:me offline_access',
    redirect_uri: 'https://app/cb',
    state: 's1',
    response_type: 'code',
    prompt: 'consent',
  });
});

test('a code exchange posts JSON and computes expiresAt', async () => {
  const f = fakeFetch({
    body: JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
  });
  const before = Date.now();
  const t = await exchangeJiraCode(
    { ...creds, code: 'c1', redirectUri: 'https://app/cb' },
    f.fetch,
  );
  expect(f.calls[0]?.url.toString()).toBe('https://auth.atlassian.com/oauth/token');
  expect(f.calls[0]?.method).toBe('POST');
  expect(f.calls[0]?.headers.get('content-type')).toBe('application/json');
  expect(JSON.parse(f.calls[0]?.body ?? '')).toEqual({
    grant_type: 'authorization_code',
    client_id: 'cid',
    client_secret: 'sec',
    code: 'c1',
    redirect_uri: 'https://app/cb',
  });
  expect(t.accessToken).toBe('at');
  expect(t.refreshToken).toBe('rt');
  const at = new Date(t.expiresAt ?? '').getTime();
  expect(at).toBeGreaterThanOrEqual(before + 3_600_000);
  expect(at).toBeLessThanOrEqual(Date.now() + 3_600_000);
});

test('a refresh returns the rotated refresh token', async () => {
  const f = fakeFetch({
    body: JSON.stringify({ access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 }),
  });
  const t = await refreshJiraToken({ ...creds, refreshToken: 'rt1' }, f.fetch);
  expect(JSON.parse(f.calls[0]?.body ?? '')).toEqual({
    grant_type: 'refresh_token',
    client_id: 'cid',
    client_secret: 'sec',
    refresh_token: 'rt1',
  });
  expect(t.accessToken).toBe('at2');
  expect(t.refreshToken).toBe('rt2');
});

test('an invalid_grant refresh is an auth error', async () => {
  const f = fakeFetch({ status: 403, body: JSON.stringify({ error: 'invalid_grant' }) });
  await expect(refreshJiraToken({ ...creds, refreshToken: 'x' }, f.fetch)).rejects.toBeInstanceOf(
    JiraAuthError,
  );
});

test('an unauthorized_client refresh is an auth error', async () => {
  const f = fakeFetch({ status: 403, body: JSON.stringify({ error: 'unauthorized_client' }) });
  await expect(refreshJiraToken({ ...creds, refreshToken: 'x' }, f.fetch)).rejects.toBeInstanceOf(
    JiraAuthError,
  );
});

test('only Jira sites are listed', async () => {
  const f = fakeFetch({
    body: JSON.stringify([
      { id: 'c1', name: 'Acme', url: 'https://Acme.atlassian.net', scopes: ['read:jira-work'] },
      { id: 'c2', name: 'Wiki', url: 'https://acme.atlassian.net/wiki', scopes: ['read:me'] },
    ]),
  });
  expect(await listJiraSites('tok', f.fetch)).toEqual([
    { cloudId: 'c1', name: 'Acme', host: 'acme.atlassian.net' },
  ]);
  expect(f.calls[0]?.url.toString()).toBe(
    'https://api.atlassian.com/oauth/token/accessible-resources',
  );
  expect(f.calls[0]?.headers.get('authorization')).toBe('Bearer tok');
});

test('the account id comes from /me', async () => {
  const f = fakeFetch({ body: JSON.stringify({ account_id: 'acc-alice' }) });
  expect(await getMyAccountId('tok', f.fetch)).toBe('acc-alice');
  expect(f.calls[0]?.url.toString()).toBe('https://api.atlassian.com/me');
});
