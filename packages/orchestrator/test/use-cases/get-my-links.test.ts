import { describe, expect, spyOn, test } from 'bun:test';
import {
  saveConnection,
  setIdentity,
  setMemberInstallations,
  writeJiraIdentity,
} from '@standcast/db';
import { db, useCleanDb } from '../../../db/test/setup';
import { createMembershipCheck, type DomainError, getMyLinks } from '../../src';
import { config, fakeDeps, fakeJira, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);

const withLinear = (members = '[alice, bob]', extra = '') => {
  const base = config(members, extra);
  return {
    ...base,
    teams: base.teams.map((team) => ({
      ...team,
      tracker: { provider: 'linear' as const, team: 'ENG' },
    })),
  };
};

async function connectLinear() {
  await saveConnection(
    db,
    INST,
    'linear',
    'org-1',
    JSON.stringify({ accessToken: 'lin_at_1', refreshToken: null, expiresAt: null }),
    KEY,
    'Acme',
    'acme',
  );
}

async function linkedMember() {
  const member = await seedMember();
  await setMemberInstallations(db, member.id, [INST]);
  return member;
}

const ACCOUNT = '712020:aaaa-1111-alice';

const withJira = (members = '[alice, bob]', extra = '') => {
  const base = config(members, extra);
  return {
    ...base,
    teams: base.teams.map((team) => ({
      ...team,
      tracker: { provider: 'jira' as const, team: 'ENG' },
    })),
  };
};

async function connectJira() {
  await saveConnection(
    db,
    INST,
    'jira',
    'cloud-1',
    JSON.stringify({ accessToken: 'at', refreshToken: 'rt', expiresAt: null }),
    KEY,
    'Acme',
    'acme.atlassian.net',
  );
}

const mine = (
  deps: ReturnType<typeof fakeDeps>['deps'],
  member: Awaited<ReturnType<typeof seedMember>>,
  ms?: number,
) => getMyLinks(deps, createMembershipCheck(deps), member, 'acme', ms);

describe('getMyLinks', () => {
  test('a member sees their own chat and Linear links', async () => {
    await seedOrg(withLinear());
    const member = await linkedMember();
    await setIdentity(db, INST, member.id, 'slack', 'U1');
    const { deps } = fakeDeps();
    expect(await mine(deps, member)).toEqual({
      login: 'alice',
      teams: ['Alpha'],
      email: 'alice@acme.com',
      chat: [{ provider: 'slack', status: 'linked', source: 'identity' }],
      tracker: [{ provider: 'linear', status: 'missing', source: null }],
    });
  });

  test('a member in no team gets empty links, not an error', async () => {
    await seedOrg(config('[bob]', '', '[bob]'));
    const member = await linkedMember();
    const { deps } = fakeDeps();
    expect(await mine(deps, member)).toMatchObject({ teams: [], chat: [], tracker: [] });
  });

  test('a missing Linear link is looked up inline before reporting', async () => {
    await seedOrg(withLinear());
    await connectLinear();
    const member = await linkedMember();
    const { deps, linear } = fakeDeps();
    linear.state.users.set('alice@acme.com', 'lin-alice');
    expect((await mine(deps, member)).tracker).toEqual([
      { provider: 'linear', status: 'linked', source: 'identity' },
    ]);
  });

  test('a slow Linear lookup reports missing after the timeout', async () => {
    await seedOrg(withLinear());
    await connectLinear();
    const member = await linkedMember();
    const { deps } = fakeDeps();
    deps.linear.fetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    expect((await mine(deps, member, 20)).tracker).toEqual([
      { provider: 'linear', status: 'missing', source: null },
    ]);
  });

  test('a failing Linear lookup is logged and reports missing', async () => {
    await seedOrg(withLinear());
    await connectLinear();
    const member = await linkedMember();
    const { deps, linear } = fakeDeps();
    linear.state.graphqlStatus = 429;
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await mine(deps, member)).tracker).toEqual([
        { provider: 'linear', status: 'missing', source: null },
      ]);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test('a non-member of the org is forbidden', async () => {
    await seedOrg();
    const member = await linkedMember();
    const { deps, orgMembers } = fakeDeps();
    orgMembers.delete('alice');
    const error = (await mine(deps, member).catch((e: unknown) => e)) as DomainError;
    expect(error.code).toBe('forbidden');
  });

  test('an admin override counts as linked from config', async () => {
    await seedOrg(
      withLinear(
        '[alice, bob]',
        'members:\n  alice:\n    slack: U0123ABCD\n    linear: a@acme.com',
      ),
    );
    const member = await linkedMember();
    const { deps } = fakeDeps();
    const links = await mine(deps, member);
    expect(links.chat).toEqual([{ provider: 'slack', status: 'linked', source: 'config' }]);
    expect(links.tracker).toEqual([{ provider: 'linear', status: 'linked', source: 'config' }]);
  });

  test("a Jira team shows the person's Jira link and its source", async () => {
    await seedOrg(withJira());
    const member = await linkedMember();
    const { deps } = fakeDeps();
    const jira = async () => (await mine(deps, member)).tracker;
    expect(await jira()).toEqual([{ provider: 'jira', status: 'missing', source: null }]);
    await connectJira();
    const write = (source: 'email' | 'self') =>
      writeJiraIdentity(db, {
        installationId: INST,
        memberId: member.id,
        accountId: ACCOUNT,
        source,
      });
    await write('self');
    expect(await jira()).toEqual([{ provider: 'jira', status: 'linked', source: 'self' }]);
    await write('email');
    expect(await jira()).toEqual([{ provider: 'jira', status: 'linked', source: 'self' }]);
  });

  test('a Jira identity from the directory reports the identity source, a config override reports config', async () => {
    await seedOrg(withJira());
    await connectJira();
    const member = await linkedMember();
    const { deps } = fakeDeps();
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: member.id,
      accountId: ACCOUNT,
      source: 'email',
    });
    expect((await mine(deps, member)).tracker).toEqual([
      { provider: 'jira', status: 'linked', source: 'identity' },
    ]);
    await seedOrg(withJira('[alice, bob]', `members:\n  alice:\n    jira: ${ACCOUNT}`));
    expect((await mine(deps, member)).tracker).toEqual([
      { provider: 'jira', status: 'linked', source: 'config' },
    ]);
  });

  test('a person in a Linear team and a Jira team has both tracker links', async () => {
    const base = config('[alice, bob]');
    const [alpha] = base.teams;
    if (!alpha) throw new Error('expected a team');
    await seedOrg({
      ...base,
      teams: [
        { ...alpha, tracker: { provider: 'linear' as const, team: 'ENG' } },
        { ...alpha, name: 'Beta', tracker: { provider: 'jira' as const, team: 'WEB' } },
      ],
    });
    const member = await linkedMember();
    const { deps } = fakeDeps();
    expect((await mine(deps, member)).tracker).toEqual([
      { provider: 'jira', status: 'missing', source: null },
      { provider: 'linear', status: 'missing', source: null },
    ]);
  });

  test('a missing Jira link is looked up inline when Jira is connected', async () => {
    await seedOrg(withJira());
    await connectJira();
    const member = await linkedMember();
    const { deps } = fakeDeps();
    deps.jira = fakeJira((call) =>
      call.url.pathname.endsWith('/user/search')
        ? {
            body: JSON.stringify([
              { accountId: ACCOUNT, emailAddress: 'alice@acme.com', accountType: 'atlassian' },
            ]),
          }
        : {},
    ).deps;
    expect((await mine(deps, member)).tracker).toEqual([
      { provider: 'jira', status: 'linked', source: 'identity' },
    ]);
  });
});
