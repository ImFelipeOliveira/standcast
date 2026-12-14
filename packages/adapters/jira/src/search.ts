import {
  type ActivityItem,
  type CardSnapshot,
  clampTitle,
  jiraIssueUrl,
  type Pending,
  type PendingItem,
} from '@standcast/core';
import { z } from 'zod';
import type { JiraClient } from './client';

export const JIRA_PAGE_SIZE = 50;

export type JiraScope = { host: string; projectKey: string; accountId: string };
export type JiraPriority = { id: string; name: string };

const issueFields = z.object({
  summary: z.string().default(''),
  status: z
    .object({
      name: z.string().optional(),
      statusCategory: z.object({ key: z.string() }).optional(),
    })
    .nullish(),
  statuscategorychangedate: z.string().nullish(),
  priority: z.object({ id: z.string() }).nullish(),
  updated: z.string().nullish(),
});

const issue = z.object({ id: z.string(), key: z.string(), fields: issueFields });

type Issue = z.infer<typeof issue>;

async function search(
  client: JiraClient,
  jql: string,
  fields: string,
): Promise<{ issues: Issue[]; truncated: boolean }> {
  const res = await client.get<{ issues?: unknown; nextPageToken?: unknown }>('/search/jql', {
    jql,
    fields,
    maxResults: String(JIRA_PAGE_SIZE),
  });
  const raw = Array.isArray(res.data?.issues) ? res.data.issues : [];
  const issues = raw.flatMap((r) => {
    const parsed = issue.safeParse(r);
    return parsed.success ? [parsed.data] : [];
  });
  return { issues, truncated: Boolean(res.data?.nextPageToken) };
}

function dateOf(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function scopeJql(scope: JiraScope): string {
  return `project = "${scope.projectKey}" AND assignee = "${scope.accountId}"`;
}

export async function listIssueActivity(
  client: JiraClient,
  input: JiraScope & { since: Date; now: Date },
): Promise<ActivityItem[]> {
  const minutes = Math.max(1, Math.ceil((input.now.getTime() - input.since.getTime()) / 60_000));
  const { issues } = await search(
    client,
    `${scopeJql(input)} AND updated >= "-${minutes}m" ORDER BY updated DESC`,
    'summary,status,statuscategorychangedate',
  );
  const items: ActivityItem[] = [];
  for (const { key, fields } of issues) {
    const at = dateOf(fields.statuscategorychangedate);
    if (!at || at < input.since) continue;
    const category = fields.status?.statusCategory?.key;
    const kind =
      category === 'done' ? 'card_done' : category === 'indeterminate' ? 'card_started' : null;
    if (!kind) continue;
    items.push({
      kind,
      title: fields.summary,
      url: jiraIssueUrl(input.host, key),
      repo: input.projectKey,
      at,
    });
  }
  return items;
}

export async function listStaleInProgress(
  client: JiraClient,
  input: JiraScope,
): Promise<{ cards: CardSnapshot[]; truncated: boolean }> {
  const { issues, truncated } = await search(
    client,
    `${scopeJql(input)} AND statusCategory = "In Progress" ORDER BY updated DESC`,
    'summary,statuscategorychangedate',
  );
  const cards: CardSnapshot[] = [];
  for (const { id, key, fields } of issues) {
    const startedAt = dateOf(fields.statuscategorychangedate);
    if (!startedAt) continue;
    cards.push({
      id,
      identifier: key,
      url: jiraIssueUrl(input.host, key),
      title: fields.summary,
      startedAt,
    });
  }
  return { cards, truncated };
}

const LEVELS: NonNullable<PendingItem['priority']>[] = ['urgent', 'high', 'medium'];

function priorityOf(
  priorities: JiraPriority[],
  id: string | undefined,
): NonNullable<PendingItem['priority']> {
  const index = priorities.findIndex((p) => p.id === id);
  if (index < 0) return 'none';
  return LEVELS[index] ?? 'low';
}

export async function listAssignedOpen(
  client: JiraClient,
  input: JiraScope & { priorities: JiraPriority[] },
): Promise<Pending> {
  const top = input.priorities.slice(0, 2).map((p) => p.id);
  const open =
    top.length > 0
      ? `(statusCategory = "In Progress" OR (statusCategory = "To Do" AND priority in (${top.join(', ')})))`
      : 'statusCategory = "In Progress"';
  const { issues, truncated } = await search(
    client,
    `${scopeJql(input)} AND ${open} ORDER BY updated DESC`,
    'summary,status,priority,updated',
  );
  const items: PendingItem[] = issues.flatMap(({ key, fields }) => {
    if (!fields.updated) return [];
    const title = clampTitle(fields.summary);
    const item: PendingItem = {
      kind: 'card',
      ref: { kind: 'card', url: jiraIssueUrl(input.host, key), title },
      title,
      since: fields.updated,
      priority: priorityOf(input.priorities, fields.priority?.id),
    };
    return [fields.status?.name ? { ...item, state: fields.status.name } : item];
  });
  return { items, truncated };
}
