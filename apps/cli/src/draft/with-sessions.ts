import type { ActivityItem } from '@standcast/core';
import { readLocalCommits } from './local-commits';
import { type GitRunner, resolveRepo } from './repo';
import { readSessions } from './sessions';
import { buildWorkItems, type WorkItem } from './work-items';

export type Draft = { since: string; activity: unknown[] } & Record<string, unknown>;

type Options = {
  now: Date;
  env: Record<string, string | undefined>;
  dir?: string;
  cwd?: string;
  git?: GitRunner;
};

const LOCAL_COMMITS_UNAVAILABLE = { source: 'local_commits', code: 'unavailable' };

const KINDS = new Set<string>([
  'pr_opened',
  'pr_merged',
  'pr_deployed',
  'review',
  'commits',
  'card_started',
  'card_moved',
  'card_done',
]);

function isActivityItem(value: unknown): value is ActivityItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.kind === 'string' &&
    KINDS.has(item.kind) &&
    typeof item.title === 'string' &&
    typeof item.url === 'string' &&
    typeof item.repo === 'string' &&
    (item.branch === undefined || typeof item.branch === 'string')
  );
}

export async function draftWithWork<T extends Draft>(
  draft: T,
  opts: Options,
): Promise<T & { work: WorkItem[] }> {
  const activity = (Array.isArray(draft.activity) ? draft.activity : []).filter(isActivityItem);
  const summaries = await readSessions({
    dir: opts.dir,
    since: new Date(draft.since),
    until: opts.now,
    env: opts.env,
  });
  const sessions = await Promise.all(
    summaries.map(async (session) => ({
      ...session,
      repo: await resolveRepo(session.cwd, opts.git),
    })),
  );
  const cwds = [...(opts.cwd ? [opts.cwd] : []), ...summaries.map((session) => session.cwd)];
  let unavailable = false;
  const window = {
    cwds,
    since: new Date(draft.since),
    until: opts.now,
    onFailure: () => {
      unavailable = true;
    },
  };
  const commits =
    opts.env.STANDCAST_SESSIONS === 'off'
      ? []
      : await (opts.git ? readLocalCommits(window, opts.git) : readLocalCommits(window));
  const work = buildWorkItems({ activity, sessions, commits });
  if (!unavailable) return { ...draft, work };
  const warnings = Array.isArray(draft.warnings) ? draft.warnings : [];
  return { ...draft, warnings: [...warnings, LOCAL_COMMITS_UNAVAILABLE], work };
}
