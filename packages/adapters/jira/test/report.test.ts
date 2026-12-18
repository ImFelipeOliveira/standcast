import { describe, expect, test } from 'bun:test';
import { ATLASSIAN_API, createJiraClient, REPORT_BATCH_MAX, reportAccounts } from '../src';
import { fakeFetch, type Reply } from './helpers';

function run(reply: Reply) {
  const f = fakeFetch(reply);
  const client = createJiraClient({ accessToken: 't', baseUrl: ATLASSIAN_API, fetch: f.fetch });
  return { f, client };
}

const at = new Date('2026-12-01T10:00:00.000Z');

describe('reportAccounts', () => {
  test('accounts are sent with their update time', async () => {
    const { f, client } = run({ status: 204 });
    await reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }]);
    expect(f.calls[0]?.method).toBe('POST');
    expect(f.calls[0]?.url.pathname).toBe('/app/report-accounts/');
    expect(JSON.parse(f.calls[0]?.body ?? '')).toEqual({
      accounts: [{ accountId: 'acc-1', updatedAt: '2026-12-01T10:00:00.000Z' }],
    });
  });

  test('more than 90 accounts are refused before any call', async () => {
    const { f, client } = run({ status: 204 });
    const accounts = Array.from({ length: REPORT_BATCH_MAX + 1 }, (_, i) => ({
      accountId: `acc-${i}`,
      updatedAt: at,
    }));
    await expect(reportAccounts(client, accounts)).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
  });

  test('closed and updated accounts and the cycle period are read', async () => {
    const { client } = run({
      body: JSON.stringify({
        accounts: [
          { accountId: 'acc-1', status: 'closed' },
          { accountId: 'acc-2', status: 'updated' },
        ],
      }),
      headers: { 'Cycle-Period': '7' },
    });
    expect(await reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }])).toEqual({
      closed: ['acc-1'],
      updated: ['acc-2'],
      cyclePeriodDays: 7,
    });
  });

  test('a cycle period outside 1 to 30 days is ignored', async () => {
    const { client } = run({
      body: JSON.stringify({ accounts: [] }),
      headers: { 'Cycle-Period': '604800' },
    });
    const out = await reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }]);
    expect(out.cyclePeriodDays).toBeNull();
  });

  test('no content means nothing changed', async () => {
    const { client } = run({ status: 204 });
    expect(await reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }])).toEqual({
      closed: [],
      updated: [],
      cyclePeriodDays: null,
    });
  });

  test('an unknown account status is skipped and the closed accounts are still read', async () => {
    const { client } = run({
      body: JSON.stringify({
        accounts: [
          { accountId: 'acc-1', status: 'closed' },
          { accountId: 'acc-2', status: 'updated' },
          { accountId: 'acc-3', status: 'archived' },
        ],
      }),
    });
    const out = await reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }]);
    expect(out.closed).toEqual(['acc-1']);
    expect(out.updated).toEqual(['acc-2']);
  });

  test('a report answer without an accounts list is an error', async () => {
    const { client } = run({ body: '{}' });
    await expect(reportAccounts(client, [{ accountId: 'acc-1', updatedAt: at }])).rejects.toThrow(
      'jira invalid response',
    );
  });
});
