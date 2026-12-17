import { describe, expect, spyOn, test } from 'bun:test';
import {
  claimDelivery,
  createApiKey,
  failDelivery,
  markConnectionInvalid,
  revokeApiKey,
  saveConnection,
  savePendingConnection,
  setInstallationConfig,
  setMemberInstallations,
} from '@standcast/db';
import { db, useCleanDb } from '../../../db/test/setup';
import { createMembershipCheck, getSetupStatus } from '../../src';
import { config, fakeDeps, fakeJira, found, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

async function setup(admin: boolean) {
  await seedOrg();
  const member = await seedMember();
  await setMemberInstallations(db, member.id, [INST]);
  const fake = fakeDeps();
  if (admin) fake.roles.set('alice', { role: 'admin', state: 'active' });
  return { ...fake, member, isMember: createMembershipCheck(fake.deps) };
}

describe('getSetupStatus api keys', () => {
  test('an admin gets the key list, revoked keys included, without secrets', async () => {
    const { deps, isMember, member } = await setup(true);
    const first = await createApiKey(db, {
      installationId: INST,
      name: 'first',
      scopes: ['teams:read'],
      createdBy: member.id,
    });
    await createApiKey(db, {
      installationId: INST,
      name: 'second',
      scopes: ['dailies:read'],
      createdBy: member.id,
    });
    await revokeApiKey(db, INST, first.id);
    const status = await getSetupStatus(deps, isMember, member, INST);
    if (!status.apiKeys.manage) throw new Error('expected admin');
    expect(status.apiKeys.keys.map((k) => [k.name, k.revokedAt !== null]).sort()).toEqual([
      ['first', true],
      ['second', false],
    ]);
    expect(JSON.stringify(status.apiKeys)).not.toContain(first.key);
  });

  test('a plain member gets no key data at all', async () => {
    const { deps, isMember, member } = await setup(false);
    await createApiKey(db, {
      installationId: INST,
      name: 'hidden',
      scopes: ['teams:read'],
      createdBy: member.id,
    });
    const status = await getSetupStatus(deps, isMember, member, INST);
    expect(status.apiKeys).toEqual({ manage: false });
  });

  test('a github failure on the admin check hides the section and keeps the page', async () => {
    const { deps, isMember, member, failRoles } = await setup(true);
    failRoles(Object.assign(new Error('boom'), { status: 502 }));
    const status = await getSetupStatus(deps, isMember, member, INST);
    expect(status.apiKeys).toEqual({ manage: false });
    expect(status.owner).toBe('acme');
  });
});

describe('getSetupStatus config', () => {
  const errors = [{ path: 'teams', message: 'bad' }];

  test('an invalid file keeps the last valid config in use', async () => {
    const { deps, isMember, member } = await setup(false);
    await setInstallationConfig(db, INST, { status: 'invalid', errors });
    expect((await getSetupStatus(deps, isMember, member, INST)).config).toEqual({
      status: 'invalid',
      errors,
      lastValid: true,
    });
  });

  test('an invalid file without a previous valid config has nothing in use', async () => {
    await seedOrg(null);
    await setInstallationConfig(db, INST, { status: 'invalid', errors });
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps();
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(status.config).toEqual({ status: 'invalid', errors, lastValid: false });
  });
});

describe('getSetupStatus failed deliveries', () => {
  async function fail(k: Parameters<typeof claimDelivery>[1], error: string) {
    const claim = await claimDelivery(db, k);
    if (claim.status !== 'claimed') throw new Error('not claimed');
    await failDelivery(db, k, claim.token, error);
  }

  test('team failures and grouped person failures, without blocker subjects or hidden kinds', async () => {
    const { deps, isMember, member } = await setup(false);
    const base = { installationId: INST, teamName: '', date: '2026-10-28' };
    await fail(
      { ...base, teamName: 'Alpha', kind: 'digest' },
      'not_in_channel: the bot is not in the channel',
    );
    await fail({ ...base, kind: 'reminder', subject: 'bob' }, 'no_chat_identity: bob');
    await fail(
      { ...base, kind: 'blocker_route', subject: 'daily-1:abc:mgr' },
      'no_chat_identity: mgr',
    );
    await fail(
      { ...base, kind: 'blocker_route', subject: 'daily-2:def:mgr' },
      'no_chat_identity: mgr',
    );
    await fail({ ...base, kind: 'suggestion_dm', subject: 'm:pr_no_review:x' }, 'no_chat_identity');
    await fail(
      { ...base, kind: 'signal_scan', subject: 'alice' },
      'internal_error: unexpected error',
    );
    const status = await getSetupStatus(deps, isMember, member, INST);
    expect(status.teamFailures.map((f) => [f.kind, f.team, f.error])).toEqual([
      ['digest', 'Alpha', 'not_in_channel: the bot is not in the channel'],
    ]);
    expect(status.personFailures.map((f) => [f.kind, f.error, f.count]).sort()).toEqual([
      ['blocker_route', 'no_chat_identity: mgr', 2],
      ['reminder', 'no_chat_identity: bob', 1],
    ]);
    const json = JSON.stringify(status);
    expect(json).not.toContain('daily-1');
    expect(json).not.toContain('pr_no_review');
    expect(json).not.toContain('suggestion_dm');
    expect(json).not.toContain('signal_scan');
  });
});

describe('getSetupStatus linear', () => {
  const KEY = new Uint8Array(32).fill(7);
  const tracker = (provider: string) => `    tracker: { provider: ${provider}, team: ENG }`;

  async function status(extra = '', before: () => Promise<void> = async () => {}) {
    await seedOrg(config('[alice, bob]', extra));
    await before();
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps();
    return getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
  }

  test('reports linear as not connected without notices when no team uses a tracker', async () => {
    const result = await status();
    expect(result.linear).toEqual({ connected: false });
    expect(result.trackerNotices).toEqual([]);
  });

  test('reports the connected workspace and its url key', async () => {
    const result = await status(tracker('linear'), () =>
      saveConnection(db, INST, 'linear', 'org-1', '{}', KEY, 'Acme Linear', 'acme'),
    );
    expect(result.linear).toEqual({
      connected: true,
      workspace: 'Acme Linear',
      urlKey: 'acme',
      invalid: false,
    });
    expect(result.trackerNotices).toEqual([]);
  });

  test('warns when a team uses linear and linear is not connected', async () => {
    expect((await status(tracker('linear'))).trackerNotices).toEqual(['linear_not_connected']);
  });

  test('an invalid connection shows its own reconnect state, not the not-connected notice', async () => {
    const result = await status(tracker('linear'), async () => {
      await saveConnection(db, INST, 'linear', 'org-1', '{}', KEY, 'Acme Linear', 'acme');
      await markConnectionInvalid(db, INST, 'linear');
    });
    expect(result.linear).toMatchObject({ connected: true, invalid: true });
    expect(result.trackerNotices).toEqual([]);
  });

  test('a connection without a url key is shown as invalid', async () => {
    const result = await status(tracker('linear'), () =>
      saveConnection(db, INST, 'linear', 'org-1', '{}', KEY, 'Acme Linear'),
    );
    expect(result.linear).toMatchObject({ connected: true, invalid: true });
    expect(result.trackerNotices).toEqual([]);
  });
});

describe('getSetupStatus jira', () => {
  const KEY = new Uint8Array(32).fill(7);
  const team = '    tracker: { provider: jira, team: ENG }';
  const SECRET = JSON.stringify({ accessToken: 'at', refreshToken: 'rt', expiresAt: null });
  const choices = [
    { cloudId: 'c1', name: 'Acme', host: 'acme.atlassian.net' },
    { cloudId: 'c2', name: 'Acme Labs', host: 'acme-labs.atlassian.net' },
  ];

  async function status(options: {
    available: boolean;
    admin?: boolean;
    before?: () => Promise<void>;
  }) {
    await seedOrg(config('[alice, bob]', team));
    await options.before?.();
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps();
    if (options.admin ?? true) fake.roles.set('alice', { role: 'admin', state: 'active' });
    if (options.available) fake.deps.jira = fakeJira().deps;
    return getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
  }

  const connect = () =>
    saveConnection(db, INST, 'jira', 'c1', SECRET, KEY, 'Acme', 'acme.atlassian.net');

  test('Jira notices say unavailable without server credentials and not connected before an admin connects', async () => {
    const off = await status({ available: false });
    expect(off.jira).toEqual({ available: false });
    expect(off.trackerNotices).toEqual(['jira_unavailable']);
    const on = await status({ available: true });
    expect(on.jira).toEqual({ available: true, connected: false, choices: [] });
    expect(on.trackerNotices).toEqual(['jira_not_connected']);
    const connected = await status({ available: true, before: connect });
    expect(connected.trackerNotices).toEqual([]);
  });

  test('the Jira block shows the site, the broken state and since when', async () => {
    const healthy = await status({ available: true, before: connect });
    expect(healthy.jira).toEqual({
      available: true,
      connected: true,
      site: 'Acme',
      host: 'acme.atlassian.net',
      invalid: false,
      invalidSince: null,
      choices: [],
    });
    const broken = await status({
      available: true,
      before: async () => {
        await connect();
        await markConnectionInvalid(db, INST, 'jira');
      },
    });
    expect(broken.jira).toMatchObject({ connected: true, invalid: true });
    const since = broken.jira.available && broken.jira.connected ? broken.jira.invalidSince : null;
    expect(Date.now() - Date.parse(since ?? '')).toBeLessThan(60_000);
    expect(broken.trackerNotices).toEqual([]);
  });

  test('site choices show while a consent waits for one', async () => {
    const pending = () =>
      savePendingConnection(
        db,
        {
          installationId: INST,
          provider: 'jira',
          secret: SECRET,
          choices,
          expiresAt: new Date(Date.now() + 600_000),
        },
        KEY,
      );
    const waiting = await status({ available: true, before: pending });
    expect(waiting.jira).toEqual({ available: true, connected: false, choices });
    const reconnecting = await status({
      available: true,
      before: async () => {
        await connect();
        await pending();
      },
    });
    expect(reconnecting.jira).toMatchObject({ connected: true, choices });
  });

  test('a non-admin member gets no site choices while a consent waits for one', async () => {
    const pending = () =>
      savePendingConnection(
        db,
        {
          installationId: INST,
          provider: 'jira',
          secret: SECRET,
          choices,
          expiresAt: new Date(Date.now() + 600_000),
        },
        KEY,
      );
    const plain = await status({ available: true, admin: false, before: pending });
    expect(plain.jira).toEqual({ available: true, connected: false, choices: [] });
  });

  test('a non-admin member gets no site choices on a connected installation either', async () => {
    const plain = await status({
      available: true,
      admin: false,
      before: async () => {
        await connect();
        await savePendingConnection(
          db,
          {
            installationId: INST,
            provider: 'jira',
            secret: SECRET,
            choices,
            expiresAt: new Date(Date.now() + 600_000),
          },
          KEY,
        );
      },
    });
    expect(plain.jira).toMatchObject({ connected: true, choices: [] });
  });
});

describe('getSetupStatus team notices', () => {
  async function run(members: string, options: Parameters<typeof fakeDeps>[0] = {}) {
    await seedOrg(config(members));
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps(options);
    return { fake, member };
  }

  async function notices(members: string, options: Parameters<typeof fakeDeps>[0] = {}) {
    const { fake, member } = await run(members, options);
    return (await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST))
      .teamNotices;
  }

  test('reports missing and truncated references per team, without members', async () => {
    const result = await notices('[alice, "@acme/gone", "@acme/huge"]', {
      teams: { '@acme/huge': ['bob'] },
      truncatedTeams: ['@acme/huge'],
    });
    expect(result).toEqual([
      { team: 'Alpha', reference: '@acme/gone', kind: 'missing' },
      { team: 'Alpha', reference: '@acme/huge', kind: 'truncated' },
    ]);
    expect(JSON.stringify(result)).not.toContain('bob');
  });

  test('has no notices when everything resolves', async () => {
    expect(await notices('[alice, "@acme/ok"]', { teams: { '@acme/ok': ['bob'] } })).toEqual([]);
  });

  test('a failing resolution leaves setup working without notices', async () => {
    const { fake, member } = await run('[alice, "@acme/x"]');
    fake.deps.github.resolveTeamMembers = async () => {
      throw new Error('github down');
    };
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    spy.mockRestore();
    expect(status.teamNotices).toEqual([]);
    expect(status.owner).toBe('acme');
  });

  test('a hanging resolution gives up after about 3 seconds', async () => {
    const { fake, member } = await run('[alice, "@acme/x"]');
    fake.deps.github.resolveTeamMembers = () => new Promise(() => {});
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const started = Date.now();
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    spy.mockRestore();
    expect(status.teamNotices).toEqual([]);
    expect(Date.now() - started).toBeLessThan(4500);
  }, 10000);
});

describe('getSetupStatus channel notices', () => {
  const beta = `  - name: Beta
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice]
    chat: { provider: slack, channel: "#alpha" }`;

  async function run(options: Parameters<typeof fakeDeps>[0] = {}, extra = '') {
    await seedOrg(config('[alice, bob]', extra));
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps(options);
    return { fake, member };
  }

  async function notices(options: Parameters<typeof fakeDeps>[0] = {}) {
    const { fake, member } = await run(options);
    return (await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST))
      .teamNotices;
  }

  test('a missing channel is reported on its team', async () => {
    expect(await notices({ channels: { '#alpha': 'not_found' } })).toEqual([
      { team: 'Alpha', reference: '#alpha', kind: 'channel_not_found' },
    ]);
  });

  test('a channel without the bot is reported on its team', async () => {
    expect(await notices({ channels: { '#alpha': 'not_member' } })).toEqual([
      { team: 'Alpha', reference: '#alpha', kind: 'channel_not_member' },
    ]);
  });

  test('a reachable channel has no notice', async () => {
    expect(await notices({ channels: { '#alpha': 'ok' } })).toEqual([]);
  });

  test('a channel shared by two teams is checked once and reported on both', async () => {
    const { fake, member } = await run({}, beta);
    const checked: string[] = [];
    fake.deps.chatFor = async () =>
      ({
        checkChannel: async (channel: string) => {
          checked.push(channel);
          return 'not_member';
        },
      }) as never;
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(checked).toEqual(['#alpha']);
    expect(status.teamNotices).toEqual([
      { team: 'Alpha', reference: '#alpha', kind: 'channel_not_member' },
      { team: 'Beta', reference: '#alpha', kind: 'channel_not_member' },
    ]);
  });

  test('a failing check keeps the notices of the other channels', async () => {
    const { fake, member } = await run({}, beta.replace('"#alpha"', '"#beta"'));
    fake.deps.chatFor = async () =>
      ({
        checkChannel: async (channel: string) => {
          if (channel === '#alpha') throw new Error('slack down');
          return 'not_found';
        },
      }) as never;
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(status.teamNotices).toEqual([
      { team: 'Beta', reference: '#beta', kind: 'channel_not_found' },
    ]);
  });

  test('without slack connected no channel is checked', async () => {
    const { fake, member } = await run({ channels: { '#alpha': 'not_found' } });
    fake.deps.chatFor = async () => null;
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(status.teamNotices).toEqual([]);
  });

  test('a failing check leaves setup working without channel notices', async () => {
    const { fake, member } = await run();
    fake.deps.chatFor = async () =>
      ({
        checkChannel: async () => {
          throw new Error('slack down');
        },
      }) as never;
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(status.teamNotices).toEqual([]);
    expect(status.owner).toBe('acme');
  });

  test('a hanging check keeps the notices of the other channels', async () => {
    const { fake, member } = await run({}, beta.replace('"#alpha"', '"#beta"'));
    fake.deps.chatFor = async () =>
      ({
        checkChannel: (channel: string) =>
          channel === '#alpha' ? new Promise(() => {}) : Promise.resolve('not_found'),
      }) as never;
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const started = Date.now();
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    spy.mockRestore();
    expect(status.teamNotices).toEqual([
      { team: 'Beta', reference: '#beta', kind: 'channel_not_found' },
    ]);
    expect(Date.now() - started).toBeLessThan(4500);
  }, 10000);

  test('a hanging check gives up after about 3 seconds', async () => {
    const { fake, member } = await run();
    fake.deps.chatFor = async () => ({ checkChannel: () => new Promise(() => {}) }) as never;
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    const started = Date.now();
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    spy.mockRestore();
    expect(status.teamNotices).toEqual([]);
    expect(Date.now() - started).toBeLessThan(4500);
  }, 10000);
});

describe('getSetupStatus installations', () => {
  test('lists every linked installation sorted by owner', async () => {
    const { deps, isMember, member } = await setup(false);
    await seedOrg(config(), { id: 12, accountLogin: 'zeta' });
    await seedOrg(config(), { id: 13, accountLogin: 'Beta' });
    await setMemberInstallations(db, member.id, [INST, 12, 13]);
    const status = await getSetupStatus(deps, isMember, member, INST);
    expect(status.installations).toEqual([
      { id: 11, owner: 'acme' },
      { id: 13, owner: 'Beta' },
      { id: 12, owner: 'zeta' },
    ]);
  });
});

describe('getSetupStatus teams and config file', () => {
  async function load(
    cfg: Parameters<typeof seedOrg>[0],
    options: Parameters<typeof fakeDeps>[0] = {},
  ) {
    await seedOrg(cfg);
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps(options);
    return getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
  }

  test('lists the teams of the operational config in config order', async () => {
    const status = await load(
      config(
        '[alice, bob]',
        `    tracker: { provider: linear, team: ENG }
  - name: Beta
    timezone: America/Sao_Paulo
    remind_at: "08:30"
    digest_at: "11:00"
    managers: [alice]
    members: [alice]
    chat: { provider: slack, channel: "#beta" }`,
      ),
    );
    expect(status.teams).toEqual([
      {
        name: 'Alpha',
        channel: '#alpha',
        chat: 'slack',
        remindAt: '09:00',
        digestAt: '10:00',
        tracker: 'linear',
      },
      {
        name: 'Beta',
        channel: '#beta',
        chat: 'slack',
        remindAt: '08:30',
        digestAt: '11:00',
        tracker: null,
      },
    ]);
  });

  test('links the file on the default branch of the config repo', async () => {
    const status = await load(config(), { source: found('teams: []') });
    expect(status.configFileUrl).toBe('https://github.com/acme/.github/blob/trunk/standcast.yml');
  });

  test('links the file in .github-private when the config comes from there', async () => {
    const status = await load(config(), {
      source: found('teams: []', { name: '.github-private', defaultBranch: 'main' }),
    });
    expect(status.configRepo).toEqual({
      exists: true,
      name: '.github-private',
      defaultBranch: 'main',
    });
    expect(status.configFileUrl).toBe(
      'https://github.com/acme/.github-private/blob/main/standcast.yml',
    );
  });

  test('points at the repository that exists when no repository has the file', async () => {
    const status = await load(null, {
      source: {
        found: false,
        reason: 'no_file',
        repository: { name: '.github', defaultBranch: 'trunk', private: false },
      },
    });
    expect(status.configRepo).toEqual({ exists: true, name: '.github', defaultBranch: 'trunk' });
    expect(status.configFileUrl).toBeNull();
  });

  test('has no teams and no file link without a config', async () => {
    const status = await load(null);
    expect(status.teams).toEqual([]);
    expect(status.configFileUrl).toBeNull();
  });

  test('has no file link when the config repo is missing', async () => {
    const status = await load(config());
    expect(status.configFileUrl).toBeNull();
  });

  test('tells when the app only reaches selected repositories and the config repo is missing', async () => {
    const status = await load(null, { repositorySelection: 'selected' });
    expect(status.configRepo).toEqual({
      exists: false,
      name: '.github-private',
      repositorySelection: 'selected',
      installationSettingsUrl: 'https://github.com/organizations/acme/settings/installations/11',
    });
  });

  test('links the personal installation settings for a user account', async () => {
    await seedOrg(null, { accountType: 'User', accountLogin: 'alice' });
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps({ repositorySelection: 'all' });
    const status = await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(status.configRepo).toEqual({
      exists: false,
      name: '.github-private',
      repositorySelection: 'all',
      installationSettingsUrl: 'https://github.com/settings/installations/11',
    });
  });

  test('keeps the page when github does not say which repositories the app reaches', async () => {
    const status = await load(null, {
      repositorySelection: Object.assign(new Error('boom'), { status: 502 }),
    });
    expect(status.configRepo).toMatchObject({ exists: false, repositorySelection: null });
  });

  test('does not ask which repositories the app reaches when the config repo exists', async () => {
    await seedOrg(null);
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps({ source: found('teams: []'), repositorySelection: 'selected' });
    await getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
    expect(fake.calls.repositorySelection).toBe(0);
  });
});

describe('getSetupStatus config notices', () => {
  const overrides = `members:
  alice:
    linear: alice@acme.com
`;

  async function load(cfg: Parameters<typeof seedOrg>[0], repository: { private: boolean }) {
    await seedOrg(cfg);
    const member = await seedMember();
    await setMemberInstallations(db, member.id, [INST]);
    const fake = fakeDeps({ source: found('teams: []', repository) });
    return getSetupStatus(fake.deps, createMembershipCheck(fake.deps), member, INST);
  }

  test('warns about identity overrides in a public config repository', async () => {
    const status = await load(config('[alice, bob]', overrides), { private: false });
    expect(status.configNotices).toEqual(['public_identity_overrides']);
  });

  test('says nothing when the config repository is private', async () => {
    const status = await load(config('[alice, bob]', overrides), { private: true });
    expect(status.configNotices).toEqual([]);
  });

  test('says nothing for a public repository without overrides', async () => {
    const status = await load(config(), { private: false });
    expect(status.configNotices).toEqual([]);
  });

  test('says nothing without an operational config', async () => {
    const status = await load(null, { private: false });
    expect(status.configNotices).toEqual([]);
  });
});
