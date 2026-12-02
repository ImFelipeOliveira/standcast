import {
  buildProductionReport,
  type ChatProvider,
  githubRefLabel,
  isDue,
  type Language,
  localDate,
  type MessageRef,
  type ReportEnvironment,
  type ReportItem,
  reportBranches,
  type StandcastConfig,
  type TeamConfig,
  weekdayOf,
} from '@standcast/core';
import {
  claimDelivery,
  completeDelivery,
  type DeliveryKey,
  failDelivery,
  getDelivery,
  getInstallation,
  getProductionReport,
  getTeamReport,
  listProductionPullRequests,
  listProductionReportsSince,
  listTeamReports,
  MAX_DELIVERY_ATTEMPTS,
  operationalConfig,
  type ProductionPullRequestRow,
  type ProductionReportRow,
  pullRequestsOnBranch,
  saveProductionReport,
  setTeamReportCutoff,
  type TeamReportRow,
} from '@standcast/db';
import type { WorkerDeps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeamMembership } from '../../teams';
import { isChannelLinked } from '../chat/chat';
import { describeDeliveryError, spaceNotLinked } from '../delivery/delivery-error';
import type { CardText } from '../linear/project-tracker';
import { describeItem } from './describe-item';
import { POST_REPORT_ITEM_JOB, type PostReportItemJob } from './post-report-item';
import {
  cardIdentifiers,
  type ItemPullRequest,
  type ItemSource,
  isInternal,
  rawItem,
  revertTarget,
} from './report-items';

export const SEND_PRODUCTION_REPORT_JOB = 'send-production-report';
export const REPLY_SPACING_MS = 1500;
export const DESCRIBE_CONCURRENCY = 4;
export const REPORT_LOOKBACK_DAYS = 90;
export const WINDOW_SETTLE_MS = 60_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const KIND_ORDER = { new: 0, fixed: 1, removed: 2 };

export type SendProductionReportJob = { installationId: number; teamName: string; date: string };

type Context = {
  installation: { id: number; accountLogin: string };
  config: StandcastConfig;
  team: TeamConfig;
  report: TeamReportRow;
  date: string;
  windowEnd: Date;
};

const reportKey = (job: SendProductionReportJob): DeliveryKey => ({
  ...job,
  kind: 'production_report',
});

export async function enqueueProductionReportsIfDue(
  deps: Pick<WorkerDeps, 'db' | 'queue'>,
  installation: { id: number; config: StandcastConfig },
  now: Date,
): Promise<void> {
  for (const report of await listTeamReports(deps.db, installation.id)) {
    const team = installation.config.teams.find((t) => t.name === report.teamName);
    if (!report.enabled || !team) continue;
    const date = localDate(now, team.timezone);
    const day = weekdayOf(date);
    if (report.frequency === 'daily' ? !team.workdays.includes(day) : day !== report.weekday)
      continue;
    if (!isDue(now, date, report.time, team.timezone)) continue;
    const job = { installationId: installation.id, teamName: team.name, date };
    const row = await getDelivery(deps.db, reportKey(job));
    if (row?.status === 'sent') continue;
    if (row?.status === 'failed' && row.attempts >= MAX_DELIVERY_ATTEMPTS) continue;
    await deps.queue.enqueue(SEND_PRODUCTION_REPORT_JOB, job, {
      singletonKey: `production-report:${installation.id}:${team.name}:${date}`,
    });
  }
}

type WindowPullRequests = { team: ItemPullRequest[]; outsideReverts: ItemPullRequest[] };
type ReportBranch = { environment: ReportEnvironment; branch: string };

async function teamMembers(deps: WorkerDeps, ctx: Context): Promise<Set<string>> {
  const { installation, team } = ctx;
  const { logins, missing, truncated } = await resolveTeamMembership(
    deps,
    installation.id,
    installation.accountLogin,
    ctx.config,
    team,
  );
  // Partial teams are used as in the digest (the setup page lists them); the log says whose pull requests may be missing.
  if (missing.length > 0 || truncated.length > 0) {
    logError('production report team members incomplete', new Error('team members incomplete'), {
      team: team.name,
      missing: missing.join(','),
      truncated: truncated.join(','),
    });
  }
  return new Set(logins.map((login) => login.toLowerCase()));
}

async function windowPullRequests(
  deps: WorkerDeps,
  ctx: Context,
  members: Set<string>,
  { environment, branch }: ReportBranch,
): Promise<WindowPullRequests> {
  const { installation, report } = ctx;
  const isMember = (row: ProductionPullRequestRow) => members.has(row.authorLogin.toLowerCase());
  const candidates = (
    await listProductionPullRequests(deps.db, {
      installationId: installation.id,
      branch,
      after: report.cutoffAt,
      upTo: ctx.windowEnd,
    })
  ).filter((row) => isMember(row) || row.isRevert);
  // A pull request already in production (in this window or before, as after a back-merge) is not listed under staging.
  // A staging branch that is also the production branch has nothing to subtract: its rows are the candidates.
  const live =
    environment === 'staging' && branch !== report.productionBranch
      ? await pullRequestsOnBranch(deps.db, {
          installationId: installation.id,
          branch: report.productionBranch,
          upTo: ctx.windowEnd,
          numbers: candidates.map((row) => row.number),
        })
      : [];
  const rows = candidates.filter(
    (row) => !live.some((l) => l.repository === row.repository && l.number === row.number),
  );
  const found: WindowPullRequests = { team: [], outsideReverts: [] };
  if (rows.length === 0) return found;
  const octokit = await deps.github.installationOctokit(installation.id);
  for (const row of rows) {
    // a failure other than 404 fails the report so the job retries it, before anything is saved
    const text = await deps.githubProduction.getPullRequestText(
      octokit,
      installation.accountLogin,
      row.repository,
      row.number,
    );
    if (!text || isInternal(text.title, row.authorLogin)) continue;
    const pull = { ...text, repository: row.repository, reachedAt: row.reachedAt };
    (isMember(row) ? found.team : found.outsideReverts).push(pull);
  }
  return found;
}

async function applyReverts(
  deps: WorkerDeps,
  ctx: Context,
  environment: ReportEnvironment,
  { team, outsideReverts }: WindowPullRequests,
): Promise<{ kept: ItemPullRequest[]; removed: ReportItem[] }> {
  const pulls = [...team, ...outsideReverts];
  const since = new Date(ctx.windowEnd.getTime() - REPORT_LOOKBACK_DAYS * DAY_MS);
  // Removed means gone from production, so a staging revert only cancels pull requests in its own window.
  const earlier =
    environment === 'production'
      ? (await listProductionReportsSince(deps.db, ctx.installation.id, ctx.team.name, since))
          .filter((r) => r.date !== ctx.date)
          .flatMap((r) => r.items)
          .filter(
            (item) =>
              item.kind !== 'removed' && (item.environment ?? 'production') === 'production',
          )
      : [];
  const reverts = pulls.flatMap((pr) => {
    const t = revertTarget(pr.body);
    const url = t && `https://github.com/${t.owner}/${t.repo}/pull/${t.number}`.toLowerCase();
    return url ? [{ pr, url }] : [];
  });
  const inWindow = new Set(pulls.map((pr) => pr.url.toLowerCase()));
  const targets = new Set(reverts.map((r) => r.url));
  const dropped = new Set([...reverts.map((r) => r.pr.url.toLowerCase()), ...targets]);
  const removed: ReportItem[] = [];
  for (const { pr, url } of reverts) {
    if (inWindow.has(url) || targets.has(pr.url.toLowerCase())) continue;
    const reported = earlier.find((item) => item.links.some((l) => l.url.toLowerCase() === url));
    if (!reported) continue;
    removed.push({
      kind: 'removed',
      title: reported.title,
      liveSince: pr.reachedAt.toISOString(),
      links: [{ label: githubRefLabel(pr.url) ?? pr.url, url: pr.url }],
    });
  }
  return { kept: team.filter((pr) => !dropped.has(pr.url.toLowerCase())), removed };
}

async function groupByCard(
  deps: WorkerDeps,
  ctx: Context,
  pulls: ItemPullRequest[],
): Promise<ItemSource[]> {
  if (pulls.length === 0) return [];
  const { installation } = ctx;
  const tracker = await deps.trackerFor(
    installation.id,
    installation.accountLogin,
    ctx.config,
    ctx.team,
  );
  const cards = new Map<string, CardText | null>();
  const groups = new Map<string, ItemSource>();
  for (const pr of pulls) {
    let card: CardText | null = null;
    for (const { identifier, workspace } of cardIdentifiers(pr.headRef, pr.title, pr.body)) {
      const key = `${workspace ?? ''}/${identifier}`;
      if (!cards.has(key)) cards.set(key, await tracker.cardText(identifier, workspace));
      card = cards.get(key) ?? null;
      if (card) break;
    }
    const key = card?.identifier ?? pr.url;
    const group = groups.get(key);
    if (group) group.pullRequests.push(pr);
    else groups.set(key, { pullRequests: [pr], card });
  }
  return [...groups.values()];
}

async function describeAll(
  deps: WorkerDeps,
  installationId: number,
  sources: ItemSource[],
  lang: Language,
): Promise<ReportItem[]> {
  if (sources.length === 0) return [];
  let model = await deps.textModelFor(installationId);
  const items: (ReportItem | null)[] = [];
  const pending = [...sources.entries()];
  const lane = async () => {
    for (let next = pending.shift(); next; next = pending.shift()) {
      const [index, source] = next;
      const described = await describeItem(
        source.pullRequests[0].title ? model : null,
        source,
        lang,
      );
      if (described === 'internal') {
        items[index] = null;
      } else if ('error' in described) {
        model = null;
        items[index] = rawItem(source);
      } else {
        items[index] = described;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(DESCRIBE_CONCURRENCY, sources.length) }, lane));
  return items.filter((item): item is ReportItem => item !== null);
}

async function buildReport(deps: WorkerDeps, ctx: Context): Promise<ProductionReportRow> {
  const members = await teamMembers(deps, ctx);
  const items: ReportItem[] = [];
  // reportBranches lists staging first, which is the stored order.
  for (const branch of reportBranches(ctx.report)) {
    const pulls = await windowPullRequests(deps, ctx, members, branch);
    const { kept, removed } = await applyReverts(deps, ctx, branch.environment, pulls);
    const sources = await groupByCard(deps, ctx, kept);
    const described = await describeAll(deps, ctx.installation.id, sources, ctx.team.language);
    const sorted = [...described, ...removed].sort(
      (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.liveSince.localeCompare(b.liveSince),
    );
    items.push(...sorted.map((item) => ({ ...item, environment: branch.environment })));
  }
  return saveProductionReport(deps.db, ctx.installation.id, {
    teamName: ctx.team.name,
    date: ctx.date,
    windowStart: ctx.report.cutoffAt,
    windowEnd: ctx.windowEnd,
    items,
  });
}

async function postOnce(
  deps: WorkerDeps,
  key: DeliveryKey,
  provider: ChatProvider,
  post: () => Promise<MessageRef>,
): Promise<MessageRef | null> {
  const claim = await claimDelivery(deps.db, key);
  if (claim.status === 'in_progress') throw new Error('production_report_post_in_progress');
  if (claim.status === 'already_sent') {
    const row = await getDelivery(deps.db, key);
    return row?.status === 'sent' ? row.ref : null;
  }
  try {
    const ref = await post();
    await completeDelivery(deps.db, key, claim.token, ref);
    return ref;
  } catch (error) {
    await failDelivery(deps.db, key, claim.token, describeDeliveryError(error, provider));
    throw error;
  }
}

export async function sendProductionReport(
  deps: WorkerDeps,
  job: SendProductionReportJob,
): Promise<void> {
  const installation = await getInstallation(deps.db, job.installationId);
  const config = operationalConfig(installation);
  if (!installation || !config) return;
  const team = config.teams.find((t) => t.name === job.teamName);
  const report = await getTeamReport(deps.db, job.installationId, job.teamName);
  if (!team || !report?.enabled) return;

  const key = reportKey(job);
  const claim = await claimDelivery(deps.db, key);
  if (claim.status !== 'claimed') return;
  const windowEnd = new Date(deps.now().getTime() - WINDOW_SETTLE_MS);
  const provider = team.chat.provider;
  try {
    const chat = await deps.chatFor(job.installationId, provider);
    if (!chat) {
      await failDelivery(deps.db, key, claim.token, 'no_chat_connection');
      return;
    }
    if (!(await isChannelLinked(deps, job.installationId, provider, report.channel))) {
      const reason = describeDeliveryError(spaceNotLinked(), provider);
      await failDelivery(deps.db, key, claim.token, reason);
      return;
    }
    const stored =
      (await getProductionReport(deps.db, job.installationId, job.teamName, job.date)) ??
      (await buildReport(deps, { installation, config, team, report, date: job.date, windowEnd }));
    if (stored.items.length === 0) {
      await setTeamReportCutoff(deps.db, job.installationId, job.teamName, stored.windowEnd);
      await completeDelivery(deps.db, key, claim.token, null);
      return;
    }
    // A retry renders with the environments its items were built under, not today's settings.
    const envs = new Set(stored.items.map((i) => i.environment ?? 'production'));
    const environments =
      report.environments === 'both' || envs.size > 1 ? 'both' : ([...envs][0] ?? 'production');
    const chunks = buildProductionReport({
      lang: team.language,
      team: team.name,
      from: localDate(stored.windowStart, team.timezone),
      to: job.date,
      items: stored.items,
      environments,
    });
    const threads: { ref: MessageRef; items: number[] }[] = [];
    for (const [index, chunk] of chunks.entries()) {
      const ref = await postOnce(
        deps,
        { ...key, kind: 'production_report_post', subject: String(index) },
        provider,
        () => chat.postToChannel(report.channel, chunk.message),
      );
      if (ref) threads.push({ ref, items: chunk.items });
    }
    await setTeamReportCutoff(deps.db, job.installationId, job.teamName, stored.windowEnd);
    const start = deps.now().getTime();
    const replies: PostReportItemJob[] = threads.flatMap(({ ref, items }) =>
      items.map((index) => ({ ...job, index, thread: ref })),
    );
    for (const [position, reply] of replies.entries()) {
      await deps.queue.enqueue(POST_REPORT_ITEM_JOB, reply, {
        singletonKey: `report-item:${job.installationId}:${job.teamName}:${job.date}:${reply.index}`,
        startAfter: new Date(start + position * REPLY_SPACING_MS),
      });
    }
    await completeDelivery(deps.db, key, claim.token, threads.at(-1)?.ref ?? null);
  } catch (error) {
    await failDelivery(deps.db, key, claim.token, describeDeliveryError(error, provider));
    throw error;
  }
}
