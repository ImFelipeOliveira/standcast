import {
  ATLASSIAN_API,
  createJiraClient,
  JiraAuthError,
  type JiraClient,
  type JiraFetch,
  jiraApiBase,
  refreshJiraToken,
} from '@standcast/jira';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { openOAuthConnection } from '../tracker/oauth-connection';

export type JiraDeps = { clientId: string; clientSecret: string; fetch?: JiraFetch };

export type JiraAccessDeps = Pick<Deps, 'db' | 'encryptionKey' | 'jira' | 'now'>;

export type JiraAccess = {
  client: JiraClient;
  reports: JiraClient;
  cloudId: string;
  host: string;
  name: string;
  invalidate: () => Promise<void>;
};

export async function jiraClientFor(
  deps: JiraAccessDeps,
  installationId: number,
): Promise<JiraAccess | null> {
  const { jira } = deps;
  if (!jira) return null;
  const connection = await openOAuthConnection(
    deps,
    {
      name: 'jira',
      refresh: (refreshToken) =>
        refreshJiraToken(
          { clientId: jira.clientId, clientSecret: jira.clientSecret, refreshToken },
          jira.fetch,
        ),
      isAuthError: (error) => error instanceof JiraAuthError,
    },
    installationId,
  );
  if (!connection) return null;
  const { accessToken } = connection.tokens;
  const onNearLimit = () =>
    logError('jira rate limit near', new Error('near_limit'), {
      installationId: String(installationId),
    });
  const make = (baseUrl: string) =>
    createJiraClient({ accessToken, baseUrl, fetch: jira.fetch, onNearLimit });
  return {
    client: make(jiraApiBase(connection.externalId)),
    reports: make(ATLASSIAN_API),
    cloudId: connection.externalId,
    host: connection.externalKey,
    name: connection.externalName ?? connection.externalKey,
    invalidate: connection.invalidate,
  };
}
