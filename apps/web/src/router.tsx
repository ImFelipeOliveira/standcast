import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router';
import {
  ApiError,
  clearSignInMarker,
  fetchSession,
  SIGN_IN_ERRORS,
  type SignInError,
  safeNext,
  signInUrl,
} from './api/client';
import {
  configQuery,
  orgContextQuery,
  sessionQuery,
  setupStatusQuery,
  useSession,
  useSetupStatus,
} from './api/queries';
import { useT } from './i18n';
import { AccountPage } from './pages/account/AccountPage';
import { BlockersPage } from './pages/blockers/BlockersPage';
import { ChatLinkPage } from './pages/chat-link/ChatLinkPage';
import { ConfigEditor, configEditUrl } from './pages/configuracao/ConfigEditor';
import { ConfiguracaoPage, LoadError } from './pages/configuracao/ConfiguracaoPage';
import { PeopleTab } from './pages/configuracao/PeopleTab';
import { ReportsTab } from './pages/configuracao/ReportsTab';
import { SettingsTabs } from './pages/configuracao/SettingsTabs';
import { GoogleChatSpaceLink, spaceLinkTarget } from './pages/GoogleChatSpaceLink';
import { HistoryPage, type HistorySearch } from './pages/history/HistoryPage';
import { HojePage } from './pages/hoje/HojePage';
import { NoInstallations } from './pages/NoInstallations';
import { Loading, NotFound, RouteError } from './pages/RouteStates';
import { SETUP_MAX_RETRIES, SetupPending } from './pages/SetupPending';
import { SignIn } from './pages/SignIn';
import { AppShell } from './shell/AppShell';
import { Logo } from './shell/Logo';
import { PageHeader } from './shell/PageHeader';
import { teamsOf } from './shell/roles';
import { SectionHeader } from './shell/SectionHeader';
import { ThemeToggle } from './shell/ThemeToggle';

type RouterContext = { queryClient: QueryClient };

function parseInstallationId(value: unknown): number | null {
  const id = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function firstTeam(queryClient: QueryClient, installationId: number): Promise<string | null> {
  try {
    const context = await queryClient.ensureQueryData(orgContextQuery(installationId));
    return teamsOf(context)[0] ?? null;
  } catch {
    return null;
  }
}

async function landing(queryClient: QueryClient, installationId: number): Promise<never> {
  const team = await firstTeam(queryClient, installationId);
  if (team) {
    throw redirect({
      to: '/orgs/$installationId/today',
      params: { installationId },
      search: { team },
      replace: true,
    });
  }
  throw redirect({
    to: '/orgs/$installationId/settings',
    params: { installationId },
    replace: true,
  });
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    const first = session.installations[0];
    if (first) await landing(context.queryClient, first.id);
  },
  component: NoInstallations,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  validateSearch: (
    search: Record<string, unknown>,
  ): { installation_id?: number; resynced?: '1'; retry?: number } => {
    const id = parseInstallationId(search.installation_id);
    const resynced = search.resynced === '1' || search.resynced === 1 ? '1' : undefined;
    const retry = Math.min(SETUP_MAX_RETRIES, Math.max(0, Math.trunc(Number(search.retry)) || 0));
    return {
      ...(id === null ? {} : { installation_id: id }),
      ...(resynced ? { resynced } : {}),
      ...(retry > 0 ? { retry } : {}),
    };
  },
  beforeLoad: async ({ context, search }) => {
    if (search.installation_id === undefined) throw redirect({ to: '/', replace: true });
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    const toSettings = () =>
      redirect({
        to: '/orgs/$installationId/settings',
        params: { installationId: search.installation_id as number },
        replace: true,
      });
    if (session.installations.some((installation) => installation.id === search.installation_id)) {
      throw toSettings();
    }
    if (search.resynced === '1') {
      const linked = await context.queryClient
        .fetchQuery(setupStatusQuery(search.installation_id))
        .then(
          () => true,
          () => false,
        );
      if (linked) {
        await context.queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 });
        throw toSettings();
      }
    }
    if (search.resynced !== '1') {
      throw redirect({
        href: signInUrl(`/setup?installation_id=${search.installation_id}&resynced=1`),
        reloadDocument: true,
      });
    }
  },
  component: function SetupHold() {
    const { installation_id: installationId, retry = 0 } = setupRoute.useSearch();
    if (installationId === undefined) return null;
    return <SetupPending installationId={installationId} retry={retry} />;
  },
});

type SignInSearch = { next?: string; error?: SignInError; signed_out?: 1 };

function parseSignInSearch(search: Record<string, unknown>): SignInSearch {
  const next = safeNext(search.next);
  const error = (SIGN_IN_ERRORS as readonly unknown[]).includes(search.error)
    ? (search.error as SignInError)
    : undefined;
  const signedOut = search.signed_out === 1 || search.signed_out === '1';
  return {
    ...(next === '/' ? {} : { next }),
    ...(error ? { error } : {}),
    ...(signedOut ? { signed_out: 1 as const } : {}),
  };
}

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  validateSearch: parseSignInSearch,
  beforeLoad: async ({ context, search }) => {
    const { next, error } = parseSignInSearch(search);
    if (error) clearSignInMarker();
    const session = await fetchSession({ skipAuthRedirect: true }).catch(() => null);
    if (!session) return;
    context.queryClient.setQueryData(sessionQuery.queryKey, session);
    throw redirect({ href: next ?? '/', replace: true });
  },
  component: function SignInPage() {
    const { next, error, signed_out: signedOut } = parseSignInSearch(signInRoute.useSearch());
    return <SignIn next={next ?? '/'} error={error} signedOut={signedOut === 1} />;
  },
});

const signedOutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/signed-out',
  beforeLoad: () => {
    throw redirect({ to: '/sign-in', search: { signed_out: 1 }, replace: true });
  },
});

const orgRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/orgs/$installationId',
  params: {
    parse: ({ installationId }) => ({ installationId: parseInstallationId(installationId) ?? 0 }),
    stringify: ({ installationId }) => ({ installationId: String(installationId) }),
  },
  beforeLoad: async ({ context, params }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (!session.installations.some((installation) => installation.id === params.installationId)) {
      throw redirect({ to: '/', replace: true });
    }
  },
  component: function OrgLayout() {
    const { installationId } = orgRoute.useParams();
    return <AppShell installationId={installationId} />;
  },
});

const orgIndexRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: '/',
  beforeLoad: ({ context, params }) => landing(context.queryClient, params.installationId),
});

const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/account',
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    const first = session.installations[0];
    if (!first) return;
    throw redirect({
      to: '/orgs/$installationId/account',
      params: { installationId: first.id },
      replace: true,
    });
  },
  component: function StandaloneAccount() {
    return (
      <main className="mx-auto box-border flex min-h-screen max-w-[808px] flex-col gap-6 px-4 pb-12 text-sm leading-normal">
        <AccountPage />
      </main>
    );
  },
});

const chatLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/link/google-chat',
  validateSearch: (search: Record<string, unknown>): { token: string } => ({
    token: typeof search.token === 'string' ? search.token : '',
  }),
  beforeLoad: ({ context }) => context.queryClient.ensureQueryData(sessionQuery),
  component: function GoogleChatLink() {
    const { token } = chatLinkRoute.useSearch();
    const first = useSession().data?.installations[0];
    const page = <ChatLinkPage key={token} token={token} />;
    if (first) return <AppShell installationId={first.id}>{page}</AppShell>;
    return (
      <main className="mx-auto box-border flex min-h-screen max-w-xl flex-col gap-6 px-4 py-10 text-sm leading-normal">
        <div className="flex items-center gap-2.5">
          <Logo />
          <ThemeToggle />
        </div>
        {page}
      </main>
    );
  },
});

const spaceLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/link/google-chat-space',
  validateSearch: (search: Record<string, unknown>): { code: string } => ({
    code: typeof search.code === 'string' ? search.code : '',
  }),
  beforeLoad: async ({ context, search }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    const target = spaceLinkTarget(session.installations, search.code);
    if (target.kind === 'redirect') throw redirect({ href: target.to, replace: true });
  },
  component: function GoogleChatSpaceLinkRoute() {
    const { code } = spaceLinkRoute.useSearch();
    const installations = useSession().data?.installations ?? [];
    const page = <GoogleChatSpaceLink code={code} installations={installations} />;
    const first = installations[0];
    if (first) return <AppShell installationId={first.id}>{page}</AppShell>;
    if (code) return page;
    return (
      <main className="mx-auto box-border flex min-h-screen max-w-xl flex-col gap-6 px-4 py-10 text-sm leading-normal">
        <div className="flex items-center gap-2.5">
          <Logo />
          <ThemeToggle />
        </div>
        {page}
      </main>
    );
  },
});

const orgAccountRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'account',
  component: AccountPage,
});

const hojeRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'today',
  validateSearch: (search: Record<string, unknown>): { team?: string } =>
    typeof search.team === 'string' && search.team.length > 0 ? { team: search.team } : {},
  beforeLoad: async ({ context, params, search }) => {
    if (search.team === undefined) await landing(context.queryClient, params.installationId);
  },
  component: function Hoje() {
    const { installationId } = orgRoute.useParams();
    const { team } = hojeRoute.useSearch();
    if (!team) return null;
    return (
      <HojePage key={`${installationId}:${team}`} installationId={installationId} team={team} />
    );
  },
});

type BlockersSearch = { state?: 'resolved'; team?: string };

function parseBlockersSearch(search: Record<string, unknown>): BlockersSearch {
  return {
    ...(search.state === 'resolved' ? { state: 'resolved' as const } : {}),
    ...(typeof search.team === 'string' && search.team.length > 0 ? { team: search.team } : {}),
  };
}

const blockersRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'blockers',
  validateSearch: parseBlockersSearch,
  component: function Blockers() {
    const { installationId } = orgRoute.useParams();
    const { state, team } = parseBlockersSearch(blockersRoute.useSearch());
    return (
      <BlockersPage
        key={`${installationId}:${team ?? ''}`}
        installationId={installationId}
        tab={state === 'resolved' ? 'resolved' : 'open'}
        team={team}
      />
    );
  },
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function parseHistorySearch(search: Record<string, unknown>): Partial<HistorySearch> {
  const text = (value: unknown) =>
    typeof value === 'string' && value.length > 0 ? value : undefined;
  const day = (value: unknown) =>
    typeof value === 'string' && DAY.test(value) ? value : undefined;
  const tab = search.tab === 'search' || search.tab === 'shipped' ? search.tab : undefined;
  const parsed = {
    team: text(search.team),
    tab,
    date: day(search.date),
    q: text(search.q),
    from: day(search.from),
    to: day(search.to),
  };
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => value !== undefined),
  ) as Partial<HistorySearch>;
}

const historicoRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'history',
  validateSearch: parseHistorySearch,
  beforeLoad: async ({ context, params, search }) => {
    if (parseHistorySearch(search).team) return;
    const team = await firstTeam(context.queryClient, params.installationId);
    if (!team) return;
    throw redirect({
      to: '/orgs/$installationId/history',
      params,
      search: { ...parseHistorySearch(search), team },
      replace: true,
    });
  },
  component: function History() {
    const t = useT();
    const { installationId } = orgRoute.useParams();
    const search = parseHistorySearch(historicoRoute.useSearch());
    if (!search.team) {
      return (
        <>
          <SectionHeader />
          <p className="m-0 text-muted">{t('history.noTeams')}</p>
        </>
      );
    }
    return (
      <HistoryPage
        key={`${installationId}:${search.team}`}
        installationId={installationId}
        search={{ ...search, team: search.team, tab: search.tab ?? 'digests' }}
      />
    );
  },
});

const configuracaoRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'settings',
  validateSearch: (
    search: Record<string, unknown>,
  ): { connected?: 'slack' | 'linear' | 'jira'; link_code?: string } => ({
    ...(search.connected === 'slack' || search.connected === 'linear' || search.connected === 'jira'
      ? { connected: search.connected }
      : {}),
    ...(typeof search.link_code === 'string' && search.link_code.length > 0
      ? { link_code: search.link_code }
      : {}),
  }),
  component: function Configuracao() {
    const { installationId } = orgRoute.useParams();
    const { connected, link_code: linkCode } = configuracaoRoute.useSearch();
    return (
      <ConfiguracaoPage
        key={installationId}
        installationId={installationId}
        connected={connected}
        linkCode={linkCode}
        tabs={<SettingsTabs installationId={installationId} current="general" />}
      />
    );
  },
});

const settingsPeopleRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'settings/people',
  component: function SettingsPeople() {
    const t = useT();
    const { installationId } = orgRoute.useParams();
    return (
      <>
        <PageHeader
          title={t('setup.heading')}
          actions={<SettingsTabs installationId={installationId} current="people" />}
        />
        <PeopleTab installationId={installationId} />
      </>
    );
  },
});

const settingsConfigRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'settings/config',
  beforeLoad: ({ context, params, cause }) => {
    if (cause !== 'enter') return;
    context.queryClient.removeQueries({
      queryKey: configQuery(params.installationId).queryKey,
      exact: true,
    });
  },
  component: function SettingsConfig() {
    const t = useT();
    const { installationId } = orgRoute.useParams();
    const setup = useSetupStatus(installationId);
    const status = setup.data;
    return (
      <>
        <PageHeader
          title={t('setup.heading')}
          actions={<SettingsTabs installationId={installationId} current="config" />}
        />
        {status ? (
          <ConfigEditor
            installationId={installationId}
            spaces={status.googleChat.spaces}
            editUrl={
              status.configRepo.exists
                ? configEditUrl(
                    status.owner,
                    status.configRepo.name,
                    status.configRepo.defaultBranch,
                    status.config.status !== 'unconfigured',
                  )
                : null
            }
          />
        ) : setup.isError && !(setup.error instanceof ApiError && setup.error.status === 401) ? (
          <LoadError header={false} onRetry={() => void setup.refetch()} />
        ) : (
          <Loading header={false} />
        )}
      </>
    );
  },
});

const settingsApiRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'settings/api',
  component: function SettingsApi() {
    const { installationId } = orgRoute.useParams();
    return (
      <ConfiguracaoPage
        key={installationId}
        installationId={installationId}
        tab="api"
        tabs={<SettingsTabs installationId={installationId} current="api" />}
      />
    );
  },
});

const settingsReportsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'settings/reports',
  component: function SettingsReports() {
    const t = useT();
    const { installationId } = orgRoute.useParams();
    return (
      <>
        <PageHeader
          title={t('setup.heading')}
          actions={<SettingsTabs installationId={installationId} current="reports" />}
        />
        <ReportsTab key={installationId} installationId={installationId} />
      </>
    );
  },
});

const legacyTodayRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'hoje',
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/orgs/$installationId/today',
      params,
      search: search as Record<string, unknown>,
      replace: true,
    });
  },
});

const legacyHistoryRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'historico',
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/orgs/$installationId/history', params, replace: true });
  },
});

const legacySettingsRoute = createRoute({
  getParentRoute: () => orgRoute,
  path: 'configuracao',
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/orgs/$installationId/settings',
      params,
      search: search as Record<string, unknown>,
      replace: true,
    });
  },
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  setupRoute,
  signInRoute,
  signedOutRoute,
  accountRoute,
  chatLinkRoute,
  spaceLinkRoute,
  orgRoute.addChildren([
    orgIndexRoute,
    orgAccountRoute,
    hojeRoute,
    blockersRoute,
    historicoRoute,
    configuracaoRoute,
    settingsPeopleRoute,
    settingsApiRoute,
    settingsConfigRoute,
    settingsReportsRoute,
    legacyTodayRoute,
    legacyHistoryRoute,
    legacySettingsRoute,
  ]),
]);

type AppRouterOptions = {
  history?: RouterHistory;
  isServer?: boolean;
  origin?: string;
  scrollRestoration?: boolean;
};

export function createAppRouter(queryClient: QueryClient, options: AppRouterOptions = {}) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPendingComponent: Loading,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: NotFound,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    ...options,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
