import { expect, test } from 'bun:test';
import {
  createJiraClient,
  JiraAuthError,
  JiraNotFoundError,
  JiraQueryError,
  JiraRateLimitError,
  jiraApiBase,
} from '../src';
import { fakeFetch, hangingFetch } from './helpers';

const baseUrl = jiraApiBase('cloud-1');

test('requests carry the bearer token and return parsed JSON', async () => {
  const f = fakeFetch({ body: JSON.stringify({ key: 'ENG-1' }) });
  const client = createJiraClient({ accessToken: 'tok', baseUrl, fetch: f.fetch });
  const res = await client.get<{ key: string }>('/issue/ENG-1', { fields: 'summary' });
  expect(res.data).toEqual({ key: 'ENG-1' });
  expect(f.calls[0]?.url.toString()).toBe(
    'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3/issue/ENG-1?fields=summary',
  );
  expect(f.calls[0]?.headers.get('authorization')).toBe('Bearer tok');
  expect(f.calls[0]?.headers.get('accept')).toBe('application/json');
  await client.post('/search/jql', { jql: 'project = ENG' });
  expect(f.calls[1]?.method).toBe('POST');
  expect(f.calls[1]?.headers.get('content-type')).toBe('application/json');
  expect(JSON.parse(f.calls[1]?.body ?? '')).toEqual({ jql: 'project = ENG' });
});

test('401 is an auth error', async () => {
  const f = fakeFetch({ status: 401 });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  await expect(client.get('/myself')).rejects.toBeInstanceOf(JiraAuthError);
});

test('429 carries the wait and the reason', async () => {
  const f = fakeFetch({
    status: 429,
    headers: { 'retry-after': '30', 'ratelimit-reason': 'jira-quota-global-based' },
  });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  const err = await client.get('/myself').catch((e) => e);
  expect(err).toBeInstanceOf(JiraRateLimitError);
  expect(err.retryAfterSeconds).toBe(30);
  expect(err.reason).toBe('jira-quota-global-based');
});

test("400 answers carry Jira's messages", async () => {
  const f = fakeFetch({ status: 400, body: JSON.stringify({ errorMessages: ['bad jql'] }) });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  const err = await client.post('/search/jql', {}).catch((e) => e);
  expect(err).toBeInstanceOf(JiraQueryError);
  expect(err.messages).toEqual(['bad jql']);
});

test('400 messages stay out of the error message', async () => {
  const jiraMessage = "The value '712020:aaaa-1111-alice' does not exist for the field 'assignee'.";
  const f = fakeFetch({ status: 400, body: JSON.stringify({ errorMessages: [jiraMessage] }) });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  const err = await client.post('/search/jql', {}).catch((e) => e);
  expect(err.messages).toEqual([jiraMessage]);
  expect(err.message).toBe('jira bad request');
  expect(err.message).not.toContain('712020:aaaa-1111-alice');
});

test('404 is a not found error', async () => {
  const f = fakeFetch({ status: 404 });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  await expect(client.get('/issue/ENG-9')).rejects.toBeInstanceOf(JiraNotFoundError);
});

test('204 has no data', async () => {
  const f = fakeFetch({ status: 204, body: '' });
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: f.fetch });
  const res = await client.get('/x');
  expect(res.status).toBe(204);
  expect(res.data).toBeNull();
});

test("Atlassian's near-limit header is reported", async () => {
  const f = fakeFetch({ headers: { 'x-ratelimit-nearlimit': 'true' } });
  let hits = 0;
  const client = createJiraClient({
    accessToken: 't',
    baseUrl,
    fetch: f.fetch,
    onNearLimit: () => {
      hits++;
    },
  });
  await client.get('/x');
  expect(hits).toBe(1);
});

test('requests time out', async () => {
  const h = hangingFetch();
  const client = createJiraClient({ accessToken: 't', baseUrl, fetch: h.fetch, timeoutMs: 10 });
  await expect(client.get('/x')).rejects.toBeDefined();
  expect(h.aborted).toBe(1);
});
