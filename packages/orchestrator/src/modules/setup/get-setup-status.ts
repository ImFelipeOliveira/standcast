import {
  type ChannelCheck,
  type ChatProvider,
  CONFIG_FILE,
  type ConfigError,
  type ConfigRepo,
  hasIdentityOverrides,
  PREFERRED_CONFIG_REPO,
  type StandcastConfig,
  type TeamConfig,
} from '@standcast/core';
import {
  type ApiKeySummary,
  getConnection,
  getConnectionInfo,
  getPendingConnection,
  listApiKeys,
  listFailedPersonDeliveryGroups,
  listFailedTeamDeliveries,
  listGoogleChatSpaces,
  listMemberInstallations,
  type MemberRow,
  operationalConfig,
  type PersonFailureGroup,
  type SiteChoice,
  type TeamFailure,
} from '@standcast/db';
import type { RepositorySelection } from '@standcast/github';
import type { Deps } from '../../deps';
import { guarded } from '../../guarded';
import { type TeamNotice, teamResolutionNotices } from '../../teams';
import { authorizeInstallation } from '../access/authorize-installation';
import { isInstallationAdmin } from '../access/is-installation-admin';
import type { MembershipCheck } from '../access/org-context';
import { isChannelLinked } from '../chat/chat';
import { loadWebhookOverview, type WebhookOverview } from './webhook-endpoints';

const TEAM_FAILURE_LIMIT = 5;
const PERSON_FAILURE_GROUP_LIMIT = 10;
const TEAM_NOTICES_TIMEOUT_MS = 3000;

export type SetupStatus = {
  installationId: number;
  owner: string;
  installations: { id: number; owner: string }[];
  login: string;
  admin: boolean;
  config:
    | { status: 'configured' }
    | { status: 'invalid'; errors: ConfigError[]; lastValid: boolean }
    | { status: 'unconfigured'; reason: string };
  accessWarning: string | null;
  configRepo:
    | { exists: true; name: ConfigRepo; defaultBranch: string }
    | {
        exists: false;
        name: ConfigRepo;
        repositorySelection: RepositorySelection | null;
        installationSettingsUrl: string;
      };
  slack: { connected: false } | { connected: true; workspace: string };
  googleChat: { available: boolean; spaces: { name: string; displayName: string }[] };
  linear:
    | { connected: false }
    | { connected: true; workspace: string; urlKey: string; invalid: boolean };
  jira:
    | { available: false }
    | { available: true; connected: false; choices: SiteChoice[] }
    | {
        available: true;
        connected: true;
        site: string;
        host: string;
        invalid: boolean;
        invalidSince: string | null;
        choices: SiteChoice[];
      };
  trackerNotices: TrackerNotice[];
  teamNotices: TeamNotice[];
  configNotices: ConfigNotice[];
  teams: SetupTeam[];
  configFileUrl: string | null;
  teamFailures: TeamFailure[];
  personFailures: PersonFailureGroup[];
  apiKeys: { manage: false } | { manage: true; keys: ApiKeySummary[] };
  webhooks: { manage: false } | ({ manage: true } & WebhookOverview);
  supportEmail: string;
};

export type SetupTeam = {
  name: string;
  channel: string | null;
  chat: ChatProvider;
  remindAt: string;
  digestAt: string;
  tracker: 'linear' | 'jira' | null;
};

function setupTeams(config: StandcastConfig | null): SetupTeam[] {
  return (config?.teams ?? []).map((team) => ({
    name: team.name,
    channel: team.chat.channel || null,
    chat: team.chat.provider,
    remindAt: team.remindAt,
    digestAt: team.digestAt,
    tracker: team.tracker?.provider ?? null,
  }));
}

function configFileUrl(
  owner: string,
  configRepo: SetupStatus['configRepo'],
  config: SetupStatus['config'],
): string | null {
  if (!configRepo.exists || config.status === 'unconfigured') return null;
  const branch = configRepo.defaultBranch.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(configRepo.name)}/blob/${branch}/${CONFIG_FILE}`;
}

export type TrackerNotice = 'linear_not_connected' | 'jira_not_connected' | 'jira_unavailable';

function trackerNotices(
  config: StandcastConfig | null,
  linear: SetupStatus['linear'],
  jira: SetupStatus['jira'],
): TrackerNotice[] {
  const providers = new Set(config?.teams.map((team) => team.tracker?.provider) ?? []);
  const notices: TrackerNotice[] = [];
  if (providers.has('linear') && !linear.connected) notices.push('linear_not_connected');
  if (providers.has('jira') && !jira.available) notices.push('jira_unavailable');
  if (providers.has('jira') && jira.available && !jira.connected) {
    notices.push('jira_not_connected');
  }
  return notices;
}

export type ConfigNotice = 'public_identity_overrides';

type ConfigLocation = { repo: SetupStatus['configRepo']; public: boolean };

type InstallationAccount = {
  id: number;
  accountLogin: string;
  accountType: 'Organization' | 'User';
};

function installationSettingsUrl(account: InstallationAccount): string {
  return account.accountType === 'User'
    ? `https://github.com/settings/installations/${account.id}`
    : `https://github.com/organizations/${encodeURIComponent(account.accountLogin)}/settings/installations/${account.id}`;
}

async function findConfigRepo(deps: Deps, account: InstallationAccount): Promise<ConfigLocation> {
  const octokit = await deps.github.installationOctokit(account.id);
  const source = await deps.github.fetchConfigSource(octokit, account.accountLogin);
  const repository = source.repository;
  if (!repository) {
    const repositorySelection = await deps.github
      .fetchRepositorySelection(octokit)
      .catch(() => null);
    return {
      repo: {
        exists: false,
        name: PREFERRED_CONFIG_REPO,
        repositorySelection,
        installationSettingsUrl: installationSettingsUrl(account),
      },
      public: false,
    };
  }
  return {
    repo: { exists: true, name: repository.name, defaultBranch: repository.defaultBranch },
    public: source.found && !repository.private,
  };
}

function configNotices(config: StandcastConfig | null, location: ConfigLocation): ConfigNotice[] {
  if (!config || !location.public || !hasIdentityOverrides(config)) return [];
  return ['public_identity_overrides'];
}

async function safeTeamNotices(
  deps: Deps,
  installationId: number,
  owner: string,
  config: StandcastConfig | null,
): Promise<TeamNotice[]> {
  if (!config) return [];
  return guarded(
    teamResolutionNotices(deps, installationId, owner, config),
    [],
    TEAM_NOTICES_TIMEOUT_MS,
    'setup team resolution failed',
    { installationId: String(installationId) },
  );
}

const CHANNEL_NOTICES: Record<
  ChatProvider,
  Record<Exclude<ChannelCheck, 'ok'>, TeamNotice['kind']>
> = {
  slack: { not_found: 'channel_not_found', not_member: 'channel_not_member' },
  'google-chat': { not_found: 'space_not_found', not_member: 'space_not_member' },
};

async function linkedTeams(
  deps: Deps,
  installationId: number,
  provider: ChatProvider,
  teams: TeamConfig[],
): Promise<{ linked: TeamConfig[]; unlinked: TeamConfig[] }> {
  const channels = [...new Set(teams.map((team) => team.chat.channel))];
  const flags = await Promise.all(
    channels.map((channel) => isChannelLinked(deps, installationId, provider, channel)),
  );
  const linkedChannels = new Set(channels.filter((_, i) => flags[i]));
  return {
    linked: teams.filter((team) => linkedChannels.has(team.chat.channel)),
    unlinked: teams.filter((team) => !linkedChannels.has(team.chat.channel)),
  };
}

async function providerChannelNotices(
  deps: Deps,
  installationId: number,
  provider: ChatProvider,
  teams: TeamConfig[],
): Promise<TeamNotice[]> {
  if (provider === 'google-chat' && !deps.googleChatAvailable) return [];
  const { linked, unlinked } = await linkedTeams(deps, installationId, provider, teams);
  const unlinkedNotices: TeamNotice[] = unlinked.map((team) => ({
    team: team.name,
    reference: team.chat.channel,
    kind: 'space_not_linked',
  }));
  if (linked.length === 0) return unlinkedNotices;
  const chat = await deps.chatFor(installationId, provider);
  if (!chat) return unlinkedNotices;
  const channels = [...new Set(linked.map((team) => team.chat.channel))];
  const checks = await Promise.all(
    channels.map((channel) =>
      guarded<ChannelCheck | null>(
        chat.checkChannel(channel),
        null,
        TEAM_NOTICES_TIMEOUT_MS,
        'setup channel check failed',
        { installationId: String(installationId), channel },
      ),
    ),
  );
  const results = new Map<string, ChannelCheck | null>();
  channels.forEach((channel, i) => {
    results.set(channel, checks[i] ?? null);
  });
  const checked = linked.flatMap((team): TeamNotice[] => {
    const result = results.get(team.chat.channel);
    if (!result || result === 'ok') return [];
    return [
      { team: team.name, reference: team.chat.channel, kind: CHANNEL_NOTICES[provider][result] },
    ];
  });
  return [...unlinkedNotices, ...checked];
}

async function channelNotices(
  deps: Deps,
  installationId: number,
  config: StandcastConfig,
): Promise<TeamNotice[]> {
  const byProvider = new Map<ChatProvider, TeamConfig[]>();
  for (const team of config.teams) {
    if (!team.chat.channel) continue;
    byProvider.set(team.chat.provider, [...(byProvider.get(team.chat.provider) ?? []), team]);
  }
  const notices = await Promise.all(
    [...byProvider].map(([provider, teams]) =>
      providerChannelNotices(deps, installationId, provider, teams),
    ),
  );
  const order = new Map(config.teams.map((team, i) => [team.name, i]));
  return notices.flat().sort((a, b) => (order.get(a.team) ?? 0) - (order.get(b.team) ?? 0));
}

async function safeChannelNotices(
  deps: Deps,
  installationId: number,
  config: StandcastConfig | null,
): Promise<TeamNotice[]> {
  if (!config) return [];
  return guarded(
    channelNotices(deps, installationId, config),
    [],
    TEAM_NOTICES_TIMEOUT_MS * 2,
    'setup channel check failed',
    { installationId: String(installationId) },
  );
}

export async function getSetupStatus(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  installationId: number | undefined,
): Promise<SetupStatus> {
  const { member: current, installation } = await authorizeInstallation(
    deps,
    isMember,
    member,
    installationId,
  );
  const operational = operationalConfig(installation);
  const teamNoticesPromise = safeTeamNotices(
    deps,
    installation.id,
    installation.accountLogin,
    operational,
  );
  const channelNoticesPromise = safeChannelNotices(deps, installation.id, operational);
  const admin = await isInstallationAdmin(deps, installation.id, current).catch(() => false);
  const [
    configLocation,
    connection,
    linearConnection,
    jiraConnection,
    jiraPending,
    teamFailures,
    personFailures,
    linked,
    googleChatSpaces,
  ] = await Promise.all([
    findConfigRepo(deps, installation),
    getConnection(deps.db, installation.id, 'slack', deps.encryptionKey),
    getConnectionInfo(deps.db, installation.id, 'linear'),
    deps.jira ? getConnectionInfo(deps.db, installation.id, 'jira') : null,
    deps.jira && admin
      ? getPendingConnection(deps.db, installation.id, 'jira', deps.encryptionKey, deps.now())
      : null,
    listFailedTeamDeliveries(deps.db, installation.id, TEAM_FAILURE_LIMIT),
    listFailedPersonDeliveryGroups(deps.db, installation.id, PERSON_FAILURE_GROUP_LIMIT),
    listMemberInstallations(deps.db, current.id),
    listGoogleChatSpaces(deps.db, installation.id),
  ]);
  const [apiKeys, webhooks]: [SetupStatus['apiKeys'], SetupStatus['webhooks']] = admin
    ? await Promise.all([
        listApiKeys(deps.db, installation.id).then((keys) => ({ manage: true as const, keys })),
        loadWebhookOverview(deps.db, installation.id).then((overview) => ({
          manage: true as const,
          ...overview,
        })),
      ])
    : [{ manage: false }, { manage: false }];
  const config: SetupStatus['config'] =
    installation.status === 'configured'
      ? { status: 'configured' }
      : installation.status === 'invalid'
        ? {
            status: 'invalid',
            errors: installation.configErrors ?? [],
            lastValid: operationalConfig(installation) !== null,
          }
        : { status: 'unconfigured', reason: installation.unconfiguredReason ?? 'no_repo' };
  const linear: SetupStatus['linear'] = linearConnection
    ? {
        connected: true,
        workspace: linearConnection.externalName ?? linearConnection.externalId,
        urlKey: linearConnection.externalKey ?? '',
        invalid: linearConnection.invalidatedAt !== null || !linearConnection.externalKey,
      }
    : { connected: false };
  const choices = jiraPending?.choices ?? [];
  const jira: SetupStatus['jira'] = !deps.jira
    ? { available: false }
    : jiraConnection
      ? {
          available: true,
          connected: true,
          site: jiraConnection.externalName ?? jiraConnection.externalId,
          host: jiraConnection.externalKey ?? '',
          invalid: jiraConnection.invalidatedAt !== null,
          invalidSince: jiraConnection.invalidatedAt?.toISOString() ?? null,
          choices,
        }
      : { available: true, connected: false, choices };
  const teamNotices = [...(await teamNoticesPromise), ...(await channelNoticesPromise)];
  return {
    installationId: installation.id,
    owner: installation.accountLogin,
    installations: linked
      .map((i) => ({ id: i.installationId, owner: i.accountLogin }))
      .sort((a, b) => a.owner.localeCompare(b.owner, 'en', { sensitivity: 'base' })),
    login: current.login,
    admin,
    config,
    accessWarning: installation.accessWarning,
    configRepo: configLocation.repo,
    slack: connection
      ? { connected: true, workspace: connection.externalName ?? connection.externalId }
      : { connected: false },
    googleChat: { available: deps.googleChatAvailable === true, spaces: googleChatSpaces },
    linear,
    jira,
    trackerNotices: trackerNotices(operational, linear, jira),
    teamNotices,
    configNotices: configNotices(operational, configLocation),
    teams: setupTeams(operational),
    configFileUrl: configFileUrl(installation.accountLogin, configLocation.repo, config),
    teamFailures,
    personFailures,
    apiKeys,
    webhooks,
    supportEmail: deps.env.supportEmail,
  };
}
