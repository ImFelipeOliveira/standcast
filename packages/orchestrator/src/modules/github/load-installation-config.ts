import { parseConfig, type StandcastConfig } from '@standcast/core';
import {
  getConnectionInfo,
  getInstallation,
  setInstallationAccessWarning,
  setInstallationConfig,
} from '@standcast/db';
import type { Deps } from '../../deps';
import { invalidateResolvedTeams } from '../../teams';
import { enqueueLinkChatIdentities } from '../chat/link-chat-identities-job';
import { enqueueLinkTrackerIdentities } from '../linear/tracker-identity';

export type ConfigStatus = 'configured' | 'invalid' | 'unconfigured';

export const LOAD_CONFIG_JOB = 'load-config';

export type LoadConfigJob = { installationId: number; owner: string };

type ConfigDeps = Pick<Deps, 'db' | 'github' | 'queue'>;

export async function enqueueLoadConfig(
  deps: Pick<Deps, 'queue'>,
  job: LoadConfigJob,
): Promise<void> {
  await deps.queue.enqueue(LOAD_CONFIG_JOB, job, {
    singletonKey: `load-config:${job.installationId}`,
    policy: 'stately',
  });
}

export async function loadConfig(deps: ConfigDeps, job: LoadConfigJob): Promise<void> {
  const installation = await getInstallation(deps.db, job.installationId);
  if (!installation) return;
  if (installation.accountLogin.toLowerCase() !== job.owner.toLowerCase()) return;
  await loadInstallationConfig(deps, installation.id, installation.accountLogin);
}

export async function loadInstallationConfig(
  deps: ConfigDeps,
  installationId: number,
  owner: string,
): Promise<ConfigStatus> {
  const octokit = await deps.github.installationOctokit(installationId);
  const source = await deps.github.fetchConfigSource(octokit, owner);
  if (!source.found && source.reason === 'no_access') {
    const current = await getInstallation(deps.db, installationId);
    if (current && current.status !== 'unconfigured') {
      await setInstallationAccessWarning(deps.db, installationId, source.reason);
      return current.status;
    }
  }
  if (!source.found) {
    await storeConfig(deps, installationId, { status: 'unconfigured', reason: source.reason });
    return 'unconfigured';
  }
  const parsed = parseConfig(source.source);
  if (!parsed.ok) {
    await storeConfig(deps, installationId, { status: 'invalid', errors: parsed.errors });
    return 'invalid';
  }
  await storeConfig(deps, installationId, { status: 'configured', config: parsed.config });
  await relinkTrackerIdentities(deps, installationId, parsed.config);
  await relinkChatIdentities(deps, installationId);
  return 'configured';
}

async function relinkChatIdentities(deps: ConfigDeps, installationId: number): Promise<void> {
  const connection = await getConnectionInfo(deps.db, installationId, 'slack');
  if (!connection || connection.invalidatedAt) return;
  await enqueueLinkChatIdentities(deps, installationId);
}

async function relinkTrackerIdentities(
  deps: ConfigDeps,
  installationId: number,
  config: StandcastConfig,
): Promise<void> {
  for (const provider of ['linear', 'jira'] as const) {
    if (!config.teams.some((team) => team.tracker?.provider === provider)) continue;
    const connection = await getConnectionInfo(deps.db, installationId, provider);
    if (!connection || connection.invalidatedAt) continue;
    await enqueueLinkTrackerIdentities(deps, installationId);
    return;
  }
}

async function storeConfig(
  deps: ConfigDeps,
  installationId: number,
  state: Parameters<typeof setInstallationConfig>[2],
): Promise<void> {
  await setInstallationConfig(deps.db, installationId, state);
  invalidateResolvedTeams(deps, installationId);
}
