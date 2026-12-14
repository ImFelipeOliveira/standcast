import { jiraIssueUrl } from '@standcast/core';
import { z } from 'zod';
import type { JiraClient } from './client';
import { JiraNotFoundError } from './errors';

export type JiraIssueOwners = {
  key: string;
  assignee: string | null;
  reporter: string | null;
  blockers: { key: string; assignee: string | null }[];
};

export type JiraIssueText = {
  identifier: string;
  url: string;
  title: string;
  description: string;
  labels: string[];
};

const BULK_KEYS_MAX = 50;

const person = z.object({ accountId: z.string() }).nullish();

const ownersIssue = z.object({
  key: z.string(),
  fields: z.object({
    assignee: person,
    reporter: person,
    issuelinks: z
      .array(
        z.object({
          type: z.object({ name: z.string().nullish(), inward: z.string().nullish() }).nullish(),
          inwardIssue: z.object({ key: z.string() }).nullish(),
        }),
      )
      .nullish(),
  }),
});

const bulkIssue = z.object({ key: z.string(), fields: z.object({ assignee: person }) });

const textIssue = z.object({
  key: z.string(),
  fields: z.object({
    summary: z.string().nullish(),
    description: z.unknown().optional(),
    labels: z.array(z.string()).nullish(),
  }),
});

async function readIssue(client: JiraClient, key: string, fields: string): Promise<unknown> {
  try {
    return (await client.get<unknown>(`/issue/${encodeURIComponent(key)}`, { fields })).data;
  } catch (err) {
    if (err instanceof JiraNotFoundError) return null;
    throw err;
  }
}

export async function getIssueOwners(
  client: JiraClient,
  key: string,
): Promise<JiraIssueOwners | null> {
  const raw = await readIssue(client, key, 'assignee,reporter,issuelinks');
  const parsed = ownersIssue.safeParse(raw);
  if (!parsed.success) return null;
  const { fields } = parsed.data;
  const keys = new Set<string>();
  for (const l of fields.issuelinks ?? []) {
    const blocking = l.type?.name === 'Blocks' || /is blocked by/i.test(l.type?.inward ?? '');
    if (l.inwardIssue && blocking) keys.add(l.inwardIssue.key);
  }
  const blockerKeys = [...keys].slice(0, BULK_KEYS_MAX);
  const assignees = new Map<string, string | null>();
  if (blockerKeys.length > 0) {
    const res = await client.post<{ issues?: unknown }>('/issue/bulkfetch', {
      issueIdsOrKeys: blockerKeys,
      fields: ['assignee'],
    });
    for (const item of Array.isArray(res.data?.issues) ? res.data.issues : []) {
      const b = bulkIssue.safeParse(item);
      if (b.success) assignees.set(b.data.key, b.data.fields.assignee?.accountId ?? null);
    }
  }
  return {
    key: parsed.data.key,
    assignee: fields.assignee?.accountId ?? null,
    reporter: fields.reporter?.accountId ?? null,
    blockers: blockerKeys.map((k) => ({ key: k, assignee: assignees.get(k) ?? null })),
  };
}

type AdfNode = {
  type?: unknown;
  text?: unknown;
  attrs?: { text?: unknown; url?: unknown };
  content?: unknown;
};

const BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'codeBlock',
  'blockquote',
  'blockCard',
]);

function walk(node: unknown): string {
  if (typeof node !== 'object' || node === null) return '';
  const n = node as AdfNode;
  let out = '';
  if (n.type === 'text' && typeof n.text === 'string') out = n.text;
  else if (n.type === 'hardBreak') out = '\n';
  else if (n.type === 'mention' && typeof n.attrs?.text === 'string') out = n.attrs.text;
  else if (
    (n.type === 'inlineCard' || n.type === 'blockCard') &&
    typeof n.attrs?.url === 'string'
  ) {
    out = n.attrs.url;
  } else if (Array.isArray(n.content)) out = n.content.map(walk).join('');
  return typeof n.type === 'string' && BLOCKS.has(n.type) && !out.endsWith('\n') ? `${out}\n` : out;
}

export function adfToText(doc: unknown): string {
  return walk(doc)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function getIssueText(
  client: JiraClient,
  host: string,
  key: string,
): Promise<JiraIssueText | null> {
  const parsed = textIssue.safeParse(await readIssue(client, key, 'summary,description,labels'));
  if (!parsed.success) return null;
  const { fields } = parsed.data;
  return {
    identifier: parsed.data.key,
    url: jiraIssueUrl(host, parsed.data.key),
    title: fields.summary ?? '',
    description: adfToText(fields.description),
    labels: fields.labels ?? [],
  };
}
