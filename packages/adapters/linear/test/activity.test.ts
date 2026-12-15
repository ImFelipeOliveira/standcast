import { expect, test } from 'bun:test';
import { createLinearClient, listCardActivity, listStaleInProgress, STALE_PAGE_SIZE } from '../src';
import { fakeFetch, fixture } from './helpers';

const since = new Date('2026-10-29T00:00:00.000Z');

test('classifies done, started and drops the rest', async () => {
  const f = fakeFetch({ body: fixture('activity.json') });
  const items = await listCardActivity(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
    since,
  });
  expect(items).toEqual([
    {
      kind: 'card_done',
      title: 'Done one',
      url: 'https://linear.app/acme/issue/ENG-1',
      repo: 'ENG',
      at: new Date('2026-10-30T09:00:00.000Z'),
    },
    {
      kind: 'card_started',
      title: 'Started one',
      url: 'https://linear.app/acme/issue/ENG-2',
      repo: 'ENG',
      at: new Date('2026-10-29T10:00:00.000Z'),
    },
  ]);
});

test('activity inputs go through variables with first 50', async () => {
  const f = fakeFetch({ body: fixture('activity.json') });
  await listCardActivity(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
    since,
  });
  const sent = JSON.parse(f.calls[0]?.body ?? '');
  expect(sent.variables).toEqual({
    userId: 'u1',
    teamKey: 'ENG',
    since: '2026-10-29T00:00:00.000Z',
  });
  expect(sent.query).toContain('first: 50');
  expect(sent.query).toContain('orderBy: updatedAt');
  expect(sent.query).not.toContain('u1');
  expect(sent.query).not.toContain('ENG');
});

test('stale list drops issues without startedAt and malformed nodes', async () => {
  const f = fakeFetch({ body: fixture('stale.json') });
  const stale = await listStaleInProgress(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
  });
  expect(stale).toEqual({
    cards: [
      {
        id: 'a',
        identifier: 'ENG-1',
        url: 'https://linear.app/acme/issue/ENG-1',
        title: 'Slow',
        startedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    ],
    truncated: false,
  });
  const sent = JSON.parse(f.calls[0]?.body ?? '');
  expect(sent.variables).toEqual({ userId: 'u1', teamKey: 'ENG' });
  expect(sent.query).toContain('"started"');
  expect(sent.query).toContain('first: 50');
});

test('every request goes to api.linear.app only', async () => {
  const f = fakeFetch({ body: fixture('activity.json') });
  const client = createLinearClient('t', f.fetch);
  await listCardActivity(client, { userId: 'u', teamKey: 'ENG', since });
  await listStaleInProgress(client, { userId: 'u', teamKey: 'ENG' });
  expect(f.calls.length).toBe(2);
  for (const c of f.calls) expect(c.url.host).toBe('api.linear.app');
});

test('a full stale page is flagged as truncated, even with dropped nodes', async () => {
  expect(STALE_PAGE_SIZE).toBe(50);
  const nodes = Array.from({ length: STALE_PAGE_SIZE }, (_, i) => ({
    id: `c${i}`,
    identifier: `ENG-${i}`,
    url: `https://linear.app/acme/issue/ENG-${i}`,
    title: 'Card',
    startedAt: i === 0 ? null : '2026-10-01T10:00:00.000Z',
  }));
  const f = fakeFetch({ body: JSON.stringify({ data: { issues: { nodes } } }) });
  const stale = await listStaleInProgress(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
  });
  expect(stale.truncated).toBe(true);
  expect(stale.cards).toHaveLength(STALE_PAGE_SIZE - 1);
});

function issue(overrides: Record<string, unknown>) {
  return {
    id: 'x',
    identifier: 'ENG-9',
    url: 'https://linear.app/acme/issue/ENG-9',
    title: 'Moved one',
    startedAt: '2026-10-20T10:00:00.000Z',
    completedAt: null,
    history: { nodes: [] },
    ...overrides,
  };
}

function change(createdAt: string, from: [string, string] | null, to: string | null) {
  return {
    createdAt,
    fromState: from ? { name: from[0], type: from[1] } : null,
    toState: to ? { name: to } : null,
  };
}

async function activityOf(nodes: unknown[]) {
  const f = fakeFetch({ body: JSON.stringify({ data: { issues: { nodes } } }) });
  const items = await listCardActivity(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
    since,
  });
  return { items, sent: JSON.parse(f.calls[0]?.body ?? '') };
}

const edits = (count: number, at: string) =>
  Array.from({ length: count }, () => change(at, null, null));

const page = (nodes: unknown[], after: string | null) => ({
  nodes,
  pageInfo: { hasNextPage: after !== null, endCursor: after },
});

async function pagedActivityOf(nodes: unknown[], older: (after: string) => unknown) {
  const f = fakeFetch((call) => {
    const after = JSON.parse(call.body).variables.after;
    const data = after ? { issue: { history: older(after) } } : { issues: { nodes } };
    return { body: JSON.stringify({ data }) };
  });
  const items = await listCardActivity(createLinearClient('t', f.fetch), {
    userId: 'u1',
    teamKey: 'ENG',
    since,
  });
  return { items, sent: f.calls.map((c) => JSON.parse(c.body)) };
}

test('a move behind a full page of other changes is read from the next history page', async () => {
  const { items, sent } = await pagedActivityOf(
    [issue({ history: page(edits(50, '2026-10-30T18:00:00.000Z'), 'p1') })],
    () =>
      page(
        [
          change('2026-10-30T16:00:00.000Z', null, null),
          change('2026-10-30T15:00:00.000Z', ['In Progress', 'started'], 'In Review'),
        ],
        'p2',
      ),
  );
  expect(items).toEqual([
    {
      kind: 'card_moved',
      title: 'Moved one',
      url: 'https://linear.app/acme/issue/ENG-9',
      repo: 'ENG',
      at: new Date('2026-10-30T15:00:00.000Z'),
      state: 'In Review',
      previousState: 'In Progress',
    },
  ]);
  expect(sent).toHaveLength(2);
  expect(sent[1].variables).toEqual({ id: 'x', after: 'p1' });
  expect(sent[1].query).toContain('history(first: 50, after: $after)');
});

test('older history pages stop at three for all cards together', async () => {
  const noisy = (url: string) =>
    issue({ url, history: page(edits(50, '2026-10-30T18:00:00.000Z'), 'p') });
  const { items, sent } = await pagedActivityOf(
    [noisy('https://linear.app/acme/issue/ENG-9'), noisy('https://linear.app/acme/issue/ENG-10')],
    () => page(edits(50, '2026-10-30T17:00:00.000Z'), 'p'),
  );
  expect(items).toEqual([]);
  expect(sent).toHaveLength(4);
});

test('a move on the third and last older history page is kept', async () => {
  const older: Record<string, unknown> = {
    p1: page(edits(50, '2026-10-30T17:00:00.000Z'), 'p2'),
    p2: page(edits(50, '2026-10-30T16:00:00.000Z'), 'p3'),
    p3: page([change('2026-10-30T15:00:00.000Z', ['In Progress', 'started'], 'In Review')], 'p4'),
  };
  const { items, sent } = await pagedActivityOf(
    [issue({ history: page(edits(50, '2026-10-30T18:00:00.000Z'), 'p1') })],
    (after) => older[after],
  );
  expect(items).toEqual([
    {
      kind: 'card_moved',
      title: 'Moved one',
      url: 'https://linear.app/acme/issue/ENG-9',
      repo: 'ENG',
      at: new Date('2026-10-30T15:00:00.000Z'),
      state: 'In Review',
      previousState: 'In Progress',
    },
  ]);
  expect(sent.map((s) => s.variables.after)).toEqual([undefined, 'p1', 'p2', 'p3']);
});

test('no older history page when the first one reaches before the window or the card is done', async () => {
  const { items, sent } = await pagedActivityOf(
    [
      issue({
        history: page(
          [
            ...edits(49, '2026-10-30T18:00:00.000Z'),
            change('2026-10-28T10:00:00.000Z', null, null),
          ],
          'p',
        ),
      }),
      issue({
        url: 'https://linear.app/acme/issue/ENG-10',
        completedAt: '2026-10-30T09:00:00.000Z',
        history: page(edits(50, '2026-10-30T18:00:00.000Z'), 'p'),
      }),
    ],
    () => page([change('2026-10-29T15:00:00.000Z', ['In Progress', 'started'], 'In Review')], null),
  );
  expect(items.map((i) => i.kind)).toEqual(['card_done']);
  expect(sent).toHaveLength(1);
});

test('a card that changed state in the window is card_moved with the latest change', async () => {
  const { items, sent } = await activityOf([
    issue({
      history: {
        nodes: [
          change('2026-10-30T15:00:00.000Z', ['In Progress', 'started'], 'In Review'),
          change('2026-10-28T15:00:00.000Z', ['Todo', 'unstarted'], 'In Progress'),
          change('2026-10-29T08:00:00.000Z', null, null),
        ],
      },
    }),
  ]);
  expect(items).toEqual([
    {
      kind: 'card_moved',
      title: 'Moved one',
      url: 'https://linear.app/acme/issue/ENG-9',
      repo: 'ENG',
      at: new Date('2026-10-30T15:00:00.000Z'),
      state: 'In Review',
      previousState: 'In Progress',
    },
  ]);
  expect(sent.query).toContain('history(first: 50)');
});

test('starting a card in the window stays card_started', async () => {
  const { items } = await activityOf([
    issue({
      startedAt: '2026-10-29T10:00:00.000Z',
      history: {
        nodes: [change('2026-10-29T10:00:00.000Z', ['Todo', 'unstarted'], 'In Progress')],
      },
    }),
  ]);
  expect(items.map((i) => i.kind)).toEqual(['card_started']);
});

test('a started card moved again in the window is card_moved', async () => {
  const { items } = await activityOf([
    issue({
      startedAt: '2026-10-29T10:00:00.000Z',
      history: {
        nodes: [
          change('2026-10-29T10:00:00.000Z', ['Todo', 'unstarted'], 'In Progress'),
          change('2026-10-29T17:00:00.000Z', ['In Progress', 'started'], 'In Review'),
        ],
      },
    }),
  ]);
  expect(items).toMatchObject([{ kind: 'card_moved', state: 'In Review' }]);
});

test('a completed card stays card_done and a change before the window is ignored', async () => {
  const { items } = await activityOf([
    issue({
      completedAt: '2026-10-30T09:00:00.000Z',
      history: { nodes: [change('2026-10-30T09:00:00.000Z', ['In Review', 'started'], 'Done')] },
    }),
    issue({
      url: 'https://linear.app/acme/issue/ENG-10',
      history: {
        nodes: [change('2026-10-28T23:59:59.000Z', ['In Progress', 'started'], 'In Review')],
      },
    }),
  ]);
  expect(items.map((i) => i.kind)).toEqual(['card_done']);
});

test('a change exactly at the window start is card_moved', async () => {
  const { items } = await activityOf([
    issue({
      history: {
        nodes: [change('2026-10-29T00:00:00.000Z', ['In Progress', 'started'], 'In Review')],
      },
    }),
  ]);
  expect(items).toEqual([
    {
      kind: 'card_moved',
      title: 'Moved one',
      url: 'https://linear.app/acme/issue/ENG-9',
      repo: 'ENG',
      at: since,
      state: 'In Review',
      previousState: 'In Progress',
    },
  ]);
});

test('a card moved out of the backlog has no previous state when Linear sends none', async () => {
  const { items } = await activityOf([
    issue({
      startedAt: null,
      history: { nodes: [change('2026-10-29T12:00:00.000Z', null, 'Todo')] },
    }),
  ]);
  expect(items).toEqual([
    {
      kind: 'card_moved',
      title: 'Moved one',
      url: 'https://linear.app/acme/issue/ENG-9',
      repo: 'ENG',
      at: new Date('2026-10-29T12:00:00.000Z'),
      state: 'Todo',
    },
  ]);
});
