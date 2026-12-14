import {
  type CardTarget,
  jiraIssueUrl,
  type PlanEvidence,
  type PlanLookupResult,
  parseCardUrl,
} from '@standcast/core';
import { z } from 'zod';
import type { JiraClient } from './client';

export const PLANNED_KEYS_MAX = 10;

const planned = z.object({
  key: z.string(),
  fields: z.object({
    assignee: z.object({ accountId: z.string() }).nullish(),
    statuscategorychangedate: z.string().nullish(),
    comment: z
      .object({
        total: z.number().default(0),
        comments: z
          .array(
            z.object({
              id: z.string(),
              author: z.object({ accountId: z.string() }).nullish(),
              created: z.string(),
            }),
          )
          .default([]),
      })
      .nullish(),
  }),
});

type Planned = z.infer<typeof planned>;

function inWindow(value: string | null | undefined, since: Date): Date | null {
  if (!value) return null;
  const at = new Date(value);
  return !Number.isNaN(at.getTime()) && at >= since ? at : null;
}

function resultOf(
  { key, fields }: Planned,
  host: string,
  accountId: string,
  since: Date,
): PlanLookupResult {
  if (fields.assignee?.accountId !== accountId) return { ok: false };
  const url = jiraIssueUrl(host, key);
  const evidence: PlanEvidence[] = [];
  const changed = inWindow(fields.statuscategorychangedate, since);
  if (changed) evidence.push({ kind: 'state_changed', url, at: changed.toISOString() });
  const comments = fields.comment?.comments ?? [];
  let latest: { id: string; at: Date } | null = null;
  for (const c of comments) {
    const at = c.author?.accountId === accountId ? inWindow(c.created, since) : null;
    if (at && (!latest || at > latest.at)) latest = { id: c.id, at };
  }
  if (latest) {
    evidence.push({
      kind: 'comment',
      url: `${url}?focusedCommentId=${latest.id}`,
      at: latest.at.toISOString(),
    });
  }
  if (evidence.length === 0 && (fields.comment?.total ?? 0) > comments.length) return { ok: false };
  return { ok: true, evidence };
}

export async function lookupPlannedIssues(
  client: JiraClient,
  input: { host: string; accountId: string; since: Date; targets: CardTarget[] },
): Promise<Map<string, PlanLookupResult>> {
  const results = new Map<string, PlanLookupResult>();
  const mine = input.targets
    .flatMap((target) => {
      const card = parseCardUrl(target.url);
      return card?.provider === 'jira' && card.workspace === input.host
        ? [{ target, issueKey: card.identifier }]
        : [];
    })
    .slice(0, PLANNED_KEYS_MAX);
  if (mine.length === 0) return results;
  const res = await client.post<{ issues?: unknown }>('/issue/bulkfetch', {
    issueIdsOrKeys: mine.map((m) => m.issueKey),
    fields: ['status', 'statuscategorychangedate', 'comment', 'assignee'],
  });
  const found = new Map<string, Planned>();
  for (const raw of Array.isArray(res.data?.issues) ? res.data.issues : []) {
    const parsed = planned.safeParse(raw);
    if (parsed.success) found.set(parsed.data.key, parsed.data);
  }
  for (const { target, issueKey } of mine) {
    const issue = found.get(issueKey);
    results.set(
      target.key,
      issue ? resultOf(issue, input.host, input.accountId, input.since) : { ok: false },
    );
  }
  return results;
}
