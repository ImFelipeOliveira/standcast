import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import type { StandcastConfig } from '@standcast/core';
import { and, eq, sql } from 'drizzle-orm';
import {
  clearJiraEmailIdentity,
  deleteIdentitiesOfInvalidConnections,
  deleteJiraConnection,
  getConnectionInfo,
  getPendingConnection,
  listConnectionsDueForReport,
  listJiraIdentities,
  markConnectionInvalid,
  pruneExpiredPendingConnections,
  removeJiraOverrides,
  saveConnection,
  savePendingConnection,
  setIdentity,
  setReportDueAt,
  upsertInstallation,
  upsertMember,
  writeJiraIdentity,
} from '../src';
import { connections, installations, memberIdentities, members } from '../src/schema';
import { db, useCleanDb } from './setup';

useCleanDb();

const INST = 100;
const key = randomBytes(32);

async function setup() {
  await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
  await saveConnection(db, INST, 'jira', 'cloud-1', 'secret', key, 'acme', 'ENG');
  const alice = await upsertMember(db, { githubUserId: 1, login: 'alice', email: 'alice@acme.io' });
  const bruno = await upsertMember(db, { githubUserId: 2, login: 'bruno-dev', email: null });
  return { alice, bruno };
}

async function waitForLockWaiters(count: number): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const rows = await db.execute(
      sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if (Number(rows[0]?.waiting) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('writes never queued behind the row lock');
}

async function raceWrites(
  lockTable: typeof memberIdentities | typeof members,
  memberId: string,
): Promise<string[]> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const lockTaken = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const holder = db.transaction(async (tx) => {
    await tx.select().from(lockTable).for('update');
    locked();
    await held;
  });
  await lockTaken;
  const write = (accountId: string, source: 'email' | 'self') =>
    writeJiraIdentity(db, { installationId: INST, memberId, accountId, source });
  const self = write(`self-${memberId}`, 'self');
  await waitForLockWaiters(1);
  const email = write(`email-${memberId}`, 'email');
  await waitForLockWaiters(2);
  release();
  await holder;
  return [await self, await email];
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

const jiraConnection = and(eq(connections.installationId, INST), eq(connections.provider, 'jira'));

describe('jira storage', () => {
  test('an email match is stored and an account linked to someone else is refused', async () => {
    const { alice, bruno } = await setup();
    expect(
      await writeJiraIdentity(db, {
        installationId: INST,
        memberId: alice.id,
        accountId: 'acc-1',
        source: 'email',
      }),
    ).toBe('written');
    expect(
      await writeJiraIdentity(db, {
        installationId: INST,
        memberId: bruno.id,
        accountId: 'acc-1',
        source: 'self',
      }),
    ).toBe('taken');
  });

  test('an email match never replaces a self link', async () => {
    const { alice } = await setup();
    const base = { installationId: INST, memberId: alice.id };
    expect(await writeJiraIdentity(db, { ...base, accountId: 'acc-1', source: 'self' })).toBe(
      'written',
    );
    expect(await writeJiraIdentity(db, { ...base, accountId: 'acc-2', source: 'email' })).toBe(
      'kept',
    );
    const [row] = await listJiraIdentities(db, INST);
    expect(row?.accountId).toBe('acc-1');
    expect(row?.source).toBe('self');
  });

  test('clearing an email match keeps a self link', async () => {
    const { alice, bruno } = await setup();
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: alice.id,
      accountId: 'acc-1',
      source: 'email',
    });
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: bruno.id,
      accountId: 'acc-2',
      source: 'self',
    });
    await clearJiraEmailIdentity(db, INST, alice.id);
    await clearJiraEmailIdentity(db, INST, bruno.id);
    const rows = await listJiraIdentities(db, INST);
    expect(rows.map((r) => [r.login, r.accountId, r.source])).toEqual([
      ['bruno-dev', 'acc-2', 'self'],
    ]);
  });

  test('writes need a valid Jira connection', async () => {
    const { alice } = await setup();
    await markConnectionInvalid(db, INST, 'jira');
    expect(
      await writeJiraIdentity(db, {
        installationId: INST,
        memberId: alice.id,
        accountId: 'acc-1',
        source: 'email',
      }),
    ).toBe('not_connected');
  });

  test('Jira links survive a change of site but Linear links do not', async () => {
    const { alice } = await setup();
    await saveConnection(db, INST, 'linear', 'org-1', 'secret', key);
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: alice.id,
      accountId: 'acc-1',
      source: 'email',
    });
    await setIdentity(db, INST, alice.id, 'linear', 'lin-1');
    await saveConnection(db, INST, 'jira', 'cloud-2', 'secret', key, 'acme-2', 'ENG');
    await saveConnection(db, INST, 'linear', 'org-2', 'secret', key);
    const rows = await db.execute(
      sql`select provider from member_identities where installation_id = ${INST}`,
    );
    expect(rows.map((r) => r.provider)).toEqual(['jira']);
  });

  test('Jira links of a connection broken for more than 14 days are deleted', async () => {
    const { alice } = await setup();
    const ids = [101, 102, 103];
    for (const id of ids) {
      await upsertInstallation(db, { id, accountLogin: `acme-${id}`, accountType: 'Organization' });
      await saveConnection(db, id, 'jira', `cloud-${id}`, 'secret', key);
      await setIdentity(db, id, alice.id, 'jira', `acc-${id}`);
    }
    await markConnectionInvalid(db, 101, 'jira');
    await markConnectionInvalid(db, 102, 'jira');
    await db.execute(
      sql`update connections set invalidated_at = now() - interval '15 days' where installation_id = 101`,
    );
    await db.execute(
      sql`update connections set invalidated_at = now() - interval '13 days' where installation_id = 102`,
    );
    const deleted = await deleteIdentitiesOfInvalidConnections(
      db,
      'jira',
      new Date(Date.now() - 14 * 86_400_000),
    );
    expect(deleted).toBe(1);
    const rows = await db.execute(
      sql`select installation_id from member_identities order by installation_id`,
    );
    expect(rows.map((r) => Number(r.installation_id))).toEqual([102, 103]);
  });

  test('pending site choices expire', async () => {
    await setup();
    const now = new Date();
    const choices = [{ cloudId: 'cloud-1', name: 'acme', host: 'acme.atlassian.net' }];
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: 'tok',
        choices,
        expiresAt: new Date(now.getTime() + 60_000),
      },
      key,
    );
    expect(await getPendingConnection(db, INST, 'jira', key, now)).toEqual({
      secret: 'tok',
      choices,
    });
    const later = new Date(now.getTime() + 120_000);
    expect(await getPendingConnection(db, INST, 'jira', key, later)).toBeNull();
    expect(await pruneExpiredPendingConnections(db, later)).toBe(1);
    expect(await pruneExpiredPendingConnections(db, later)).toBe(0);
  });

  test('closed accounts are removed from the stored config', async () => {
    await setup();
    const config = {
      members: {
        alice: { jira: 'acc-1', slack: 'U1' },
        chris: { jira: 'acc-3' },
      },
    } as unknown as StandcastConfig;
    await db.update(installations).set({ config }).where(eq(installations.id, INST));
    expect(await removeJiraOverrides(db, INST, ['acc-1'])).toEqual(['alice']);
    const [row] = await db
      .select({ config: installations.config })
      .from(installations)
      .where(eq(installations.id, INST));
    expect(row?.config?.members).toEqual({ alice: { slack: 'U1' }, chris: { jira: 'acc-3' } });
  });

  test('connections due for a report', async () => {
    await setup();
    for (const id of [101, 102]) {
      await upsertInstallation(db, { id, accountLogin: `acme-${id}`, accountType: 'Organization' });
      await saveConnection(db, id, 'jira', `cloud-${id}`, 'secret', key);
    }
    const now = new Date();
    await setReportDueAt(db, 102, 'jira', new Date(now.getTime() + 60_000));
    await markConnectionInvalid(db, INST, 'jira');
    await upsertInstallation(db, {
      id: 103,
      accountLogin: 'acme-103',
      accountType: 'Organization',
    });
    await saveConnection(db, 103, 'jira', 'cloud-103', 'secret', key);
    await setReportDueAt(db, 103, 'jira', new Date(now.getTime() - 60_000));
    expect(await listConnectionsDueForReport(db, 'jira', now)).toEqual([101, 103]);
  });

  test('disconnecting deletes the connection, the pending site choice and every Jira link', async () => {
    const { alice } = await setup();
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: alice.id,
      accountId: 'acc-1',
      source: 'email',
    });
    await setIdentity(db, INST, alice.id, 'slack', 'U1');
    await savePendingConnection(
      db,
      {
        installationId: INST,
        provider: 'jira',
        secret: 'tok',
        choices: [],
        expiresAt: new Date(Date.now() + 60_000),
      },
      key,
    );
    await deleteJiraConnection(db, INST);
    expect(await getConnectionInfo(db, INST, 'jira')).toBeNull();
    expect(await listJiraIdentities(db, INST)).toEqual([]);
    expect(await getPendingConnection(db, INST, 'jira', key, new Date())).toBeNull();
    const left = await db.execute(
      sql`select provider from member_identities where installation_id = ${INST}`,
    );
    expect(left.map((r) => r.provider)).toEqual(['slack']);
  });

  test('a link written while Jira disconnects is deleted with the connection', async () => {
    const { alice } = await setup();
    const release = gate();
    const locked = gate();
    const writer = db.transaction(async (tx) => {
      await tx.select().from(connections).where(jiraConnection).for('share');
      locked.open();
      await release.opened;
      await tx.insert(memberIdentities).values({
        installationId: INST,
        memberId: alice.id,
        provider: 'jira',
        externalId: 'acc-1',
      });
    });
    await locked.opened;
    const disconnecting = deleteJiraConnection(db, INST);
    await waitForLockWaiters(1);
    release.open();
    await writer;
    await disconnecting;
    expect(await listJiraIdentities(db, INST)).toEqual([]);
    expect(await getConnectionInfo(db, INST, 'jira')).toBeNull();
  });

  test('a link queued behind a disconnect writes nothing', async () => {
    const { alice } = await setup();
    const release = gate();
    const locked = gate();
    const disconnect = db.transaction(async (tx) => {
      await tx.select().from(connections).where(jiraConnection).for('update');
      await tx.delete(connections).where(jiraConnection);
      locked.open();
      await release.opened;
    });
    await locked.opened;
    const write = writeJiraIdentity(db, {
      installationId: INST,
      memberId: alice.id,
      accountId: 'acc-1',
      source: 'self',
    });
    await waitForLockWaiters(1);
    release.open();
    await disconnect;
    expect(await write).toBe('not_connected');
    expect(await listJiraIdentities(db, INST)).toEqual([]);
  });

  test('an email match racing a self link never replaces it', async () => {
    const { alice, bruno } = await setup();
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: alice.id,
      accountId: 'acc-0',
      source: 'email',
    });
    const withRow = await raceWrites(memberIdentities, alice.id);
    const withoutRow = await raceWrites(members, bruno.id);
    expect(withRow).toEqual(['written', 'kept']);
    expect(withoutRow).toEqual(['written', 'kept']);
    const rows = await listJiraIdentities(db, INST);
    expect(rows.map((r) => [r.login, r.source])).toEqual([
      ['alice', 'self'],
      ['bruno-dev', 'self'],
    ]);
    expect(rows.every((r) => r.accountId.startsWith('self-'))).toBe(true);
  });
});
