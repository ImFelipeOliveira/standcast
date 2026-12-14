import { memberOverrides, type StandcastConfig } from '@standcast/core';
import {
  findMemberByIdentity,
  getConnectionExternalId,
  getInstallation,
  getMemberById,
  listInstallationMembers,
  operationalConfig,
  writeIdentityIfConnected,
} from '@standcast/db';
import { findUserByEmail, LinearAuthError, LinearRateLimitError } from '@standcast/linear';
import type { Deps, WorkerDeps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeams } from '../../teams';
import { jiraClientFor } from '../jira/jira-access';
import { linkJiraByEmail } from '../jira/jira-identity';
import { LinkStopped } from '../tracker/link-stopped';
import { type LinearAccess, linearClientFor } from './linear-access';

export const LINK_TRACKER_IDENTITIES_JOB = 'link-tracker-identities';
export const LINK_TRACKER_IDENTITY_JOB = 'link-tracker-identity';
export const LINK_TRACKER_BATCH = 200;

export type LinkTrackerIdentitiesJob = { installationId: number; afterLogin?: string };
export type LinkTrackerIdentityJob = { installationId: number; memberId: string };

type LinkDeps = Pick<WorkerDeps, 'db' | 'encryptionKey' | 'linear' | 'jira' | 'now'> & {
  env: Pick<Deps['env'], 'linearClientId' | 'linearClientSecret'>;
};

type LinkMember = { id: string; login: string; email: string | null };

type Linker = {
  provider: 'linear' | 'jira';
  connectionId: string;
  link: (member: LinkMember) => Promise<void>;
};

function enqueueRelinkPage(
  deps: Pick<Deps, 'queue'>,
  installationId: number,
  afterLogin?: string,
): Promise<void> {
  const data: LinkTrackerIdentitiesJob =
    afterLogin === undefined ? { installationId } : { installationId, afterLogin };
  return deps.queue.enqueue(LINK_TRACKER_IDENTITIES_JOB, data, {
    singletonKey: `link-tracker:${installationId}:${afterLogin ?? ''}`,
    policy: 'stately',
  });
}

export async function enqueueLinkTrackerIdentities(
  deps: Pick<Deps, 'queue'>,
  installationId: number,
): Promise<void> {
  await enqueueRelinkPage(deps, installationId).catch((error: unknown) => {
    logError('link tracker identities enqueue failed', error, {
      installationId: String(installationId),
    });
  });
}

export async function enqueueLinkTrackerIdentity(
  deps: Pick<Deps, 'queue'>,
  installationId: number,
  memberId: string,
): Promise<void> {
  const data: LinkTrackerIdentityJob = { installationId, memberId };
  await deps.queue
    .enqueue(LINK_TRACKER_IDENTITY_JOB, data, {
      singletonKey: `link-tracker:${installationId}:${memberId}`,
      policy: 'stately',
    })
    .catch((error: unknown) => {
      logError('link tracker identity enqueue failed', error, {
        installationId: String(installationId),
      });
    });
}

export async function configPeople(
  deps: Pick<Deps, 'github' | 'now'>,
  installationId: number,
  owner: string,
  config: StandcastConfig,
): Promise<Set<string>> {
  const teams = await resolveTeams(deps, installationId, owner, config);
  const people = new Set<string>();
  for (const team of teams) {
    for (const login of [...team.memberLogins, ...team.managerLogins])
      people.add(login.toLowerCase());
  }
  return people;
}

async function linkLinear(
  deps: LinkDeps,
  access: LinearAccess,
  installationId: number,
  config: StandcastConfig,
  member: LinkMember,
): Promise<void> {
  const email = memberOverrides(config, member.login).linear ?? member.email;
  let externalId: string | null = null;
  if (email) {
    try {
      externalId = (await findUserByEmail(access.client, email))?.id ?? null;
    } catch (error) {
      if (error instanceof LinearAuthError) {
        await access.invalidate();
        throw new LinkStopped('auth', { cause: error });
      }
      if (error instanceof LinearRateLimitError) {
        throw new LinkStopped('rate_limited', { cause: error });
      }
      throw error;
    }
  }
  const written = await writeIdentityIfConnected(deps.db, {
    installationId,
    memberId: member.id,
    provider: 'linear',
    connectionExternalId: access.organization.id,
    externalId,
  });
  if (!written) throw new LinkStopped('workspace_changed');
}

async function linkersFor(
  deps: LinkDeps,
  installationId: number,
  config: StandcastConfig,
): Promise<{ linkers: Linker[]; failures: unknown[] }> {
  const linkers: Linker[] = [];
  const failures: unknown[] = [];
  const open = async (provider: Linker['provider'], make: () => Promise<Linker | null>) => {
    try {
      const linker = await make();
      if (linker) linkers.push(linker);
    } catch (error) {
      logError('tracker access failed', error, {
        installationId: String(installationId),
        provider,
      });
      failures.push(error);
    }
  };
  await open('linear', async () => {
    const linear = await linearClientFor(deps, installationId);
    return linear
      ? {
          provider: 'linear',
          connectionId: linear.organization.id,
          link: (member) => linkLinear(deps, linear, installationId, config, member),
        }
      : null;
  });
  await open('jira', async () => {
    const jira = await jiraClientFor(deps, installationId);
    return jira
      ? {
          provider: 'jira',
          connectionId: jira.cloudId,
          link: (member) => linkJiraByEmail(deps, jira, installationId, config, member),
        }
      : null;
  });
  return { linkers, failures };
}

const causeOf = (error: unknown) => (error instanceof LinkStopped ? (error.cause ?? error) : error);

async function settled(runs: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(runs);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

export async function linkTrackerIdentity(
  deps: LinkDeps,
  installationId: number,
  memberId: string,
): Promise<void> {
  const extra = { installationId: String(installationId) };
  let member: LinkMember | null;
  let linkers: Linker[];
  try {
    member = await getMemberById(deps.db, memberId);
    const config = operationalConfig(await getInstallation(deps.db, installationId));
    if (!member || !config) return;
    linkers = (await linkersFor(deps, installationId, config)).linkers;
  } catch (error) {
    logError('tracker identity link failed', error, extra);
    return;
  }
  const target = member;
  await settled(
    linkers.map(async (linker) => {
      try {
        await linker.link(target);
      } catch (error) {
        logError('tracker identity link failed', causeOf(error), {
          ...extra,
          provider: linker.provider,
        });
        if (error instanceof LinkStopped && error.reason === 'rate_limited') throw causeOf(error);
      }
    }),
  );
}

async function linkPage(
  deps: LinkDeps,
  installationId: number,
  linker: Linker,
  members: LinkMember[],
): Promise<boolean> {
  const extra = { installationId: String(installationId), provider: linker.provider };
  for (const member of members) {
    const current = await getConnectionExternalId(deps.db, installationId, linker.provider);
    if (current !== linker.connectionId) {
      logError('tracker identity linking stopped', new LinkStopped('workspace_changed'), extra);
      return false;
    }
    try {
      await linker.link(member);
    } catch (error) {
      if (!(error instanceof LinkStopped)) {
        logError('tracker identity link failed', error, extra);
        continue;
      }
      logError('tracker identity linking stopped', causeOf(error), extra);
      if (error.reason === 'rate_limited') throw causeOf(error);
      return false;
    }
  }
  return true;
}

export async function linkTrackerIdentities(
  deps: WorkerDeps,
  installationId: number,
  afterLogin?: string,
): Promise<void> {
  const installation = await getInstallation(deps.db, installationId);
  const config = operationalConfig(installation);
  if (!installation || !config) return;
  const { linkers, failures } = await linkersFor(deps, installationId, config);
  if (linkers.length === 0) {
    if (failures[0]) throw failures[0];
    return;
  }
  const logins = await configPeople(deps, installationId, installation.accountLogin, config);
  const candidates = await listInstallationMembers(deps.db, installationId, {
    logins: [...logins],
    ...(afterLogin === undefined ? {} : { afterLogin }),
    limit: LINK_TRACKER_BATCH,
  });
  const completed: boolean[] = [];
  await settled([
    ...linkers.map(async (linker) => {
      completed.push(await linkPage(deps, installationId, linker, candidates));
    }),
    ...failures.map((failure) => Promise.reject(failure)),
  ]);
  const last = candidates[candidates.length - 1];
  if (completed.some(Boolean) && candidates.length === LINK_TRACKER_BATCH && last) {
    await enqueueRelinkPage(deps, installationId, last.login.toLowerCase());
  }
}

export async function loginForLinearUser(
  deps: Pick<Deps, 'db'>,
  installationId: number,
  config: StandcastConfig,
  logins: ReadonlySet<string>,
  user: { id: string; email: string | null },
): Promise<string | null> {
  const email = user.email?.toLowerCase();
  if (email) {
    const matches = Object.entries(config.members)
      .filter(([login, o]) => o.linear?.toLowerCase() === email && logins.has(login.toLowerCase()))
      .map(([login]) => login);
    if (matches.length > 1) {
      logError('linear user matches several config overrides', new Error('ambiguous_override'), {
        installationId: String(installationId),
      });
      return null;
    }
    if (matches[0]) return matches[0].toLowerCase();
  }
  const member = await findMemberByIdentity(deps.db, installationId, 'linear', user.id);
  if (!member || !logins.has(member.login.toLowerCase())) return null;
  return member.login.toLowerCase();
}
