import { describe, expect, spyOn, test } from 'bun:test';
import {
  getConnection,
  getIdentities,
  getPendingConnection,
  listJiraIdentities,
  markConnectionInvalid,
  saveConnection,
  setMemberInstallations,
  upsertMember,
  writeJiraIdentity,
} from '@standcast/db';
import { JiraRateLimitError } from '@standcast/jira';
import { LinearRateLimitError } from '@standcast/linear';
import { memberIdentities } from '../../../db/src/schema';
import { db, useCleanDb } from '../../../db/test/setup';
import {
  completeJiraSelfLink,
  createMembershipCheck,
  type DomainError,
  hashSessionToken,
  jiraAccountIdFor,
  jiraClientFor,
  linkJiraByEmail,
  linkTrackerIdentities,
  linkTrackerIdentity,
  loginForJiraAccount,
  signState,
  startJiraSelfLink,
} from '../../src';
import { config, fakeDeps, fakeJira, INST, seedMember, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const ADMIN_SECRET = JSON.stringify({
  accessToken: 'admin_at_1',
  refreshToken: 'admin_rt_1',
  expiresAt: null,
});
const ALICE = '712020:aaaa-1111-alice';
const BOB = '712020:bbbb-2222-bruno';
const SELF = '712020:cccc-3333-self';

const overrides = (body: string) => `members:\n${body}`;
const people: ReadonlySet<string> = new Set(['alice', 'bob']);
const codeOf = async (run: Promise<unknown>) =>
  ((await run.catch((e: unknown) => e)) as DomainError).code;
const stateOf = (url: string) => new URL(url).searchParams.get('state') ?? '';

type Directory = { search: { accountId: string; emailAddress?: string }[]; me: string };

function jiraWith(directory: Directory, status = 200) {
  return fakeJira((call) => {
    if (status !== 200 && call.url.pathname.endsWith('/user/search')) return { status };
    if (call.url.pathname === '/oauth/token') {
      return {
        body: JSON.stringify({ access_token: 'self_at_9', refresh_token: 'self_rt_9' }),
      };
    }
    if (call.url.pathname.endsWith('/me'))
      return { body: JSON.stringify({ account_id: directory.me }) };
    if (call.url.pathname.endsWith('/user/search')) {
      return {
        body: JSON.stringify(directory.search.map((u) => ({ ...u, accountType: 'atlassian' }))),
      };
    }
    return {};
  });
}

async function connectJira() {
  await saveConnection(
    db,
    INST,
    'jira',
    'cloud-1',
    ADMIN_SECRET,
    KEY,
    'Acme',
    'acme.atlassian.net',
  );
}

async function setup(directory: Directory = { search: [], me: SELF }, cfg = config()) {
  await seedOrg(cfg);
  await connectJira();
  const member = await seedMember();
  await setMemberInstallations(db, member.id, [INST]);
  const harness = fakeDeps();
  harness.roles.set('alice', { role: 'member', state: 'active' });
  const fake = jiraWith(directory);
  harness.deps.jira = fake.deps;
  return { ...harness, fake, member, isMember: createMembershipCheck(harness.deps) };
}

type Harness = Awaited<ReturnType<typeof setup>>;

async function access(h: Harness) {
  const found = await jiraClientFor(h.deps, INST);
  if (!found) throw new Error('expected access');
  return found;
}

const identities = () => listJiraIdentities(db, INST);
const clearIdentities = () => db.delete(memberIdentities);

async function selfLink(h: Harness, sessionToken = 'tok') {
  const { url } = await startJiraSelfLink(h.deps, h.isMember, h.member, {
    sessionToken: 'tok',
    org: 'acme',
  });
  return completeJiraSelfLink(h.deps, h.isMember, h.member, {
    sessionToken,
    code: 'c1',
    state: stateOf(url),
  });
}

describe('linking by email', () => {
  test('a visible matching email links the member', async () => {
    const h = await setup({
      search: [{ accountId: ALICE, emailAddress: 'alice@acme.com' }],
      me: SELF,
    });
    await linkJiraByEmail(h.deps, await access(h), INST, config(), h.member);
    expect(await identities()).toMatchObject([
      { login: 'Alice', accountId: ALICE, source: 'email' },
    ]);
  });

  test('a hidden email links nobody and keeps a self link', async () => {
    const h = await setup();
    const write = (source: 'email' | 'self', accountId: string) =>
      writeJiraIdentity(db, { installationId: INST, memberId: h.member.id, accountId, source });
    await write('email', ALICE);
    await linkJiraByEmail(h.deps, await access(h), INST, config(), h.member);
    expect(await identities()).toEqual([]);
    await write('self', SELF);
    await linkJiraByEmail(h.deps, await access(h), INST, config(), h.member);
    expect(await identities()).toMatchObject([{ accountId: SELF, source: 'self' }]);
  });

  test('a config override skips the email search', async () => {
    const cfg = config('[alice, bob]', overrides(`  alice:\n    jira: "${BOB}"`));
    const h = await setup(
      { search: [{ accountId: ALICE, emailAddress: 'alice@acme.com' }], me: SELF },
      cfg,
    );
    await linkJiraByEmail(h.deps, await access(h), INST, cfg, h.member);
    expect(h.fake.calls.filter((c) => c.url.pathname.endsWith('/user/search'))).toEqual([]);
    expect(await identities()).toEqual([]);
  });
});

describe('linking by the person', () => {
  test('a self link stores the account id and keeps no token', async () => {
    const h = await setup();
    expect(await selfLink(h)).toEqual({ installationId: INST });
    expect(await identities()).toMatchObject([{ login: 'Alice', accountId: SELF, source: 'self' }]);
    expect((await getConnection(db, INST, 'jira', KEY))?.secret).toBe(ADMIN_SECRET);
    expect(await getPendingConnection(db, INST, 'jira', KEY, h.deps.now())).toBeNull();
    const exchange = h.fake.calls.find((c) => c.url.pathname === '/oauth/token');
    expect(JSON.parse(exchange?.body ?? '{}')).toMatchObject({ grant_type: 'authorization_code' });
  });

  test('a self link refuses an account linked to another member', async () => {
    const h = await setup();
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: null });
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: bob.id,
      accountId: SELF,
      source: 'self',
    });
    expect(await codeOf(selfLink(h))).toBe('jira_account_taken');
    expect(await identities()).toMatchObject([{ login: 'bob' }]);
  });

  test('a self link needs the browser session that started it', async () => {
    const h = await setup();
    expect(await codeOf(selfLink(h, 'other'))).toBe('invalid_state');
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: null });
    const forged = signState(
      h.deps.env.sessionSecret,
      {
        kind: 'jira_identity',
        installationId: INST,
        memberId: bob.id,
        sessionHash: hashSessionToken('tok'),
      },
      h.deps.now(),
    );
    expect(
      await codeOf(
        completeJiraSelfLink(h.deps, h.isMember, h.member, {
          sessionToken: 'tok',
          code: 'c1',
          state: forged,
        }),
      ),
    ).toBe('invalid_state');
    expect(await identities()).toEqual([]);
  });

  test('a self link needs a valid Jira connection', async () => {
    const h = await setup();
    const { url } = await startJiraSelfLink(h.deps, h.isMember, h.member, {
      sessionToken: 'tok',
      org: 'acme',
    });
    await markConnectionInvalid(db, INST, 'jira');
    expect(
      await codeOf(
        completeJiraSelfLink(h.deps, h.isMember, h.member, {
          sessionToken: 'tok',
          code: 'c1',
          state: stateOf(url),
        }),
      ),
    ).toBe('jira_not_connected');
    expect(
      await codeOf(
        startJiraSelfLink(h.deps, h.isMember, h.member, { sessionToken: 'tok', org: 'acme' }),
      ),
    ).toBe('jira_not_connected');
    h.deps.jira = null;
    expect(
      await codeOf(
        startJiraSelfLink(h.deps, h.isMember, h.member, { sessionToken: 'tok', org: 'acme' }),
      ),
    ).toBe('jira_unavailable');
    expect(await identities()).toEqual([]);
  });
});

describe('lookups', () => {
  test('the reverse lookup prefers the config override and ignores people outside the teams', async () => {
    const cfg = config('[alice, bob]', overrides(`  bob:\n    jira: "${BOB}"`));
    const h = await setup({ search: [], me: SELF }, cfg);
    expect(await loginForJiraAccount(h.deps, INST, cfg, people, BOB)).toBe('bob');
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: h.member.id,
      accountId: ALICE,
      source: 'self',
    });
    expect(await loginForJiraAccount(h.deps, INST, cfg, people, ALICE)).toBe('alice');
    expect(await loginForJiraAccount(h.deps, INST, cfg, new Set(['bob']), ALICE)).toBeNull();
    expect(await loginForJiraAccount(h.deps, INST, cfg, people, 'unknown')).toBeNull();
    const twice = config(
      '[alice, bob]',
      overrides(`  alice:\n    jira: "${BOB}"\n  bob:\n    jira: "${BOB}"`),
    );
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await loginForJiraAccount(h.deps, INST, twice, people, BOB)).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  test('the forward lookup reads the config override before the stored link', async () => {
    const cfg = config('[alice, bob]', overrides(`  alice:\n    jira: "${BOB}"`));
    const h = await setup();
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: h.member.id,
      accountId: ALICE,
      source: 'self',
    });
    expect(await jiraAccountIdFor(h.deps, INST, cfg, 'alice')).toBe(BOB);
    expect(await jiraAccountIdFor(h.deps, INST, config(), 'alice')).toBe(ALICE);
    expect(await jiraAccountIdFor(h.deps, INST, config(), 'bob')).toBeNull();
  });
});

describe('the link jobs', () => {
  async function both(status: { linear?: number; jira?: number }) {
    const h = await setup({
      search: [{ accountId: ALICE, emailAddress: 'alice@acme.com' }],
      me: SELF,
    });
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
    h.linear.state.users.set('alice@acme.com', 'lin-alice');
    if (status.linear) h.linear.state.graphqlStatus = status.linear;
    if (status.jira) h.deps.jira = jiraWith({ search: [], me: SELF }, status.jira).deps;
    return h;
  }

  const quiet = async <T>(run: () => Promise<T>) => {
    const spy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      return await run();
    } finally {
      spy.mockRestore();
    }
  };

  test('the link jobs link Jira and Linear independently', async () => {
    const ok = await both({});
    await linkTrackerIdentity(ok.deps, INST, ok.member.id);
    expect((await getIdentities(db, INST, 'linear')).get('alice')).toBe('lin-alice');
    expect(await identities()).toMatchObject([{ accountId: ALICE, source: 'email' }]);

    const limitedLinear = await both({ linear: 429 });
    await clearIdentities();
    await quiet(async () => {
      await expect(
        linkTrackerIdentity(limitedLinear.deps, INST, limitedLinear.member.id),
      ).rejects.toBeInstanceOf(LinearRateLimitError);
    });
    expect(await identities()).toMatchObject([{ accountId: ALICE }]);
    expect((await getIdentities(db, INST, 'linear')).size).toBe(0);

    await clearIdentities();
    const limitedJira = await both({ jira: 429 });
    await quiet(async () => {
      await expect(
        linkTrackerIdentity(limitedJira.deps, INST, limitedJira.member.id),
      ).rejects.toBeInstanceOf(JiraRateLimitError);
    });
    expect((await getIdentities(db, INST, 'linear')).get('alice')).toBe('lin-alice');
    expect(await identities()).toEqual([]);

    await clearIdentities();
    const batch = await both({ linear: 429 });
    await quiet(async () => {
      await expect(linkTrackerIdentities(batch.deps, INST)).rejects.toBeInstanceOf(
        LinearRateLimitError,
      );
    });
    expect(await identities()).toMatchObject([{ accountId: ALICE }]);
  });

  test('a failing Jira token refresh does not stop Linear', async () => {
    const h = await both({});
    await saveConnection(
      db,
      INST,
      'jira',
      'cloud-1',
      JSON.stringify({
        accessToken: 'old_at',
        refreshToken: 'old_rt',
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
      KEY,
      'Acme',
      'acme.atlassian.net',
    );
    h.deps.jira = fakeJira({ status: 503 }).deps;
    await quiet(async () => {
      await linkTrackerIdentity(h.deps, INST, h.member.id);
      await expect(linkTrackerIdentities(h.deps, INST)).rejects.toThrow();
    });
    expect((await getIdentities(db, INST, 'linear')).get('alice')).toBe('lin-alice');
    expect(await identities()).toEqual([]);
  });
});
