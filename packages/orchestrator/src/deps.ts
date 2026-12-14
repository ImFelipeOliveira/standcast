import type { ChatChannel, ChatProvider } from '@standcast/core';
import type { Db } from '@standcast/db';
import type {
  App,
  compareCommitShas,
  createCheckRun,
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
  Octokit,
  pullRequestMerged,
  resolveTeamMembers,
} from '@standcast/github';
import type { exchangeLinearCode, LinearFetch, refreshLinearToken } from '@standcast/linear';
import type { JobQueue } from '@standcast/queue';
import type { EmailMessage } from '@standcast/resend';
import type { exchangeSlackCode } from '@standcast/slack';
import type { JiraDeps } from './modules/jira';
import type { TrackerFor } from './modules/linear/linear-tracker';
import type { TextModelFor } from './modules/report/text-model-for';
import type { SafeFetchOptions } from './safe-fetch';

export type Deps = {
  db: Db;
  queue: JobQueue;
  now: () => Date;
  encryptionKey: Uint8Array;
  github: {
    app: App;
    installationOctokit: (installationId: number) => Promise<Octokit>;
    getUserProfile: typeof getUserProfile;
    listActivity: typeof listActivity;
    resolveTeamMembers: typeof resolveTeamMembers;
    fetchConfigSource: typeof fetchConfigSource;
    fetchRepositorySelection: typeof fetchRepositorySelection;
    getPullRequest: typeof getPullRequest;
    pullRequestMerged: typeof pullRequestMerged;
    listPullRequestFiles: typeof listPullRequestFiles;
    listOpenPullRequestSnapshots: typeof listOpenPullRequestSnapshots;
    listPendingPullRequests: typeof listPendingPullRequests;
    listUserNames: typeof listUserNames;
    lookupPlannedPullRequests: typeof lookupPlannedPullRequests;
    fetchCodeowners: typeof fetchCodeowners;
    createCheckRun: typeof createCheckRun;
    exchangeWebCode: (code: string) => Promise<string>;
  };
  slack: {
    exchangeCode: typeof exchangeSlackCode;
  };
  linear: {
    exchangeCode: typeof exchangeLinearCode;
    refreshToken: typeof refreshLinearToken;
    fetch?: LinearFetch;
  };
  jira: JiraDeps | null;
  chatFor: (installationId: number, provider: ChatProvider) => Promise<ChatChannel | null>;
  googleChatAvailable?: boolean;
  trackerFor: TrackerFor;
  webhookTransport?: SafeFetchOptions;
  env: {
    publicUrl: string;
    supportEmail: string;
    docsUrl: string;
    landingUrl: string;
    appUrl: string;
    appId: string;
    webhookSecret: string;
    githubClientId: string;
    githubClientSecret: string;
    sessionSecret: string;
    slackClientId: string;
    slackClientSecret: string;
    linearClientId: string;
    linearClientSecret: string;
  };
};

export type EmailSender = { send(message: EmailMessage): Promise<void> };

export type WorkerDeps = Pick<
  Deps,
  | 'db'
  | 'queue'
  | 'now'
  | 'chatFor'
  | 'github'
  | 'encryptionKey'
  | 'webhookTransport'
  | 'trackerFor'
  | 'linear'
  | 'jira'
> & {
  email: EmailSender | null;
  githubProduction: {
    compareCommitShas: typeof compareCommitShas;
    mergedPullRequestsForCommits: typeof mergedPullRequestsForCommits;
    listPullRequestCommitShas: typeof listPullRequestCommitShas;
    getPullRequestText: typeof getPullRequestText;
  };
  textModelFor: TextModelFor;
  env: Pick<Deps['env'], 'linearClientId' | 'linearClientSecret' | 'supportEmail'> & {
    betaEmailFrom: string;
  };
};
