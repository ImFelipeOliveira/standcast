import type { ActivityItem, CardSnapshot } from '@standcast/core';
import { z } from 'zod';
import type { LinearClient } from './client';

const HISTORY_PAGE_SIZE = 50;
const MAX_OLDER_HISTORY_PAGES = 3;

const HISTORY_FIELDS = `nodes { createdAt fromState { name type } toState { name } }
        pageInfo { hasNextPage endCursor }`;

const ACTIVITY_QUERY = `query CardActivity($userId: ID!, $teamKey: String!, $since: DateTimeOrDuration!) {
  issues(
    filter: {
      assignee: { id: { eq: $userId } }
      team: { key: { eq: $teamKey } }
      updatedAt: { gte: $since }
    }
    first: 50
    orderBy: updatedAt
  ) {
    nodes {
      id identifier url title startedAt completedAt
      history(first: ${HISTORY_PAGE_SIZE}) {
        ${HISTORY_FIELDS}
      }
    }
  }
}`;

const HISTORY_QUERY = `query CardHistory($id: String!, $after: String!) {
  issue(id: $id) {
    history(first: ${HISTORY_PAGE_SIZE}, after: $after) {
      ${HISTORY_FIELDS}
    }
  }
}`;

export const STALE_PAGE_SIZE = 50;

export type StaleCards = { cards: CardSnapshot[]; truncated: boolean };

const STALE_QUERY = `query StaleInProgress($userId: ID!, $teamKey: String!) {
  issues(
    filter: {
      assignee: { id: { eq: $userId } }
      team: { key: { eq: $teamKey } }
      state: { type: { eq: "started" } }
    }
    first: ${STALE_PAGE_SIZE}
  ) {
    nodes { id identifier url title startedAt }
  }
}`;

const dateField = z
  .string()
  .nullish()
  .transform((v) => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  });

const stateField = z.object({ name: z.string(), type: z.string().nullish() }).nullish();

const historyPage = z.object({
  nodes: z.array(z.object({ createdAt: dateField, fromState: stateField, toState: stateField })),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullish() }).nullish(),
});

type HistoryPage = z.infer<typeof historyPage> | null | undefined;

const activityNode = z.object({
  id: z.string().min(1),
  url: z.string().min(1),
  title: z.string(),
  startedAt: dateField,
  completedAt: dateField,
  history: historyPage.nullish(),
});

type ActivityNode = z.infer<typeof activityNode>;

type StateMove = { at: Date; from: { name: string; type?: string | null } | null; to: string };

function latestMove(page: HistoryPage, since: Date): StateMove | null {
  let latest: StateMove | null = null;
  for (const change of page?.nodes ?? []) {
    if (!change.toState || !change.createdAt || change.createdAt < since) continue;
    if (latest && change.createdAt <= latest.at) continue;
    latest = { at: change.createdAt, from: change.fromState ?? null, to: change.toState.name };
  }
  return latest;
}

function olderCursor(page: HistoryPage, since: Date): string | null {
  if (!page?.pageInfo?.hasNextPage) return null;
  if (page.nodes.some((change) => change.createdAt && change.createdAt < since)) return null;
  return page.pageInfo.endCursor ?? null;
}

async function latestMoveOf(
  client: LinearClient,
  node: ActivityNode,
  since: Date,
  budget: { pages: number },
): Promise<StateMove | null> {
  let page: HistoryPage = node.history;
  let move = latestMove(page, since);
  let after = olderCursor(page, since);
  while (!move && after && budget.pages > 0) {
    budget.pages -= 1;
    const data = await client.query<{ issue?: { history?: unknown } } | null>(HISTORY_QUERY, {
      id: node.id,
      after,
    });
    const parsed = historyPage.safeParse(data?.issue?.history);
    page = parsed.success ? parsed.data : null;
    move = latestMove(page, since);
    after = olderCursor(page, since);
  }
  return move;
}

function movedItem(move: StateMove, base: Omit<ActivityItem, 'kind' | 'at'>): ActivityItem {
  const item: ActivityItem = { kind: 'card_moved', ...base, at: move.at, state: move.to };
  return move.from ? { ...item, previousState: move.from.name } : item;
}

const staleNode = z.object({
  id: z.string().min(1),
  identifier: z.string().min(1),
  url: z.string().min(1),
  title: z.string(),
  startedAt: dateField,
});

export function nodesOf(data: unknown): unknown[] {
  const nodes = (data as { issues?: { nodes?: unknown } } | null)?.issues?.nodes;
  return Array.isArray(nodes) ? nodes : [];
}

export async function listCardActivity(
  client: LinearClient,
  input: { userId: string; teamKey: string; since: Date },
): Promise<ActivityItem[]> {
  const data = await client.query<unknown>(ACTIVITY_QUERY, {
    userId: input.userId,
    teamKey: input.teamKey,
    since: input.since.toISOString(),
  });
  const items: ActivityItem[] = [];
  const budget = { pages: MAX_OLDER_HISTORY_PAGES };
  for (const raw of nodesOf(data)) {
    const parsed = activityNode.safeParse(raw);
    if (!parsed.success) continue;
    const { url, title, startedAt, completedAt } = parsed.data;
    const base = { title, url, repo: input.teamKey };
    if (completedAt && completedAt >= input.since) {
      items.push({ kind: 'card_done', ...base, at: completedAt });
      continue;
    }
    const move = await latestMoveOf(client, parsed.data, input.since, budget);
    if (move && move.from?.type === 'started') {
      items.push(movedItem(move, base));
    } else if (startedAt && startedAt >= input.since) {
      items.push({ kind: 'card_started', ...base, at: startedAt });
    } else if (move) {
      items.push(movedItem(move, base));
    }
  }
  return items;
}

export async function listStaleInProgress(
  client: LinearClient,
  input: { userId: string; teamKey: string },
): Promise<StaleCards> {
  const data = await client.query<unknown>(STALE_QUERY, {
    userId: input.userId,
    teamKey: input.teamKey,
  });
  const nodes = nodesOf(data);
  const cards: CardSnapshot[] = [];
  for (const raw of nodes) {
    const parsed = staleNode.safeParse(raw);
    if (!parsed.success || !parsed.data.startedAt) continue;
    const { id, identifier, url, title, startedAt } = parsed.data;
    cards.push({ id, identifier, url, title, startedAt });
  }
  return { cards, truncated: nodes.length >= STALE_PAGE_SIZE };
}
