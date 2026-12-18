import { describe, expect, spyOn, test } from 'bun:test';
import {
  getConnection,
  getInstallation,
  listJiraIdentities,
  saveConnection,
  upsertInstallation,
  upsertMember,
  writeJiraIdentity,
} from '@standcast/db';
import { connections } from '../../../db/src/schema';
import { ageIdentity, getReportDueAt } from '../../../db/test/aged-rows';
import { db, useCleanDb } from '../../../db/test/setup';
import {
  LINK_TRACKER_IDENTITY_JOB,
  reportInstallationAccounts,
  reportJiraAccounts,
} from '../../src';
import { config, fakeDeps, fakeJira, INST, type JiraReply, seedOrg } from './fakes';

useCleanDb();

const KEY = new Uint8Array(32).fill(7);
const NOW = new Date('2026-10-29T15:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const SECRET = JSON.stringify({ accessToken: 'at', refreshToken: 'rt', expiresAt: null });
const ALICE = '712020:aaaa-1111-alice';
const BOB = '712020:bbbb-2222-bruno';

type Reply = { closed?: string[]; updated?: string[]; cycle?: string };

function reporter(reply: (n: number) => Reply | 'limit' = () => ({})) {
  let n = 0;
  return fakeJira((call): JiraReply => {
    if (call.url.pathname !== '/app/report-accounts/') return {};
    const r = reply(n++);
    if (r === 'limit') return { status: 429 };
    return {
      status: 200,
      body: JSON.stringify({
        accounts: [
          ...(r.closed ?? []).map((accountId) => ({ accountId, status: 'closed' })),
          ...(r.updated ?? []).map((accountId) => ({ accountId, status: 'updated' })),
        ],
      }),
      headers: r.cycle ? { 'cycle-period': r.cycle } : {},
    };
  });
}

async function connect(installationId = INST, fake = reporter()) {
  await saveConnection(
    db,
    installationId,
    'jira',
    `cloud-${installationId}`,
    SECRET,
    KEY,
    'Acme',
    'acme.atlassian.net',
  );
  return fake;
}

async function setup(fake = reporter(), cfg = config()) {
  await seedOrg(cfg);
  await connect(INST, fake);
  const built = fakeDeps();
  built.deps.jira = fake.deps;
  built.deps.now = () => NOW;
  return { ...built, fake };
}

async function person(
  login: string,
  githubUserId: number,
  accountId: string,
  at: Date,
  source: 'email' | 'self' = 'email',
  installationId = INST,
) {
  const member = await upsertMember(db, { githubUserId, login, email: `${login}@acme.com` });
  await writeJiraIdentity(db, { installationId, memberId: member.id, accountId, source });
  await ageIdentity(member.id, at);
  return member;
}

const reports = (fake: ReturnType<typeof fakeJira>) =>
  fake.calls
    .filter((c) => c.url.pathname === '/app/report-accounts/')
    .map((c) => JSON.parse(c.body).accounts as { accountId: string; updatedAt: string }[]);

const dueAt = (id = INST) => getReportDueAt(id);

describe('reportInstallationAccounts', () => {
  test('accounts are reported in batches of 90 with their update time', async () => {
    const { deps, fake } = await setup();
    const at = new Date('2026-10-01T10:00:00Z');
    for (let i = 0; i < 95; i++) {
      await person(`user${i}`, 100 + i, `712020:acct-${String(i).padStart(3, '0')}`, at);
    }
    expect(await reportInstallationAccounts(deps, INST)).toBe('reported');
    const sent = reports(fake);
    expect(sent.map((b) => b.length)).toEqual([90, 5]);
    expect(sent[0]?.[0]?.updatedAt).toBe(at.toISOString());
  });

  test("config overrides are reported with the config's update time", async () => {
    const cfg = config('[alice, bob]', `members:\n  alice:\n    jira: "${ALICE}"`);
    const { deps, fake } = await setup(reporter(), cfg);
    const installation = await getInstallation(db, INST);
    await reportInstallationAccounts(deps, INST);
    expect(reports(fake)).toEqual([
      [{ accountId: ALICE, updatedAt: installation?.updatedAt.toISOString() ?? '' }],
    ]);
  });

  test('a closed account loses its link and its config override', async () => {
    const cfg = config('[alice, bob]', `members:\n  bob:\n    jira: "${BOB}"`);
    const { deps } = await setup(
      reporter(() => ({ closed: [ALICE, BOB] })),
      cfg,
    );
    await person('alice', 1, ALICE, NOW);
    const info = spyOn(console, 'info').mockImplementation(() => {});
    await reportInstallationAccounts(deps, INST);
    expect(info.mock.calls).toEqual([
      ['jira accounts closed', { installationId: String(INST), closed: '2' }],
    ]);
    expect(JSON.stringify(info.mock.calls)).not.toContain(ALICE);
    info.mockRestore();
    expect(await listJiraIdentities(db, INST)).toEqual([]);
    const installation = await getInstallation(db, INST);
    expect(installation?.config?.members.bob?.jira).toBeUndefined();
  });

  test('closed accounts are counted in the log even when a later batch is rate-limited', async () => {
    const { deps } = await setup(reporter((n) => (n === 0 ? { closed: [ALICE] } : 'limit')));
    const at = new Date('2026-10-01T10:00:00Z');
    for (let i = 0; i < 91; i++) {
      await person(`user${i}`, 100 + i, `712020:acct-${String(i).padStart(3, '0')}`, at);
    }
    const info = spyOn(console, 'info').mockImplementation(() => {});
    try {
      expect(await reportInstallationAccounts(deps, INST)).toBe('rate_limited');
      expect(info.mock.calls).toEqual([
        ['jira accounts closed', { installationId: String(INST), closed: '1' }],
      ]);
    } finally {
      info.mockRestore();
    }
  });

  test('an updated account is linked again by email', async () => {
    const { deps, queue } = await setup(reporter(() => ({ updated: [ALICE, BOB] })));
    const alice = await person('alice', 1, ALICE, NOW);
    await person('bob', 2, BOB, NOW, 'self');
    await reportInstallationAccounts(deps, INST);
    expect(queue.enqueued.filter((j) => j.name === LINK_TRACKER_IDENTITY_JOB)).toEqual([
      { name: LINK_TRACKER_IDENTITY_JOB, data: { installationId: INST, memberId: alice.id } },
    ]);
  });

  test('the next report waits for the cycle Atlassian asks for', async () => {
    const { deps } = await setup(reporter(() => ({ cycle: '14' })));
    await person('alice', 1, ALICE, NOW);
    await reportInstallationAccounts(deps, INST);
    expect(await dueAt()).toEqual(new Date(NOW.getTime() + 14 * DAY_MS));
  });

  test('the cycle defaults to 7 days', async () => {
    const { deps } = await setup();
    await reportInstallationAccounts(deps, INST);
    expect(await dueAt()).toEqual(new Date(NOW.getTime() + 7 * DAY_MS));
  });

  test('nothing is reported without a valid connection', async () => {
    const { deps, fake } = await setup();
    await db.update(connections).set({ invalidatedAt: NOW });
    expect(await reportInstallationAccounts(deps, INST)).toBe('skipped');
    expect(fake.calls).toEqual([]);
  });

  test('an auth error whose refresh is rejected invalidates the connection and keeps the due date', async () => {
    const fake = reporter();
    const inner = fake.deps.fetch as typeof fetch;
    const { deps } = await setup(fake);
    fake.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('report-accounts')) return new Response('{}', { status: 401 });
      if (String(input).endsWith('/oauth/token')) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return inner(input, init);
    }) as typeof fetch;
    await person('alice', 1, ALICE, NOW);
    expect(await reportInstallationAccounts(deps, INST)).toBe('skipped');
    expect(await dueAt()).toBeNull();
    expect((await getConnection(db, INST, 'jira', KEY))?.invalidatedAt).toBeInstanceOf(Date);
    expect(await reportInstallationAccounts(deps, INST)).toBe('skipped');
  });

  test('an auth error with a token that refreshes keeps the connection for the next run', async () => {
    const fake = fakeJira((call): JiraReply => {
      if (call.url.pathname === '/oauth/token') {
        return { body: JSON.stringify({ access_token: 'at-2', refresh_token: 'rt-2' }) };
      }
      if (call.headers.get('authorization') === 'Bearer at') return { status: 401 };
      return { body: JSON.stringify({ accounts: [] }) };
    });
    const { deps } = await setup(fake);
    await person('alice', 1, ALICE, NOW);
    expect(await reportInstallationAccounts(deps, INST)).toBe('skipped');
    expect((await getConnection(db, INST, 'jira', KEY))?.invalidatedAt).toBeNull();
    expect(await dueAt()).toBeNull();
    expect(await reportInstallationAccounts(deps, INST)).toBe('reported');
  });
});

describe('reportJiraAccounts', () => {
  test('a rate-limited report is tried again on the next run and other installations still report', async () => {
    const fake = reporter((n) => (n === 0 ? 'limit' : {}));
    const { deps } = await setup(fake);
    await upsertInstallation(db, { id: 12, accountLogin: 'beta', accountType: 'Organization' });
    await connect(12, fake);
    await person('alice', 1, ALICE, NOW);
    await person('chris', 3, BOB, NOW, 'email', 12);
    await reportJiraAccounts(deps);
    expect(reports(fake)).toHaveLength(2);
    const first = [await dueAt(INST), await dueAt(12)];
    expect(first[0]).toBeNull();
    expect(first[1]).toEqual(new Date(NOW.getTime() + 7 * DAY_MS));
    await reportJiraAccounts(deps);
    expect(await dueAt(INST)).toEqual(new Date(NOW.getTime() + 7 * DAY_MS));
  });

  test('an error in one installation does not stop the others', async () => {
    const fake = reporter((n) => (n === 0 ? { cycle: '3' } : {}));
    const { deps } = await setup(fake);
    await upsertInstallation(db, { id: 12, accountLogin: 'beta', accountType: 'Organization' });
    await connect(12, fake);
    await person('alice', 1, ALICE, NOW);
    await person('chris', 3, BOB, NOW, 'email', 12);
    const inner = fake.deps.fetch as typeof fetch;
    let first = true;
    fake.deps.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('report-accounts') && first) {
        first = false;
        return new Response('{}', { status: 500 });
      }
      return inner(input, init);
    }) as typeof fetch;
    await reportJiraAccounts(deps);
    expect(await dueAt(INST)).toBeNull();
    expect(await dueAt(12)).not.toBeNull();
  });
});
