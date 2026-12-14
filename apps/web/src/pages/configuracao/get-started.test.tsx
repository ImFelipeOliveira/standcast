import { afterEach, describe, expect, test } from 'bun:test';
import type { SetupStatus } from '@standcast/orchestrator';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyLang, translate } from '../../i18n';
import { ConfigFile } from './ConfigFile';
import { GetStarted, readHidden } from './GetStarted';

afterEach(() => applyLang('en'));

function status(overrides: Partial<SetupStatus> = {}): SetupStatus {
  return {
    installationId: 11,
    owner: 'acme',
    installations: [{ id: 11, owner: 'acme' }],
    login: 'ana',
    admin: true,
    config: { status: 'unconfigured', reason: 'missing' },
    accessWarning: null,
    configRepo: { exists: true, name: '.github-private', defaultBranch: 'main' },
    slack: { connected: false },
    googleChat: { available: true, spaces: [] },
    linear: { connected: false },
    trackerNotices: [],
    teamNotices: [],
    configNotices: [],
    teams: [],
    configFileUrl: null,
    teamFailures: [],
    personFailures: [],
    apiKeys: { manage: false },
    webhooks: { manage: false },
    supportEmail: 'support@standcast.app',
    ...overrides,
  } as SetupStatus;
}

const render = (s: SetupStatus) =>
  renderToStaticMarkup(<GetStarted status={s} installationId={s.installationId} />);

const row = (html: string, id: string) => {
  const items = html.split('<li').slice(1);
  const item = items.find((li) => li.includes(`data-step="${id}"`));
  if (!item) throw new Error(`no row ${id}`);
  return item;
};

const done = {
  slack: { connected: true, workspace: 'acme-hq' },
  config: { status: 'configured' },
} as Partial<SetupStatus>;

describe('GetStarted', () => {
  test('the next step is marked and an admin gets the Slack link', () => {
    const chat = row(render(status()), 'chat');
    expect(chat).toContain('aria-current="step"');
    expect(chat).toContain('/connect/slack?installation_id=11');
    expect(chat).toContain('href="#setup-google-chat"');
  });

  test('a non-admin gets no Slack link and the admin line', () => {
    const chat = row(render(status({ admin: false })), 'chat');
    expect(chat).not.toContain('/connect/slack');
    expect(chat).toContain('An admin of your organization does this.');
  });

  test('unconfigured config with the repo present offers the template link', () => {
    const config = row(render(status({ slack: done.slack as never })), 'config');
    expect(config).toContain('Create standcast.yml from the template');
  });

  test('invalid config shows Needs attention and links to the card', () => {
    const config = row(
      render(
        status({
          slack: done.slack as never,
          config: { status: 'invalid', errors: [], lastValid: false } as never,
        }),
      ),
      'config',
    );
    expect(config).toContain('Needs attention');
    expect(config).toContain('href="#setup-config"');
  });

  test('complete setup shows the title and Hide', () => {
    const html = render(status(done));
    expect(html).toContain('Setup complete');
    expect(html).toContain('>Hide<');
    expect(html).not.toContain('aria-current="step"');
  });

  test('the team row always carries the member guide', () => {
    expect(row(render(status()), 'team')).toContain('docs.standcast.app/members/getting-started');
    expect(row(render(status({ admin: false })), 'team')).toContain('members/getting-started');
  });

  test('Slack connected with an unlinked Google Chat team shows only the Google Chat link', () => {
    const chat = row(
      render(
        status({
          slack: done.slack as never,
          teams: [
            { name: 'T', chat: 'google-chat', channel: 'spaces/A', tracker: 'none' },
          ] as never,
        }),
      ),
      'chat',
    );
    expect(chat).not.toContain('/connect/slack');
    expect(chat).toContain('href="#setup-google-chat"');
    expect(chat).toContain('paste the code in the Google Chat card below.');
  });

  test('a Slack team not yet connected shows Connect Slack and no Google Chat link', () => {
    const chat = row(
      render(
        status({
          teams: [{ name: 'T', chat: 'slack', channel: '#d', tracker: 'none' }] as never,
        }),
      ),
      'chat',
    );
    expect(chat).toContain('/connect/slack');
    expect(chat).not.toContain('#setup-google-chat');
  });

  test('without Google Chat on the server the link is hidden', () => {
    const chat = row(
      render(status({ googleChat: { available: false, spaces: [] } as never })),
      'chat',
    );
    expect(chat).toContain('/connect/slack');
    expect(chat).not.toContain('#setup-google-chat');
  });

  test('a non-admin sees the admin line on the config step, not the create links', () => {
    for (const configRepo of [
      { exists: true, name: '.github-private', defaultBranch: 'main' },
      { exists: false, name: '.github-private', defaultBranch: 'main' },
    ]) {
      const config = row(
        render(status({ admin: false, slack: done.slack as never, configRepo } as never)),
        'config',
      );
      expect(config).not.toContain('Create standcast.yml from the template');
      expect(config).not.toContain('Create the .github-private repository');
      expect(config).toContain('An admin of your organization does this.');
    }
  });

  test('selected repositories shows the explanation and the GitHub settings link', () => {
    const config = row(
      render(
        status({
          slack: done.slack as never,
          configRepo: {
            exists: false,
            name: '.github-private',
            defaultBranch: 'main',
            repositorySelection: 'selected',
            installationSettingsUrl: 'https://github.com/settings/installations/11',
          } as never,
        }),
      ),
      'config',
    );
    expect(config).toContain('Choose repositories on GitHub');
    expect(config).toContain('https://github.com/settings/installations/11');
    expect(config).toContain('Create the .github-private repository');
  });

  test('a Google Chat team with Google Chat off on the server explains why there is no action', () => {
    const chat = row(
      render(
        status({
          slack: done.slack as never,
          googleChat: { available: false, spaces: [] } as never,
          teams: [
            { name: 'T', chat: 'google-chat', channel: 'spaces/A', tracker: 'none' },
          ] as never,
        }),
      ),
      'chat',
    );
    expect(chat).toContain('is not available on this server');
    expect(chat).not.toContain('/connect/slack');
    expect(chat).not.toContain('#setup-google-chat');
  });

  const linearTeam = [{ name: 'T', chat: 'slack', channel: '#d', tracker: 'linear' }] as never;
  const linearBase = {
    slack: done.slack as never,
    config: done.config as never,
    teams: linearTeam,
  };

  test('linear step: admin todo connects, admin error reconnects, non-admin sees the admin line', () => {
    const todo = row(render(status(linearBase)), 'linear');
    expect(todo).toContain('/connect/linear');
    expect(todo).toContain('Connect Linear');
    const error = row(
      render(status({ ...linearBase, linear: { connected: true, invalid: true } as never })),
      'linear',
    );
    expect(error).toContain('Reconnect Linear');
    const member = row(render(status({ ...linearBase, admin: false })), 'linear');
    expect(member).not.toContain('/connect/linear');
    expect(member).toContain('An admin of your organization does this.');
  });

  test('the team step has no state badge', () => {
    const team = row(render(status()), 'team');
    expect(team).not.toContain('To do');
    expect(team).not.toContain('Next');
  });

  test('a hidden checklist still shows while setup is incomplete', () => {
    const store = new Map([['standcast.getStarted.hidden.11', '1']]);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
    };
    try {
      expect(readHidden(11)).toBe(true);
      expect(render(status())).toContain('Get started');
      expect(render(status(done))).toBe('');
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    expect(readHidden(11)).toBe(false);
  });

  test('the template hint follows the template chat', () => {
    const html = (s: SetupStatus) => renderToStaticMarkup(<ConfigFile status={s} />);
    expect(html(status())).toContain('Change the channel');
    const google = html(
      status({ googleChat: { available: true, spaces: [{ name: 'spaces/A' }] } as never }),
    );
    expect(google).toContain('Add your team&#x27;s GitHub logins to members before committing.');
    expect(google).not.toContain('Change the channel');
  });

  test('pt-BR uses Portuguese strings and the pt-BR guide', () => {
    applyLang('pt-BR');
    const html = render(status());
    expect(html).toContain(translate('pt-BR', 'setup.start.title'));
    expect(row(html, 'team')).toContain('/pt-BR/members/getting-started');
  });
});
