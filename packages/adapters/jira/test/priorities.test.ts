import { describe, expect, test } from 'bun:test';
import { createJiraClient, listPriorities } from '../src';
import priorities from './fixtures/priorities.json';
import { fakeFetch } from './helpers';

const base = 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3';

describe('listPriorities', () => {
  test("priorities keep Jira's order", async () => {
    const f = fakeFetch({ body: JSON.stringify(priorities) });
    const result = await listPriorities(
      createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch }),
    );
    expect(f.calls[0]?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/priority');
    expect(result).toEqual([
      { id: '1', name: 'Highest' },
      { id: '2', name: 'High' },
      { id: '3', name: 'Medium' },
      { id: '4', name: 'Low' },
      { id: '5', name: 'Lowest' },
    ]);
  });

  test('a priority list that no longer exists gives no priorities', async () => {
    const f = fakeFetch({ status: 404 });
    const result = await listPriorities(
      createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch }),
    );
    expect(result).toEqual([]);
  });
});
