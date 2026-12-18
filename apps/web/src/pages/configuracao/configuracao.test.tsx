import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { SetupStatus } from '@standcast/orchestrator';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError, apiUrl, forgetSession, type OrgContext } from '../../api/client';
import {
  type CreatedApiKey,
  useChooseJiraSite,
  useCreateApiKey,
  useDisconnectJira,
  useLinkGoogleChatSpace,
  useUnlinkGoogleChatSpace,
} from '../../api/mutations';
import { createQueryClient, orgContextQuery, setupStatusQuery } from '../../api/queries';
import { applyLang, translate } from '../../i18n';
import { ApiKeys } from './ApiKeys';
import { ConfiguracaoPage } from './ConfiguracaoPage';
import { formatDate, linkErrorMessage } from './labels';

const originalFetch = globalThis.fetch;

type Notice = SetupStatus['teamNotices'][number];

const createdAt = new Date('2026-10-20T12:00:00Z');

function baseStatus(overrides: Partial<SetupStatus> = {}): SetupStatus {
  return {
    installationId: 11,
    owner: 'acme',
    installations: [{ id: 11, owner: 'acme' }],
    login: 'ana',
    admin: false,
    config: { status: 'configured' },
    accessWarning: null,
    configRepo: { exists: true, name: '.github', defaultBranch: 'main' },
    slack: { connected: true, workspace: 'acme-hq' },
    googleChat: { available: false, spaces: [] },
    linear: { connected: false },
    jira: { available: false },
    trackerNotices: [],
    teamNotices: [],
    configNotices: [],
    teams: [
      {
        name: 'backend',
        channel: '#daily-backend',
        chat: 'slack',
        remindAt: '09:00',
        digestAt: '10:00',
        tracker: 'linear',
      },
      {
        name: 'plataforma',
        channel: '#daily-plataforma',
        chat: 'slack',
        remindAt: '09:30',
        digestAt: '10:30',
        tracker: null,
      },
    ],
    configFileUrl: 'https://github.com/acme/.github/blob/main/standcast.yml',
    teamFailures: [],
    personFailures: [],
    apiKeys: { manage: false },
    webhooks: { manage: false },
    supportEmail: 'support@standcast.app',
    ...overrides,
  };
}

function adminStatus(overrides: Partial<SetupStatus> = {}): SetupStatus {
  return baseStatus({
    admin: true,
    apiKeys: {
      manage: true,
      keys: [
        {
          id: 'key-1',
          name: 'BI interno',
          prefix: 'abc123',
          scopes: ['dailies:read', 'blockers:read'],
          createdAt,
          lastUsedAt: null,
          revokedAt: null,
        },
      ],
    },
    webhooks: {
      manage: true,
      endpoints: [
        {
          id: 'hook-1',
          url: 'https://hooks.acme.dev/standcast',
          events: ['daily.submitted', 'blocker.opened'],
          active: true,
          disabledReason: null,
          consecutiveFailures: 0,
          createdAt,
        },
      ],
      deliveries: [],
    },
    ...overrides,
  });
}

const memberContext: OrgContext = { admin: false, managerOf: [], memberOf: ['backend'] };
const adminContext: OrgContext = { admin: true, managerOf: [], memberOf: [] };

function wire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function seeded(status: SetupStatus, context: OrgContext): QueryClient {
  const queryClient = createQueryClient();
  queryClient.setQueryData(setupStatusQuery(status.installationId).queryKey, wire(status));
  queryClient.setQueryData(orgContextQuery(status.installationId).queryKey, context);
  return queryClient;
}

function renderPage(
  status: SetupStatus,
  context: OrgContext = memberContext,
  connected?: 'slack' | 'linear' | 'jira',
  tab: 'general' | 'api' = 'general',
  linkCode?: string,
): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={seeded(status, context)}>
      <ConfiguracaoPage
        installationId={status.installationId}
        connected={connected}
        tab={tab}
        linkCode={linkCode}
      />
    </QueryClientProvider>,
  );
}

type CreateApiKey = ReturnType<typeof useCreateApiKey>['mutateAsync'];

function CreateHarness({ onReady }: { onReady: (create: CreateApiKey) => void }) {
  onReady(useCreateApiKey(11).mutateAsync);
  return null;
}

type LinkSpace = ReturnType<typeof useLinkGoogleChatSpace>['mutateAsync'];
type UnlinkSpace = ReturnType<typeof useUnlinkGoogleChatSpace>['mutateAsync'];

function GoogleChatHarness({
  onReady,
}: {
  onReady: (link: LinkSpace, unlink: UnlinkSpace) => void;
}) {
  onReady(useLinkGoogleChatSpace(11).mutateAsync, useUnlinkGoogleChatSpace(11).mutateAsync);
  return null;
}

type ChooseSite = ReturnType<typeof useChooseJiraSite>['mutateAsync'];
type Disconnect = ReturnType<typeof useDisconnectJira>['mutateAsync'];

function JiraHarness({
  onReady,
}: {
  onReady: (choose: ChooseSite, disconnect: Disconnect) => void;
}) {
  onReady(useChooseJiraSite(11).mutateAsync, useDisconnectJira(11).mutateAsync);
  return null;
}

const jiraTeams: SetupStatus['teams'] = [
  {
    name: 'backend',
    channel: '#daily-backend',
    chat: 'slack',
    remindAt: '09:00',
    digestAt: '10:00',
    tracker: 'jira',
  },
];

const jiraSites = [
  { cloudId: 'c-1', name: 'acme', host: 'acme.atlassian.net' },
  { cloudId: 'c-2', name: 'acme-labs', host: 'acme-labs.atlassian.net' },
];

const jiraConnected: Extract<SetupStatus['jira'], { connected: true }> = {
  available: true,
  connected: true,
  site: 'acme',
  host: 'acme.atlassian.net',
  invalid: false,
  invalidSince: null,
  choices: [],
};

function jiraCard(html: string): string {
  const cards = html.split('<article').slice(1);
  return cards.find((card) => card.includes('id="setup-jira"')) ?? '';
}

function googleChatCard(html: string): string {
  const cards = html.split('<article').slice(1);
  return cards.find((card) => card.includes('>Google Chat<')) ?? '';
}

function teamCard(html: string, name: string): string {
  const cards = html.split('<article').slice(1);
  return cards.find((card) => card.includes(`>${name}<`)) ?? '';
}

beforeEach(() => {
  applyLang('pt-BR');
  forgetSession();
  globalThis.fetch = mock(async () =>
    Response.json({ error: { code: 'unexpected', message: 'no' } }, { status: 500 }),
  ) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('configuração', () => {
  test('connected=slack shows a notice in both languages and no secret', () => {
    applyLang('en');
    const en = renderPage(baseStatus(), memberContext, 'slack');
    expect(en).toContain('Slack is connected.');
    expect(en).not.toContain('Linear is connected.');
    expect(en).not.toContain('code=');
    applyLang('pt-BR');
    expect(renderPage(baseStatus(), memberContext, 'slack')).toContain('O Slack está conectado.');
  });

  test('connected=linear shows a notice in both languages and no secret', () => {
    applyLang('en');
    const en = renderPage(baseStatus(), memberContext, 'linear');
    expect(en).toContain('Linear is connected.');
    expect(en).not.toContain('Slack is connected.');
    expect(en).not.toContain('code=');
    applyLang('pt-BR');
    expect(renderPage(baseStatus(), memberContext, 'linear')).toContain('O Linear está conectado.');
  });

  test('no connected param shows neither notice', () => {
    const html = renderPage(baseStatus());
    expect(html).not.toContain('Slack is connected.');
    expect(html).not.toContain('O Slack está conectado.');
    expect(html).not.toContain('Linear is connected.');
    expect(html).not.toContain('O Linear está conectado.');
  });

  test('member sees status but no keys or webhooks', () => {
    const html = renderPage(baseStatus());
    expect(html).toContain('Configuração');
    expect(html).toContain('Instalado em acme');
    expect(html).toContain('Conectado a acme-hq');
    expect(html).toContain('Arquivo standcast.yml');
    expect(html).toContain('Configurado');
    expect(html).toContain('href="https://github.com/acme/.github/blob/main/standcast.yml"');
    expect(html).toContain('Editar no GitHub');
    expect(html).toContain('#daily-backend');
    expect(html).toContain('lembrete 09:00 · consolidado 10:00');
    expect(html).toContain('Só um admin pode conectar ou reconectar o Linear.');
    expect(html).not.toContain('/connect/slack');
    expect(html).not.toContain('/connect/linear');
    expect(html).not.toContain('API keys');
    expect(html).not.toContain('Webhooks');
    expect(html).toContain('href="mailto:support@standcast.app"');
  });

  test('the general tab leaves keys and webhooks to their own tab', () => {
    const html = renderPage(adminStatus(), adminContext);
    expect(html).toContain('Arquivo standcast.yml');
    expect(html).not.toContain('BI interno');
    expect(html).not.toContain('Novo endpoint');
  });

  test('a failed webhook delivery can be redelivered', () => {
    const status = adminStatus();
    if (!status.webhooks.manage) throw new Error('admin');
    const html = renderPage(
      {
        ...status,
        webhooks: {
          ...status.webhooks,
          deliveries: [
            {
              id: 'del-1',
              endpointId: 'hook-1',
              endpointUrl: 'https://hooks.acme.dev/standcast',
              event: 'daily.submitted',
              status: 'failed',
              attempts: 5,
              lastStatusCode: 500,
              lastError: 'timeout',
              createdAt,
            },
          ],
        },
      },
      adminContext,
      undefined,
      'api',
    );
    expect(html).toContain('Reenviar');
  });

  test('a failed delivery of a disabled endpoint offers no redelivery', () => {
    const status = adminStatus();
    if (!status.webhooks.manage) throw new Error('admin');
    const [endpoint] = status.webhooks.endpoints;
    if (!endpoint) throw new Error('endpoint');
    const html = renderPage(
      {
        ...status,
        webhooks: {
          ...status.webhooks,
          endpoints: [{ ...endpoint, active: false, disabledReason: 'failures' }],
          deliveries: [
            {
              id: 'del-1',
              endpointId: 'hook-1',
              endpointUrl: 'https://hooks.acme.dev/standcast',
              event: 'daily.submitted',
              status: 'failed',
              attempts: 8,
              lastStatusCode: null,
              lastError: 'endpoint_disabled',
              createdAt,
            },
          ],
        },
      },
      adminContext,
      undefined,
      'api',
    );
    expect(html).not.toContain('Reenviar');
  });

  test('admin sees keys and webhooks on the API tab', () => {
    const html = renderPage(adminStatus(), adminContext, undefined, 'api');
    expect(html).toContain('API keys');
    expect(html).toContain('BI interno');
    expect(html).toContain('sck_abc123');
    expect(html).toContain('Ler dailies, Ler impedimentos');
    expect(html).toContain('Revogar');
    expect(html).toContain('Nova chave');
    expect(html).toContain('Webhooks');
    expect(html).toContain('https://hooks.acme.dev/standcast');
    expect(html).toContain('Ativo');
    expect(html).toContain('Enviar evento de teste');
    expect(html).toContain('Desativar');
    expect(html).toContain('Novo endpoint');
    expect(html).not.toContain('Só um admin pode');
  });

  test('admin can connect from the general tab', () => {
    const html = renderPage(adminStatus(), adminContext);
    expect(html).toContain(`href="${apiUrl}/connect/slack?installation_id=11"`);
    expect(html).toContain('Reconectar Slack');
    expect(html).toContain(`href="${apiUrl}/connect/linear?installation_id=11"`);
    expect(html).toContain('Conectar o Linear');
  });

  test('invalid config lists errors', () => {
    const html = renderPage(
      baseStatus({
        config: {
          status: 'invalid',
          lastValid: true,
          errors: [{ path: 'teams.0.remind_at', message: 'must be HH:MM' }],
        },
      }),
    );
    expect(html).toContain('O standcast.yml é inválido. Corrija os erros abaixo e faça o commit.');
    expect(html).toContain('Requer atenção');
    expect(html).toContain('O Standcast continua usando a última versão válida até você corrigir.');
    expect(html).toContain('Caminho');
    expect(html).toContain('teams.0.remind_at');
    expect(html).toContain('must be HH:MM');
    expect(html).toContain('min-w-[620px]');
  });

  test('unconfigured config links to create the repository', () => {
    const html = renderPage(
      baseStatus({
        config: { status: 'unconfigured', reason: 'no_repo' },
        configRepo: {
          exists: false,
          name: '.github-private',
          repositorySelection: 'all',
          installationSettingsUrl: 'https://github.com/organizations/acme/settings/installations/7',
        },
        configFileUrl: null,
        teams: [],
      }),
    );
    expect(html).toContain('Ainda não configurado.');
    expect(html).toContain('Nem o repositório .github-private nem o .github existem.');
    expect(html).toContain(
      'href="https://github.com/new?owner=acme&amp;name=.github-private&amp;visibility=private"',
    );
    expect(html).toContain('Criar o repositório .github-private');
    expect(html).not.toContain('Editar no GitHub');
    expect(html).not.toContain('repositórios selecionados');
  });

  test('a missing config repository warns when the app reaches selected repositories only', () => {
    const html = renderPage(
      baseStatus({
        config: { status: 'unconfigured', reason: 'no_repo' },
        configRepo: {
          exists: false,
          name: '.github-private',
          repositorySelection: 'selected',
          installationSettingsUrl: 'https://github.com/organizations/acme/settings/installations/7',
        },
        configFileUrl: null,
        teams: [],
      }),
    );
    expect(html).toContain(
      'O GitHub App do Standcast só tem acesso a repositórios selecionados. Depois de criar o .github-private, adicione-o ao app, ou o Standcast não vai encontrá-lo.',
    );
    expect(html).toContain('href="https://github.com/organizations/acme/settings/installations/7"');
    expect(html).toContain('Escolher repositórios no GitHub');
  });

  test('unconfigured config with a repository links to create the file there', () => {
    const html = renderPage(
      baseStatus({
        config: { status: 'unconfigured', reason: 'no_file' },
        configRepo: { exists: true, name: '.github-private', defaultBranch: 'trunk' },
        configFileUrl: null,
        teams: [],
      }),
    );
    expect(html).toContain(
      'href="https://github.com/acme/.github-private/new/trunk?filename=standcast.yml',
    );
    expect(html).toContain('Criar standcast.yml com o modelo');
  });

  test('the configured repository is named and linked', () => {
    const html = renderPage(
      baseStatus({
        configRepo: { exists: true, name: '.github-private', defaultBranch: 'main' },
        configFileUrl: 'https://github.com/acme/.github-private/blob/main/standcast.yml',
      }),
    );
    expect(html).toContain('no repositório .github-private.');
    expect(html).toContain(
      'href="https://github.com/acme/.github-private/blob/main/standcast.yml"',
    );
  });

  test('identity overrides in a public repository show a notice in both languages', () => {
    const status = baseStatus({ configNotices: ['public_identity_overrides'] });
    const html = renderPage(status);
    expect(html).toContain('O standcast.yml está em um repositório público');
    applyLang('en');
    const english = renderPage(status);
    applyLang('pt-BR');
    expect(english).toContain('standcast.yml is in a public repository');
    expect(renderPage(baseStatus())).not.toContain('repositório público');
  });

  test('channel notice renders on its team', () => {
    const channelNotice: Notice = {
      team: 'plataforma',
      reference: '#daily-plataforma',
      kind: 'channel_not_found',
    };
    const html = renderPage(baseStatus({ teamNotices: [channelNotice] }));
    const notice =
      'Time plataforma: o canal #daily-plataforma do Slack não foi encontrado. Crie o canal ou, se ele for privado, convide o bot do Standcast com /invite @Standcast.';
    expect(teamCard(html, 'plataforma')).toContain(notice);
    expect(teamCard(html, 'plataforma')).toContain('border-warn-line');
    expect(teamCard(html, 'backend')).not.toContain(notice);
    expect(teamCard(html, 'backend')).not.toContain('border-warn-line');
  });

  test('manager team notices say nobody gets manager access through them', () => {
    const notices: Notice[] = [
      { team: 'backend', reference: '@acme/leads', kind: 'managers_missing' },
      { team: 'plataforma', reference: '@acme/big', kind: 'managers_truncated' },
    ];
    const html = renderPage(baseStatus({ teamNotices: notices }));
    expect(teamCard(html, 'backend')).toContain(
      'Time backend: o time @acme/leads do GitHub em managers não foi encontrado nesta organização',
    );
    expect(teamCard(html, 'backend')).toContain('Ninguém recebe acesso de gestor por ele');
    expect(teamCard(html, 'plataforma')).toContain(
      'Time plataforma: o time @acme/big do GitHub em managers é grande demais',
    );
    applyLang('en');
    const english = renderPage(baseStatus({ teamNotices: notices }));
    expect(teamCard(english, 'backend')).toContain(
      'Nobody gets manager access through it until this is fixed.',
    );
    expect(teamCard(english, 'plataforma')).toContain(
      'Team plataforma: the GitHub team @acme/big in managers is too large',
    );
  });

  test('a manager team GitHub did not answer for shows a notice', () => {
    const notices: Notice[] = [
      { team: 'backend', reference: '@acme/leads', kind: 'managers_unavailable' },
    ];
    const html = renderPage(baseStatus({ teamNotices: notices }));
    expect(teamCard(html, 'backend')).toContain(
      'Time backend: o GitHub não respondeu quando o Standcast leu o time @acme/leads do GitHub em managers.',
    );
    expect(teamCard(html, 'plataforma')).not.toContain('@acme/leads');
    applyLang('en');
    const english = renderPage(baseStatus({ teamNotices: notices }));
    expect(teamCard(english, 'backend')).toContain(
      'Team backend: GitHub did not answer when Standcast read the GitHub team @acme/leads in managers.',
    );
  });

  test('secret is not persisted', async () => {
    const status = adminStatus();
    const created: CreatedApiKey = {
      key: {
        id: 'key-2',
        name: 'Notion sync',
        prefix: 'def456',
        scopes: ['digests:read'],
        createdAt,
        lastUsedAt: null,
        revokedAt: null,
      },
      secret: 'sck_def456_supersecret',
    };
    const calls: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/v1/app/session')) {
        return Response.json({ login: 'ana', avatarUrl: 'x', csrf: 'c1', installations: [] });
      }
      return Response.json(wire(created), { status: 201 });
    }) as unknown as typeof fetch;

    const queryClient = seeded(status, adminContext);
    let create: CreateApiKey | undefined;
    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <CreateHarness
          onReady={(mutate) => {
            create = mutate;
          }}
        />
      </QueryClientProvider>,
    );
    const result = await create?.({ name: 'Notion sync', scopes: ['digests:read'] });
    expect(result?.secret).toBe('sck_def456_supersecret');
    expect(calls).toContain(`POST ${apiUrl}/v1/app/orgs/11/api-keys`);
    expect(queryClient.getQueryState(setupStatusQuery(11).queryKey)?.isInvalidated).toBe(true);
    const cached = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cached).not.toContain('supersecret');

    const apiKeys = status.apiKeys.manage ? status.apiKeys : { manage: true as const, keys: [] };
    const withSecret = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <ApiKeys
          installationId={11}
          apiKeys={wire(apiKeys)}
          created={result ?? null}
          onCreated={() => {}}
          onDismiss={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(withSecret).toContain('sck_def456_supersecret');
    expect(withSecret).toContain('Copie agora. Ela não aparece de novo.');
    expect(withSecret).toContain('Copiar');

    const refreshed = adminStatus({
      apiKeys: { manage: true, keys: [...apiKeys.keys, created.key] },
    });
    const html = renderPage(refreshed, adminContext, undefined, 'api');
    expect(html).toContain('Notion sync');
    expect(html).toContain('sck_def456');
    expect(html).not.toContain('supersecret');
    expect(html).not.toContain('Copie agora. Ela não aparece de novo.');
  });

  test('failed delivery reason is translated', () => {
    const status = baseStatus({
      teamFailures: [
        {
          kind: 'digest',
          team: 'plataforma',
          date: '2026-11-02',
          at: new Date('2026-11-02T13:00:00Z'),
          error: 'channel_not_found: the channel was not found',
        },
      ],
      personFailures: [
        {
          kind: 'reminder',
          error: 'user_not_found: the Slack user was not found',
          count: 3,
          lastAt: new Date('2026-11-02T12:00:00Z'),
        },
      ],
    });
    const html = renderPage(status);
    expect(html).toContain('Últimas entregas com falha');
    expect(html).toContain('Consolidado');
    expect(html).toContain('channel_not_found');
    expect(html).toContain('O canal ou espaço do chat não foi encontrado.');
    expect(html).not.toContain('the channel was not found');
    expect(html).toContain('Lembrete');
    expect(html).toContain('A pessoa não foi encontrada no chat.');
    expect(html).toContain('>3<');

    applyLang('en');
    const english = renderPage(status);
    expect(english).toContain('Latest failed deliveries');
    expect(english).toContain('Digest');
    expect(english).toContain('The chat channel or space was not found.');
  });

  test('failed production report deliveries are labeled', () => {
    const at = new Date('2026-11-27T12:00:00Z');
    const status = baseStatus({
      teamFailures: [
        { kind: 'production_report', team: 'plataforma', date: '2026-11-27', at, error: '' },
        { kind: 'production_report_post', team: 'vendas', date: '2026-11-27', at, error: '' },
      ],
    });
    const html = renderPage(status);
    expect(html).toContain('Report de produção');
    expect(html).toContain('Mensagem do report de produção');
    applyLang('en');
    const english = renderPage(status);
    expect(english).toContain('Production report');
    expect(english).toContain('Production report message');
  });

  test('a report that DeepSeek could not write shows why, with the error code and the pull request', () => {
    const status = baseStatus({
      teamFailures: [
        {
          kind: 'production_report',
          team: 'plataforma',
          date: '2026-11-27',
          at: new Date('2026-11-27T12:00:00Z'),
          error: 'report_llm_failed: timeout api#12',
        },
      ],
    });
    const html = renderPage(status);
    expect(html).toContain(
      'A DeepSeek não conseguiu escrever um dos itens, então o report não foi enviado. Ele é tentado de novo. Confira sua conta da DeepSeek ou o pull request indicado aqui.',
    );
    expect(html).toContain('<code class="font-mono text-[12px]">timeout api#12</code>');
    applyLang('en');
    expect(renderPage(status)).toContain(
      'DeepSeek could not write one of the items, so the report was not sent. It is tried again. Check your DeepSeek account, or the pull request named here.',
    );
  });

  test('an item DeepSeek could not write shows as a left-out production report item, with the error code and the pull request', () => {
    const status = baseStatus({
      teamFailures: [
        {
          kind: 'production_report_item',
          team: 'plataforma',
          date: '2026-11-27',
          at: new Date('2026-11-27T12:00:00Z'),
          error: 'report_item_skipped: bad_response api#2',
        },
      ],
    });
    const html = renderPage(status);
    expect(html).toContain('Item do report de produção');
    expect(html).toContain(
      'A DeepSeek não conseguiu escrever este item depois de 3 tentativas, então ele ficou fora do report. Confira o pull request indicado aqui.',
    );
    expect(html).toContain('<code class="font-mono text-[12px]">bad_response api#2</code>');
    applyLang('en');
    const english = renderPage(status);
    expect(english).toContain('Production report item');
    expect(english).not.toContain('Production report item details');
    expect(english).toContain(
      'DeepSeek could not write this item after 3 tries, so it was left out of the report. Check the pull request named here.',
    );
  });

  test('no failures shows the empty state', () => {
    const html = renderPage(baseStatus());
    expect(html).toContain('Nenhuma entrega com falha.');
  });

  test('google chat card shows bound spaces', () => {
    const googleChat = {
      available: true,
      spaces: [
        { name: 'spaces/AAAA', displayName: 'Engenharia' },
        { name: 'spaces/BBBB', displayName: 'Produto' },
      ],
    };
    const admin = googleChatCard(renderPage(adminStatus({ googleChat }), adminContext));
    expect(admin).toContain('Conectado');
    expect(admin).toContain('Espaços vinculados');
    expect(admin).toContain('Engenharia');
    expect(admin).toContain('spaces/AAAA');
    expect(admin).toContain('Produto');
    expect(admin).toContain('spaces/BBBB');
    expect(admin.match(/>Copiar</g)?.length).toBe(2);
    expect(admin.match(/>Desvincular</g)?.length).toBe(2);
    expect(admin).toContain('Código de vínculo');
    expect(admin).toContain(
      'Adicione o app do Standcast a um espaço do Google Chat; ele publica um link e um código. Abra o link ou cole o código aqui. Se o código expirou, mencione o app no espaço para receber outro.',
    );
    expect(admin).toContain('Vincular espaço');
    expect(admin).not.toContain('Só um admin');

    const member = googleChatCard(renderPage(baseStatus({ googleChat })));
    expect(member).toContain('Engenharia');
    expect(member).toContain('spaces/AAAA');
    expect(member).toContain('>Copiar<');
    expect(member).not.toContain('Desvincular');
    expect(member).not.toContain('<form');
    expect(member).toContain('Só um admin pode vincular ou desvincular um espaço do Google Chat.');

    const empty = googleChatCard(
      renderPage(adminStatus({ googleChat: { available: true, spaces: [] } }), adminContext),
    );
    expect(empty).toContain('Nenhum espaço vinculado ainda.');
    expect(empty).toContain('Opcional');
    expect(empty).toContain('<form');
  });

  test('prefills the link code input', () => {
    const html = googleChatCard(
      renderPage(
        adminStatus({ googleChat: { available: true, spaces: [] } }),
        adminContext,
        undefined,
        'general',
        'ABC12345',
      ),
    );
    expect(html).toContain('value="ABC12345"');
    expect(html.includes('Este código veio de um link.')).toBe(true);
    const typed = googleChatCard(
      renderPage(adminStatus({ googleChat: { available: true, spaces: [] } }), adminContext),
    );
    expect(typed.includes('Este código veio de um link.')).toBe(false);
  });

  test('unavailable server shows the notice', () => {
    const html = googleChatCard(renderPage(adminStatus(), adminContext));
    expect(html).toContain('Indisponível');
    expect(html).toContain('O Google Chat não está disponível neste servidor.');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Vincular espaço');

    applyLang('en');
    const english = googleChatCard(renderPage(adminStatus(), adminContext));
    expect(english).toContain('Google Chat is not available on this server.');
  });

  test('a linked google chat space counts as the chat step', () => {
    const html = renderPage(
      baseStatus({
        slack: { connected: false },
        googleChat: { available: true, spaces: [{ name: 'spaces/AAAA', displayName: 'Eng' }] },
        teams: [],
      }),
    );
    expect(html).toContain('3 de 3');
  });

  test('invalid code message', async () => {
    const calls: string[] = [];
    const bodies: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/v1/app/session')) {
        return Response.json({ login: 'ana', avatarUrl: 'x', csrf: 'c1', installations: [] });
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      bodies.push(String(init?.body));
      return Response.json(
        { error: { code: 'invalid_code', message: 'invalid code' } },
        { status: 422 },
      );
    }) as unknown as typeof fetch;

    const queryClient = seeded(adminStatus(), adminContext);
    let link: LinkSpace | undefined;
    let unlink: UnlinkSpace | undefined;
    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <GoogleChatHarness
          onReady={(l, u) => {
            link = l;
            unlink = u;
          }}
        />
      </QueryClientProvider>,
    );
    const failure = await link?.('ABCD2345').catch((error: unknown) => error);
    expect(calls).toContain(`POST ${apiUrl}/v1/app/orgs/11/google-chat/spaces`);
    expect(bodies).toEqual([JSON.stringify({ code: 'ABCD2345' })]);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) =>
      translate('pt-BR', key, vars);
    expect(linkErrorMessage(t, failure)).toBe(
      'Este código não é válido. Ele pode ter expirado ou já ter sido usado. Adicione o app ao espaço de novo para receber outro.',
    );

    await unlink?.('spaces/AAAA');
    expect(calls).toContain(`DELETE ${apiUrl}/v1/app/orgs/11/google-chat/spaces/spaces%2FAAAA`);
    expect(queryClient.getQueryState(setupStatusQuery(11).queryKey)?.isInvalidated).toBe(true);
  });

  test('link errors have their own messages', () => {
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string>) =>
      translate('en', key, vars);
    expect(linkErrorMessage(t, new ApiError(409, 'space_already_linked', 'x'))).toBe(
      'This space is already linked to another organization.',
    );
    expect(linkErrorMessage(t, new ApiError(409, 'too_many_spaces', 'x'))).toBe(
      'This organization already has 20 linked spaces, the maximum. Unlink one first.',
    );
    expect(linkErrorMessage(t, new ApiError(429, 'rate_limited', 'x'))).toBe(
      'Too many attempts. Wait a minute and try again.',
    );
    expect(linkErrorMessage(t, new ApiError(403, 'forbidden', 'x'))).toBe(
      'Only an admin can link or unlink a Google Chat space.',
    );
    expect(linkErrorMessage(t, new ApiError(500, 'internal_error', 'x'))).toBe(
      'Could not finish right now. Try again in a moment.',
    );
  });

  test('channel notice copy per provider', () => {
    const html = renderPage(
      baseStatus({
        teams: [
          {
            name: 'backend',
            channel: '#daily-backend',
            chat: 'slack',
            remindAt: '09:00',
            digestAt: '10:00',
            tracker: null,
          },
          {
            name: 'plataforma',
            channel: 'spaces/PLAT',
            chat: 'google-chat',
            remindAt: '09:30',
            digestAt: '10:30',
            tracker: null,
          },
        ],
        teamNotices: [
          { team: 'backend', reference: '#daily-backend', kind: 'channel_not_member' },
          { team: 'plataforma', reference: 'spaces/PLAT', kind: 'space_not_member' },
        ],
      }),
    );
    expect(teamCard(html, 'backend')).toContain('/invite @Standcast');
    const google = teamCard(html, 'plataforma');
    expect(google).toContain(
      'Time plataforma: o app do Standcast não está no espaço spaces/PLAT do Google Chat. Adicione o app do Standcast ao espaço.',
    );
    expect(google).not.toContain('/invite');

    applyLang('en');
    const english = renderPage(
      baseStatus({
        teamNotices: [{ team: 'plataforma', reference: 'spaces/PLAT', kind: 'space_not_found' }],
      }),
    );
    expect(teamCard(english, 'plataforma')).toContain(
      'Team plataforma: the Google Chat space spaces/PLAT was not found. Check the space name, and add the Standcast app to the space.',
    );
  });

  test('google chat failure reasons are translated', () => {
    const html = renderPage(
      baseStatus({
        teamFailures: [
          {
            kind: 'digest',
            team: 'plataforma',
            date: '2026-11-06',
            at: new Date('2026-11-06T13:00:00Z'),
            error: 'space_not_linked: the space is not linked to this organization',
          },
        ],
        personFailures: [
          {
            kind: 'reminder',
            error: 'no_dm_space: no direct message space',
            count: 1,
            lastAt: new Date('2026-11-06T12:00:00Z'),
          },
          {
            kind: 'blocker_route',
            error: 'timeout: Google Chat did not answer in time',
            count: 1,
            lastAt: new Date('2026-11-06T11:00:00Z'),
          },
        ],
      }),
    );
    expect(html).toContain('O espaço do Google Chat não está vinculado a esta organização.');
    expect(html).toContain('O chat não respondeu a tempo.');
    expect(html).not.toContain('Slack não respondeu');
    expect(html).toContain(
      'A pessoa ainda não mandou mensagem para o app do Standcast no Google Chat.',
    );
  });

  test('the Jira card shows each state', () => {
    const unavailable = jiraCard(
      renderPage(
        adminStatus({ teams: jiraTeams, trackerNotices: ['jira_unavailable'] }),
        adminContext,
      ),
    );
    expect(unavailable).toContain('O Jira não está disponível neste servidor.');
    expect(unavailable).toContain('Indisponível');
    expect(unavailable).not.toContain('/connect/jira');
    expect(unavailable).toContain('Este time usa o Jira, mas o Jira não está disponível');

    const off: SetupStatus['jira'] = { available: true, connected: false, choices: [] };
    const notConnected = jiraCard(
      renderPage(adminStatus({ teams: jiraTeams, jira: off }), adminContext),
    );
    expect(notConnected).toContain(`href="${apiUrl}/connect/jira?installation_id=11"`);
    expect(notConnected).toContain('Conectar o Jira');
    expect(notConnected).toContain('Browse users and groups');
    expect(notConnected).toContain('conta de serviço');
    const member = jiraCard(renderPage(baseStatus({ teams: jiraTeams, jira: off })));
    expect(member).not.toContain('/connect/jira');
    expect(member).toContain('Só um admin pode conectar, reconectar ou desconectar o Jira.');

    const choosing = jiraCard(
      renderPage(
        adminStatus({ teams: jiraTeams, jira: { ...off, choices: jiraSites } }),
        adminContext,
      ),
    );
    expect(choosing).toContain('Usar acme (acme.atlassian.net)');
    expect(choosing).toContain('Usar acme-labs (acme-labs.atlassian.net)');
    expect(choosing).not.toContain('Conectar o Jira');
    const reconnecting = jiraCard(
      renderPage(
        adminStatus({ teams: jiraTeams, jira: { ...jiraConnected, choices: jiraSites } }),
        adminContext,
      ),
    );
    expect(reconnecting).toContain('Usar acme-labs (acme-labs.atlassian.net)');

    const connected = jiraCard(
      renderPage(adminStatus({ teams: jiraTeams, jira: jiraConnected }), adminContext),
    );
    expect(connected).toContain('Conectado a acme (acme.atlassian.net).');
    expect(connected).toContain('Reconectar o Jira');
    expect(connected).toContain('Desconectar o Jira');
    expect(connected).not.toContain('Usar acme');
    const connectedMember = jiraCard(
      renderPage(baseStatus({ teams: jiraTeams, jira: jiraConnected })),
    );
    expect(connectedMember).not.toContain('Desconectar o Jira');

    const broken = jiraCard(
      renderPage(
        adminStatus({
          teams: jiraTeams,
          jira: { ...jiraConnected, invalid: true, invalidSince: '2026-12-01T12:00:00.000Z' },
        }),
        adminContext,
      ),
    );
    expect(broken).toContain('O Jira parou de funcionar');
    expect(broken).toContain('A conexão com acme parou de funcionar.');
    expect(broken).toContain(
      `O Standcast apaga os vínculos do Jira em ${formatDate('pt-BR', new Date('2026-12-15T12:00:00.000Z'))}`,
    );
    expect(broken).toContain(`href="${apiUrl}/connect/jira?installation_id=11"`);
    expect(broken.match(/Reconectar o Jira/g)).toHaveLength(1);
    expect(broken).toContain('Desconectar o Jira');
    expect(broken).toContain('Requer atenção');
  });

  test('disconnecting Jira asks first', async () => {
    const html = jiraCard(
      renderPage(adminStatus({ teams: jiraTeams, jira: jiraConnected }), adminContext),
    );
    expect(html).toContain('Desconectar o Jira');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('Desconectar agora');
    expect(globalThis.fetch).toHaveBeenCalledTimes(0);

    const calls: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/v1/app/session')) {
        return Response.json({ login: 'ana', avatarUrl: 'x', csrf: 'c1', installations: [] });
      }
      calls.push(`${init?.method ?? 'GET'} ${String(input)} ${String(init?.body ?? '')}`);
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    let choose: ChooseSite | undefined;
    let disconnect: Disconnect | undefined;
    const queryClient = createQueryClient();
    queryClient.setQueryData(setupStatusQuery(11).queryKey, wire(baseStatus()));
    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <JiraHarness
          onReady={(c, d) => {
            choose = c;
            disconnect = d;
          }}
        />
      </QueryClientProvider>,
    );
    await choose?.('c-1');
    await disconnect?.();
    expect(calls[0]).toStartWith(`POST ${apiUrl}/v1/app/orgs/11/jira/site`);
    expect(calls[0]).toContain('"cloudId":"c-1"');
    expect(calls[1]).toStartWith(`DELETE ${apiUrl}/v1/app/orgs/11/jira`);
    expect(queryClient.getQueryState(setupStatusQuery(11).queryKey)?.isInvalidated).toBe(true);
  });

  test('the Jira connected notice shows in both languages', () => {
    expect(renderPage(baseStatus(), memberContext, 'jira')).toContain('O Jira está conectado.');
    applyLang('en');
    expect(renderPage(baseStatus(), memberContext, 'jira')).toContain('Jira is connected.');
  });
});
