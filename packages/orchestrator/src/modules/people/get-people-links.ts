import {
  type ChatProvider,
  memberOverrides,
  type ResolvedTeam,
  type StandcastConfig,
  type TrackerProvider,
} from '@standcast/core';
import {
  getInstallationMemberIds,
  type IdentitySource,
  listMemberIdentities,
  listMemberIdsWithActiveCliSession,
  type MemberRow,
  operationalConfig,
  type Provider,
} from '@standcast/db';
import type { Deps } from '../../deps';
import { resolveTeams } from '../../teams';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';

export type LinkStatus = 'linked' | 'missing';
export type LinkSource = 'config' | 'identity' | 'self' | null;

export type PersonChatLink = { provider: ChatProvider; status: LinkStatus; source: LinkSource };
export type PersonTrackerLink = {
  provider: TrackerProvider;
  status: LinkStatus;
  source: LinkSource;
};

export type PersonLinks = {
  login: string;
  teams: string[];
  managerOf: string[];
  chat: PersonChatLink[];
  tracker: PersonTrackerLink[];
  cli: boolean;
};

export type PeopleLinks = { people: PersonLinks[] };

const CHAT_OVERRIDE = { slack: 'slack', 'google-chat': 'googleChat' } as const;

export type IdentityOf = (provider: Provider) => { source: IdentitySource | null } | null;

function trackerLink(
  provider: TrackerProvider,
  override: boolean,
  identity: { source: IdentitySource | null } | null,
): PersonTrackerLink {
  if (override) return { provider, status: 'linked', source: 'config' };
  if (!identity) return { provider, status: 'missing', source: null };
  return { provider, status: 'linked', source: identity.source === 'self' ? 'self' : 'identity' };
}

export function personLinks(
  config: StandcastConfig,
  teams: readonly ResolvedTeam[],
  login: string,
  identityOf: IdentityOf,
): Omit<PersonLinks, 'cli'> {
  const overrides = memberOverrides(config, login);
  const inTeams = teams.filter((team) => team.memberLogins.includes(login));
  const managed = teams.filter((team) => team.managerLogins.includes(login));
  const related = [...new Set([...inTeams, ...managed])];
  const providers = [...new Set(related.map((team) => team.chat.provider))].sort();
  const trackers = [
    ...new Set(related.flatMap((team) => (team.tracker ? [team.tracker.provider] : []))),
  ].sort();
  return {
    login,
    teams: inTeams.map((team) => team.name).sort((a, b) => a.localeCompare(b)),
    managerOf: managed.map((team) => team.name).sort((a, b) => a.localeCompare(b)),
    chat: providers.map((provider) => {
      if (overrides[CHAT_OVERRIDE[provider]]) {
        return { provider, status: 'linked' as const, source: 'config' as const };
      }
      return identityOf(provider)
        ? { provider, status: 'linked' as const, source: 'identity' as const }
        : { provider, status: 'missing' as const, source: null };
    }),
    tracker: trackers.map((provider) =>
      trackerLink(provider, overrides[provider] !== undefined, identityOf(provider)),
    ),
  };
}

export async function getPeopleLinks(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  installationId: number,
): Promise<PeopleLinks> {
  const { installation } = await requireAdmin(deps, isMember, member, installationId);
  const config = operationalConfig(installation);
  if (!config) return { people: [] };
  const teams = await resolveTeams(deps, installation.id, installation.accountLogin, config);
  const logins = [
    ...new Set(teams.flatMap((team) => [...team.memberLogins, ...team.managerLogins])),
  ].sort((a, b) => a.localeCompare(b));
  const memberIds = await getInstallationMemberIds(deps.db, installation.id, logins);
  const byLogin = new Map([...memberIds.entries()].map(([login, id]) => [login, { id }]));
  const ids = [...memberIds.values()];
  const [identities, cli] = await Promise.all([
    listMemberIdentities(deps.db, installation.id, ids),
    listMemberIdsWithActiveCliSession(deps.db, installation.id, ids, deps.now()),
  ]);
  const linked = new Map(identities.map((row) => [`${row.memberId}:${row.provider}`, row]));
  return {
    people: logins.map((login) => {
      const row = byLogin.get(login);
      return {
        ...personLinks(config, teams, login, (provider) =>
          row ? (linked.get(`${row.id}:${provider}`) ?? null) : null,
        ),
        cli: row ? cli.has(row.id) : false,
      };
    }),
  };
}
