import { describe, expect, test } from 'bun:test';
import {
  AUTHOR_PULL_REQUESTS_REACHED_LIMIT,
  deleteProductionDataBefore,
  getLlmApiKey,
  getLlmSettings,
  getProductionReport,
  getTeamReport,
  listAuthorPullRequestsReached,
  listFailedTeamDeliveries,
  listProductionBranches,
  listProductionPullRequests,
  listProductionReportsSince,
  markLlmKeyRejected,
  pullRequestsOnBranch,
  recordProductionPullRequests,
  saveProductionReport,
  upsertInstallation,
  upsertLlmSettings,
  upsertTeamReport,
} from '../src';
import { teamReports } from '../src/schema';
import { db, useCleanDb } from './setup';

useCleanDb();

const KEY = new Uint8Array(32).fill(5);
const INST = 21;
const T0 = new Date('2026-11-01T10:00:00Z');
const T1 = new Date('2026-11-08T10:00:00Z');

async function seed() {
  await upsertInstallation(db, { id: INST, accountLogin: 'acme', accountType: 'Organization' });
}

const teamInput = (over: Partial<Parameters<typeof upsertTeamReport>[1]> = {}) => ({
  installationId: INST,
  teamName: 'Sales',
  enabled: true,
  channel: '#sales',
  weekday: 'fri' as const,
  time: '09:00',
  productionBranch: 'main',
  frequency: 'weekly' as const,
  environments: 'production' as const,
  stagingBranch: null,
  ...over,
});

const pr = (number: number, reachedAt: Date, branch = 'main', recordedAt?: Date) => ({
  repository: 'acme/app',
  number,
  url: `https://github.com/acme/app/pull/${number}`,
  authorLogin: 'dev',
  branch,
  reachedAt,
  ...(recordedAt ? { recordedAt } : {}),
});

describe('production report repo', () => {
  test('llm key is encrypted, last four shown, kept on model change, rejection cleared by a new key', async () => {
    await seed();
    const row = await upsertLlmSettings(
      db,
      {
        installationId: INST,
        provider: 'deepseek',
        model: 'deepseek-chat',
        apiKey: 'sk-secretabcd',
      },
      KEY,
    );
    expect(row.keyLast4).toBe('abcd');
    expect(JSON.stringify(row)).not.toContain('secret');
    const stored = await getLlmApiKey(db, INST, KEY);
    expect(stored?.apiKey).toBe('sk-secretabcd');
    await markLlmKeyRejected(db, INST, T0, stored?.keyCiphertext ?? '');
    await upsertLlmSettings(
      db,
      { installationId: INST, provider: 'deepseek', model: 'deepseek-reasoner' },
      KEY,
    );
    const kept = await getLlmSettings(db, INST);
    expect(kept?.rejectedAt).not.toBeNull();
    expect(kept?.model).toBe('deepseek-reasoner');
    expect((await getLlmApiKey(db, INST, KEY))?.apiKey).toBe('sk-secretabcd');
    await upsertLlmSettings(
      db,
      { installationId: INST, provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-new1234' },
      KEY,
    );
    const fresh = await getLlmSettings(db, INST);
    expect(fresh?.rejectedAt).toBeNull();
    expect(fresh?.keyLast4).toBe('1234');
    await markLlmKeyRejected(db, INST, T1, stored?.keyCiphertext ?? '');
    expect((await getLlmSettings(db, INST))?.rejectedAt).toBeNull();
  });

  test('first llm save without a key throws', async () => {
    await seed();
    await expect(
      upsertLlmSettings(db, { installationId: INST, provider: 'deepseek', model: 'm' }, KEY),
    ).rejects.toThrow();
  });

  test('team report cutoff starts at creation and resets only when re-enabled', async () => {
    await seed();
    const created = await upsertTeamReport(db, teamInput(), T0);
    expect(created.cutoffAt).toEqual(T0);
    const edited = await upsertTeamReport(db, teamInput({ channel: '#other' }), T1);
    expect(edited.cutoffAt).toEqual(T0);
    expect(edited.channel).toBe('#other');
    await upsertTeamReport(db, teamInput({ enabled: false }), T1);
    expect((await getTeamReport(db, INST, 'Sales'))?.cutoffAt).toEqual(T0);
    const again = await upsertTeamReport(db, teamInput({ enabled: true }), T1);
    expect(again.cutoffAt).toEqual(T1);
  });

  test('production branches lists distinct branches of enabled reports only', async () => {
    await seed();
    await upsertTeamReport(db, teamInput({ teamName: 'A', productionBranch: 'main' }), T0);
    await upsertTeamReport(db, teamInput({ teamName: 'B', productionBranch: 'main' }), T0);
    await upsertTeamReport(db, teamInput({ teamName: 'C', productionBranch: 'release' }), T0);
    await upsertTeamReport(
      db,
      teamInput({ teamName: 'D', productionBranch: 'off', enabled: false }),
      T0,
    );
    expect((await listProductionBranches(db, INST)).sort()).toEqual(['main', 'release']);
  });

  test('a team report keeps weekly production defaults and stores frequency, environments and staging branch', async () => {
    await seed();
    await db.insert(teamReports).values({
      installationId: INST,
      teamName: 'core',
      enabled: true,
      channel: '#c',
      weekday: 'fri',
      time: '09:00',
      cutoffAt: T0,
    });
    expect(await getTeamReport(db, INST, 'core')).toMatchObject({
      frequency: 'weekly',
      environments: 'production',
      stagingBranch: null,
    });
    const saved = await upsertTeamReport(
      db,
      {
        ...teamInput({ teamName: 'core' }),
        frequency: 'daily',
        environments: 'both',
        stagingBranch: 'homolog',
      },
      T1,
    );
    expect(saved).toMatchObject({
      frequency: 'daily',
      environments: 'both',
      stagingBranch: 'homolog',
    });
    expect(await getTeamReport(db, INST, 'core')).toMatchObject({
      frequency: 'daily',
      environments: 'both',
      stagingBranch: 'homolog',
    });
  });

  test('recorded branches include the staging branch of reports that cover staging', async () => {
    await seed();
    await upsertTeamReport(
      db,
      teamInput({ teamName: 'A', environments: 'both', stagingBranch: 'homolog' }),
      T0,
    );
    await upsertTeamReport(
      db,
      teamInput({
        teamName: 'B',
        environments: 'staging',
        stagingBranch: 'qa',
        enabled: false,
      }),
      T0,
    );
    expect((await listProductionBranches(db, INST)).sort()).toEqual(['homolog', 'main']);
  });

  test('recorded branches always include the production branch, also for staging-only reports', async () => {
    await seed();
    await upsertTeamReport(
      db,
      teamInput({ environments: 'staging', productionBranch: 'main', stagingBranch: 'homolog' }),
      T0,
    );
    expect((await listProductionBranches(db, INST)).sort()).toEqual(['homolog', 'main']);
  });

  test('recorded branches include every production branch of a report', async () => {
    await seed();
    await upsertTeamReport(db, teamInput({ teamName: 'A', productionBranch: 'main, master' }), T0);
    await upsertTeamReport(
      db,
      teamInput({
        teamName: 'B',
        environments: 'staging',
        productionBranch: 'master, release',
        stagingBranch: 'homolog',
      }),
      T0,
    );
    expect((await listProductionBranches(db, INST)).sort()).toEqual([
      'homolog',
      'main',
      'master',
      'release',
    ]);
  });

  test('pullRequestsOnBranch finds rows up to upTo with no lower bound', async () => {
    await seed();
    const T2 = new Date('2026-11-15T10:00:00Z');
    await recordProductionPullRequests(db, INST, [
      { ...pr(1, T0), repository: 'api', recordedAt: T0 },
      { ...pr(2, T2), repository: 'api', recordedAt: T2 },
    ]);
    expect(
      await pullRequestsOnBranch(db, {
        installationId: INST,
        branches: ['main'],
        upTo: T1,
        numbers: [1, 2, 3],
      }),
    ).toEqual([{ repository: 'api', number: 1 }]);
    expect(
      await pullRequestsOnBranch(db, {
        installationId: INST,
        branches: ['main'],
        upTo: T2,
        numbers: [],
      }),
    ).toEqual([]);
  });

  test('pullRequestsOnBranch includes a row recorded exactly at upTo and only matches its installation and branch', async () => {
    await seed();
    await upsertInstallation(db, { id: 22, accountLogin: 'other', accountType: 'Organization' });
    await recordProductionPullRequests(db, INST, [
      { ...pr(1, T0, 'main', T1), repository: 'api' },
      { ...pr(1, T0, 'homolog', T0), repository: 'api' },
      { ...pr(2, T0, 'main', T0), repository: 'api' },
    ]);
    await recordProductionPullRequests(db, 22, [{ ...pr(1, T0, 'main', T0), repository: 'api' }]);
    expect(
      await pullRequestsOnBranch(db, {
        installationId: INST,
        branches: ['main'],
        upTo: T1,
        numbers: [1],
      }),
    ).toEqual([{ repository: 'api', number: 1 }]);
  });

  test('pullRequestsOnBranch finds a row on any of the branches', async () => {
    await seed();
    await recordProductionPullRequests(db, INST, [
      pr(1, T0, 'main', T0),
      pr(2, T0, 'master', T0),
      pr(3, T0, 'homolog', T0),
    ]);
    const rows = await pullRequestsOnBranch(db, {
      installationId: INST,
      branches: ['main', 'master'],
      upTo: T1,
      numbers: [1, 2, 3],
    });
    expect(rows.map((r) => r.number).sort()).toEqual([1, 2]);
  });

  test('recording the same pull request twice keeps the first reached_at', async () => {
    await seed();
    expect(await recordProductionPullRequests(db, INST, [pr(1, T0)])).toBe(1);
    expect(await recordProductionPullRequests(db, INST, [pr(1, T1), pr(2, T1)])).toBe(1);
    const rows = await listProductionPullRequests(db, {
      installationId: INST,
      branches: ['main'],
      after: new Date(0),
      upTo: new Date(Date.now() + 86_400_000),
    });
    expect(rows.map((r) => [r.number, r.reachedAt])).toEqual([
      [1, T0],
      [2, T1],
    ]);
    expect(Math.abs((rows[0]?.recordedAt.getTime() ?? 0) - Date.now())).toBeLessThan(60_000);
  });

  test('a pull request is not a revert unless recorded as one', async () => {
    await seed();
    await recordProductionPullRequests(db, INST, [pr(1, T0), { ...pr(2, T0), isRevert: true }]);
    const rows = await listProductionPullRequests(db, {
      installationId: INST,
      branches: ['main'],
      after: new Date(0),
      upTo: new Date(Date.now() + 86_400_000),
    });
    expect(rows.map((r) => [r.number, r.isRevert])).toEqual([
      [1, false],
      [2, true],
    ]);
  });

  test('listProductionPullRequests windows on recorded_at, excludes after, includes upTo, oldest reached first', async () => {
    await seed();
    const mid = new Date('2026-11-05T10:00:00Z');
    const old = new Date('2026-10-20T10:00:00Z');
    await recordProductionPullRequests(db, INST, [
      pr(1, mid, 'main', T0),
      pr(2, mid, 'main', T1),
      pr(3, old, 'main', T1),
      pr(4, mid, 'other', mid),
      pr(5, mid, 'main', new Date('2026-11-08T10:00:01Z')),
    ]);
    const rows = await listProductionPullRequests(db, {
      installationId: INST,
      branches: ['main'],
      after: T0,
      upTo: T1,
    });
    expect(rows.map((r) => [r.number, r.recordedAt])).toEqual([
      [3, T1],
      [2, T1],
    ]);
  });

  test('a pull request that reaches several branches is listed once, when it reaches the first one', async () => {
    await seed();
    const mid = new Date('2026-11-05T10:00:00Z');
    await recordProductionPullRequests(db, INST, [
      pr(1, mid, 'main', mid),
      pr(1, T1, 'master', T1),
      pr(2, T0, 'master', T0),
      pr(2, mid, 'main', mid),
      pr(3, T1, 'master', T1),
    ]);
    const rows = await listProductionPullRequests(db, {
      installationId: INST,
      branches: ['main', 'master'],
      after: T0,
      upTo: T1,
    });
    expect(rows.map((r) => [r.number, r.branch, r.recordedAt])).toEqual([
      [1, 'main', mid],
      [3, 'master', T1],
    ]);
  });

  test('listAuthorPullRequestsReached keeps only the given branches before the limit', async () => {
    await seed();
    await recordProductionPullRequests(db, INST, [
      pr(1, T0),
      ...Array.from({ length: AUTHOR_PULL_REQUESTS_REACHED_LIMIT }, (_, i) =>
        pr(100 + i, new Date(T0.getTime() + (i + 1) * 60_000), 'release'),
      ),
    ]);
    const rows = await listAuthorPullRequestsReached(db, {
      installationId: INST,
      authorLogin: 'dev',
      since: T0,
      branches: ['main'],
    });
    expect(rows.map((r) => [r.number, r.branch])).toEqual([[1, 'main']]);
  });

  test('saveProductionReport never overwrites an existing report', async () => {
    await seed();
    const base = {
      teamName: 'Sales',
      date: '2026-11-06',
      windowStart: T0,
      windowEnd: T1,
    };
    const first = await saveProductionReport(db, INST, {
      ...base,
      items: [{ kind: 'new', title: 'one', liveSince: '2026-11-05', links: [] }],
    });
    const second = await saveProductionReport(db, INST, { ...base, items: [] });
    expect(second.items).toEqual(first.items);
    expect(first.windowStart).toEqual(T0);
    expect((await getProductionReport(db, INST, 'Sales', '2026-11-06'))?.items).toEqual(
      first.items,
    );
    expect(await getProductionReport(db, INST, 'Sales', '2026-11-07')).toBeNull();
    expect(await listProductionReportsSince(db, INST, 'Sales', T0)).toHaveLength(1);
    expect(
      await listProductionReportsSince(db, INST, 'Sales', new Date('2099-01-01T00:00:00Z')),
    ).toHaveLength(0);
  });

  test('saveProductionReport writes skipped item rows only with the report it inserts', async () => {
    await seed();
    const report = { teamName: 'Sales', date: '2026-11-06', windowStart: T0, windowEnd: T1 };
    const skipped = (n: number) => ({
      subject: `https://github.com/acme/app/pull/${n}`,
      error: `report_item_skipped: bad_response app#${n}`,
    });
    await saveProductionReport(db, INST, { ...report, items: [] }, [skipped(1)]);
    await saveProductionReport(db, INST, { ...report, items: [] }, [skipped(2)]);
    expect((await listFailedTeamDeliveries(db, INST, 10)).map((f) => [f.kind, f.error])).toEqual([
      ['production_report_item', 'report_item_skipped: bad_response app#1'],
    ]);
  });

  test('deleteProductionDataBefore removes old rows only', async () => {
    await seed();
    await recordProductionPullRequests(db, INST, [pr(1, T0), pr(2, T1)]);
    await saveProductionReport(db, INST, {
      teamName: 'Sales',
      date: '2026-11-06',
      windowStart: T0,
      windowEnd: T1,
      items: [],
    });
    const cutoff = new Date('2026-11-05T00:00:00Z');
    expect(await deleteProductionDataBefore(db, cutoff)).toEqual({ pullRequests: 1, reports: 0 });
    expect(await deleteProductionDataBefore(db, new Date(Date.now() + 86_400_000))).toEqual({
      pullRequests: 1,
      reports: 1,
    });
  });
});
