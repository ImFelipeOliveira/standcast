import { githubRefLabel, parseCardUrl, type ReportLink } from '@standcast/core';
import type { PullRequestText } from '@standcast/github';
import type { CardText } from '../tracker/project-tracker';

const INTERNAL = /^(chore|ci|build|test|docs|style|refactor)(\([^)]*\))?!?:/i;
const CARD_KEY = /\b([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})\b/g;
const TICKET_KEY = /\b([A-Za-z][A-Za-z0-9]{0,9})-(?!(?:19|20)\d{2}-\d{1,2}\b)(\d{1,7})\b/g;
const NOT_TICKET_PREFIXES = [
  'patch',
  'utf',
  'iso',
  'sha',
  'fix',
  'hotfix',
  'bugfix',
  'release',
  'sprint',
  'issue',
  'pr',
];
const LINEAR_URL = /https?:\/\/linear\.app\/\S+/g;
const JIRA_URL = /https:\/\/[A-Za-z0-9-]+\.atlassian\.net\/\S+/g;
const REVERT = /^Reverts\s+([\w.-]+)\/([\w.-]+)#(\d+)/m;
const EMAIL = /[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{1,63}/g;
const MENTION = /(^|[\s(,"'[])@[A-Za-z0-9][A-Za-z0-9-]*/g;
const DIGIT_RUN = /\d{4}-\d{2}-\d{2}(?!\d)|\+?\(?\d(?:(?!\d{4}-\d{2}-\d{2})[\d\s.\-()])*/g;
const MIN_CONTACT_DIGITS = 8;
export const CONVENTIONAL_PREFIX =
  /^(feat|fix|chore|ci|build|test|docs|style|refactor|perf|revert|hotfix|bugfix)(\([^)]*\))?!?:\s*/i;

export type ItemPullRequest = PullRequestText & { repository: string; reachedAt: Date };

export type ItemSource = {
  pullRequests: [ItemPullRequest, ...ItemPullRequest[]];
  card: CardText | null;
};

export function isInternal(title: string, author: string): boolean {
  return INTERNAL.test(title) || author.endsWith('[bot]');
}

export type CardRef = { identifier: string; workspace?: string };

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
    for (const url of [...(text.match(LINEAR_URL) ?? []), ...(text.match(JIRA_URL) ?? [])]) {
      const ref = parseCardUrl(trimEnd(url, /[).,;]/));
      if (ref) add({ identifier: ref.identifier, workspace: ref.workspace });
    }
    for (const m of text.replace(LINEAR_URL, ' ').replace(JIRA_URL, ' ').matchAll(CARD_KEY)) {
      add({ identifier: `${m[1]}-${m[2]}`.toUpperCase() });
    }
  }
  return [...found.values()].slice(0, 3);
}

export function revertTarget(body: string): { owner: string; repo: string; number: number } | null {
  const m = REVERT.exec(body);
  return m ? { owner: m[1] as string, repo: m[2] as string, number: Number(m[3]) } : null;
}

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

export function liveSince({ pullRequests }: ItemSource): string {
  return new Date(Math.min(...pullRequests.map((pr) => pr.reachedAt.getTime()))).toISOString();
}

export function promotionHeads(pulls: { repository: string; baseRef: string }[]): Set<string> {
  return new Set(pulls.map((pr) => `${pr.repository}\0${pr.baseRef}`));
}

export function groupKey(pr: ItemPullRequest, card: CardText | null): string {
  if (card) return `card:${card.identifier}`;
  const ticket = [pr.headRef, pr.title]
    .flatMap((text) => [...text.matchAll(TICKET_KEY)])
    .find((m) => !NOT_TICKET_PREFIXES.includes((m[1] as string).toLowerCase()));
  if (ticket) return `ticket:${ticket[0].toUpperCase()}`;
  const title = pr.title.toLowerCase().replace(CONVENTIONAL_PREFIX, '').replace(/\s+/g, ' ').trim();
  return title ? `title:${title}` : `url:${pr.url}`;
}
