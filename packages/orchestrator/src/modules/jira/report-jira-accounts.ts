import {
  deleteJiraIdentitiesByAccount,
  getInstallation,
  listConnectionsDueForReport,
  listJiraIdentities,
  removeJiraOverrides,
  setReportDueAt,
} from '@standcast/db';
import {
  JiraAuthError,
  JiraRateLimitError,
  REPORT_BATCH_MAX,
  reportAccounts,
} from '@standcast/jira';
import type { WorkerDeps } from '../../deps';
import { logError } from '../../log-error';
import { enqueueLinkTrackerIdentity } from '../linear/tracker-identity';
import { jiraClientFor } from './jira-access';

export const REPORT_JIRA_ACCOUNTS_JOB = 'report-jira-accounts';
export const DEFAULT_CYCLE_DAYS = 7;
export const JIRA_LINK_GRACE_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export async function reportJiraAccounts(deps: WorkerDeps): Promise<void> {
  const due = await listConnectionsDueForReport(deps.db, 'jira', deps.now());
  for (const installationId of due) {
    await reportInstallationAccounts(deps, installationId).catch((error: unknown) => {
      logError('jira account report failed', error, { installationId: String(installationId) });
    });
  }
}

export async function reportInstallationAccounts(
  deps: WorkerDeps,
  installationId: number,
): Promise<'reported' | 'skipped' | 'rate_limited'> {
  const access = await jiraClientFor(deps, installationId);
  if (!access) return 'skipped';
  const identities = await listJiraIdentities(deps.db, installationId);
  const installation = await getInstallation(deps.db, installationId);
  const latest = new Map<string, Date>();
  const keep = (accountId: string, updatedAt: Date) => {
    const seen = latest.get(accountId);
    if (!seen || seen < updatedAt) latest.set(accountId, updatedAt);
  };
  for (const identity of identities) keep(identity.accountId, identity.updatedAt);
  for (const overrides of Object.values(installation?.config?.members ?? {})) {
    if (overrides.jira && installation) keep(overrides.jira, installation.updatedAt);
  }
  const accounts = [...latest].map(([accountId, updatedAt]) => ({ accountId, updatedAt }));
  const emailAccounts = new Map(
    identities.filter((i) => i.source === 'email').map((i) => [i.accountId, i.memberId]),
  );
  let cycleDays = 0;
  let closedCount = 0;
  try {
    for (let i = 0; i < accounts.length; i += REPORT_BATCH_MAX) {
      const report = await reportAccounts(access.reports, accounts.slice(i, i + REPORT_BATCH_MAX));
      cycleDays = Math.max(cycleDays, report.cyclePeriodDays ?? 0);
      closedCount += report.closed.length;
      await deleteJiraIdentitiesByAccount(deps.db, installationId, report.closed);
      await removeJiraOverrides(deps.db, installationId, report.closed);
      for (const accountId of report.updated) {
        const memberId = emailAccounts.get(accountId);
        if (memberId) await enqueueLinkTrackerIdentity(deps, installationId, memberId);
      }
    }
  } catch (error) {
    if (error instanceof JiraRateLimitError) return 'rate_limited';
    if (error instanceof JiraAuthError) {
      await access.invalidate();
      return 'skipped';
    }
    throw error;
  } finally {
    if (closedCount > 0) {
      console.info('jira accounts closed', {
        installationId: String(installationId),
        closed: String(closedCount),
      });
    }
  }
  const days = cycleDays || DEFAULT_CYCLE_DAYS;
  await setReportDueAt(
    deps.db,
    installationId,
    'jira',
    new Date(deps.now().getTime() + days * DAY_MS),
  );
  return 'reported';
}
