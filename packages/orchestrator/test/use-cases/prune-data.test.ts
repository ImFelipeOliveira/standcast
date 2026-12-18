import { describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import {
  getBetaRequest,
  getDelivery,
  insertWebhookDeliveries,
  insertWebhookEndpoint,
  issueGoogleChatLinkCode,
  issueGoogleChatSignInToken,
  listJiraIdentities,
  listRecentWebhookDeliveries,
  markDeliverySent,
  recordProductionPullRequests,
  saveConnection,
  savePendingConnection,
  saveProductionReport,
  upsertBetaRequest,
  upsertInstallation,
  writeJiraIdentity,
} from '@standcast/db';
import {
  connections,
  googleChatSignInTokens,
  googleChatSpaces,
  pendingConnections,
  productionPullRequests,
  productionReports,
} from '../../../db/src/schema';
import {
  ageDeliveries,
  ageProductionReport,
  insertAgedSessions,
  insertAgedSuggestion,
  listSessionTokens,
  listSuggestionFingerprints,
} from '../../../db/test/aged-rows';
import { db, useCleanDb } from '../../../db/test/setup';
import { pruneData } from '../../src';
import { fakeDeps, INST, linkSpace, seedMember, seedOrg } from './fakes';

useCleanDb();

const NOW = new Date('2026-10-28T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
const KEY = new Uint8Array(32).fill(7);

async function seedDeliveries() {
  const { id: endpointId } = await insertWebhookEndpoint(
    db,
    {
      installationId: INST,
      url: 'https://hooks.example.com/x',
      events: ['daily.submitted'],
      secret: 's',
    },
    KEY,
  );
  const make = (eventId: string, createdAt: Date) => ({
    endpointId,
    event: 'daily.submitted' as const,
    eventId,
    payload: {},
    nextAttemptAt: createdAt,
    createdAt,
  });
  await insertWebhookDeliveries(db, [
    make(randomUUID(), daysAgo(31)),
    make(randomUUID(), daysAgo(29)),
  ]);
}

async function suggestion(
  memberId: string,
  fingerprint: string,
  state: 'pending' | 'confirmed' | 'ignored' | 'resolved',
  createdAt: Date,
  decidedAt: Date | null,
) {
  await insertAgedSuggestion({
    installationId: INST,
    memberId,
    fingerprint,
    state,
    createdAt,
    decidedAt,
  });
}

describe('pruneData', () => {
  test('deletes webhook deliveries older than 30 days only', async () => {
    await seedOrg();
    await seedDeliveries();
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    const result = await pruneData(deps);
    expect(result.webhookDeliveries).toBe(1);
    const left = await listRecentWebhookDeliveries(db, INST, 10);
    expect(left.map((r) => r.createdAt)).toEqual([daysAgo(29)]);
  });

  test('deletes expired web and cli sessions and keeps live ones', async () => {
    await seedOrg();
    const member = await seedMember();
    await insertAgedSessions([
      {
        tokenHash: 'web-old',
        memberId: member.id,
        kind: 'web',
        createdAt: daysAgo(8),
        lastUsedAt: NOW,
      },
      {
        tokenHash: 'web-new',
        memberId: member.id,
        kind: 'web',
        createdAt: daysAgo(6),
        lastUsedAt: NOW,
      },
      {
        tokenHash: 'cli-idle',
        memberId: member.id,
        kind: 'cli',
        createdAt: daysAgo(200),
        lastUsedAt: daysAgo(91),
      },
      {
        tokenHash: 'cli-live',
        memberId: member.id,
        kind: 'cli',
        createdAt: daysAgo(200),
        lastUsedAt: daysAgo(89),
      },
    ]);
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).sessions).toBe(2);
    const left = await listSessionTokens();
    expect(left).toEqual(['cli-live', 'web-new']);
  });

  test('deletes only resolved suggestions older than 90 days and keeps ignored and confirmed ones', async () => {
    await seedOrg();
    const member = await seedMember();
    await suggestion(member.id, 'a', 'confirmed', daysAgo(200), daysAgo(91));
    await suggestion(member.id, 'b', 'ignored', daysAgo(200), daysAgo(91));
    await suggestion(member.id, 'c', 'resolved', daysAgo(91), null);
    await suggestion(member.id, 'd', 'confirmed', daysAgo(200), daysAgo(10));
    await suggestion(member.id, 'e', 'resolved', daysAgo(10), null);
    await suggestion(member.id, 'g', 'resolved', daysAgo(200), daysAgo(91));
    await suggestion(member.id, 'f', 'pending', daysAgo(200), null);
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).suggestions).toBe(2);
    const left = await listSuggestionFingerprints();
    expect(left).toEqual(['a', 'b', 'd', 'e', 'f']);
  });

  test('deletes person-level delivery rows older than 90 days and keeps team rows', async () => {
    await seedOrg();
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    const base = { installationId: INST, teamName: '', date: '2026-07-01' };
    const kinds = [
      'reminder',
      'blocker_route',
      'suggestion_dm',
      'signal_scan',
      'daily',
      'late_daily',
    ] as const;
    for (const kind of kinds) {
      await markDeliverySent(db, { ...base, kind, subject: 'old' });
      await markDeliverySent(db, { ...base, kind, subject: 'recent' });
    }
    await markDeliverySent(db, { ...base, teamName: 'Alpha', kind: 'digest' });
    await ageDeliveries(['old', ''], daysAgo(91));
    await ageDeliveries(['recent'], daysAgo(89));
    expect((await pruneData(deps)).personDeliveries).toBe(6);
    for (const kind of kinds) {
      expect(await getDelivery(db, { ...base, kind, subject: 'old' })).toBeNull();
      expect(await getDelivery(db, { ...base, kind, subject: 'recent' })).not.toBeNull();
    }
    expect(await getDelivery(db, { ...base, teamName: 'Alpha', kind: 'digest' })).not.toBeNull();
  });

  test('deletes beta requests older than 365 days and keeps recent ones', async () => {
    const input = {
      name: 'A',
      teamSize: '3-5',
      chat: 'slack',
      tracker: 'linear',
      locale: 'en',
    } as const;
    const old = await upsertBetaRequest(db, { ...input, email: 'old@acme.com' }, daysAgo(366));
    const recent = await upsertBetaRequest(db, { ...input, email: 'new@acme.com' }, daysAgo(364));
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).betaRequests).toBe(1);
    expect(await getBetaRequest(db, old?.id ?? '')).toBeNull();
    expect(await getBetaRequest(db, recent?.id ?? '')).not.toBeNull();
  });

  test('deletes never linked google chat spaces whose code expired and clears expired codes', async () => {
    await seedOrg();
    await linkSpace('spaces/LINKED');
    const issue = (spaceName: string, expiresAt: Date) =>
      issueGoogleChatLinkCode(db, {
        spaceName,
        displayName: spaceName,
        codeHash: `hash-${spaceName}`,
        expiresAt,
        now: daysAgo(30),
      });
    await issue('spaces/EXPIRED', new Date(NOW.getTime() - 1));
    await issue('spaces/PENDING', new Date(NOW.getTime() + 60_000));
    await issue('spaces/LINKED', new Date(NOW.getTime() - 1));
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    const result = await pruneData(deps);
    expect(result.googleChatSpaces).toBe(1);
    const rows = await db.select().from(googleChatSpaces);
    expect(
      rows
        .map((row) => ({
          name: row.spaceName,
          linked: row.installationId !== null,
          code: row.linkCodeHash,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: 'spaces/LINKED', linked: true, code: null },
      { name: 'spaces/PENDING', linked: false, code: 'hash-spaces/PENDING' },
    ]);
  });

  test('prune removes sign-in tokens a day after they expire', async () => {
    await seedOrg();
    const issue = (hash: string, expiresAt: Date) =>
      issueGoogleChatSignInToken(db, {
        tokenHash: hash,
        chatUserId: `users/${hash}`,
        chatEmail: null,
        installationId: INST,
        spaceName: 'spaces/A',
        expiresAt,
      });
    const cutoff = daysAgo(1).getTime();
    await issue('before', new Date(cutoff - 1));
    await issue('at', new Date(cutoff));
    await issue('after', new Date(cutoff + 1));
    await issue('live', new Date(NOW.getTime() + 60 * 60 * 1000));
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).googleChatSignInTokens).toBe(1);
    const rows = await db.select().from(googleChatSignInTokens);
    expect(rows.map((r) => r.chatUserId).sort()).toEqual(['users/after', 'users/at', 'users/live']);
  });

  test('prune removes production rows older than 90 days and keeps the boundary', async () => {
    await seedOrg();
    const pr = (number: number, reachedAt: Date) => ({
      repository: 'acme/api',
      number,
      url: `https://github.com/acme/api/pull/${number}`,
      authorLogin: 'alice',
      branch: 'main',
      reachedAt,
    });
    await recordProductionPullRequests(db, INST, [
      pr(1, daysAgo(91)),
      pr(2, daysAgo(90)),
      pr(3, daysAgo(89)),
    ]);
    const report = (date: string, windowEnd: Date) => ({
      teamName: 'Alpha',
      date,
      windowStart: daysAgo(100),
      windowEnd,
      items: [],
    });
    for (const [date, days] of [
      ['2026-07-01', 91],
      ['2026-07-30', 90],
      ['2026-10-01', 89],
    ] as const) {
      await saveProductionReport(db, INST, report(date, daysAgo(days)));
      await ageProductionReport(date, daysAgo(days));
    }
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    const result = await pruneData(deps);
    expect(result.productionPullRequests).toBe(1);
    expect(result.productionReports).toBe(1);
    const pulls = await db.select().from(productionPullRequests);
    expect(pulls.map((r) => r.number).sort()).toEqual([2, 3]);
    const reports = await db.select().from(productionReports);
    expect(reports.map((r) => r.date).sort()).toEqual(['2026-07-30', '2026-10-01']);
  });
});

describe('pruneData jira', () => {
  const invalidateAt = (at: Date) => db.update(connections).set({ invalidatedAt: at });

  test('Jira links are deleted 14 days after the connection broke', async () => {
    await seedOrg();
    const member = await seedMember();
    await saveConnection(db, INST, 'jira', 'cloud-1', 's', KEY, 'Acme', 'acme.atlassian.net');
    await writeJiraIdentity(db, {
      installationId: INST,
      memberId: member.id,
      accountId: '712020:aaaa-1111-alice',
      source: 'email',
    });
    await invalidateAt(daysAgo(13));
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).jiraLinks).toBe(0);
    await invalidateAt(daysAgo(15));
    expect((await pruneData(deps)).jiraLinks).toBe(1);
    expect(await listJiraIdentities(db, INST)).toEqual([]);
  });

  test('expired site choices are pruned', async () => {
    await seedOrg();
    const save = (installationId: number, expiresAt: Date) =>
      savePendingConnection(
        db,
        { installationId, provider: 'jira', secret: 's', choices: [], expiresAt },
        KEY,
      );
    await upsertInstallation(db, { id: 12, accountLogin: 'beta', accountType: 'Organization' });
    await save(INST, new Date(NOW.getTime() - 1));
    await save(12, new Date(NOW.getTime() + 60_000));
    const { deps } = fakeDeps();
    deps.now = () => NOW;
    expect((await pruneData(deps)).pendingConnections).toBe(1);
    expect(await db.select().from(pendingConnections)).toHaveLength(1);
  });
});
