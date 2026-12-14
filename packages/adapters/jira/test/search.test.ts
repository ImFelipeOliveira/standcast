import { describe, expect, test } from 'bun:test';
import { createJiraClient, listAssignedOpen, listIssueActivity, listStaleInProgress } from '../src';
import activity from './fixtures/search-activity.json';
import assigned from './fixtures/search-assigned.json';
import stale from './fixtures/search-stale.json';
import { fakeFetch } from './helpers';

const base = 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3';
const scope = { host: 'acme.atlassian.net', projectKey: 'ENG', accountId: 'acc-alice' };
const priorities = [
  { id: '1', name: 'Highest' },
  { id: '2', name: 'High' },
  { id: '3', name: 'Medium' },
  { id: '4', name: 'Low' },
  { id: '5', name: 'Lowest' },
];

function clientOf(body: unknown) {
  const f = fakeFetch({ body: JSON.stringify(body) });
  return { f, client: createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch }) };
}

describe('jira searches', () => {
  test("activity asks for the team's project, the person and the window in minutes", async () => {
    const { f, client } = clientOf(activity);
    await listIssueActivity(client, {
      ...scope,
      since: new Date('2026-12-08T12:00:00.000Z'),
      now: new Date('2026-12-10T12:00:00.000Z'),
    });
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0];
    expect(call?.method).toBe('GET');
    expect(call?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/search/jql');
    expect(Object.fromEntries(call?.url.searchParams ?? [])).toEqual({
      jql: 'project = "ENG" AND assignee = "acc-alice" AND updated >= "-2880m" ORDER BY updated DESC',
      fields: 'summary,status,statuscategorychangedate',
      maxResults: '50',
    });
  });

  test('issues done or started in the window become card activity', async () => {
    const { client } = clientOf(activity);
    const items = await listIssueActivity(client, {
      ...scope,
      since: new Date('2026-12-08T12:00:00.000Z'),
      now: new Date('2026-12-10T12:00:00.000Z'),
    });
    expect(items).toEqual([
      {
        kind: 'card_done',
        title: 'Ship the export button',
        url: 'https://acme.atlassian.net/browse/ENG-42',
        repo: 'ENG',
        at: new Date('2026-12-09T15:30:00.000Z'),
      },
      {
        kind: 'card_started',
        title: 'Fix the login redirect',
        url: 'https://acme.atlassian.net/browse/ENG-43',
        repo: 'ENG',
        at: new Date('2026-12-09T09:00:00.000Z'),
      },
    ]);
  });

  test('stale cards are in-progress issues and report truncation', async () => {
    const { f, client } = clientOf(stale);
    const result = await listStaleInProgress(client, scope);
    expect(Object.fromEntries(f.calls[0]?.url.searchParams ?? [])).toEqual({
      jql: 'project = "ENG" AND assignee = "acc-alice" AND statusCategory = "In Progress" ORDER BY updated DESC',
      fields: 'summary,statuscategorychangedate',
      maxResults: '50',
    });
    expect(result.truncated).toBe(true);
    expect(result.cards).toEqual([
      {
        id: '10010',
        identifier: 'ENG-50',
        url: 'https://acme.atlassian.net/browse/ENG-50',
        title: 'Migrate the billing job',
        startedAt: new Date('2026-11-20T10:00:00.000Z'),
      },
    ]);
  });

  test('assigned open asks for in-progress issues or the two highest priorities', async () => {
    const { f, client } = clientOf(assigned);
    await listAssignedOpen(client, { ...scope, priorities });
    expect(Object.fromEntries(f.calls[0]?.url.searchParams ?? [])).toEqual({
      jql: 'project = "ENG" AND assignee = "acc-alice" AND (statusCategory = "In Progress" OR (statusCategory = "To Do" AND priority in (1, 2))) ORDER BY updated DESC',
      fields: 'summary,status,priority,updated',
      maxResults: '50',
    });
  });

  test('priorities map to urgent, high, medium and low by position', async () => {
    const { client } = clientOf(assigned);
    const pending = await listAssignedOpen(client, { ...scope, priorities });
    expect(pending.truncated).toBe(false);
    expect(pending.items.map((i) => [i.title, i.priority, i.state])).toEqual([
      ['Rotate the signing keys', 'urgent', 'In Progress'],
      ['Tidy the changelog', 'high', 'To Do'],
      ['Review the retry policy', 'medium', 'In Progress'],
      ['Rename the old flag', 'low', 'In Progress'],
      ['Unknown priority issue', 'none', 'In Progress'],
      ['No priority issue', 'none', 'In Progress'],
    ]);
    expect(pending.items[0]).toEqual({
      kind: 'card',
      ref: {
        kind: 'card',
        url: 'https://acme.atlassian.net/browse/ENG-60',
        title: 'Rotate the signing keys',
      },
      title: 'Rotate the signing keys',
      since: '2026-12-09T10:00:00.000+0000',
      priority: 'urgent',
      state: 'In Progress',
    });
  });

  test('without priorities only in-progress issues are asked', async () => {
    const { f, client } = clientOf(assigned);
    await listAssignedOpen(client, { ...scope, priorities: [] });
    expect(f.calls[0]?.url.searchParams.get('jql')).toBe(
      'project = "ENG" AND assignee = "acc-alice" AND statusCategory = "In Progress" ORDER BY updated DESC',
    );
  });
});
