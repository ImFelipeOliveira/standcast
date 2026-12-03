import { afterEach, describe, expect, test } from 'bun:test';
import type { SetupStatus } from '@standcast/orchestrator';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyLang, translate } from '../../i18n';
import { GetStarted } from './GetStarted';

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
    googleChat: { available: false, spaces: [] },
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

  test('pt-BR uses Portuguese strings and the pt-BR guide', () => {
    applyLang('pt-BR');
    const html = render(status());
    expect(html).toContain(translate('pt-BR', 'setup.start.title'));
    expect(row(html, 'team')).toContain('/pt-BR/members/getting-started');
  });
});
