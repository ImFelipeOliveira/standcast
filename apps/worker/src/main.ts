import { createDb } from '@standcast/db';
import { createDeepSeekModel } from '@standcast/deepseek';
import {
  compareCommitShas,
  createCheckRun,
  createGitHubApp,
  exchangeWebCode,
  fetchCodeowners,
  fetchConfigSource,
  fetchRepositorySelection,
  getPullRequest,
  getPullRequestText,
  getUserProfile,
  listActivity,
  listOpenPullRequestSnapshots,
  listPendingPullRequests,
  listPullRequestCommitShas,
  listPullRequestFiles,
  listUserNames,
  lookupPlannedPullRequests,
  mergedPullRequestsForCommits,
  pullRequestMerged,
  resolveTeamMembers,
} from '@standcast/github';
import { googleChatEndpoint } from '@standcast/google-chat';
import { exchangeLinearCode, refreshLinearToken } from '@standcast/linear';
import {
  createChatFor,
  createTextModelFor,
  createTrackerFor,
  DELIVER_WEBHOOK_JOB,
  LINK_CHAT_IDENTITIES_JOB,
  LINK_TRACKER_IDENTITIES_JOB,
  LINK_TRACKER_IDENTITY_JOB,
  LOAD_CONFIG_JOB,
  NOTIFY_BETA_REQUEST_JOB,
  POST_DAILY_JOB,
  PRUNE_DATA_JOB,
  RECORD_PRODUCTION_PUSH_JOB,
  REPORT_JIRA_ACCOUNTS_JOB,
  RESOLVE_CHECK_SUITE_JOB,
  ROUTE_BLOCKER_JOB,
  SCAN_MEMBER_SIGNALS_JOB,
  SEND_AWAY_NOTICE_JOB,
  SEND_BLOCKER_ALERTS_JOB,
  SEND_PRODUCTION_REPORT_JOB,
  VALIDATE_CONFIG_JOB,
  type WorkerDeps,
} from '@standcast/orchestrator';
import { createPgBossQueue } from '@standcast/queue';
import { sendEmail } from '@standcast/resend';
import { chatFactories } from './chat-factories';
import { parseEnv } from './env';
import { deliverWebhookJob, requeueWebhooksJob } from './jobs/deliver-webhook';
import { linkChatIdentitiesJob } from './jobs/link-chat-identities';
import { linkTrackerIdentitiesJob } from './jobs/link-tracker-identities';
import { linkTrackerIdentityJob } from './jobs/link-tracker-identity';
import { loadConfigJob } from './jobs/load-config';
import { notifyBetaRequestJob } from './jobs/notify-beta-request';
import { postDailyJob } from './jobs/post-daily';
import { pruneDataJob } from './jobs/prune-data';
import { recordProductionPushJob } from './jobs/record-production-push';
import { reportJiraAccountsJob } from './jobs/report-jira-accounts';
import { resolveCheckSuiteJob } from './jobs/resolve-check-suite';
import { routeBlockerJob } from './jobs/route-blocker';
import { scanMemberSignalsJob } from './jobs/scan-member-signals';
import { sendAwayNoticeJob } from './jobs/send-away-notice';
import { sendBlockerAlertsJob } from './jobs/send-blocker-alerts';
import { sendDigestJob } from './jobs/send-digest';
import { sendProductionReportJob } from './jobs/send-production-report';
import { sendReminderJob } from './jobs/send-reminder';
import { tickJob } from './jobs/tick';
import { validateConfigJob } from './jobs/validate-config';

const env = parseEnv();
const db = createDb(env.DATABASE_URL);
const queue = createPgBossQueue(env.DATABASE_URL, {
  retryDelaySeconds: 120,
  retryBackoff: true,
});
const app = createGitHubApp({
  appId: env.GITHUB_APP_ID,
  privateKey: env.GITHUB_APP_PRIVATE_KEY,
  webhookSecret: env.GITHUB_WEBHOOK_SECRET,
  clientId: env.GITHUB_CLIENT_ID,
  clientSecret: env.GITHUB_CLIENT_SECRET,
});

const resendApiKey = env.RESEND_API_KEY;

const deps: WorkerDeps = {
  db,
  queue,
  now: () => new Date(),
  encryptionKey: env.STANDCAST_ENCRYPTION_KEY,
  github: {
    app,
    installationOctokit: (installationId) => app.getInstallationOctokit(installationId),
    getUserProfile,
    listActivity,
    resolveTeamMembers,
    fetchConfigSource,
    fetchRepositorySelection,
    getPullRequest,
    pullRequestMerged,
    listPullRequestFiles,
    listOpenPullRequestSnapshots,
    listPendingPullRequests,
    listUserNames,
    lookupPlannedPullRequests,
    fetchCodeowners,
    createCheckRun,
    exchangeWebCode: (code) =>
      exchangeWebCode({
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
        code,
      }),
  },
  chatFor: createChatFor(
    db,
    env.STANDCAST_ENCRYPTION_KEY,
    chatFactories(
      env.GOOGLE_CHAT_SERVICE_ACCOUNT,
      env.PUBLIC_URL ? { interactionUrl: googleChatEndpoint(env.PUBLIC_URL) } : {},
    ),
  ),
  trackerFor: (...args) => createTrackerFor(deps)(...args),
  linear: { exchangeCode: exchangeLinearCode, refreshToken: refreshLinearToken },
  jira:
    env.JIRA_CLIENT_ID && env.JIRA_CLIENT_SECRET
      ? { clientId: env.JIRA_CLIENT_ID, clientSecret: env.JIRA_CLIENT_SECRET }
      : null,
  githubProduction: {
    compareCommitShas,
    mergedPullRequestsForCommits,
    listPullRequestCommitShas,
    getPullRequestText,
  },
  textModelFor: createTextModelFor(
    { db, encryptionKey: env.STANDCAST_ENCRYPTION_KEY, now: () => new Date() },
    { deepseek: (key, model) => createDeepSeekModel(key, model) },
  ),
  email: resendApiKey ? { send: (message) => sendEmail(resendApiKey, message) } : null,
  env: {
    linearClientId: env.LINEAR_CLIENT_ID,
    linearClientSecret: env.LINEAR_CLIENT_SECRET,
    supportEmail: env.SUPPORT_EMAIL ?? '',
    betaEmailFrom: env.BETA_EMAIL_FROM ?? '',
  },
};

await queue.start();
const plain = { policies: ['plain'] } as const;
const keyed = { policies: ['keyed'] } as const;
const stately = { policies: ['stately'] } as const;

await queue.work('tick', tickJob(deps), plain);
await queue.work('send-digest', sendDigestJob(deps), keyed);
await queue.work(SEND_BLOCKER_ALERTS_JOB, sendBlockerAlertsJob(deps), keyed);
await queue.work(RECORD_PRODUCTION_PUSH_JOB, recordProductionPushJob(deps), keyed);
await queue.work(SEND_PRODUCTION_REPORT_JOB, sendProductionReportJob(deps), keyed);
await queue.work(POST_DAILY_JOB, postDailyJob(deps), plain);
await queue.work('send-reminder', sendReminderJob(deps), keyed);
await queue.work(SEND_AWAY_NOTICE_JOB, sendAwayNoticeJob(deps), keyed);
await queue.work(ROUTE_BLOCKER_JOB, routeBlockerJob(deps), keyed);
await queue.work(SCAN_MEMBER_SIGNALS_JOB, scanMemberSignalsJob(deps), stately);
await queue.work(RESOLVE_CHECK_SUITE_JOB, resolveCheckSuiteJob(deps), plain);
await queue.work(VALIDATE_CONFIG_JOB, validateConfigJob(deps), keyed);
await queue.work(LOAD_CONFIG_JOB, loadConfigJob(deps), stately);
await queue.work(LINK_CHAT_IDENTITIES_JOB, linkChatIdentitiesJob(deps), stately);
await queue.work(LINK_TRACKER_IDENTITIES_JOB, linkTrackerIdentitiesJob(deps), stately);
await queue.work(LINK_TRACKER_IDENTITY_JOB, linkTrackerIdentityJob(deps), stately);
await queue.work(DELIVER_WEBHOOK_JOB, deliverWebhookJob(deps), plain);
await queue.work('requeue-webhooks', requeueWebhooksJob(deps), plain);
await queue.work(NOTIFY_BETA_REQUEST_JOB, notifyBetaRequestJob(deps), plain);
await queue.work(PRUNE_DATA_JOB, pruneDataJob(deps), plain);
await queue.work(REPORT_JIRA_ACCOUNTS_JOB, reportJiraAccountsJob(deps), plain);
await queue.schedule('tick', '* * * * *');
await queue.schedule('requeue-webhooks', '*/5 * * * *');
await queue.schedule(PRUNE_DATA_JOB, '17 3 * * *');
await queue.schedule(REPORT_JIRA_ACCOUNTS_JOB, '29 4 * * *');

async function shutdown(): Promise<void> {
  await queue.stop();
  process.exit(0);
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
