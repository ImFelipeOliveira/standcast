import { type DailyConfirmation, type DailySubmission, stripUnsafeChars } from '@standcast/core';

import { resolveDefaultApiUrl } from './default-api-url';

declare const STANDCAST_DEFAULT_API_URL: string | undefined;

export const DEFAULT_API_URL = resolveDefaultApiUrl(
  typeof STANDCAST_DEFAULT_API_URL === 'string' ? STANDCAST_DEFAULT_API_URL : undefined,
);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
    readonly issues: ApiIssue[] = [],
  ) {
    super(message);
  }
}

export type ApiIssue = { path: string; message: string };

function parseIssues(value: unknown): ApiIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const { path, message } = (entry ?? {}) as { path?: unknown; message?: unknown };
    if (typeof message !== 'string') return [];
    const joined = Array.isArray(path) ? path.map(String).join('.') : '';
    return [{ path: stripUnsafeChars(joined), message: stripUnsafeChars(message) }];
  });
}

export const issueText = (issue: ApiIssue) => `${issue.path || '(root)'}: ${issue.message}`;

export class NetworkError extends Error {
  constructor(readonly url: string) {
    super(url);
  }
}

export type Org = { installationId: number; login: string };
export type Meta = { githubClientId: string; supportEmail: string };
export type Session = { token: string; login: string; orgs: Org[] };

const LINKS_TIMEOUT_MS = 8000;

async function request<T>(
  apiUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, '')}${path}`, {
      method: options.method ?? 'GET',
      redirect: 'error',
      signal: options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs),
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new NetworkError(apiUrl);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) return payload as T;
  const envelope = (
    payload as {
      error?: { code?: string; message?: string; issues?: unknown };
    } | null
  )?.error;
  const retry = Number(response.headers.get('retry-after'));
  throw new ApiError(
    response.status,
    envelope?.code ?? 'http_error',
    envelope?.message ?? `HTTP ${response.status}`,
    Number.isFinite(retry) && retry > 0 ? retry : undefined,
    parseIssues(envelope?.issues),
  );
}

export const getMeta = (apiUrl: string) => request<Meta>(apiUrl, '/v1/meta');

export const createSession = (apiUrl: string, githubToken: string) =>
  request<Session>(apiUrl, '/v1/sessions', { method: 'POST', body: { githubToken } });

export const getDraft = (apiUrl: string, token: string, org: string) =>
  request<unknown>(apiUrl, `/v1/draft?org=${encodeURIComponent(org)}`, { token });

export type MyLinks = {
  login: string;
  teams: string[];
  email: string | null;
  chat: { provider: string; status: string; source: string | null }[];
  tracker: { provider: string; status: string; source: string | null }[];
};

export const getMyLinks = async (apiUrl: string, token: string, org: string) => {
  const links = await request<MyLinks | null>(
    apiUrl,
    `/v1/me/links?org=${encodeURIComponent(org)}`,
    {
      token,
      timeoutMs: LINKS_TIMEOUT_MS,
    },
  );
  if (!links) throw new NetworkError(apiUrl);
  return links;
};

export const postDaily = (
  apiUrl: string,
  token: string,
  daily: DailySubmission,
  confirmation?: DailyConfirmation,
) =>
  request<unknown>(apiUrl, '/v1/dailies', {
    method: 'POST',
    token,
    body: daily,
    headers: confirmation ? { 'x-standcast-confirmation': confirmation } : {},
  });

export type SuggestionDecision = 'confirmed' | 'ignored';

export const decideSuggestion = (
  apiUrl: string,
  token: string,
  org: string,
  id: string,
  decision: SuggestionDecision,
) =>
  request<unknown>(apiUrl, `/v1/suggestions/${encodeURIComponent(id)}/decision`, {
    method: 'POST',
    token,
    body: { org, decision },
  });

export type AwayPeriod = {
  id: string;
  login: string;
  from: string;
  until: string;
  markedBy: string;
  markedAt: string;
  mine: boolean;
};

export const listAway = (apiUrl: string, token: string, org: string) =>
  request<{ data: AwayPeriod[] }>(apiUrl, `/v1/away?org=${encodeURIComponent(org)}`, { token });

export const markAway = (
  apiUrl: string,
  token: string,
  org: string,
  period: { from?: string; until: string },
) =>
  request<AwayPeriod>(apiUrl, '/v1/away', {
    method: 'POST',
    token,
    body: { org, ...period },
  });

export const cancelAway = (apiUrl: string, token: string, org: string, id: string) =>
  request<unknown>(apiUrl, `/v1/away/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    token,
    body: { org },
  });

export type Today = { org: string; date: string; teams: string[] };

export const getToday = (apiUrl: string, token: string, org: string) =>
  request<Today>(apiUrl, `/v1/today?org=${encodeURIComponent(org)}`, { token });

export type PeopleList = {
  org: string;
  people: { login: string; name: string | null; teams: string[] }[];
};

export const getPeople = (apiUrl: string, token: string, org: string) =>
  request<PeopleList>(apiUrl, `/v1/people?org=${encodeURIComponent(org)}`, { token });

export const revokeSession = (apiUrl: string, token: string) =>
  request<unknown>(apiUrl, '/v1/sessions/current', { method: 'DELETE', token });

export type ManageResource = 'teams' | 'digests' | 'dailies' | 'blockers';

export function getManage(
  apiUrl: string,
  token: string,
  resource: ManageResource,
  query: Record<string, string | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, value);
  }
  return request<unknown>(apiUrl, `/v1/manage/${resource}?${params}`, { token });
}
