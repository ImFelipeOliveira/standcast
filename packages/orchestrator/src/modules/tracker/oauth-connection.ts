import {
  type ConnectionSnapshot,
  getConnectionSnapshot,
  markConnectionInvalid,
  rotateConnectionSecret,
} from '@standcast/db';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';

const REFRESH_WINDOW_MS = 5 * 60 * 1000;

export type OAuthTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
};

export type OAuthConnectionDeps = Pick<Deps, 'db' | 'encryptionKey' | 'now'>;

export type OAuthProvider = {
  name: 'linear' | 'jira';
  refresh: (refreshToken: string) => Promise<OAuthTokens>;
  isAuthError: (error: unknown) => boolean;
  afterRefresh?: (
    connection: ConnectionSnapshot,
    accessToken: string,
  ) => Promise<ConnectionSnapshot>;
};

export type OAuthConnection = {
  tokens: OAuthTokens;
  externalId: string;
  externalName: string | null;
  externalKey: string;
  invalidate: () => Promise<void>;
};

const stringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function parseTokens(secret: string): OAuthTokens | null {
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
  tokens: OAuthTokens,
  now: Date,
  force = false,
): tokens is OAuthTokens & { refreshToken: string } {
  if (tokens.refreshToken === null) return false;
  if (force) return true;
  if (tokens.expiresAt === null) return false;
  return Date.parse(tokens.expiresAt) - now.getTime() <= REFRESH_WINDOW_MS;
}

class UnreadableConnection extends Error {
  constructor(provider: string) {
    super(`invalid stored ${provider} connection`);
    this.name = 'UnreadableConnection';
  }
}

function readable(connection: ConnectionSnapshot) {
  const tokens = parseTokens(connection.secret);
  if (!tokens || !connection.externalKey) return null;
  return { tokens, externalKey: connection.externalKey };
}

async function invalidate(
  deps: OAuthConnectionDeps,
  provider: OAuthProvider,
  installationId: number,
  ciphertext: string,
  label: string,
  error: unknown,
): Promise<null> {
  logError(`${provider.name} ${label}`, error, { installationId: String(installationId) });
  await markConnectionInvalid(deps.db, installationId, provider.name, ciphertext);
  return null;
}

async function stillValid(
  deps: OAuthConnectionDeps,
  provider: OAuthProvider,
  installationId: number,
): Promise<ConnectionSnapshot | null> {
  const current = await getConnectionSnapshot(
    deps.db,
    installationId,
    provider.name,
    deps.encryptionKey,
  );
  if (!current || current.invalidatedAt) return null;
  const expiresAt = parseTokens(current.secret)?.expiresAt;
  if (!expiresAt || Date.parse(expiresAt) <= deps.now().getTime()) return null;
  return current;
}

async function refreshConnection(
  deps: OAuthConnectionDeps,
  provider: OAuthProvider,
  installationId: number,
  stale: ConnectionSnapshot,
  force = false,
): Promise<ConnectionSnapshot | null> {
  let used = stale.ciphertext;
  let rotatedAccessToken: string | null = null;
  let connection: ConnectionSnapshot | null;
  try {
    connection = await rotateConnectionSecret(
      deps.db,
      installationId,
      provider.name,
      deps.encryptionKey,
      async (secret, ciphertext) => {
        used = ciphertext;
        if (force && ciphertext !== stale.ciphertext) return null;
        const tokens = parseTokens(secret);
        if (!tokens) throw new UnreadableConnection(provider.name);
        if (!needsRefresh(tokens, deps.now(), force)) return null;
        const next = await provider.refresh(tokens.refreshToken);
        rotatedAccessToken = next.accessToken;
        return JSON.stringify({ ...next, refreshToken: next.refreshToken ?? tokens.refreshToken });
      },
    );
  } catch (error) {
    if (error instanceof UnreadableConnection) {
      return invalidate(deps, provider, installationId, used, 'connection unreadable', error);
    }
    if (provider.isAuthError(error)) {
      return invalidate(deps, provider, installationId, used, 'token refresh rejected', error);
    }
    logError(`${provider.name} token refresh failed`, error, {
      installationId: String(installationId),
    });
    if (force) return null;
    const current = await stillValid(deps, provider, installationId);
    if (current) return current;
    throw error;
  }
  if (!connection || rotatedAccessToken === null) return connection;
  if (parseTokens(connection.secret)?.accessToken !== rotatedAccessToken) return connection;
  return provider.afterRefresh ? provider.afterRefresh(connection, rotatedAccessToken) : connection;
}

export async function openOAuthConnection(
  deps: OAuthConnectionDeps,
  provider: OAuthProvider,
  installationId: number,
): Promise<OAuthConnection | null> {
  let connection = await getConnectionSnapshot(
    deps.db,
    installationId,
    provider.name,
    deps.encryptionKey,
  );
  if (!connection || connection.invalidatedAt) return null;
  let access = readable(connection);
  if (access && needsRefresh(access.tokens, deps.now())) {
    connection = await refreshConnection(deps, provider, installationId, connection);
    if (!connection) return null;
    access = readable(connection);
  }
  if (!access) {
    return invalidate(
      deps,
      provider,
      installationId,
      connection.ciphertext,
      'connection unreadable',
      new UnreadableConnection(provider.name),
    );
  }
  const { ciphertext, externalId, externalName } = connection;
  return {
    tokens: access.tokens,
    externalId,
    externalName,
    externalKey: access.externalKey,
    invalidate: async () => {
      if (access.tokens.refreshToken === null) {
        return markConnectionInvalid(deps.db, installationId, provider.name, ciphertext);
      }
      await refreshConnection(deps, provider, installationId, connection, true);
    },
  };
}
