import { describe, expect, test } from 'bun:test';
import { createJiraClient, getIssueOwners, getIssueText } from '../src';
import { fakeFetch } from './helpers';

const base = 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3';

function link(
  type: { name: string; inward: string; outward: string },
  side: 'in' | 'out',
  key: string,
) {
  return side === 'in' ? { type, inwardIssue: { key } } : { type, outwardIssue: { key } };
}

const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
const relates = { name: 'Relates', inward: 'relates to', outward: 'relates to' };

function setup(routes: { issue?: unknown; status?: number; bulk?: unknown }) {
  const f = fakeFetch((call) => {
    if (call.url.pathname.endsWith('/issue/bulkfetch'))
      return { body: JSON.stringify(routes.bulk ?? { issues: [] }) };
    return { status: routes.status ?? 200, body: JSON.stringify(routes.issue ?? {}) };
  });
  return { f, client: createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch }) };
}

describe('getIssueOwners', () => {
  test('owners are the assignee, the reporter and the assignees of blocking issues', async () => {
    const { f, client } = setup({
      issue: {
        key: 'ENG-1',
        fields: {
          assignee: { accountId: 'acc-alice' },
          reporter: { accountId: 'acc-chris' },
          issuelinks: [
            link(blocks, 'in', 'ENG-2'),
            link(blocks, 'out', 'ENG-3'),
            link(relates, 'in', 'ENG-4'),
          ],
        },
      },
      bulk: { issues: [{ key: 'ENG-2', fields: { assignee: { accountId: 'acc-bruno' } } }] },
    });
    const owners = await getIssueOwners(client, 'ENG-1');
    expect(owners).toEqual({
      key: 'ENG-1',
      assignee: 'acc-alice',
      reporter: 'acc-chris',
      blockers: [{ key: 'ENG-2', assignee: 'acc-bruno' }],
    });
    expect(f.calls[0]?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/issue/ENG-1');
    expect(f.calls[0]?.url.searchParams.get('fields')).toBe('assignee,reporter,issuelinks');
    expect(JSON.parse(f.calls[1]?.body ?? '')).toEqual({
      issueIdsOrKeys: ['ENG-2'],
      fields: ['assignee'],
    });
  });

  test('a renamed blocking link type is found by its inward text', async () => {
    const { client } = setup({
      issue: {
        key: 'ENG-1',
        fields: {
          assignee: null,
          reporter: null,
          issuelinks: [
            link({ name: 'Impedes', inward: 'is blocked by', outward: 'impedes' }, 'in', 'ENG-2'),
          ],
        },
      },
      bulk: { issues: [{ key: 'ENG-2', fields: { assignee: { accountId: 'acc-bruno' } } }] },
    });
    const owners = await getIssueOwners(client, 'ENG-1');
    expect(owners?.blockers).toEqual([{ key: 'ENG-2', assignee: 'acc-bruno' }]);
  });

  test('a blocker that cannot be read is skipped', async () => {
    const { client } = setup({
      issue: { key: 'ENG-1', fields: { issuelinks: [link(blocks, 'in', 'ENG-2')] } },
      bulk: { issues: [] },
    });
    const owners = await getIssueOwners(client, 'ENG-1');
    expect(owners).toEqual({
      key: 'ENG-1',
      assignee: null,
      reporter: null,
      blockers: [{ key: 'ENG-2', assignee: null }],
    });
  });

  test('a missing issue has no owners', async () => {
    const { client } = setup({ status: 404 });
    expect(await getIssueOwners(client, 'ENG-9')).toBeNull();
  });
});

describe('getIssueText', () => {
  test('an issue without a description field still returns its title and labels', async () => {
    const { client } = setup({
      issue: { key: 'ENG-1', fields: { summary: 'Fix login', labels: ['bug'] } },
    });
    expect(await getIssueText(client, 'acme.atlassian.net', 'ENG-1')).toEqual({
      identifier: 'ENG-1',
      url: 'https://acme.atlassian.net/browse/ENG-1',
      title: 'Fix login',
      description: '',
      labels: ['bug'],
    });
  });

  test('a moved issue reports the key of the issue Jira found', async () => {
    const { client } = setup({
      issue: { key: 'SEC-3', fields: { summary: 'Rotate keys', description: null, labels: [] } },
    });
    const out = await getIssueText(client, 'acme.atlassian.net', 'ENG-42');
    expect(out?.identifier).toBe('SEC-3');
    expect(out?.url).toBe('https://acme.atlassian.net/browse/SEC-3');
  });

  test('issue text turns the description into plain text', async () => {
    const text = (t: string) => ({ type: 'text', text: t });
    const { f, client } = setup({
      issue: {
        key: 'ENG-1',
        fields: {
          summary: 'Fix login',
          labels: ['bug'],
          description: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  text('Hi '),
                  { type: 'mention', attrs: { id: 'acc-bruno', text: '@bruno-dev' } },
                  text(' please look'),
                ],
              },
              {
                type: 'bulletList',
                content: [
                  { type: 'listItem', content: [{ type: 'paragraph', content: [text('first')] }] },
                  { type: 'listItem', content: [{ type: 'paragraph', content: [text('second')] }] },
                ],
              },
              { type: 'blockCard', attrs: { url: 'https://acme.atlassian.net/browse/ENG-2' } },
            ],
          },
        },
      },
    });
    const out = await getIssueText(client, 'acme.atlassian.net', 'ENG-1');
    expect(out).toEqual({
      identifier: 'ENG-1',
      url: 'https://acme.atlassian.net/browse/ENG-1',
      title: 'Fix login',
      description:
        'Hi @bruno-dev please look\nfirst\nsecond\nhttps://acme.atlassian.net/browse/ENG-2',
      labels: ['bug'],
    });
    expect(f.calls[0]?.url.searchParams.get('fields')).toBe('summary,description,labels');
  });

  test('a missing issue has no text', async () => {
    const { client } = setup({ status: 404 });
    expect(await getIssueText(client, 'acme.atlassian.net', 'ENG-9')).toBeNull();
  });
});
