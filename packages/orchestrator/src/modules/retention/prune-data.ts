import {
  deleteBetaRequestsCreatedBefore,
  deleteExpiredSessions,
  deleteIdentitiesOfInvalidConnections,
  deletePersonDeliveriesBefore,
  deleteProductionDataBefore,
  deleteResolvedSuggestionsBefore,
  deleteWebhookDeliveriesBefore,
  pruneExpiredGoogleChatLinkCodes,
  pruneExpiredPendingConnections,
  pruneGoogleChatSignInTokens,
} from '@standcast/db';
import type { WorkerDeps } from '../../deps';
import { JIRA_LINK_GRACE_DAYS } from '../jira/report-jira-accounts';

export const PRUNE_DATA_JOB = 'prune-data';
export const WEBHOOK_DELIVERY_RETENTION_DAYS = 30;
const SUGGESTION_RETENTION_DAYS = 90;
const PERSON_DELIVERY_RETENTION_DAYS = 90;
const PRODUCTION_RETENTION_DAYS = 90;
const BETA_REQUEST_RETENTION_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

export type PruneResult = {
  webhookDeliveries: number;
  sessions: number;
  suggestions: number;
  personDeliveries: number;
  betaRequests: number;
  googleChatSpaces: number;
  googleChatSignInTokens: number;
  productionPullRequests: number;
  productionReports: number;
  jiraLinks: number;
  pendingConnections: number;
};

export async function pruneData(deps: Pick<WorkerDeps, 'db' | 'now'>): Promise<PruneResult> {
  const now = deps.now();
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const production = await deleteProductionDataBefore(deps.db, daysAgo(PRODUCTION_RETENTION_DAYS));
  return {
    webhookDeliveries: await deleteWebhookDeliveriesBefore(
      deps.db,
      daysAgo(WEBHOOK_DELIVERY_RETENTION_DAYS),
    ),
    sessions: await deleteExpiredSessions(deps.db, now),
    suggestions: await deleteResolvedSuggestionsBefore(deps.db, daysAgo(SUGGESTION_RETENTION_DAYS)),
    personDeliveries: await deletePersonDeliveriesBefore(
      deps.db,
      daysAgo(PERSON_DELIVERY_RETENTION_DAYS),
    ),
    betaRequests: await deleteBetaRequestsCreatedBefore(
      deps.db,
      daysAgo(BETA_REQUEST_RETENTION_DAYS),
    ),
    googleChatSpaces: await pruneExpiredGoogleChatLinkCodes(deps.db, now),
    googleChatSignInTokens: await pruneGoogleChatSignInTokens(deps.db, daysAgo(1)),
    productionPullRequests: production.pullRequests,
    productionReports: production.reports,
    jiraLinks: await deleteIdentitiesOfInvalidConnections(
      deps.db,
      'jira',
      daysAgo(JIRA_LINK_GRACE_DAYS),
    ),
    pendingConnections: await pruneExpiredPendingConnections(deps.db, now),
  };
}
