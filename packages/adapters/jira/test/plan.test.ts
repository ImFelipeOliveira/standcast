import { describe, expect, test } from 'bun:test';
import { type CardTarget, cardKey } from '@standcast/core';
import { createJiraClient, lookupPlannedIssues } from '../src';
import bulk from './fixtures/bulkfetch.json';
import { fakeFetch } from './helpers';

const base = 'https://api.atlassian.com/ex/jira/cloud-1/rest/api/3';
const since = new Date('2026-12-08T12:00:00.000Z');
const host = 'acme.atlassian.net';

function target(identifier: string, site = host): CardTarget {
  return {
    key: cardKey(site, identifier),
    identifier,
    url: `https://${site}/browse/${identifier}`,
  };
}

async function run(targets: CardTarget[]) {
  const f = fakeFetch({ body: JSON.stringify(bulk) });
  const client = createJiraClient({ accessToken: 't', baseUrl: base, fetch: f.fetch });
  const result = await lookupPlannedIssues(client, {
    host,
    accountId: 'acc-alice',
    since,
    targets,
  });
  return { f, result };
}

describe('lookupPlannedIssues', () => {
  test('planned issues are read in one bulk call', async () => {
    const { f } = await run([target('ENG-70'), target('ENG-71')]);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]?.method).toBe('POST');
    expect(f.calls[0]?.url.pathname).toBe('/ex/jira/cloud-1/rest/api/3/issue/bulkfetch');
    expect(JSON.parse(f.calls[0]?.body ?? '')).toEqual({
      issueIdsOrKeys: ['ENG-70', 'ENG-71'],
      fields: ['status', 'statuscategorychangedate', 'comment', 'assignee'],
    });
  });

  test('a missing or unassigned issue is not ok', async () => {
    const { result } = await run([target('ENG-71'), target('ENG-99')]);
    expect(result.get(target('ENG-71').key)).toEqual({ ok: false });
    expect(result.get(target('ENG-99').key)).toEqual({ ok: false });
  });

  test("a status change and the person's own comment are evidence", async () => {
    const { result } = await run([target('ENG-70')]);
    expect(result.get(target('ENG-70').key)).toEqual({
      ok: true,
      evidence: [
        {
          kind: 'state_changed',
          url: 'https://acme.atlassian.net/browse/ENG-70',
          at: '2026-12-09T09:00:00.000Z',
        },
        {
          kind: 'comment',
          url: 'https://acme.atlassian.net/browse/ENG-70?focusedCommentId=20003',
          at: '2026-12-09T14:00:00.000Z',
        },
      ],
    });
  });

  test("other people's comments are not evidence", async () => {
    const { result } = await run([target('ENG-72')]);
    expect(result.get(target('ENG-72').key)).toEqual({ ok: true, evidence: [] });
  });

  test('comments that may be cut off without evidence are not ok', async () => {
    const { result } = await run([target('ENG-73')]);
    expect(result.get(target('ENG-73').key)).toEqual({ ok: false });
  });

  test('targets on another site are not read', async () => {
    const { f, result } = await run([target('ENG-70', 'other.atlassian.net')]);
    expect(f.calls).toHaveLength(0);
    expect(result.size).toBe(0);
  });
});
