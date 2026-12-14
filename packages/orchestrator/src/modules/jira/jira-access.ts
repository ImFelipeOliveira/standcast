import {
  type ConnectionSnapshot,
  getConnectionSnapshot,
  markConnectionInvalid,
  rotateConnectionSecret,
} from '@standcast/db';
import {
  ATLASSIAN_API,
  createJiraClient,
  JiraAuthError,
  type JiraClient,
  type JiraFetch,
  type JiraTokens,
  jiraApiBase,
  refreshJiraToken,
} from '@standcast/jira';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';

const REFRESH_WINDOW_MS = 5 * 60 * 1000;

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

const stringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function parseTokens(secret: string): JiraTokens | null {
  let value: unknown;
  try {
    value = JSON.parse(secret);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { accessToken, refreshToken, expiresAt } = value as Record<string, unknown>;
  if (typeof accessToken !== 'string' || accessToken === '') return null;
  if (!stringOrNull(refreshToken) || !stringOrNull(expiresAt)) return null;
  return { accessToken, refreshToken, expiresAt };
}

function needsRefresh(
  tokens: JiraTokens,
  now: Date,
): tokens is JiraTokens & { refreshToken: string; expiresAt: string } {
  if (tokens.refreshToken === null || tokens.expiresAt === null) return false;
  return Date.parse(tokens.expiresAt) - now.getTime() <= REFRESH_WINDOW_MS;
}

class UnreadableJiraConnection extends Error {
  constructor() {
    super('invalid stored jira connection');
    this.name = 'UnreadableJiraConnection';
  }
}

function readable(connection: ConnectionSnapshot) {
  const tokens = parseTokens(connection.secret);
  if (!tokens || !connection.externalKey) return null;
  return { tokens, host: connection.externalKey };
}

async function invalidate(
  deps: JiraAccessDeps,
  installationId: number,
  ciphertext: string,
  label: string,
  error: unknown,
): Promise<null> {
  logError(label, error, { installationId: String(installationId) });
  await markConnectionInvalid(deps.db, installationId, 'jira', ciphertext);
  return null;
}

async function stillValid(
  deps: JiraAccessDeps,
  installationId: number,
): Promise<ConnectionSnapshot | null> {
  const current = await getConnectionSnapshot(deps.db, installationId, 'jira', deps.encryptionKey);
  if (!current || current.invalidatedAt) return null;
  const expiresAt = parseTokens(current.secret)?.expiresAt;
  if (!expiresAt || Date.parse(expiresAt) <= deps.now().getTime()) return null;
  return current;
}

async function refreshConnection(
  deps: JiraAccessDeps,
  jira: NonNullable<JiraAccessDeps['jira']>,
  installationId: number,
  stale: ConnectionSnapshot,
): Promise<ConnectionSnapshot | null> {
  let used = stale.ciphertext;
  try {
    return await rotateConnectionSecret(
      deps.db,
      installationId,
      'jira',
      deps.encryptionKey,
      async (secret, ciphertext) => {
        used = ciphertext;
        const tokens = parseTokens(secret);
        if (!tokens) throw new UnreadableJiraConnection();
        if (!needsRefresh(tokens, deps.now())) return null;
        const next = await refreshJiraToken(
          {
            clientId: jira.clientId,
            clientSecret: jira.clientSecret,
            refreshToken: tokens.refreshToken,
          },
          jira.fetch,
        );
        return JSON.stringify({ ...next, refreshToken: next.refreshToken ?? tokens.refreshToken });
      },
    );
  } catch (error) {
    if (error instanceof UnreadableJiraConnection) {
      return invalidate(deps, installationId, used, 'jira connection unreadable', error);
    }
    if (error instanceof JiraAuthError) {
      return invalidate(deps, installationId, used, 'jira token refresh rejected', error);
    }
    logError('jira token refresh failed', error, { installationId: String(installationId) });
    const current = await stillValid(deps, installationId);
    if (current) return current;
    throw error;
  }
}

export async function jiraClientFor(
  deps: JiraAccessDeps,
  installationId: number,
): Promise<JiraAccess | null> {
  const { jira } = deps;
  if (!jira) return null;
  let connection = await getConnectionSnapshot(deps.db, installationId, 'jira', deps.encryptionKey);
  if (!connection || connection.invalidatedAt) return null;
  let access = readable(connection);
  if (access && needsRefresh(access.tokens, deps.now())) {
    connection = await refreshConnection(deps, jira, installationId, connection);
    if (!connection) return null;
    access = readable(connection);
  }
  if (!access) {
    return invalidate(
      deps,
      installationId,
      connection.ciphertext,
      'jira connection unreadable',
      new UnreadableJiraConnection(),
    );
  }
  const { ciphertext, externalId: cloudId, externalName: name } = connection;
  const onNearLimit = () =>
    logError('jira rate limit near', new Error('near_limit'), {
      installationId: String(installationId),
    });
  const make = (baseUrl: string) =>
    createJiraClient({
      accessToken: access.tokens.accessToken,
      baseUrl,
      fetch: jira.fetch,
      onNearLimit,
    });
  return {
    client: make(jiraApiBase(cloudId)),
    reports: make(ATLASSIAN_API),
    cloudId,
    host: access.host,
    name: name ?? access.host,
    invalidate: () => markConnectionInvalid(deps.db, installationId, 'jira', ciphertext),
  };
}
