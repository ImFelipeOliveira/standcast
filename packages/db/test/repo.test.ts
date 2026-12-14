import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import type { DailySubmission } from '@standcast/core';
import { sql } from 'drizzle-orm';
import {
  claimDelivery,
  completeDelivery,
  createSession,
  deleteInstallation,
  deleteMemberSessions,
  failDelivery,
  findGoogleChatIdentities,
  findMembersByEmail,
  getConnection,
  getConnectionInfo,
  getConnectionSnapshot,
  getDelivery,
  getIdentities,
  getIdentityByLogin,
  getInstallation,
  getInstallationMemberIds,
  getLastDaily,
  getPreviousDaily,
  listDailies,
  listDigestDeliveries,
  listFailedPersonDeliveryGroups,
  listFailedTeamDeliveries,
  listMemberIdsWithActiveCliSession,
  listOperationalInstallations,
  listPersonDeliveries,
  listSentDeliverySubjects,
  markConnectionInvalid,
  markDeliveryFailed,
  markDeliverySent,
  resolveSession,
  revokeSession,
  rotateConnectionSecret,
  saveConnection,
  setIdentity,
  setInstallationConfig,
  setMemberInstallations,
  updateConnectionDetails,
  updateMemberLogin,
  upsertDaily,
  upsertInstallation,
  upsertMember,
  writeIdentityIfConnected,
} from '../src';
import { db, useCleanDb } from './setup';

useCleanDb();

const INST = 100;
const key = randomBytes(32);
const daily = (text: string) => ({ text }) as unknown as DailySubmission;
const backdateDeliveries = () =>
  db.execute(sql`UPDATE deliveries SET updated_at = now() - interval '11 minutes'`);
const dkey = {
  installationId: INST,
  teamName: 'core',
  date: '2026-10-27',
  kind: 'digest',
} as const;

async function seed() {
  await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
  return upsertMember(db, { githubUserId: 1, login: 'Ana', email: 'ana@acme.io' });
}

describe('dailies', () => {
  test('upsertDaily replaces same day', async () => {
    const m = await seed();
    const base = { installationId: INST, memberId: m.id, date: '2026-10-27' };
    await upsertDaily(db, {
      ...base,
      payload: daily('one'),
      submittedAt: new Date('2026-10-27T10:00:00Z'),
    });
    await upsertDaily(db, {
      ...base,
      payload: daily('two'),
      submittedAt: new Date('2026-10-27T11:00:00Z'),
    });
    const rows = await listDailies(db, INST, '2026-10-27');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toEqual(daily('two'));
    expect(rows[0]?.login).toBe('Ana');
    expect(rows[0]?.submittedAt).toEqual(new Date('2026-10-27T11:00:00Z'));
    expect(rows[0]?.firstSubmittedAt).toEqual(new Date('2026-10-27T10:00:00Z'));
  });

  test('inserts without first_submitted_at still succeed', async () => {
    const m = await seed();
    await db.execute(sql`
      insert into dailies (installation_id, member_id, date, payload, submitted_at)
      values (${INST}, ${m.id}, '2026-10-27', ${JSON.stringify(daily('old'))}::jsonb, now())
    `);
    const rows = await listDailies(db, INST, '2026-10-27');
    expect(rows[0]?.firstSubmittedAt).toBeInstanceOf(Date);
  });

  test('getLastDaily returns most recent strictly before', async () => {
    const m = await seed();
    for (const date of ['2026-10-22', '2026-10-26', '2026-10-27']) {
      await upsertDaily(db, {
        installationId: INST,
        memberId: m.id,
        date,
        payload: daily(date),
        submittedAt: new Date(`${date}T10:00:00Z`),
      });
    }
    expect((await getLastDaily(db, INST, m.id, '2026-10-27'))?.date).toBe('2026-10-26');
    expect(await getLastDaily(db, INST, m.id, '2026-10-22')).toBeNull();
  });

  test('getPreviousDaily returns the latest earlier daily with its today items, scoped to the installation and member', async () => {
    const m = await seed();
    const other = await upsertMember(db, { githubUserId: 2, login: 'Bia', email: 'bia@acme.io' });
    await upsertInstallation(db, { id: 200, accountLogin: 'beta', accountType: 'Organization' });
    const payload = (text: string) =>
      ({
        org: 'acme',
        yesterday: [],
        today: [{ text }],
        blockers: [],
        support: [],
      }) as DailySubmission;
    const put = (installationId: number, memberId: string, date: string, text: string) =>
      upsertDaily(db, {
        installationId,
        memberId,
        date,
        payload: payload(text),
        submittedAt: new Date(`${date}T10:00:00Z`),
      });
    await put(INST, m.id, '2026-11-11', 'older');
    await put(INST, m.id, '2026-11-12', 'latest');
    await put(INST, other.id, '2026-11-13', 'other member');
    await put(200, m.id, '2026-11-13', 'other installation');
    const prev = await getPreviousDaily(db, INST, m.id, '2026-11-14');
    expect(prev?.date).toBe('2026-11-12');
    expect(prev?.today).toEqual([{ text: 'latest' }]);
    expect(prev?.submittedAt).toBeInstanceOf(Date);
    expect(await getPreviousDaily(db, INST, m.id, '2026-11-11')).toBeNull();
  });

  test('getPreviousDaily keeps the first submission time after a resubmit', async () => {
    const m = await seed();
    const put = (submittedAt: Date) =>
      upsertDaily(db, {
        installationId: INST,
        memberId: m.id,
        date: '2026-11-13',
        payload: daily('2026-11-13'),
        submittedAt,
      });
    await put(new Date('2026-11-13T12:00:00Z'));
    await put(new Date('2026-11-13T21:00:00Z'));
    const prev = await getPreviousDaily(db, INST, m.id, '2026-11-14');
    expect(prev?.firstSubmittedAt).toEqual(new Date('2026-11-13T12:00:00Z'));
    expect(prev?.submittedAt).toEqual(new Date('2026-11-13T21:00:00Z'));
  });
});

describe('deliveries', () => {
  test('claimDelivery is exclusive', async () => {
    await seed();
    const r = await Promise.all([claimDelivery(db, dkey), claimDelivery(db, dkey)]);
    expect(r.filter((x) => x.status === 'claimed')).toHaveLength(1);
    expect(r.filter((x) => x.status === 'in_progress')).toHaveLength(1);
  });

  test('claimDelivery accepts person-level kinds with empty team', async () => {
    await seed();
    for (const kind of ['reminder', 'blocker_route', 'suggestion_dm'] as const) {
      const k = { ...dkey, teamName: '', kind, subject: 'ana' };
      expect(await claimDelivery(db, k)).toEqual({ status: 'claimed', token: 1 });
      expect(await claimDelivery(db, k)).toEqual({ status: 'in_progress' });
    }
  });

  test('claimDelivery after sent', async () => {
    await seed();
    const c = await claimDelivery(db, dkey);
    expect(c).toEqual({ status: 'claimed', token: 1 });
    expect(await completeDelivery(db, dkey, 1, { channel: 'C1', id: '1.2' })).toBe(true);
    expect(await claimDelivery(db, dkey)).toEqual({ status: 'already_sent' });
    expect((await getDelivery(db, dkey))?.ref).toEqual({ channel: 'C1', id: '1.2' });
  });

  test('completeDelivery stores missing logins on the digest row', async () => {
    await seed();
    await claimDelivery(db, dkey);
    expect(await completeDelivery(db, dkey, 1, null, { missingLogins: ['bob'] })).toBe(true);
    const [row] = await listDigestDeliveries(db, INST, { limit: 10 });
    expect(row?.missingLogins).toEqual(['bob']);
    const k2 = { ...dkey, date: '2026-10-28' };
    await claimDelivery(db, k2);
    await completeDelivery(db, k2, 1, null);
    const rows = await listDigestDeliveries(db, INST, { limit: 10 });
    expect(rows.find((r) => r.date === '2026-10-28')?.missingLogins).toBeNull();
  });

  test('claimDelivery retries failed up to 3', async () => {
    await seed();
    for (let i = 0; i < 3; i++) {
      expect(await claimDelivery(db, dkey)).toEqual({ status: 'claimed', token: i + 1 });
      expect(await failDelivery(db, dkey, i + 1, 'boom')).toBe(true);
    }
    expect(await claimDelivery(db, dkey)).toEqual({ status: 'already_sent' });
    const row = await getDelivery(db, dkey);
    expect(row?.status).toBe('failed');
    expect(row?.attempts).toBe(3);
    expect(row?.error).toBe('boom');
    expect(await listFailedTeamDeliveries(db, INST, 10)).toHaveLength(1);
  });

  test('claimDelivery reopens a stale pending row', async () => {
    await seed();
    expect((await claimDelivery(db, dkey)).status).toBe('claimed');
    expect(await claimDelivery(db, dkey)).toEqual({ status: 'in_progress' });
    await backdateDeliveries();
    expect(await claimDelivery(db, dkey)).toEqual({ status: 'claimed', token: 2 });
  });

  test('stale pending is capped at 3 attempts and ends failed', async () => {
    await seed();
    for (let i = 1; i <= 3; i++) {
      expect(await claimDelivery(db, dkey)).toEqual({ status: 'claimed', token: i });
      await backdateDeliveries();
    }
    expect(await claimDelivery(db, dkey)).toEqual({ status: 'already_sent' });
    const row = await getDelivery(db, dkey);
    expect(row?.status).toBe('failed');
    expect(row?.error).toBe('worker_died: no completion after 3 attempts');
  });

  test('a stalled worker cannot overwrite a delivery completed by its successor', async () => {
    await seed();
    const a = await claimDelivery(db, dkey);
    await backdateDeliveries();
    const b = await claimDelivery(db, dkey);
    expect(a).toEqual({ status: 'claimed', token: 1 });
    expect(b).toEqual({ status: 'claimed', token: 2 });
    expect(await completeDelivery(db, dkey, 2, { channel: 'C1', id: '1.2' })).toBe(true);
    expect(await failDelivery(db, dkey, 1, 'late')).toBe(false);
    expect(await completeDelivery(db, dkey, 1, { channel: 'C9', id: '9' })).toBe(false);
    const row = await getDelivery(db, dkey);
    expect(row?.status).toBe('sent');
    expect(row?.ref).toEqual({ channel: 'C1', id: '1.2' });
  });
});

describe('delivery markers', () => {
  test('markDeliverySent records a sent row and is idempotent', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    const key = {
      installationId: 1,
      teamName: '',
      date: '2026-10-28',
      kind: 'signal_scan' as const,
      subject: 'alice',
    };
    await markDeliverySent(db, key);
    await markDeliverySent(db, key);
    const row = await getDelivery(db, key);
    expect(row?.status).toBe('sent');
    expect(row?.attempts).toBe(1);
    expect(await claimDelivery(db, key)).toEqual({ status: 'already_sent' });
  });

  test('markDeliveryFailed keeps one failed row with the latest error', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    const key = {
      installationId: 1,
      teamName: 'Alpha',
      date: '2026-10-28',
      kind: 'production_report_item' as const,
      subject: 'https://github.com/acme/api/pull/2',
    };
    await markDeliveryFailed(db, key, 'report_item_skipped: bad_response api#2');
    await markDeliveryFailed(db, key, 'report_item_skipped: rejected_input api#2');
    expect(await getDelivery(db, key)).toMatchObject({
      status: 'failed',
      error: 'report_item_skipped: rejected_input api#2',
      attempts: 1,
    });
    expect(await listFailedTeamDeliveries(db, 1, 10)).toMatchObject([
      { kind: 'production_report_item', error: 'report_item_skipped: rejected_input api#2' },
    ]);
  });

  test('listSentDeliverySubjects lists only sent rows of one team, day and kind', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    const base = {
      installationId: 1,
      teamName: 'Alpha',
      date: '2026-10-28',
      kind: 'blocker_alert_post' as const,
    };
    await markDeliverySent(db, { ...base, subject: 'a' });
    await markDeliverySent(db, { ...base, subject: 'b' });
    await markDeliverySent(db, { ...base, teamName: 'Beta', subject: 'c' });
    await markDeliverySent(db, { ...base, date: '2026-10-27', subject: 'd' });
    await markDeliverySent(db, { ...base, kind: 'blocker_alert' });
    const claim = await claimDelivery(db, { ...base, subject: 'e' });
    if (claim.status !== 'claimed') throw new Error('not claimed');
    await failDelivery(db, { ...base, subject: 'e' }, claim.token, 'rate_limited');
    expect((await listSentDeliverySubjects(db, base)).sort()).toEqual(['a', 'b']);
  });
});

describe('admin-visible failed deliveries', () => {
  async function fail(k: Parameters<typeof claimDelivery>[1], error: string) {
    const claim = await claimDelivery(db, k);
    if (claim.status !== 'claimed') throw new Error('not claimed');
    await failDelivery(db, k, claim.token, error);
  }

  test('team failures list digest and late_daily only, latest first, capped', async () => {
    await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
    for (let day = 1; day <= 6; day++) {
      await fail({ ...dkey, date: `2026-10-0${day}` }, 'not_in_channel: x');
      await db.execute(
        sql`UPDATE deliveries SET updated_at = now() - make_interval(days => ${10 - day})
          WHERE date = ${`2026-10-0${day}`}`,
      );
    }
    await fail({ ...dkey, kind: 'late_daily', subject: 'm1' }, 'internal_error: unexpected error');
    await fail({ ...dkey, kind: 'reminder', subject: 'ana' }, 'no_chat_identity: ana');
    const listed = await listFailedTeamDeliveries(db, INST, 5);
    expect(listed.map((d) => [d.kind, d.date])).toEqual([
      ['late_daily', '2026-10-27'],
      ['digest', '2026-10-06'],
      ['digest', '2026-10-05'],
      ['digest', '2026-10-04'],
      ['digest', '2026-10-03'],
    ]);
  });

  test('team failures list failed production reports, their chunk posts and item replies', async () => {
    await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
    await fail({ ...dkey, kind: 'production_report' }, 'not_in_channel: x');
    await fail({ ...dkey, kind: 'production_report_post', subject: '0' }, 'ratelimited: x');
    await fail({ ...dkey, kind: 'production_report_item', subject: '3' }, 'ratelimited: x');
    const listed = await listFailedTeamDeliveries(db, INST, 5);
    expect(listed.map((d) => [d.kind, d.team, d.date]).sort()).toEqual([
      ['production_report', 'core', '2026-10-27'],
      ['production_report_item', 'core', '2026-10-27'],
      ['production_report_post', 'core', '2026-10-27'],
    ]);
  });

  test('person failures are grouped by kind and error and never include hidden kinds', async () => {
    await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
    await upsertInstallation(db, { id: 2, accountLogin: 'other', accountType: 'Organization' });
    const base = { installationId: INST, teamName: '', date: '2026-10-28' };
    for (const kind of ['suggestion_dm', 'signal_scan'] as const) {
      await fail({ ...base, kind, subject: `${kind}-subject` }, 'no_chat_identity');
    }
    await markDeliverySent(db, { ...base, kind: 'signal_scan', subject: 'alice' });
    await fail({ ...base, kind: 'reminder', subject: 'ana' }, 'no_chat_identity: ana');
    await fail(
      { ...base, date: '2026-10-29', kind: 'reminder', subject: 'ana' },
      'no_chat_identity: ana',
    );
    await fail({ ...base, kind: 'blocker_route', subject: 'd1:h1:mgr' }, 'no_chat_identity: mgr');
    await fail({ ...base, kind: 'blocker_route', subject: 'd1:h2:mgr' }, 'no_chat_identity: mgr');
    await fail({ ...base, kind: 'blocker_route', subject: 'd1:h3:-' }, 'no_route_target');
    await fail(
      { ...base, installationId: 2, kind: 'reminder', subject: 'x' },
      'no_chat_connection',
    );
    const groups = await listFailedPersonDeliveryGroups(db, INST, 10);
    expect(groups.map((g) => [g.kind, g.error, g.count, g.lastAt instanceof Date]).sort()).toEqual([
      ['blocker_route', 'no_chat_identity: mgr', 2, true],
      ['blocker_route', 'no_route_target', 1, true],
      ['reminder', 'no_chat_identity: ana', 2, true],
    ]);
    expect(JSON.stringify(groups)).not.toContain('d1:');
    expect(await listFailedPersonDeliveryGroups(db, INST, 2)).toHaveLength(2);
  });
});

describe('person deliveries', () => {
  test('listPersonDeliveries returns one kind for one installation and date', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    await upsertInstallation(db, { id: 2, accountLogin: 'other', accountType: 'Organization' });
    const k = (
      installationId: number,
      date: string,
      kind: 'signal_scan' | 'reminder',
      subject: string,
    ) => ({ installationId, teamName: '', date, kind, subject }) as const;
    await markDeliverySent(db, k(1, '2026-10-28', 'signal_scan', 'alice'));
    await markDeliverySent(db, k(1, '2026-10-28', 'signal_scan', 'bob'));
    await markDeliverySent(db, k(1, '2026-10-27', 'signal_scan', 'carol'));
    await markDeliverySent(db, k(2, '2026-10-28', 'signal_scan', 'dave'));
    await markDeliverySent(db, k(1, '2026-10-28', 'reminder', 'erin'));
    const rows = await listPersonDeliveries(db, 1, '2026-10-28', 'signal_scan');
    expect(rows.map((r) => r.subject).sort()).toEqual(['alice', 'bob']);
  });
});

describe('installations', () => {
  test('invalid config keeps last valid', async () => {
    await seed();
    const config = { teams: [], members: {} };
    const errors = [{ path: 'teams', message: 'bad' }];
    await setInstallationConfig(db, INST, { status: 'configured', config });
    await setInstallationConfig(db, INST, { status: 'invalid', errors });
    const row = await getInstallation(db, INST);
    expect(row?.status).toBe('invalid');
    expect(row?.config).toEqual(config);
    expect(row?.configErrors).toEqual(errors);
    expect(await listOperationalInstallations(db)).toEqual([
      { id: INST, accountLogin: 'acme', config },
    ]);
  });

  test('removing the file drops the config so a later invalid push has nothing in use', async () => {
    await seed();
    const config = { teams: [], members: {} };
    const errors = [{ path: 'teams', message: 'bad' }];
    await setInstallationConfig(db, INST, { status: 'configured', config });
    await setInstallationConfig(db, INST, { status: 'unconfigured', reason: 'no_file' });
    const removed = await getInstallation(db, INST);
    expect(removed?.config).toBeNull();
    expect(removed?.configErrors).toBeNull();
    await setInstallationConfig(db, INST, { status: 'invalid', errors });
    const row = await getInstallation(db, INST);
    expect(row?.status).toBe('invalid');
    expect(row?.config).toBeNull();
    expect(await listOperationalInstallations(db)).toEqual([]);
  });

  test('listOperationalInstallations returns configured installations', async () => {
    await seed();
    const config = { teams: [], members: {} };
    await setInstallationConfig(db, INST, { status: 'configured', config });
    expect(await listOperationalInstallations(db)).toEqual([
      { id: INST, accountLogin: 'acme', config },
    ]);
  });

  test('listOperationalInstallations skips invalid without a valid config and unconfigured', async () => {
    await seed();
    await setInstallationConfig(db, INST, {
      status: 'invalid',
      errors: [{ path: 'teams', message: 'bad' }],
    });
    expect(await listOperationalInstallations(db)).toEqual([]);
    await setInstallationConfig(db, INST, { status: 'unconfigured', reason: 'no_file' });
    expect(await listOperationalInstallations(db)).toEqual([]);
  });

  test('deleteInstallation cascades', async () => {
    const m = await seed();
    await upsertDaily(db, {
      installationId: INST,
      memberId: m.id,
      date: '2026-10-27',
      payload: daily('x'),
      submittedAt: new Date(),
    });
    await claimDelivery(db, dkey);
    await saveConnection(db, INST, 'slack', 'T1', 'tok', key);
    await deleteInstallation(db, INST);
    expect(await listDailies(db, INST, '2026-10-27')).toEqual([]);
    expect(await getDelivery(db, dkey)).toBeNull();
    expect(await getConnection(db, INST, 'slack', key)).toBeNull();
  });
});

describe('members and identities', () => {
  test('setMemberInstallations replaces the set; identities keyed by lowercase login', async () => {
    const m = await seed();
    await upsertInstallation(db, { id: 200, accountLogin: 'other', accountType: 'User' });
    await setMemberInstallations(db, m.id, [INST, 200]);
    await setMemberInstallations(db, m.id, [200]);
    await setIdentity(db, INST, m.id, 'slack', 'U1');
    await setIdentity(db, INST, m.id, 'slack', 'U2');
    expect((await getIdentities(db, INST, 'slack')).get('ana')).toBe('U2');
    expect((await getIdentities(db, 200, 'slack')).size).toBe(0);
  });
});

describe('identity by login', () => {
  test('each installation sees only its own linear identity', async () => {
    const m = await seed();
    await upsertInstallation(db, { id: 200, accountLogin: 'other', accountType: 'User' });
    await setIdentity(db, INST, m.id, 'linear', 'lin-a');
    await setIdentity(db, 200, m.id, 'linear', 'lin-b');
    expect(await getIdentityByLogin(db, INST, 'linear', 'ANA')).toBe('lin-a');
    expect(await getIdentityByLogin(db, 200, 'linear', 'ana')).toBe('lin-b');
    expect(await getIdentityByLogin(db, 201, 'linear', 'ana')).toBeNull();
    expect(await getIdentityByLogin(db, INST, 'slack', 'ana')).toBeNull();
  });
});

describe('google chat identities', () => {
  test('lists only the given chat user, ordered by installation then login', async () => {
    const ana = await seed();
    const bob = await upsertMember(db, { githubUserId: 77, login: 'bob', email: 'bob@acme.com' });
    await upsertInstallation(db, { id: 200, accountLogin: 'other', accountType: 'User' });
    await setIdentity(db, 200, ana.id, 'google-chat', 'users/1');
    await setIdentity(db, INST, bob.id, 'google-chat', 'users/1');
    await setIdentity(db, INST, ana.id, 'slack', 'users/1');
    const carl = await upsertMember(db, { githubUserId: 78, login: 'carl', email: 'c@acme.com' });
    await setIdentity(db, INST, carl.id, 'google-chat', 'users/2');
    expect(await findGoogleChatIdentities(db, 'users/1')).toEqual([
      { installationId: INST, login: 'bob' },
      { installationId: 200, login: 'Ana' },
    ]);
    expect(await findGoogleChatIdentities(db, 'users/3')).toEqual([]);
  });
});

describe('member logins', () => {
  test('upsertMember releases a login taken over case-insensitively', async () => {
    const a = await upsertMember(db, { githubUserId: 1, login: 'bob', email: null });
    const b = await upsertMember(db, { githubUserId: 2, login: 'Bob', email: null });
    expect(b.login).toBe('Bob');
    const rows = await db.execute(sql`SELECT login FROM members WHERE id = ${a.id}`);
    expect(rows[0]?.login).toBe('~1');
  });

  test('updateMemberLogin keeps email and tombstones the other holder', async () => {
    const a = await upsertMember(db, { githubUserId: 1, login: 'alice-new', email: 'a@x.com' });
    const b = await upsertMember(db, { githubUserId: 2, login: 'alice', email: 'b@x.com' });
    const renamed = await updateMemberLogin(db, 2, 'Alice-New');
    expect(renamed?.id).toBe(b.id);
    expect(renamed?.login).toBe('Alice-New');
    expect(renamed?.email).toBe('b@x.com');
    const rows = await db.execute(sql`SELECT login, email FROM members WHERE id = ${a.id}`);
    expect(rows[0]?.login).toBe('~1');
    expect(rows[0]?.email).toBe('a@x.com');
  });

  test('upsertMember keeps the stored verified emails when none are given', async () => {
    await upsertMember(db, {
      githubUserId: 1,
      login: 'ana',
      email: 'ana@acme.io',
      verifiedEmails: ['ana@acme.io', 'Ana@Home.dev'],
    });
    const again = await upsertMember(db, { githubUserId: 1, login: 'ana', email: 'ana@acme.io' });
    expect(again.verifiedEmails).toEqual(['ana@acme.io', 'ana@home.dev']);
  });

  test('findMembersByEmail matches the primary or any verified email', async () => {
    const ana = await upsertMember(db, {
      githubUserId: 1,
      login: 'ana',
      email: 'ana@acme.io',
      verifiedEmails: ['ana@acme.io', 'ana@home.dev'],
    });
    expect((await findMembersByEmail(db, ' ANA@home.dev ')).map((m) => m.id)).toEqual([ana.id]);
    expect((await findMembersByEmail(db, 'Ana@Acme.io')).map((m) => m.id)).toEqual([ana.id]);
    expect(await findMembersByEmail(db, 'someone@else.io')).toEqual([]);
  });

  test('findMembersByEmail ignores secondary emails synced over 30 days ago', async () => {
    const ana = await upsertMember(db, {
      githubUserId: 1,
      login: 'ana',
      email: 'ana@acme.io',
      verifiedEmails: ['ana@acme.io', 'ana@home.dev'],
    });
    await db.execute(
      sql`UPDATE members SET verified_emails_synced_at = now() - interval '29 days' WHERE id = ${ana.id}`,
    );
    expect((await findMembersByEmail(db, 'ana@home.dev')).map((m) => m.id)).toEqual([ana.id]);
    await db.execute(
      sql`UPDATE members SET verified_emails_synced_at = now() - interval '31 days' WHERE id = ${ana.id}`,
    );
    expect(await findMembersByEmail(db, 'ana@home.dev')).toEqual([]);
    expect((await findMembersByEmail(db, 'ana@acme.io')).map((m) => m.id)).toEqual([ana.id]);
    await upsertMember(db, {
      githubUserId: 1,
      login: 'ana',
      email: 'ana@acme.io',
      verifiedEmails: ['ana@acme.io', 'ana@home.dev'],
    });
    expect((await findMembersByEmail(db, 'ana@home.dev')).map((m) => m.id)).toEqual([ana.id]);
  });

  test('updateMemberLogin returns null for an unknown github id', async () => {
    expect(await updateMemberLogin(db, 99, 'nobody')).toBeNull();
  });
});

describe('installation member ids', () => {
  test('returns ids only for members linked to the installation, case-insensitively', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    await upsertInstallation(db, { id: 2, accountLogin: 'other', accountType: 'Organization' });
    const ana = await upsertMember(db, { githubUserId: 1, login: 'Ana', email: null });
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: null });
    await upsertMember(db, { githubUserId: 3, login: 'carol', email: null });
    await setMemberInstallations(db, ana.id, [1]);
    await setMemberInstallations(db, bob.id, [2]);
    const ids = await getInstallationMemberIds(db, 1, ['ANA', 'bob', 'carol', 'dave']);
    expect([...ids.entries()]).toEqual([['ana', ana.id]]);
    expect((await getInstallationMemberIds(db, 2, ['Bob'])).get('bob')).toBe(bob.id);
    expect((await getInstallationMemberIds(db, 1, [])).size).toBe(0);
  });
});

describe('member login placeholders', () => {
  test('a real user named ghost-<id> cannot collide with a released login', async () => {
    const a = await upsertMember(db, { githubUserId: 123, login: 'ghost-123', email: null });
    const b = await upsertMember(db, { githubUserId: 456, login: 'ghost-123', email: null });
    expect(b.login).toBe('ghost-123');
    const rows = await db.execute(sql`SELECT login FROM members WHERE id = ${a.id}`);
    expect(rows[0]?.login).toBe('~123');
  });
});

describe('sessions', () => {
  test('sessions store only hashes', async () => {
    const m = await seed();
    const token = await createSession(db, m.id, 'cli');
    expect(token).toMatch(/^sc_[A-Za-z0-9_-]{43}$/);
    const rows = await db.execute(sql`SELECT * FROM sessions`);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect((await resolveSession(db, token, 'cli'))?.id).toBe(m.id);
    expect(await resolveSession(db, token, 'web')).toBeNull();
    expect(await resolveSession(db, 'sc_nope', 'cli')).toBeNull();
  });

  test('web session expires 7 days after creation', async () => {
    const m = await seed();
    const token = await createSession(db, m.id, 'web');
    await db.execute(sql`UPDATE sessions SET created_at = now() - interval '8 days'`);
    expect(await resolveSession(db, token, 'web')).toBeNull();
  });

  test('cli session expires after 90 idle days, but use keeps it alive', async () => {
    const m = await seed();
    const idle = await createSession(db, m.id, 'cli');
    await db.execute(sql`UPDATE sessions SET last_used_at = now() - interval '91 days'`);
    expect(await resolveSession(db, idle, 'cli')).toBeNull();
    const active = await createSession(db, m.id, 'cli');
    await db.execute(
      sql`UPDATE sessions SET created_at = now() - interval '200 days', last_used_at = now() - interval '30 days'`,
    );
    expect((await resolveSession(db, active, 'cli'))?.id).toBe(m.id);
  });

  test('active CLI sessions are listed only for members of the installation', async () => {
    await upsertInstallation(db, { id: 1, accountLogin: 'acme', accountType: 'Organization' });
    await upsertInstallation(db, { id: 2, accountLogin: 'other', accountType: 'Organization' });
    const ana = await upsertMember(db, { githubUserId: 1, login: 'Ana', email: null });
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: null });
    await setMemberInstallations(db, ana.id, [1]);
    await setMemberInstallations(db, bob.id, [2]);
    await createSession(db, ana.id, 'cli');
    await createSession(db, bob.id, 'cli');
    const now = new Date();
    expect([...(await listMemberIdsWithActiveCliSession(db, 1, [ana.id, bob.id], now))]).toEqual([
      ana.id,
    ]);
    expect([...(await listMemberIdsWithActiveCliSession(db, 2, [ana.id, bob.id], now))]).toEqual([
      bob.id,
    ]);
  });

  test('revoked session resolves to null', async () => {
    const m = await seed();
    const token = await createSession(db, m.id, 'cli');
    await revokeSession(db, token);
    expect(await resolveSession(db, token, 'cli')).toBeNull();
  });

  test('deleteMemberSessions removes only that member sessions of that kind', async () => {
    const m = await seed();
    const other = await upsertMember(db, { githubUserId: 2, login: 'Bia', email: null });
    const webA = await createSession(db, m.id, 'web');
    const webB = await createSession(db, m.id, 'web');
    const cli = await createSession(db, m.id, 'cli');
    const otherWeb = await createSession(db, other.id, 'web');
    expect(await deleteMemberSessions(db, m.id, 'web')).toBe(2);
    expect(await resolveSession(db, webA, 'web')).toBeNull();
    expect(await resolveSession(db, webB, 'web')).toBeNull();
    expect((await resolveSession(db, cli, 'cli'))?.id).toBe(m.id);
    expect((await resolveSession(db, otherWeb, 'web'))?.id).toBe(other.id);
    expect(await deleteMemberSessions(db, m.id, 'web')).toBe(0);
  });
});

describe('connections', () => {
  test('connection secret encrypted', async () => {
    await seed();
    await saveConnection(db, INST, 'slack', 'T1', 'xoxb-secret', key, 'Acme');
    const rows = await db.execute(sql`SELECT secret_ciphertext FROM connections`);
    expect(rows[0]?.secret_ciphertext).not.toBe('xoxb-secret');
    expect(await getConnection(db, INST, 'slack', key)).toEqual({
      externalId: 'T1',
      externalName: 'Acme',
      externalKey: null,
      secret: 'xoxb-secret',
      invalidatedAt: null,
    });
  });

  test('stores the external key next to the name', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', '{}', key, 'Acme Inc', 'acme');
    expect(await getConnection(db, INST, 'linear', key)).toMatchObject({
      externalId: 'org-1',
      externalName: 'Acme Inc',
      externalKey: 'acme',
    });
  });

  test('marking a connection invalid keeps it and saving again clears the mark', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'tok', key, 'Acme', 'acme');
    await saveConnection(db, INST, 'slack', 'T1', 'xoxb', key, 'Acme');
    await markConnectionInvalid(db, INST, 'linear');
    expect((await getConnection(db, INST, 'linear', key))?.invalidatedAt).toBeInstanceOf(Date);
    expect((await getConnection(db, INST, 'slack', key))?.invalidatedAt).toBeNull();
    await saveConnection(db, INST, 'linear', 'org-1', 'tok2', key, 'Acme', 'acme');
    expect((await getConnection(db, INST, 'linear', key))?.invalidatedAt).toBeNull();
  });

  test('rotating a secret stores the new value encrypted', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    const seen: string[] = [];
    const result = await rotateConnectionSecret(db, INST, 'linear', key, async (current) => {
      seen.push(current);
      return 'new';
    });
    expect(seen).toEqual(['old']);
    expect(result?.secret).toBe('new');
    expect((await getConnection(db, INST, 'linear', key))?.secret).toBe('new');
    const rows = await db.execute(sql`SELECT secret_ciphertext FROM connections`);
    expect(rows[0]?.secret_ciphertext).not.toBe('new');
  });

  test('rotating keeps the current secret when the callback skips', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    const result = await rotateConnectionSecret(db, INST, 'linear', key, async () => null);
    expect(result?.secret).toBe('old');
    expect((await getConnection(db, INST, 'linear', key))?.secret).toBe('old');
  });

  test('rotating returns null for a missing or invalid connection', async () => {
    await seed();
    const rotate = async () => 'new';
    expect(await rotateConnectionSecret(db, INST, 'linear', key, rotate)).toBeNull();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    await markConnectionInvalid(db, INST, 'linear');
    expect(await rotateConnectionSecret(db, INST, 'linear', key, rotate)).toBeNull();
    expect((await getConnection(db, INST, 'linear', key))?.secret).toBe('old');
  });

  test('concurrent rotations run one after the other and see the latest secret', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'v0', key, 'Acme', 'acme');
    const seen: string[] = [];
    const bump = async (current: string) => {
      seen.push(current);
      await Bun.sleep(20);
      return current === 'v0' ? 'v1' : null;
    };
    const results = await Promise.all([
      rotateConnectionSecret(db, INST, 'linear', key, bump),
      rotateConnectionSecret(db, INST, 'linear', key, bump),
    ]);
    expect(seen).toEqual(['v0', 'v1']);
    expect(results.map((result) => result?.secret)).toEqual(['v1', 'v1']);
  });

  test('rotation does not overwrite a secret saved while it was rotating', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    const result = await rotateConnectionSecret(db, INST, 'linear', key, async () => {
      await saveConnection(db, INST, 'linear', 'org-2', 'reconnected', key, 'Beta', 'beta');
      return 'refreshed';
    });
    expect(result).toMatchObject({
      secret: 'reconnected',
      externalId: 'org-2',
      externalKey: 'beta',
    });
    expect((await getConnection(db, INST, 'linear', key))?.secret).toBe('reconnected');
  });

  test('invalidation with an expected ciphertext skips a newer secret', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    const old = await getConnectionSnapshot(db, INST, 'linear', key);
    await saveConnection(db, INST, 'linear', 'org-1', 'new', key, 'Acme', 'acme');
    await markConnectionInvalid(db, INST, 'linear', old?.ciphertext);
    expect((await getConnection(db, INST, 'linear', key))?.invalidatedAt).toBeNull();
    const current = await getConnectionSnapshot(db, INST, 'linear', key);
    await markConnectionInvalid(db, INST, 'linear', current?.ciphertext);
    expect((await getConnection(db, INST, 'linear', key))?.invalidatedAt).toBeInstanceOf(Date);
  });

  test('saving another workspace clears that provider identities, the same one keeps them', async () => {
    const member = await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'tok', key, 'Acme', 'acme');
    await setIdentity(db, INST, member.id, 'linear', 'lin-ana');
    await setIdentity(db, INST, member.id, 'slack', 'U1');
    await saveConnection(db, INST, 'linear', 'org-1', 'tok2', key, 'Acme', 'acme');
    expect((await getIdentities(db, INST, 'linear')).get('ana')).toBe('lin-ana');
    await saveConnection(db, INST, 'linear', 'org-2', 'tok3', key, 'Beta', 'beta');
    expect((await getIdentities(db, INST, 'linear')).size).toBe(0);
    expect((await getIdentities(db, INST, 'slack')).get('ana')).toBe('U1');
  });

  test('concurrent takeovers of the same chat user leave it with exactly one member', async () => {
    const ana = await seed();
    const bob = await upsertMember(db, { githubUserId: 2, login: 'bob', email: null });
    const carol = await upsertMember(db, { githubUserId: 3, login: 'carol', email: null });
    await saveConnection(db, INST, 'google-chat', 'app', 'tok', key);
    const take = (memberId: string) =>
      writeIdentityIfConnected(db, {
        installationId: INST,
        memberId,
        provider: 'google-chat',
        connectionExternalId: 'app',
        externalId: 'users/1',
        takeFromOthers: true,
      });
    for (let round = 0; round < 5; round++) {
      await Promise.all([take(ana.id), take(bob.id), take(carol.id)]);
      const holders = [...(await getIdentities(db, INST, 'google-chat')).values()].filter(
        (id) => id === 'users/1',
      );
      expect(holders).toHaveLength(1);
    }
  });

  test('an identity is written or removed only while the expected workspace is connected', async () => {
    const member = await seed();
    const write = (connectionExternalId: string, externalId: string | null) =>
      writeIdentityIfConnected(db, {
        installationId: INST,
        memberId: member.id,
        provider: 'linear',
        connectionExternalId,
        externalId,
      });
    expect(await write('org-1', 'lin-ana')).toBe(false);
    await saveConnection(db, INST, 'linear', 'org-1', 'tok', key, 'Acme', 'acme');
    expect(await write('org-1', 'lin-ana')).toBe(true);
    expect((await getIdentities(db, INST, 'linear')).get('ana')).toBe('lin-ana');
    expect(await write('org-old', null)).toBe(false);
    expect((await getIdentities(db, INST, 'linear')).get('ana')).toBe('lin-ana');
    expect(await write('org-1', null)).toBe(true);
    expect((await getIdentities(db, INST, 'linear')).size).toBe(0);
  });

  test('connection details are updated only for the same workspace', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'tok', key, 'Acme', 'acme');
    const details = { externalName: 'Acme 2', externalKey: 'acme-2' };
    expect(await updateConnectionDetails(db, INST, 'linear', 'org-2', details)).toBe(false);
    expect(await getConnectionInfo(db, INST, 'linear')).toMatchObject({ externalKey: 'acme' });
    expect(await updateConnectionDetails(db, INST, 'linear', 'org-1', details)).toBe(true);
    expect(await getConnectionInfo(db, INST, 'linear')).toMatchObject(details);
  });

  test('connection info is read without the secret', async () => {
    await seed();
    expect(await getConnectionInfo(db, INST, 'linear')).toBeNull();
    await saveConnection(db, INST, 'linear', 'org-1', 'tok', key, 'Acme', 'acme');
    expect(await getConnectionInfo(db, INST, 'linear')).toEqual({
      externalId: 'org-1',
      externalName: 'Acme',
      externalKey: 'acme',
      invalidatedAt: null,
    });
  });

  test('a rotation that cannot get the lock in time fails and changes nothing', async () => {
    await seed();
    await saveConnection(db, INST, 'linear', 'org-1', 'old', key, 'Acme', 'acme');
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`linear-refresh:${INST}`}))`);
      locked();
      await held;
    });
    await isLocked;
    const calls: string[] = [];
    const error = await rotateConnectionSecret(
      db,
      INST,
      'linear',
      key,
      async (current) => {
        calls.push(current);
        return 'new';
      },
      { lockTimeoutMs: 50 },
    ).catch((e: unknown) => e);
    release();
    await holder;
    expect(error).toBeInstanceOf(Error);
    expect(calls).toEqual([]);
    expect(await getConnection(db, INST, 'linear', key)).toMatchObject({
      secret: 'old',
      invalidatedAt: null,
    });
  });
});
