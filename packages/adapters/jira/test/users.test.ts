import { describe, expect, test } from 'bun:test';
import { createJiraClient, findUserByEmail } from '../src';
import { fakeFetch } from './helpers';

const base = 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3';

function run(users: unknown[]) {
  const f = fakeFetch({ body: JSON.stringify(users) });
  const client = createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch });
  return { f, client };
}

describe('findUserByEmail', () => {
  test('a visible matching email gives the account id', async () => {
    const { f, client } = run([
      { accountId: 'acc-1', accountType: 'atlassian', emailAddress: 'Alice@Acme.com' },
    ]);
    expect(await findUserByEmail(client, 'alice@acme.com')).toBe('acc-1');
    expect(f.calls[0]?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/user/search');
    expect(f.calls[0]?.url.searchParams.get('query')).toBe('alice@acme.com');
    expect(f.calls[0]?.url.searchParams.get('maxResults')).toBe('10');
  });

  test('a hidden email gives nothing', async () => {
    const { client } = run([{ accountId: 'acc-1', accountType: 'atlassian' }]);
    expect(await findUserByEmail(client, 'alice@acme.com')).toBeNull();
  });

  test('apps and other accounts are ignored', async () => {
    const { client } = run([
      { accountId: 'acc-1', accountType: 'app', emailAddress: 'alice@acme.com' },
      { accountId: 'acc-2', accountType: 'customer', emailAddress: 'alice@acme.com' },
    ]);
    expect(await findUserByEmail(client, 'alice@acme.com')).toBeNull();
  });
});
