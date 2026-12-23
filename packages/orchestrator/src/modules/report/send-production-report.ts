import {
  addCalendarDays,
  buildProductionReport,
  type ChatProvider,
  githubRefLabel,
  isDue,
  isWorkday,
  localDate,
  localInstant,
  type MessageRef,
  previousWorkday,
  type ReportEnvironment,
  type ReportItem,
  reportBranches,
  type StandcastConfig,
  startOfLocalDay,
  type TeamConfig,
  TextModelError,
  type TextModelErrorCode,
  weekdayOf,
} from '@standcast/core';
import {
  claimDelivery,
  completeDelivery,
  type DeliveryKey,
  failDelivery,
  getDelivery,
  getInstallation,
  getLlmSettings,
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
import type { PullRequestText } from '@standcast/github';
import type { WorkerDeps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeamMembership } from '../../teams';
import { isChannelLinked } from '../chat/chat';
import { describeDeliveryError, spaceNotLinked } from '../delivery/delivery-error';
import type { CardText } from '../linear/project-tracker';
import { describeItem, mergeItems } from './describe-item';
import {
  cardIdentifiers,
  groupKey,
  type ItemPullRequest,
  type ItemSource,
  isInternal,
  promotionHeads,
  revertTarget,
} from './report-items';

export const SEND_PRODUCTION_REPORT_JOB = 'send-production-report';
export const DESCRIBE_CONCURRENCY = 4;
export const REPORT_LOOKBACK_DAYS = 90;
export const WINDOW_SETTLE_MS = 60_000;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SECOND_TRY_MS = 5 * MINUTE_MS;
const THIRD_TRY_MS = 90 * MINUTE_MS;

export class ReportModelUnavailable extends Error {
  constructor() {
    super('report_llm_unavailable');
    this.name = 'ReportModelUnavailable';
  }
}

export class ReportItemFailed extends Error {
  constructor(
    public code: TextModelErrorCode,
    public pullRequest: string,
  ) {
    super(`report_llm_failed: ${code} ${pullRequest}`);
    this.name = 'ReportItemFailed';
  }
}

export type SendProductionReportJob = { installationId: number; teamName: string; date: string };

type Context = {
  installation: { id: number; accountLogin: string };
  config: StandcastConfig;
  team: TeamConfig;
  report: TeamReportRow;
  date: string;
  windowStart: Date;
  windowEnd: Date;
};

const reportKey = (job: SendProductionReportJob): DeliveryKey => ({
  ...job,
  kind: 'production_report',
});

function reportWindow(
  report: TeamReportRow,
  team: TeamConfig,
  date: string,
): Pick<Context, 'windowStart' | 'windowEnd'> {
  const firstDay =
    report.frequency === 'daily' ? previousWorkday(date, team) : addCalendarDays(date, -7);
  const start = Math.max(
    report.cutoffAt.getTime(),
    startOfLocalDay(firstDay, team.timezone).getTime(),
  );
  const end = Math.max(start, startOfLocalDay(date, team.timezone).getTime());
  return { windowStart: new Date(start), windowEnd: new Date(end) };
}

function dueReportDate(now: Date, report: TeamReportRow, team: TeamConfig): string | undefined {
  const today = localDate(now, team.timezone);
  return [today, addCalendarDays(today, -1)].find(
    (date) =>
      (report.frequency === 'daily' ? isWorkday(date, team) : weekdayOf(date) === report.weekday) &&
      isDue(now, date, report.time, team.timezone),
  );
}

export async function enqueueProductionReportsIfDue(
  deps: Pick<WorkerDeps, 'db' | 'queue'>,
  installation: { id: number; config: StandcastConfig },
  now: Date,
): Promise<void> {
  for (const report of await listTeamReports(deps.db, installation.id)) {
    const team = installation.config.teams.find((t) => t.name === report.teamName);
    if (!report.enabled || !team) continue;
    const date = dueReportDate(now, report, team);
    if (!date) continue;
    const dayStart = startOfLocalDay(date, team.timezone);
    if (now.getTime() < dayStart.getTime() + WINDOW_SETTLE_MS) continue;
    const job = { installationId: installation.id, teamName: team.name, date };
    const row = await getDelivery(deps.db, reportKey(job));
    if (row?.status === 'sent') continue;
    if (row?.status === 'failed') {
      if (row.attempts >= MAX_DELIVERY_ATTEMPTS) continue;
      if (row.error?.startsWith('report_llm_unavailable')) {
        const llm = await getLlmSettings(deps.db, installation.id);
        if (!llm || llm.rejectedAt) continue;
      } else {
        const wait = row.attempts === 1 ? SECOND_TRY_MS : THIRD_TRY_MS;
        const dueAt = localInstant(date, report.time, team.timezone);
        if (now.getTime() < dueAt.getTime() + wait) continue;
      }
    }
    await deps.queue.enqueue(SEND_PRODUCTION_REPORT_JOB, job, {
      singletonKey: `production-report:${installation.id}:${team.name}:${date}`,
      retryLimit: 0,
    });
  }
}

type WindowPullRequests = {
  team: ItemPullRequest[];
  outsideReverts: ItemPullRequest[];
  laterReverts: ItemPullRequest[];
};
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
  const recorded = (after: Date, upTo: Date) =>
    listProductionPullRequests(deps.db, { installationId: installation.id, branch, after, upTo });
  const candidates = (await recorded(ctx.windowStart, ctx.windowEnd)).filter(
    (row) => isMember(row) || row.isRevert,
  );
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
  const found: WindowPullRequests = { team: [], outsideReverts: [], laterReverts: [] };
  if (rows.length === 0) return found;
  const later = (await recorded(ctx.windowEnd, deps.now())).filter((row) => row.isRevert);
  const octokit = await deps.github.installationOctokit(installation.id);
  const fetched: { row: ProductionPullRequestRow; text: PullRequestText }[] = [];
  for (const row of [...rows, ...later]) {
    const text = await deps.githubProduction.getPullRequestText(
      octokit,
      installation.accountLogin,
      row.repository,
      row.number,
    );
    if (text) fetched.push({ row, text });
  }
  const bases = promotionHeads(
    fetched.map(({ row, text }) => ({ repository: row.repository, baseRef: text.baseRef })),
  );
  for (const { row, text } of fetched) {
    if (isInternal(text.title, row.authorLogin)) continue;
    if (!text.fromFork && bases.has(`${row.repository}\0${text.headRef}`)) continue;
    const pull = { ...text, repository: row.repository, reachedAt: row.reachedAt };
    if (later.includes(row)) found.laterReverts.push(pull);
    else (isMember(row) ? found.team : found.outsideReverts).push(pull);
  }
  return found;
}

async function applyReverts(
  deps: WorkerDeps,
  ctx: Context,
  environment: ReportEnvironment,
  { team, outsideReverts, laterReverts }: WindowPullRequests,
): Promise<{ kept: ItemPullRequest[]; removed: ReportItem[] }> {
  const pulls = [...team, ...outsideReverts];
  const since = new Date(ctx.windowEnd.getTime() - REPORT_LOOKBACK_DAYS * DAY_MS);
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
  const reverts = [...pulls, ...laterReverts].flatMap((pr) => {
    const t = revertTarget(pr.body);
    const url = t && `https://github.com/${t.owner}/${t.repo}/pull/${t.number}`.toLowerCase();
    return url ? [{ pr, url }] : [];
  });
  const inWindow = new Set(pulls.map((pr) => pr.url.toLowerCase()));
  const undone = (url: string, seen: string[] = []): boolean =>
    !seen.includes(url) &&
    reverts.some((r) => r.url === url && !undone(r.pr.url.toLowerCase(), [...seen, url]));
  const standing = reverts.filter((r) => !undone(r.pr.url.toLowerCase()));
  const dropped = new Set([
    ...reverts.map((r) => r.pr.url.toLowerCase()),
    ...standing.map((r) => r.url),
  ]);
  const removed = new Map<ReportItem, ReportItem>();
  for (const { pr, url } of standing) {
    if (inWindow.has(url) || laterReverts.includes(pr)) continue;
    const reported = earlier.find((item) => item.links.some((l) => l.url.toLowerCase() === url));
    if (!reported || removed.has(reported)) continue;
    removed.set(reported, {
      kind: 'removed',
      title: reported.title,
      liveSince: pr.reachedAt.toISOString(),
      links: [{ label: githubRefLabel(pr.url) ?? pr.url, url: pr.url }],
    });
  }
  return {
    kept: team.filter((pr) => !dropped.has(pr.url.toLowerCase())),
    removed: [...removed.values()],
  };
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
    const key = groupKey(pr, card);
    const group = groups.get(key);
    if (group) group.pullRequests.push(pr);
    else groups.set(key, { pullRequests: [pr], card });
  }
  return [...groups.values()];
}

type Tally = {
  written: number;
  skipped: { code: TextModelErrorCode; pullRequest: string; url: string }[];
};

const SKIPPED_CODES: TextModelErrorCode[] = ['bad_response', 'rejected_input'];

async function describeAll(
  deps: WorkerDeps,
  ctx: Context,
  sources: ItemSource[],
  tally: Tally,
): Promise<ReportItem[]> {
  if (sources.length === 0) return [];
  const model = await deps.textModelFor(ctx.installation.id);
  if (!model) throw new ReportModelUnavailable();
  const items: (ReportItem | null)[] = [];
  const pending = [...sources.entries()];
  const lane = async () => {
    for (let next = pending.shift(); next; next = pending.shift()) {
      const [index, source] = next;
      const { url } = source.pullRequests[0];
      const pullRequest = githubRefLabel(url) ?? url;
      try {
        const described = await describeItem(model, source, ctx.team.language);
        items[index] = described === 'internal' ? null : described;
        tally.written++;
      } catch (error) {
        if (error instanceof TextModelError && SKIPPED_CODES.includes(error.code)) {
          items[index] = null;
          tally.skipped.push({ code: error.code, pullRequest, url });
          const [first] = tally.skipped;
          if (!first || tally.written > 0 || tally.skipped.length < DESCRIBE_CONCURRENCY) continue;
          pending.length = 0;
          throw new ReportItemFailed(first.code, first.pullRequest);
        }
        pending.length = 0;
        if (!(error instanceof TextModelError)) throw error;
        if (error.code === 'rejected_key') throw new ReportModelUnavailable();
        throw new ReportItemFailed(error.code, pullRequest);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(DESCRIBE_CONCURRENCY, sources.length) }, lane));
  const written = items.filter((item): item is ReportItem => item !== null);
  return mergeItems(model, written, ctx.team.language);
}

async function buildReport(deps: WorkerDeps, ctx: Context): Promise<ProductionReportRow> {
  const members = await teamMembers(deps, ctx);
  const tally: Tally = { written: 0, skipped: [] };
  const items: ReportItem[] = [];
  for (const branch of reportBranches(ctx.report)) {
    const pulls = await windowPullRequests(deps, ctx, members, branch);
    const { kept, removed } = await applyReverts(deps, ctx, branch.environment, pulls);
    const sources = await groupByCard(deps, ctx, kept);
    const described = await describeAll(deps, ctx, sources, tally);
    const { environment } = branch;
    items.push(...[...described, ...removed].map((item) => ({ ...item, environment })));
  }
  const [first] = tally.skipped;
  if (first && tally.written === 0) throw new ReportItemFailed(first.code, first.pullRequest);
  const saved = await saveProductionReport(
    deps.db,
    ctx.installation.id,
    {
      teamName: ctx.team.name,
      date: ctx.date,
      windowStart: ctx.windowStart,
      windowEnd: ctx.windowEnd,
      items,
    },
    tally.skipped.map(({ code, pullRequest, url }) => ({
      subject: url,
      error: `report_item_skipped: ${code} ${pullRequest}`,
    })),
  );
  for (const { code, pullRequest } of tally.skipped) {
    logError('production report item skipped', { code }, { team: ctx.team.name, pullRequest });
  }
  if (ctx.report.cutoffAt < ctx.windowStart) {
    logError('production report days left out', new Error('days left out'), {
      team: ctx.team.name,
      from: ctx.report.cutoffAt.toISOString(),
      to: ctx.windowStart.toISOString(),
    });
  }
  return saved;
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
  const provider = team.chat.provider;
  const fail = async (error: unknown, reason: string) => {
    logError('production report failed', error, { team: team.name, reason });
    await failDelivery(deps.db, key, claim.token, reason);
  };
  try {
    const chat = await deps.chatFor(job.installationId, provider);
    if (!chat) {
      await fail(new Error('no_chat_connection'), 'no_chat_connection');
      return;
    }
    if (!(await isChannelLinked(deps, job.installationId, provider, report.channel))) {
      const error = spaceNotLinked();
      await fail(error, describeDeliveryError(error, provider));
      return;
    }
    const stored =
      (await getProductionReport(deps.db, job.installationId, job.teamName, job.date)) ??
      (await buildReport(deps, {
        installation,
        config,
        team,
        report,
        date: job.date,
        ...reportWindow(report, team, job.date),
      }));
    if (stored.items.length === 0) {
      await setTeamReportCutoff(deps.db, job.installationId, job.teamName, stored.windowEnd);
      await completeDelivery(deps.db, key, claim.token, null);
      return;
    }
    const envs = new Set(stored.items.map((i) => i.environment ?? 'production'));
    const environments = envs.size > 1 ? 'both' : ([...envs][0] ?? 'production');
    const chunks = buildProductionReport({
      lang: team.language,
      team: team.name,
      from: localDate(stored.windowStart, team.timezone),
      to: addCalendarDays(job.date, -1),
      items: stored.items,
      environments,
    });
    let last: MessageRef | null = null;
    for (const [index, message] of chunks.entries()) {
      const ref = await postOnce(
        deps,
        { ...key, kind: 'production_report_post', subject: String(index) },
        provider,
        () => chat.postToChannel(report.channel, message),
      );
      if (ref) last = ref;
    }
    await setTeamReportCutoff(deps.db, job.installationId, job.teamName, stored.windowEnd);
    await completeDelivery(deps.db, key, claim.token, last);
  } catch (error) {
    const known = error instanceof ReportModelUnavailable || error instanceof ReportItemFailed;
    await fail(error, known ? error.message : describeDeliveryError(error, provider));
    if (!(error instanceof ReportModelUnavailable)) throw error;
  }
}
