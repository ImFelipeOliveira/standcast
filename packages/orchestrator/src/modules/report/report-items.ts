import {
  githubRefLabel,
  parseLinearIssueUrl,
  type ReportItem,
  type ReportItemKind,
  type ReportLink,
} from '@standcast/core';
import type { PullRequestText } from '@standcast/github';
import type { CardText } from '../linear/project-tracker';

const INTERNAL = /^(chore|ci|build|test|docs|style|refactor)(\([^)]*\))?!?:/i;
const CARD_KEY = /\b([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})\b/g;
const LINEAR_URL = /https?:\/\/linear\.app\/\S+/g;
const REVERT = /^Reverts\s+([\w.-]+)\/([\w.-]+)#(\d+)/m;
// Bounded (RFC 5321 lengths) so a long run without `@` costs linear time, not quadratic.
const EMAIL = /[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{1,63}/g;
const MENTION = /(^|[\s(,"'[])@[A-Za-z0-9][A-Za-z0-9-]*/g;
const DIGIT_RUN = /\d{4}-\d{2}-\d{2}(?!\d)|\+?\(?\d(?:(?!\d{4}-\d{2}-\d{2})[\d\s.\-()])*/g;
const MIN_CONTACT_DIGITS = 8;
const CONVENTIONAL_PREFIX =
  /^(feat|fix|chore|ci|build|test|docs|style|refactor|perf|revert|hotfix|bugfix)(\([^)]*\))?!?:\s*/i;
const FIX_TITLE = /^\s*(fix|fixes|fixed|hotfix|bugfix)(?=[(!:\s])/i;

export type ItemPullRequest = PullRequestText & { repository: string; reachedAt: Date };

export type ItemSource = {
  pullRequests: [ItemPullRequest, ...ItemPullRequest[]];
  card: CardText | null;
};

export function isInternal(title: string, author: string): boolean {
  return INTERNAL.test(title) || author.endsWith('[bot]');
}

// A card from a Linear URL keeps its workspace, so a card of another workspace is not read as ours.
export type CardRef = { identifier: string; workspace?: string };

// A loop instead of /[...]+$/, which retries from every position and is quadratic on long runs.
export function trimEnd(text: string, char: RegExp): string {
  let end = text.length;
  while (end > 0 && char.test(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

export function cardIdentifiers(...texts: string[]): CardRef[] {
  const found = new Map<string, CardRef>();
  const add = (ref: CardRef) => {
    const key = `${ref.workspace?.toLowerCase() ?? ''}/${ref.identifier}`;
    if (!found.has(key)) found.set(key, ref);
  };
  for (const text of texts) {
    for (const url of text.match(LINEAR_URL) ?? []) {
      const ref = parseLinearIssueUrl(trimEnd(url, /[).,;]/));
      if (ref) add(ref);
    }
    for (const m of text.replace(LINEAR_URL, ' ').matchAll(CARD_KEY)) {
      add({ identifier: `${m[1]}-${m[2]}`.toUpperCase() });
    }
  }
  return [...found.values()].slice(0, 3);
}

export function revertTarget(body: string): { owner: string; repo: string; number: number } | null {
  const m = REVERT.exec(body);
  return m ? { owner: m[1] as string, repo: m[2] as string, number: Number(m[3]) } : null;
}

export const hasEmail = (text: string): boolean => text.search(EMAIL) !== -1;

export function stripContacts(text: string): string {
  return text
    .replace(EMAIL, '')
    .replace(DIGIT_RUN, (run) => {
      const core = trimEnd(run, /[\s.\-(]/);
      const digits = core.replace(/\D/g, '').length;
      if (/^\d{4}-\d{2}-\d{2}$/.test(core) || digits < MIN_CONTACT_DIGITS) return run;
      return run.slice(core.length);
    })
    .replace(MENTION, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function itemLinks({ pullRequests, card }: ItemSource): ReportLink[] {
  const links = pullRequests.map((pr) => ({
    label: githubRefLabel(pr.url) ?? pr.url,
    url: pr.url,
  }));
  return card ? [...links, { label: card.identifier, url: card.url }] : links;
}

export function rawItem(source: ItemSource): ReportItem {
  const { pullRequests, card } = source;
  const first = pullRequests[0];
  const isBug = (label: string) => label.toLowerCase() === 'bug';
  const fixed =
    pullRequests.some((pr) => FIX_TITLE.test(pr.title) || pr.labels.some(isBug)) ||
    (card?.labels.some(isBug) ?? false);
  const kind: ReportItemKind = fixed ? 'fixed' : 'new';
  const oldest = Math.min(...pullRequests.map((pr) => pr.reachedAt.getTime()));
  const stripped = first.title.replace(CONVENTIONAL_PREFIX, '') || first.title;
  const title =
    stripContacts(stripped) ||
    stripContacts(card?.title ?? '') ||
    (githubRefLabel(first.url) ?? first.url);
  return { kind, title, liveSince: new Date(oldest).toISOString(), links: itemLinks(source) };
}
