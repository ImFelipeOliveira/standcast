import {
  JiraAuthError,
  JiraHttpError,
  JiraNotFoundError,
  JiraQueryError,
  JiraRateLimitError,
} from './errors';

export type JiraFetch = typeof fetch;

export type JiraResponse<T> = { status: number; headers: Headers; data: T | null };

export type JiraClient = {
  get<T>(path: string, query?: Record<string, string>): Promise<JiraResponse<T>>;
  post<T>(path: string, body: unknown): Promise<JiraResponse<T>>;
};

export const ATLASSIAN_API = 'https://api.atlassian.com';

export const JIRA_TIMEOUT_MS = 10_000;

export function jiraApiBase(cloudId: string): string {
  return `${ATLASSIAN_API}/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3`;
}

function retryAfter(res: Response): number | null {
  const header = res.headers.get('retry-after');
  if (header === null) return null;
  const n = Number(header);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : null;
}

async function errorMessages(res: Response): Promise<string[]> {
  const raw: unknown = await res.json().catch(() => null);
  const list = (raw as { errorMessages?: unknown } | null)?.errorMessages;
  return Array.isArray(list) ? list.filter((m): m is string => typeof m === 'string') : [];
}

export function createJiraClient(input: {
  accessToken: string;
  baseUrl: string;
  fetch?: JiraFetch;
  timeoutMs?: number;
  onNearLimit?: () => void;
}): JiraClient {
  const fetchImpl = input.fetch ?? fetch;
  const timeoutMs = input.timeoutMs ?? JIRA_TIMEOUT_MS;

  async function send<T>(
    url: string,
    method: 'GET' | 'POST',
    body?: unknown,
  ): Promise<JiraResponse<T>> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${input.accessToken}`,
      accept: 'application/json',
    };
    if (method === 'POST') headers['content-type'] = 'application/json';
    const res = await fetchImpl(url, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.headers.get('x-ratelimit-nearlimit') === 'true') input.onNearLimit?.();
    if (res.status === 401) throw new JiraAuthError();
    if (res.status === 429) {
      throw new JiraRateLimitError(retryAfter(res), res.headers.get('ratelimit-reason'));
    }
    if (res.status === 400) throw new JiraQueryError(await errorMessages(res));
    if (res.status === 404) throw new JiraNotFoundError();
    if (!res.ok) throw new JiraHttpError(res.status);
    if (res.status === 204) return { status: 204, headers: res.headers, data: null };
    const data = (await res.json().catch(() => undefined)) as T | undefined;
    if (data === undefined) throw new Error('jira invalid response');
    return { status: res.status, headers: res.headers, data };
  }

  return {
    get<T>(path: string, query?: Record<string, string>) {
      const url = new URL(`${input.baseUrl}${path}`);
      for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
      return send<T>(url.toString(), 'GET');
    },
    post<T>(path: string, body: unknown) {
      return send<T>(`${input.baseUrl}${path}`, 'POST', body);
    },
  };
}
