import { type ConnectionSnapshot, updateConnectionDetails } from '@standcast/db';
import {
  createLinearClient,
  getOrganization,
  LinearAuthError,
  type LinearClient,
} from '@standcast/linear';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { openOAuthConnection } from '../tracker/oauth-connection';

export type LinearAccessDeps = Pick<Deps, 'db' | 'encryptionKey' | 'linear' | 'now'> & {
  env: Pick<Deps['env'], 'linearClientId' | 'linearClientSecret'>;
};

export type LinearAccess = {
  client: LinearClient;
  organization: { id: string; urlKey: string };
  invalidate: () => Promise<void>;
};

async function healWorkspace(
  deps: LinearAccessDeps,
  installationId: number,
  connection: ConnectionSnapshot,
  accessToken: string,
): Promise<ConnectionSnapshot> {
  try {
    const organization = await getOrganization(createLinearClient(accessToken, deps.linear.fetch));
    if (organization.id !== connection.externalId) return connection;
    const details = { externalName: organization.name, externalKey: organization.urlKey };
    const updated = await updateConnectionDetails(
      deps.db,
      installationId,
      'linear',
      connection.externalId,
      details,
    );
    return updated ? { ...connection, ...details } : connection;
  } catch (error) {
    logError('linear workspace refresh failed', error, { installationId: String(installationId) });
    return connection;
  }
}

export async function linearClientFor(
  deps: LinearAccessDeps,
  installationId: number,
): Promise<LinearAccess | null> {
  const connection = await openOAuthConnection(
    deps,
    {
      name: 'linear',
      refresh: (refreshToken) =>
        deps.linear.refreshToken(
          {
            clientId: deps.env.linearClientId,
            clientSecret: deps.env.linearClientSecret,
            refreshToken,
          },
          deps.linear.fetch,
        ),
      isAuthError: (error) => error instanceof LinearAuthError,
      afterRefresh: (stored, accessToken) =>
        healWorkspace(deps, installationId, stored, accessToken),
    },
    installationId,
  );
  if (!connection) return null;
  return {
    client: createLinearClient(connection.tokens.accessToken, deps.linear.fetch),
    organization: { id: connection.externalId, urlKey: connection.externalKey },
    invalidate: connection.invalidate,
  };
}
