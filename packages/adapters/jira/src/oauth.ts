import { z } from 'zod';
import { ATLASSIAN_API, JIRA_TIMEOUT_MS, type JiraFetch } from './client';
import { JiraAuthError, JiraHttpError } from './errors';

export type JiraTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
};

export type JiraSite = { cloudId: string; name: string; host: string };

export const JIRA_ADMIN_SCOPES: readonly string[] = [
  'read:jira-work',
  'read:jira-user',
  'read:me',
  'offline_access',
];

export const JIRA_SELF_SCOPES: readonly string[] = [
  'read:jira-work',
  'read:jira-user',
  'read:me',
  'offline_access',
];

const TOKEN_URL = 'https://auth.atlassian.com/oauth/token';

const errorResponse = z.object({ error: z.string() });

const tokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().nullish(),
  expires_in: z.number().positive().nullish(),
});

const resources = z.array(
  z.object({
    id: z.string().min(1),
    name: z.string(),
    url: z.string(),
    scopes: z.array(z.string()).default([]),
  }),
);

export function jiraAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes: readonly string[];
}): string {
  const u = new URL('https://auth.atlassian.com/authorize');
  u.searchParams.set('audience', 'api.atlassian.com');
  u.searchParams.set('client_id', input.clientId);
  u.searchParams.set('scope', input.scopes.join(' '));
  u.searchParams.set('redirect_uri', input.redirectUri);
  u.searchParams.set('state', input.state);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('prompt', 'consent');
  return u.toString();
}

async function requestTokens(
  body: Record<string, string>,
  fetchImpl: JiraFetch,
  timeoutMs: number,
): Promise<JiraTokens> {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const parsed = errorResponse.safeParse(await res.json().catch(() => null));
    if (
      parsed.success &&
      (parsed.data.error === 'invalid_grant' || parsed.data.error === 'unauthorized_client')
    ) {
      throw new JiraAuthError(`jira oauth http ${res.status}`);
    }
    throw new JiraHttpError(res.status);
  }
  const parsed = tokenResponse.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new Error('jira oauth invalid response');
  const { access_token, refresh_token, expires_in } = parsed.data;
  return {
    accessToken: access_token,
    refreshToken: refresh_token ?? null,
    expiresAt: expires_in ? new Date(Date.now() + expires_in * 1000).toISOString() : null,
  };
}

export function exchangeJiraCode(
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string },
  fetchImpl: JiraFetch = fetch,
  timeoutMs: number = JIRA_TIMEOUT_MS,
): Promise<JiraTokens> {
  return requestTokens(
    {
      grant_type: 'authorization_code',
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    },
    fetchImpl,
    timeoutMs,
  );
}

export function refreshJiraToken(
  input: { clientId: string; clientSecret: string; refreshToken: string },
  fetchImpl: JiraFetch = fetch,
  timeoutMs: number = JIRA_TIMEOUT_MS,
): Promise<JiraTokens> {
  return requestTokens(
    {
      grant_type: 'refresh_token',
      client_id: input.clientId,
      client_secret: input.clientSecret,
      refresh_token: input.refreshToken,
    },
    fetchImpl,
    timeoutMs,
  );
}

async function authorizedGet(
  url: string,
  accessToken: string,
  fetchImpl: JiraFetch,
  timeoutMs: number,
): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 401) throw new JiraAuthError();
  if (!res.ok) throw new JiraHttpError(res.status);
  return res.json().catch(() => null);
}

export async function listJiraSites(
  accessToken: string,
  fetchImpl: JiraFetch = fetch,
  timeoutMs: number = JIRA_TIMEOUT_MS,
): Promise<JiraSite[]> {
  const raw = await authorizedGet(
    `${ATLASSIAN_API}/oauth/token/accessible-resources`,
    accessToken,
    fetchImpl,
    timeoutMs,
  );
  const parsed = resources.safeParse(raw);
  if (!parsed.success) throw new Error('jira invalid response');
  const sites: JiraSite[] = [];
  for (const r of parsed.data) {
    if (!r.scopes.includes('read:jira-work')) continue;
    const host = URL.canParse(r.url) ? new URL(r.url).host.toLowerCase() : '';
    if (!host.endsWith('.atlassian.net')) continue;
    sites.push({ cloudId: r.id, name: r.name, host });
  }
  return sites;
}

export async function getMyAccountId(
  accessToken: string,
  fetchImpl: JiraFetch = fetch,
  timeoutMs: number = JIRA_TIMEOUT_MS,
): Promise<string> {
  const raw = await authorizedGet(`${ATLASSIAN_API}/me`, accessToken, fetchImpl, timeoutMs);
  const parsed = z.object({ account_id: z.string().min(1) }).safeParse(raw);
  if (!parsed.success) throw new Error('jira invalid response');
  return parsed.data.account_id;
}
