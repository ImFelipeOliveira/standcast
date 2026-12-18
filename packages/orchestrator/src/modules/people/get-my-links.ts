import {
  getConnectionExternalId,
  listMemberIdentities,
  type MemberRow,
  operationalConfig,
} from '@standcast/db';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { resolveTeams } from '../../teams';
import { authorizeInstallation } from '../access/authorize-installation';
import { findMemberOrg, type MembershipCheck } from '../access/org-context';
import { linkTrackerIdentity } from '../linear/tracker-identity';
import { type PersonChatLink, type PersonTrackerLink, personLinks } from './get-people-links';

export const INLINE_LINEAR_LOOKUP_MS = 5000;

export type MyLinks = {
  login: string;
  teams: string[];
  email: string | null;
  chat: PersonChatLink[];
  tracker: PersonTrackerLink[];
};

async function lookUpTrackersInline(
  deps: Deps,
  installationId: number,
  memberId: string,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([
      linkTrackerIdentity(deps, installationId, memberId).catch((error: unknown) => {
        logError('inline tracker lookup failed', error, {
          installationId: String(installationId),
        });
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getMyLinks(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  org: string,
  timeoutMs = INLINE_LINEAR_LOOKUP_MS,
): Promise<MyLinks> {
  const entry = await findMemberOrg(deps, member, org);
  const { member: current, installation } = await authorizeInstallation(
    deps,
    isMember,
    member,
    entry.installationId,
  );
  const login = current.login.toLowerCase();
  const config = operationalConfig(installation);
  if (!config) return { login, teams: [], email: current.email, chat: [], tracker: [] };
  const teams = await resolveTeams(deps, installation.id, installation.accountLogin, config);
  const compute = async () => {
    const identities = await listMemberIdentities(deps.db, installation.id, [current.id]);
    const linked = new Map(identities.map((row) => [row.provider, row]));
    return personLinks(config, teams, login, (provider) => linked.get(provider) ?? null);
  };
  let links = await compute();
  const missing = links.tracker.filter((link) => link.status === 'missing');
  const connected = await Promise.all(
    missing.map((link) => getConnectionExternalId(deps.db, installation.id, link.provider)),
  );
  if (connected.some(Boolean)) {
    await lookUpTrackersInline(deps, installation.id, current.id, timeoutMs);
    links = await compute();
  }
  return {
    login,
    teams: links.teams,
    email: current.email,
    chat: links.chat,
    tracker: links.tracker,
  };
}
