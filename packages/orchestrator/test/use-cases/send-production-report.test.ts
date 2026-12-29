import { describe, expect, spyOn, test } from 'bun:test';
import {
  ChatDeliveryError,
  parseConfig,
  type StandcastConfig,
  type TextModel,
  TextModelError,
} from '@standcast/core';
import {
  getDelivery,
  getLlmApiKey,
  getProductionReport,
  getTeamReport,
  listFailedTeamDeliveries,
  markDeliverySent,
  markLlmKeyRejected,
  RECORD_STATEMENT_TIMEOUT_MS,
  recordProductionPullRequests,
  saveProductionReport,
  upsertLlmSettings,
  upsertTeamReport,
} from '@standcast/db';
import type { PullRequestText } from '@standcast/github';
import { db, useCleanDb } from '../../../db/test/setup';
import {
  DESCRIBE_ATTEMPTS,
  DESCRIBE_CONCURRENCY,
  enqueueProductionReportsIfDue,
  nullTracker,
  ReportItemFailed,
  runTick,
  SEND_PRODUCTION_REPORT_JOB,
  sendProductionReport,
  WINDOW_SETTLE_MS,
  type WorkerDeps,
} from '../../src';
import { config, type FakeOptions, fakeChat, fakeDeps, INST, linkSpace, seedOrg } from './fakes';

useCleanDb();

const DATE = '2026-11-27';
const NOW = new Date('2026-11-27T12:05:00.000Z');
const WINDOW_END = new Date('2026-11-27T03:00:00.000Z');
const CUTOFF = new Date('2026-11-20T12:00:00.000Z');
const INSIDE = '2026-11-23T12:00:00.000Z';
const job = { installationId: INST, teamName: 'Alpha', date: DATE };
const reportKey = { ...job, kind: 'production_report' as const };

const pr = (number: number, title: string, over: Partial<PullRequestText> = {}) => ({
  number,
  url: `https://github.com/acme/api/pull/${number}`,
  title,
  body: '',
  labels: [],
  headRef: `branch-${number}`,
  baseRef: 'main',
  fromFork: false,
  ...over,
});

type Pull = {
  text: PullRequestText;
  author?: string;
  repository?: string;
  branch?: string;
  reachedAt?: string;
  recordedAt?: string;
};

const record = (pulls: Pull[]) =>
  recordProductionPullRequests(
    db,
    INST,
    pulls.map((p) => ({
      repository: p.repository ?? 'api',
      number: p.text.number,
      url: p.text.url,
      authorLogin: p.author ?? 'alice',
      branch: p.branch ?? 'main',
      isRevert: p.text.title.startsWith('Revert "'),
      reachedAt: new Date(p.reachedAt ?? INSIDE),
      recordedAt: new Date(p.recordedAt ?? p.reachedAt ?? INSIDE),
    })),
  );

const enableReport = (
  over: {
    enabled?: boolean;
    teamName?: string;
    channel?: string;
    frequency?: 'daily' | 'weekly';
    environments?: 'production' | 'staging' | 'both';
    productionBranch?: string;
    stagingBranch?: string | null;
    time?: string;
    cutoff?: Date;
  } = {},
) =>
  upsertTeamReport(
    db,
    {
      installationId: INST,
      teamName: over.teamName ?? 'Alpha',
      enabled: over.enabled ?? true,
      channel: over.channel ?? '#reports',
      weekday: 'fri',
      time: over.time ?? '09:00',
      productionBranch: over.productionBranch ?? 'main',
      frequency: over.frequency ?? 'weekly',
      environments: over.environments ?? 'production',
      stagingBranch: over.stagingBranch ?? null,
    },
    over.cutoff ?? CUTOFF,
  );

const isMerge = (user: string) => user.startsWith('<changes>');
const NO_LINES = '{"lines":[]}';

function rewriter(
  answer: (user: string) => string | Promise<string> = () => '{"kind":"new","title":"Rewritten"}',
) {
  const calls: string[] = [];
  const textModel: TextModel = {
    completeJson: async ({ user }) => {
      if (isMerge(user)) return NO_LINES;
      calls.push(user);
      return answer(user);
    },
  };
  return { calls, textModel };
}

const longPulls = Array.from({ length: 30 }, (_, i) => ({
  text: pr(i + 1, `feat: ${(i < 15 ? 'a' : 'b').repeat(100)} ${i}`),
}));

const titleOf = (user: string) => /^Pull request: (.*)$/m.exec(user)?.[1] ?? '';

const titleModel: TextModel = {
  completeJson: async ({ user }) => {
    if (isMerge(user)) return NO_LINES;
    const title = titleOf(user);
    return JSON.stringify({
      kind: /^fix/i.test(title) ? 'fixed' : 'new',
      title: title.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, ''),
      summary: 'A short summary.',
    });
  },
};

async function setup(
  pulls: Pull[],
  opts: FakeOptions & { cfg?: StandcastConfig; report?: Parameters<typeof enableReport>[0] } = {},
) {
  await seedOrg(opts.cfg ?? config());
  await enableReport(opts.report);
  await record(pulls);
  const texts = new Map(pulls.map((p) => [p.text.number, p.text]));
  const fake = fakeDeps({
    production: { getPullRequestText: async (_o, _owner, _repo, n) => texts.get(n) ?? null },
    ...opts,
    textModel: opts.textModel === undefined ? titleModel : opts.textModel,
  });
  const chat = fakeChat();
  fake.deps.chatFor = async () => chat.chat;
  fake.setNow(NOW);
  return { ...fake, ...chat };
}

const storedItems = async () => (await getProductionReport(db, INST, 'Alpha', DATE))?.items ?? [];

describe('enqueueProductionReportsIfDue', () => {
  test('tick enqueues once when weekday and time are due in the team time zone', async () => {
    const { deps, queue, setNow } = await setup([]);
    const reportJobs = () => queue.enqueued.filter((j) => j.name === SEND_PRODUCTION_REPORT_JOB);
    setNow(new Date('2026-11-27T09:05:00.000Z'));
    await runTick(deps);
    expect(reportJobs()).toEqual([]);
    setNow(new Date('2026-11-26T12:05:00.000Z'));
    await runTick(deps);
    expect(reportJobs()).toEqual([]);
    setNow(NOW);
    await runTick(deps);
    await runTick(deps);
    expect(reportJobs()).toEqual([{ name: SEND_PRODUCTION_REPORT_JOB, data: job }]);
  });

  test('a daily report is due every workday at its time and never on other days', async () => {
    await seedOrg(config());
    await enableReport({ frequency: 'daily' });
    const due = async (iso: string) => {
      const { deps, queue } = fakeDeps();
      await enqueueProductionReportsIfDue(deps, { id: INST, config: config() }, new Date(iso));
      return queue.enqueued.filter((j) => j.name === SEND_PRODUCTION_REPORT_JOB);
    };
    expect(await due('2026-11-25T12:05:00.000Z')).toEqual([
      { name: SEND_PRODUCTION_REPORT_JOB, data: { ...job, date: '2026-11-25' } },
    ]);
    expect(await due('2026-11-28T12:05:00.000Z')).toEqual([]);
    expect(await due('2026-11-25T11:55:00.000Z')).toEqual([]);
    expect(await due('2026-11-25T11:59:59.999Z')).toEqual([]);
    expect(await due('2026-11-25T12:00:00.000Z')).toEqual([
      { name: SEND_PRODUCTION_REPORT_JOB, data: { ...job, date: '2026-11-25' } },
    ]);
  });

  test('a weekly report is still due only on its weekday', async () => {
    await seedOrg(config());
    await enableReport({ frequency: 'weekly' });
    const due = async (iso: string) => {
      const { deps, queue } = fakeDeps();
      await enqueueProductionReportsIfDue(deps, { id: INST, config: config() }, new Date(iso));
      return queue.enqueued.filter((j) => j.name === SEND_PRODUCTION_REPORT_JOB).length;
    };
    expect(await due('2026-11-27T12:05:00.000Z')).toBe(1);
    expect(await due('2026-11-25T12:05:00.000Z')).toBe(0);
  });

  test.each(['09:00', '23:58'])(
    'a report set to %s that keeps failing is tried at its time, 5 minutes and 90 minutes after it',
    async (time) => {
      const { deps, queue } = await setup([{ text: pr(1, 'feat: export') }], { report: { time } });
      deps.githubProduction.getPullRequestText = async () => {
        throw new Error('github down');
      };
      await queue.work<typeof job>(
        SEND_PRODUCTION_REPORT_JOB,
        (data) => sendProductionReport(deps, data),
        { policies: ['keyed'] },
      );
      const reportTime = new Date(`${DATE}T${time}:00.000-03:00`).getTime();
      const attemptsAfter = async (minutes: number) => {
        const now = new Date(reportTime + minutes * 60_000);
        await enqueueProductionReportsIfDue(deps, { id: INST, config: config() }, now);
        await queue.drain();
        return (await getDelivery(db, reportKey))?.attempts;
      };
      expect(await attemptsAfter(0)).toBe(1);
      expect(await attemptsAfter(4.9)).toBe(1);
      expect(await attemptsAfter(5)).toBe(2);
      expect(await attemptsAfter(89.9)).toBe(2);
      expect(await attemptsAfter(90)).toBe(3);
      expect(await attemptsAfter(105)).toBe(3);
    },
  );

  test('a report set to midnight waits until the day before has settled', async () => {
    await seedOrg(config());
    await enableReport({ frequency: 'daily', time: '00:00' });
    const due = async (iso: string) => {
      const { deps, queue } = fakeDeps();
      await enqueueProductionReportsIfDue(deps, { id: INST, config: config() }, new Date(iso));
      return queue.enqueued.filter((j) => j.name === SEND_PRODUCTION_REPORT_JOB).length;
    };
    expect(await due('2026-11-25T03:00:59.999Z')).toBe(0);
    expect(await due('2026-11-25T03:01:00.000Z')).toBe(1);
  });

  test('tick skips a disabled report, a report whose team left standcast.yml, and a sent delivery', async () => {
    await seedOrg(config());
    await enableReport({ enabled: false });
    await enableReport({ teamName: 'Gone' });
    const disabled = fakeDeps();
    await enqueueProductionReportsIfDue(disabled.deps, { id: INST, config: config() }, NOW);
    expect(disabled.queue.enqueued).toEqual([]);

    await enableReport();
    await markDeliverySent(db, reportKey);
    const sent = fakeDeps();
    await enqueueProductionReportsIfDue(sent.deps, { id: INST, config: config() }, NOW);
    expect(sent.queue.enqueued).toEqual([]);
  });

  async function failedForLackOfKey() {
    const { deps, queue } = await setup([{ text: pr(1, 'feat: export') }], { textModel: null });
    await sendProductionReport(deps, job);
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_unavailable');
    const saveKey = (apiKey: string) =>
      upsertLlmSettings(
        db,
        { installationId: INST, provider: 'deepseek', model: 'deepseek-chat', apiKey },
        deps.encryptionKey,
      );
    const tick = async () => {
      await enqueueProductionReportsIfDue(deps, { id: INST, config: config() }, NOW);
      return queue.enqueued.filter((j) => j.name === SEND_PRODUCTION_REPORT_JOB);
    };
    return { deps, saveKey, tick };
  }

  test('a report that failed for lack of a key is not enqueued again while there is no usable key', async () => {
    const { deps, saveKey, tick } = await failedForLackOfKey();
    expect(await tick()).toEqual([]);
    await saveKey('sk-rejected-0001');
    const stored = await getLlmApiKey(db, INST, deps.encryptionKey);
    await markLlmKeyRejected(db, INST, NOW, stored?.keyCiphertext ?? '');
    expect(await tick()).toEqual([]);
  });

  test('a report that failed for lack of a key is enqueued once a key is saved', async () => {
    const { saveKey, tick } = await failedForLackOfKey();
    await saveKey('sk-valid-0001');
    expect(await tick()).toEqual([{ name: SEND_PRODUCTION_REPORT_JOB, data: job }]);
  });
});

describe('report window', () => {
  const at = (number: number, recordedAt: string): Pull => ({
    text: pr(number, `feat: change ${number}`),
    reachedAt: recordedAt,
  });

  async function send(
    pulls: Pull[],
    report: Parameters<typeof enableReport>[0],
    ...dates: string[]
  ) {
    const { deps, posted, setNow } = await setup(pulls, { report });
    for (const date of dates) {
      setNow(new Date(`${date}T12:05:00.000Z`));
      await sendProductionReport(deps, { ...job, date });
    }
    const items = async (date: string) =>
      (await getProductionReport(db, INST, 'Alpha', date))?.items.map((i) => i.links[0]?.label);
    return { items, titles: posted.map((p) => p.msg.fallbackText.split('\n')[0]) };
  }

  test('a daily report covers only the previous day, even after days without a report', async () => {
    const { items, titles } = await send(
      [
        at(1, '2026-11-23T12:00:00.000Z'),
        at(2, '2026-11-24T02:59:59.000Z'),
        at(3, '2026-11-24T03:00:01.000Z'),
        at(4, '2026-11-25T02:59:59.000Z'),
        at(5, '2026-11-25T03:00:01.000Z'),
      ],
      { frequency: 'daily' },
      '2026-11-25',
    );
    expect(await items('2026-11-25')).toEqual(['api#3', 'api#4']);
    expect(titles).toEqual(['Live in production · Alpha · 2026-11-24']);
  });

  test('a daily report on Monday covers Friday to Sunday', async () => {
    const { items, titles } = await send(
      [
        at(1, '2026-11-26T12:00:00.000Z'),
        at(2, '2026-11-27T12:00:00.000Z'),
        at(3, '2026-11-29T12:00:00.000Z'),
        at(4, '2026-11-30T11:00:00.000Z'),
      ],
      { frequency: 'daily' },
      '2026-11-30',
    );
    expect(await items('2026-11-30')).toEqual(['api#2', 'api#3']);
    expect(titles).toEqual(['Live in production · Alpha · 2026-11-27 to 2026-11-29']);
  });

  test('two daily reports in a row cover each change once', async () => {
    const { items } = await send(
      [at(1, '2026-11-24T12:00:00.000Z'), at(2, '2026-11-25T12:04:00.000Z')],
      { frequency: 'daily' },
      '2026-11-25',
      '2026-11-26',
    );
    expect(await items('2026-11-25')).toEqual(['api#1']);
    expect(await items('2026-11-26')).toEqual(['api#2']);
  });

  test('a revert on the morning of the report keeps the change out of it, and is listed once if the change was already reported', async () => {
    const morning = '2026-11-26T11:00:00.000Z';
    const revert = (number: number, body: string): Pull => ({
      text: pr(number, 'Revert "feat: change"', { body }),
      reachedAt: morning,
    });
    const { items } = await send(
      [
        at(1, '2026-11-24T12:00:00.000Z'),
        at(2, '2026-11-25T12:00:00.000Z'),
        at(3, '2026-11-25T12:00:00.000Z'),
        revert(4, 'Reverts acme/api#1'),
        revert(5, 'Reverts acme/api#2'),
        revert(6, 'no reverts line'),
      ],
      { frequency: 'daily' },
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
    );
    expect(await items('2026-11-25')).toEqual(['api#1']);
    expect(await items('2026-11-26')).toEqual(['api#3']);
    expect(await items('2026-11-27')).toEqual(['api#6', 'api#4']);
  });

  test('a weekly report covers the seven days before it', async () => {
    const { items, titles } = await send(
      [
        at(1, '2026-11-20T02:59:59.000Z'),
        at(2, '2026-11-20T03:00:01.000Z'),
        at(3, '2026-11-27T02:59:59.000Z'),
        at(4, '2026-11-27T03:00:01.000Z'),
      ],
      { frequency: 'weekly', cutoff: new Date('2026-11-01T12:00:00.000Z') },
      DATE,
    );
    expect(await items(DATE)).toEqual(['api#2', 'api#3']);
    expect(titles).toEqual(['Live in production · Alpha · 2026-11-20 to 2026-11-26']);
  });

  test('a report turned on today posts nothing and never reaches back before it was turned on', async () => {
    const cutoff = new Date('2026-11-25T11:00:00.000Z');
    const pulls = [
      at(1, '2026-11-24T12:00:00.000Z'),
      at(2, '2026-11-25T10:00:00.000Z'),
      at(3, '2026-11-25T11:30:00.000Z'),
    ];
    const first = await send(pulls, { frequency: 'daily', cutoff }, '2026-11-25');
    expect(first.titles).toEqual([]);
    expect((await getDelivery(db, { ...reportKey, date: '2026-11-25' }))?.status).toBe('sent');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(cutoff);
    const next = await send(pulls, { frequency: 'daily' }, '2026-11-26');
    expect(await next.items('2026-11-26')).toEqual(['api#3']);
    expect(next.titles).toEqual(['Live in production · Alpha · 2026-11-25']);
  });
});

describe('sendProductionReport', () => {
  test('only pull requests of team members on the team branch inside the window are reported', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: member on main') },
      { text: pr(2, 'feat: outsider'), author: 'carol' },
      { text: pr(3, 'feat: other branch'), branch: 'release' },
      { text: pr(4, 'feat: before the window'), reachedAt: '2026-11-19T12:00:00.000Z' },
      { text: pr(5, 'feat: on the report day'), reachedAt: '2026-11-27T03:00:01.000Z' },
      { text: pr(6, 'feat: member in another case'), author: 'Bob' },
      { text: pr(7, 'feat: gone from GitHub') },
    ]);
    const found = deps.githubProduction.getPullRequestText;
    deps.githubProduction.getPullRequestText = async (o, owner, repo, n) =>
      n === 7 ? null : found(o, owner, repo, n);
    await sendProductionReport(deps, job);
    const items = await storedItems();
    expect(items.map((i) => i.links.map((l) => l.label))).toEqual([['api#1'], ['api#6']]);
  });

  test('internal titles and bots are left out before the model is called', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'feat: export') },
        { text: pr(2, 'chore: bump deps') },
        { text: pr(3, 'Update dependency x'), author: 'renovate[bot]' },
      ],
      { cfg: config('[alice, bob, "renovate[bot]"]'), textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(1);
    expect((await storedItems()).map((i) => i.title)).toEqual(['Rewritten']);
  });

  test('pull requests that share a card become one item with both links', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'feat/eng-12-export' }) },
      { text: pr(2, 'feat: export filters', { body: 'Closes ENG-12' }) },
      { text: pr(3, 'feat: unrelated') },
    ]);
    const lookups: string[] = [];
    deps.trackerFor = async () => ({
      ...nullTracker,
      cardText: async (identifier) => {
        lookups.push(identifier);
        return identifier === 'ENG-12'
          ? {
              identifier: 'ENG-12',
              url: 'https://linear.app/acme/issue/ENG-12/export',
              title: 'Export',
              description: '',
              labels: [],
            }
          : null;
      },
    });
    await sendProductionReport(deps, job);
    const items = await storedItems();
    expect(items.map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2', 'ENG-12'],
      ['api#3'],
    ]);
    expect(lookups.filter((id) => id === 'ENG-12')).toHaveLength(1);
  });

  test('a pull request whose head branch is the base of another pull request in the window is left out as a promotion', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'feat: export', { headRef: 'feature/export', baseRef: 'dev' }) },
        { text: pr(2, 'Release dev', { headRef: 'dev', baseRef: 'main' }) },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(1);
    const items = await storedItems();
    expect(items).toHaveLength(1);
    expect(items[0]?.links.map((l) => l.label)).toEqual(['api#1']);
  });

  test('a promotion is found through a pull request that is itself dropped as internal', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'chore: bump', { headRef: 'bump', baseRef: 'dev' }) },
        { text: pr(2, 'Release dev', { headRef: 'dev', baseRef: 'main' }) },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(0);
    expect(await storedItems()).toEqual([]);
  });

  test('a pull request merged straight into the production branch is not a promotion', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'feature/export', baseRef: 'main' }) },
      { text: pr(2, 'feat: pix', { headRef: 'feature/pix', baseRef: 'main' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test("a pull request from a fork's main into main is reported", async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'main', baseRef: 'main', fromFork: true }) },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([['api#1']]);
  });

  test('a head branch that is a base only in another repository is not a promotion', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'dev', baseRef: 'main' }) },
      { text: pr(2, 'feat: pix', { headRef: 'feature/pix', baseRef: 'dev' }), repository: 'web' },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('pull requests with the same ticket key in branch or title become one item even when the tracker has no card', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'fix: login', { headRef: 'fix/eng-7-login' }) },
        { text: pr(2, 'ENG-7 retry login', { headRef: 'feature/retry' }) },
        { text: pr(3, 'feat: unrelated') },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(2);
    const both = model.calls.find((c) => c.includes('login') && c.includes('retry login'));
    expect(both).toBeDefined();
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2'],
      ['api#3'],
    ]);
  });

  test('pull requests with the same title become one item', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'Feat/onboarding', { headRef: 'feature/a' }) },
        { text: pr(2, 'feat/Onboarding', { headRef: 'feature/b' }) },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(1);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2'],
    ]);
  });

  test('patch branches in two repositories do not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'alice-patch-1' }) },
      {
        text: pr(2, 'feat: import', {
          headRef: 'bob-patch-1',
          url: 'https://github.com/acme/web/pull/2',
        }),
        repository: 'web',
      },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('an encoding name in two titles does not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'Export CSV in UTF-8', { headRef: 'feature/export' }) },
      { text: pr(2, 'Import UTF-8 files', { headRef: 'feature/import' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('dated hotfix branches do not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'fix: receipt total', { headRef: 'hotfix-2026-12-10' }) },
      { text: pr(2, 'fix: login retry', { headRef: 'hotfix-2026-12-14' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('dated branches with a prefix that is not a ticket word do not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'fix: receipt total', { headRef: 'deploy-2026-12-10' }) },
      { text: pr(2, 'fix: login retry', { headRef: 'deploy-2026-12-14' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('a ticket key before a suffix that starts with a digit groups without a card', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: two-factor sign-in', { headRef: 'feature/eng-7-2fa' }) },
      { text: pr(2, 'feat: login screen', { headRef: 'feature/eng-7-login' }) },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2'],
    ]);
  });

  test('monthly branches do not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'fix: receipt total', { headRef: 'deploy-2026-11' }) },
      { text: pr(2, 'fix: login retry', { headRef: 'deploy-2026-12' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('a four-digit ticket key that is not a year groups before a month-like suffix', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { headRef: 'eng-1234-12-x' }) },
      { text: pr(2, 'feat: import', { headRef: 'eng-1234-12-y' }) },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2'],
    ]);
  });

  test('a ticket numbered like a year groups before a suffix that starts with a digit', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: two factor', { headRef: 'feature/eng-2026-2fa' }) },
      { text: pr(2, 'feat: login screen', { headRef: 'feature/eng-2026-login' }) },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'api#2'],
    ]);
  });

  test('a ticket key at the end of a branch groups across repositories', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: login page', { headRef: 'feature/login-eng-7' }) },
      {
        text: pr(2, 'feat: login screen', {
          headRef: 'feature/eng-7-login',
          url: 'https://github.com/acme/web/pull/2',
        }),
        repository: 'web',
      },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'web#2'],
    ]);
  });

  test('pull requests titled only with a prefix do not group', async () => {
    const model = rewriter();
    const { deps } = await setup(
      [
        { text: pr(1, 'feat:', { headRef: 'feature/a' }) },
        { text: pr(2, 'feat:', { headRef: 'feature/b' }) },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(2);
    expect(await storedItems()).toHaveLength(2);
  });

  test('a ticket key only in the body does not group', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export', { body: 'Relates to ENG-9' }) },
      { text: pr(2, 'feat: pix', { body: 'Relates to ENG-9' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
  });

  test('a feature and its revert in the same window both disappear', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export') },
      { text: pr(2, 'Revert "feat: export"', { body: 'Reverts acme/api#1' }) },
      { text: pr(3, 'feat: import') },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['import']);
  });

  test('a revert by someone outside the team cancels a team feature in the same window', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export') },
      { text: pr(2, 'Revert "feat: export"', { body: 'Reverts acme/api#1' }), author: 'oncall' },
      { text: pr(3, 'feat: import') },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['import']);
  });

  test('a revert by someone outside the team of an earlier reported item becomes Removed', async () => {
    const { deps } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#9' }), author: 'oncall' },
    ]);
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          title: 'Export to CSV',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [{ label: 'api#9', url: 'https://github.com/acme/api/pull/9' }],
        },
      ],
    });
    await sendProductionReport(deps, job);
    expect(await storedItems()).toEqual([
      {
        kind: 'removed',
        environment: 'production',
        title: 'Export to CSV',
        liveSince: INSIDE,
        links: [{ label: 'api#10', url: 'https://github.com/acme/api/pull/10' }],
      },
    ]);
  });

  test('pull requests from outside the team are left out unless they revert a team item', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export') },
      { text: pr(2, 'feat: outsider'), author: 'carol' },
      { text: pr(3, 'Revert "feat: outsider"', { body: 'Reverts acme/api#2' }), author: 'carol' },
      { text: pr(4, 'Revert "feat: hand edited"', { body: 'no reverts line' }), author: 'carol' },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['export']);
  });

  test('a revert of an item reported in an earlier report becomes Removed with its own title, not the line it shared', async () => {
    const { deps } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#9' }) },
      { text: pr(11, 'feat: import'), reachedAt: '2026-11-24T12:00:00.000Z' },
    ]);
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          title: 'Export to CSV',
          line: 'Reports: export to CSV, filters',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [{ label: 'api#9', url: 'https://github.com/acme/api/pull/9' }],
        },
      ],
    });
    await sendProductionReport(deps, job);
    expect(await storedItems()).toEqual([
      {
        kind: 'new',
        environment: 'production',
        title: 'import',
        summary: 'A short summary.',
        liveSince: '2026-11-24T12:00:00.000Z',
        links: [{ label: 'api#11', url: 'https://github.com/acme/api/pull/11' }],
      },
      {
        kind: 'removed',
        environment: 'production',
        title: 'Export to CSV',
        liveSince: INSIDE,
        links: [{ label: 'api#10', url: 'https://github.com/acme/api/pull/10' }],
      },
    ]);
  });

  test('reverts of two pull requests of one reported item list it once under Removed', async () => {
    const { deps } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#8' }) },
      { text: pr(11, 'Revert "feat: export screen"', { body: 'Reverts acme/api#9' }) },
    ]);
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          title: 'Export to CSV',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [
            { label: 'api#8', url: 'https://github.com/acme/api/pull/8' },
            { label: 'api#9', url: 'https://github.com/acme/api/pull/9' },
          ],
        },
      ],
    });
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.kind, i.title])).toEqual([
      ['removed', 'Export to CSV'],
    ]);
  });

  test('reverts of two reported items with the same title list both under Removed', async () => {
    const { deps } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#8' }) },
      { text: pr(11, 'Revert "feat: export again"', { body: 'Reverts acme/api#9' }) },
    ]);
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [8, 9].map((number) => ({
        kind: 'new',
        title: 'Export to CSV',
        liveSince: '2026-11-18T12:00:00.000Z',
        links: [{ label: `api#${number}`, url: `https://github.com/acme/api/pull/${number}` }],
      })),
    });
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.kind, i.title, i.links[0]?.label])).toEqual([
      ['removed', 'Export to CSV', 'api#10'],
      ['removed', 'Export to CSV', 'api#11'],
    ]);
  });

  test('a window with only a revert of an earlier reported item needs no model', async () => {
    const { deps, posted } = await setup(
      [{ text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#9' }) }],
      { textModel: null },
    );
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          title: 'Export to CSV',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [{ label: 'api#9', url: 'https://github.com/acme/api/pull/9' }],
        },
      ],
    });
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.kind)).toEqual(['removed']);
    expect(posted).toHaveLength(1);
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
  });

  test('a revert of a revert in the same window removes nothing and both reverts drop', async () => {
    const { deps } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#9' }) },
      { text: pr(11, 'Revert "Revert "feat: export""', { body: 'Reverts acme/api#10' }) },
      { text: pr(12, 'feat: import') },
    ]);
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          title: 'Export to CSV',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [{ label: 'api#9', url: 'https://github.com/acme/api/pull/9' }],
        },
      ],
    });
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.kind, i.title])).toEqual([['new', 'import']]);
  });

  test('a feature reverted and put back before the report is listed', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export') },
      { text: pr(2, 'Revert "feat: export"', { body: 'Reverts acme/api#1' }) },
      { text: pr(3, 'Revert "Revert "feat: export""', { body: 'Reverts acme/api#2' }) },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['export']);
  });

  test('a feature reverted, put back and reverted again is left out', async () => {
    const { deps } = await setup([
      { text: pr(1, 'feat: export') },
      { text: pr(2, 'Revert "feat: export"', { body: 'Reverts acme/api#1' }) },
      { text: pr(3, 'Revert "Revert "feat: export""', { body: 'Reverts acme/api#2' }) },
      { text: pr(4, 'Revert "feat: export" again', { body: 'Reverts acme/api#3' }) },
      { text: pr(5, 'feat: import') },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['import']);
  });

  test('reverts that name each other or themselves do not stop the report', async () => {
    const { deps } = await setup([
      { text: pr(1, 'Revert "a"', { body: 'Reverts acme/api#2' }) },
      { text: pr(2, 'Revert "b"', { body: 'Reverts acme/api#1' }) },
      { text: pr(3, 'Revert "c"', { body: 'Reverts acme/api#3' }) },
      { text: pr(4, 'feat: import') },
    ]);
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['import']);
  });

  test('a pull request recorded after the window end with an old reached_at goes in the next report', async () => {
    const { deps, setNow } = await setup([{ text: pr(1, 'feat: export') }]);
    await sendProductionReport(deps, job);
    await record([{ text: pr(2, 'feat: import'), recordedAt: NOW.toISOString() }]);
    deps.githubProduction.getPullRequestText = async (_o, _owner, _repo, n) =>
      pr(n, n === 1 ? 'feat: export' : 'feat: import');
    const next = { ...job, date: '2026-12-04' };
    setNow(new Date('2026-12-04T12:05:00.000Z'));
    await sendProductionReport(deps, next);
    const nextItems = (await getProductionReport(db, INST, 'Alpha', next.date))?.items ?? [];
    expect(nextItems.map((i) => [i.title, i.liveSince])).toEqual([['import', INSIDE]]);
    expect((await storedItems()).map((i) => i.title)).toEqual(['export']);
  });

  test('a revert of something never reported is dropped', async () => {
    const { deps, posted } = await setup([
      { text: pr(10, 'Revert "feat: export"', { body: 'Reverts acme/api#99' }) },
    ]);
    await sendProductionReport(deps, job);
    expect(await storedItems()).toEqual([]);
    expect(posted).toEqual([]);
  });

  test('every chunk is posted in order and no reply job is enqueued', async () => {
    const { deps, queue, posted } = await setup(longPulls);
    await sendProductionReport(deps, job);
    await sendProductionReport(deps, job);
    expect(posted).toHaveLength(2);
    expect(posted[0]?.channel).toBe('#reports');
    expect(posted[0]?.msg.fallbackText).toContain('Live in production · Alpha');
    expect(posted[0]?.msg.fallbackText).toContain('a'.repeat(100));
    expect(posted[1]?.msg.fallbackText).toContain('b'.repeat(100));
    expect(queue.enqueued.filter((j) => j.name === 'post-report-item')).toEqual([]);
    expect((await getDelivery(db, reportKey))?.ref).toEqual({ channel: 'C1', id: '2.0' });
  });

  test('cutoff moves to the window end once every chunk is posted', async () => {
    const { deps, posted, hooks, failWith, setNow } = await setup(longPulls);
    hooks.afterSend = async () => {
      failWith(new ChatDeliveryError('ratelimited', 'slow down'));
    };
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ChatDeliveryError);
    expect(posted).toHaveLength(1);
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(CUTOFF);

    hooks.afterSend = undefined;
    failWith(null);
    setNow(new Date(NOW.getTime() + 60_000));
    await sendProductionReport(deps, job);
    expect(posted).toHaveLength(2);
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(WINDOW_END);
  });

  test('empty window posts nothing, completes the delivery and moves the cutoff', async () => {
    const { deps, posted } = await setup([]);
    await sendProductionReport(deps, job);
    expect(posted).toEqual([]);
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(WINDOW_END);
  });

  test('a retry reuses the stored report and does not repost a chunk already sent', async () => {
    let title = 'First';
    const model = rewriter(
      (user) => `{"kind":"new","title":"${title} ${titleOf(user)} ${'x'.repeat(90)}"}`,
    );
    const pulls = Array.from({ length: 30 }, (_, i) => ({ text: pr(i + 1, `feat: item ${i}`) }));
    const { deps, posted, hooks, failWith } = await setup(pulls, { textModel: model.textModel });
    hooks.afterSend = async () => {
      failWith(new ChatDeliveryError('ratelimited', 'slow down'));
    };
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ChatDeliveryError);
    const calls = model.calls.length;
    expect(calls).toBe(30);

    title = 'Second';
    hooks.afterSend = undefined;
    failWith(null);
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(calls);
    expect(posted).toHaveLength(2);
    expect(posted[1]?.msg.fallbackText).toContain('First');
    expect(posted[1]?.msg.fallbackText).not.toContain('Second');
  });

  test('without a model the delivery fails with report_llm_unavailable, nothing is posted, nothing is stored and the cutoff stays', async () => {
    const { deps, posted } = await setup([{ text: pr(1, 'feat: export') }], { textModel: null });
    await sendProductionReport(deps, job);
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    const row = await getDelivery(db, reportKey);
    expect(row?.status).toBe('failed');
    expect(row?.error).toBe('report_llm_unavailable');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(CUTOFF);
  });

  test('a rejected key during the build fails the delivery with report_llm_unavailable and no further item is sent to the model', async () => {
    const model = rewriter(() => {
      throw new TextModelError('rejected_key', 'bad key');
    });
    const pulls = Array.from({ length: 6 }, (_, i) => ({ text: pr(i + 1, `feat: item ${i}`) }));
    const { deps, posted } = await setup(pulls, { textModel: model.textModel });
    await sendProductionReport(deps, job);
    expect(model.calls.length).toBeLessThanOrEqual(DESCRIBE_CONCURRENCY);
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_unavailable');
  });

  test('an item that keeps failing fails the delivery with the error and saves nothing, so a retry rebuilds it', async () => {
    let broken = true;
    const model = rewriter((user) => {
      if (broken) throw new TextModelError('timeout', 'slow');
      return JSON.stringify({ kind: 'new', title: titleOf(user) });
    });
    const sources = DESCRIBE_CONCURRENCY * 2;
    const pulls = Array.from({ length: sources }, (_, i) => ({
      text: pr(i + 1, `feat: item ${i}`),
    }));
    const { deps, posted } = await setup(pulls, { textModel: model.textModel });
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ReportItemFailed);
    expect(model.calls.length).toBeLessThanOrEqual(DESCRIBE_CONCURRENCY * DESCRIBE_ATTEMPTS);
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getDelivery(db, reportKey))?.status).toBe('failed');
    broken = false;
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(sources);
    expect(posted).toHaveLength(1);
  });

  test('once one item fails, the other lanes send no new item to the model', async () => {
    const model = rewriter((user) => {
      if (titleOf(user) === 'feat: item 0') throw new TextModelError('timeout', 'slow');
      return JSON.stringify({ kind: 'new', title: titleOf(user) });
    });
    const sources = DESCRIBE_CONCURRENCY * DESCRIBE_ATTEMPTS * 3;
    const pulls = Array.from({ length: sources }, (_, i) => ({
      text: pr(i + 1, `feat: item ${i}`),
    }));
    const { deps } = await setup(pulls, { textModel: model.textModel });
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ReportItemFailed);
    expect(model.calls.length).toBeLessThan(sources);
  });

  test('a model that keeps failing names the error code and the pull request in the delivery', async () => {
    let answer = (): string => {
      throw new TextModelError('timeout', 'slow');
    };
    const model = rewriter(() => answer());
    const { deps, posted } = await setup([{ text: pr(12, 'feat: export') }], {
      textModel: model.textModel,
    });
    const timedOut = await sendProductionReport(deps, job).catch((e: unknown) => e);
    expect(timedOut).toBeInstanceOf(ReportItemFailed);
    expect(timedOut).toMatchObject({ code: 'timeout', pullRequest: 'api#12' });
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_failed: timeout api#12');

    answer = () => 'not json SECRET-MARKER';
    const unreadable = await sendProductionReport(deps, job).catch((e: unknown) => e);
    const failed = 'report_llm_failed: bad_response api#12';
    expect((await getDelivery(db, reportKey))?.error).toBe(failed);
    expect((unreadable as Error).message).toBe(failed);
    expect(posted).toEqual([]);
  });

  test('an empty window needs no model', async () => {
    const { deps, posted } = await setup([], { textModel: null });
    await sendProductionReport(deps, job);
    expect(posted).toEqual([]);
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(WINDOW_END);
  });

  test('a GitHub failure on one pull request fails the delivery and saves nothing, so a retry rebuilds it', async () => {
    const model = rewriter();
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: export') }, { text: pr(2, 'feat: import') }],
      {
        textModel: model.textModel,
      },
    );
    const found = deps.githubProduction.getPullRequestText;
    deps.githubProduction.getPullRequestText = async (o, owner, repo, n) => {
      if (n === 2) throw new Error('github down');
      return found(o, owner, repo, n);
    };
    await expect(sendProductionReport(deps, job)).rejects.toThrow('github down');
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getDelivery(db, reportKey))?.status).toBe('failed');
    deps.githubProduction.getPullRequestText = found;
    await sendProductionReport(deps, job);
    expect(await storedItems()).toHaveLength(2);
    expect(posted).toHaveLength(1);
  });

  test('a team reference that cannot be read in full is logged and the known members are reported', async () => {
    const { deps } = await setup([{ text: pr(1, 'feat: export') }], {
      cfg: config('[alice, "@acme/ghosts"]'),
    });
    const logged: unknown[][] = [];
    const spy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    try {
      await sendProductionReport(deps, job);
    } finally {
      spy.mockRestore();
    }
    expect(
      logged.find((l) => l[0] === 'production report team members incomplete')?.[1],
    ).toMatchObject({
      team: 'Alpha',
      missing: '@acme/ghosts',
      truncated: '',
    });
    expect(await storedItems()).toHaveLength(1);
  });

  test('a recording commits inside the settle window, so the cutoff never passes an uncommitted row', () => {
    expect(RECORD_STATEMENT_TIMEOUT_MS).toBeLessThan(WINDOW_SETTLE_MS);
  });

  test('no chat connection or unlinked Google Chat space fails the delivery without posting', async () => {
    const { deps, posted } = await setup([{ text: pr(1, 'feat: export') }]);
    deps.chatFor = async () => null;
    await sendProductionReport(deps, job);
    expect(posted).toEqual([]);
    expect(await getDelivery(db, reportKey)).toMatchObject({
      status: 'failed',
      error: 'no_chat_connection',
    });

    const parsed = parseConfig(`
teams:
  - name: Alpha
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice, bob]
    chat: { provider: google-chat, channel: spaces/TEAM }
`);
    if (!parsed.ok) throw new Error('bad config');
    await seedOrg(parsed.config);
    await enableReport({ channel: 'spaces/REPORTS' });
    await linkSpace('spaces/TEAM');
    const google = fakeChat();
    deps.chatFor = async () => google.chat;
    await sendProductionReport(deps, job);
    expect(google.posted).toEqual([]);
    const row = await getDelivery(db, reportKey);
    expect(row?.status).toBe('failed');
    expect(row?.error?.startsWith('space_not_linked')).toBe(true);
  });

  const BOTH = { environments: 'both', stagingBranch: 'homolog' } as const;
  const earlierReport = (environment?: 'production' | 'staging') =>
    saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: '2026-11-20',
      windowStart: new Date('2026-11-13T12:00:00.000Z'),
      windowEnd: CUTOFF,
      items: [
        {
          kind: 'new',
          ...(environment ? { environment } : {}),
          title: 'Export to CSV',
          liveSince: '2026-11-18T12:00:00.000Z',
          links: [{ label: 'api#7', url: 'https://github.com/acme/api/pull/7' }],
        },
      ],
    });

  test('both lists production and staging items in one message, production first', async () => {
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: pix'), branch: 'homolog' }, { text: pr(2, 'feat: export') }],
      { report: BOTH },
    );
    await sendProductionReport(deps, job);
    expect(await storedItems()).toMatchObject([
      { title: 'pix', environment: 'staging' },
      { title: 'export', environment: 'production' },
    ]);
    expect(posted).toHaveLength(1);
    const text = posted[0]?.msg.fallbackText ?? '';
    const at = (s: string) => text.indexOf(s);
    expect(at('Live in production')).toBeGreaterThan(-1);
    expect(at('Live in production')).toBeLessThan(at('export'));
    expect(at('export')).toBeLessThan(at('In staging'));
    expect(at('In staging')).toBeLessThan(at('pix'));
  });

  const mergingModel = (merge: (user: string, system: string) => string): TextModel => ({
    completeJson: async (request) =>
      isMerge(request.user)
        ? merge(request.user, request.system)
        : titleModel.completeJson(request),
  });
  const twoEnvironments: Pull[] = [
    { text: pr(1, 'feat: printing warning') },
    { text: pr(2, 'fix: reprint') },
    { text: pr(3, 'feat: export') },
    { text: pr(4, 'feat: pix'), branch: 'homolog' },
    { text: pr(5, 'feat: pix receipt'), branch: 'homolog' },
  ];

  test('changes about the same subject share a line, merged within each environment', async () => {
    const textModel = mergingModel((user) =>
      user.includes('pix')
        ? '{"lines":[{"items":[2,1],"text":"Pix: payment and receipt"}]}'
        : '{"lines":[{"items":[2,1],"text":"Printing: warning and reprint"}]}',
    );
    const { deps, posted } = await setup(twoEnvironments, { report: BOTH, textModel });
    await sendProductionReport(deps, job);
    expect(posted.map((p) => p.msg.fallbackText.split('\n').slice(1))).toEqual([
      [
        'Live in production',
        '- Printing: warning and reprint',
        '- export',
        '---',
        'In staging',
        '- Pix: payment and receipt',
      ],
    ]);
    expect((await storedItems()).map((i) => [i.title, i.links[0]?.label])).toEqual([
      ['pix receipt', 'api#5'],
      ['pix', 'api#4'],
      ['reprint', 'api#2'],
      ['printing warning', 'api#1'],
      ['export', 'api#3'],
    ]);
  });

  test('lines are asked for in the language of the team', async () => {
    const asked: string[] = [];
    const textModel = mergingModel((_user, system) => {
      asked.push(system);
      return NO_LINES;
    });
    const cfg = config();
    for (const team of cfg.teams) team.language = 'pt-BR';
    const { deps } = await setup(twoEnvironments, { cfg, report: BOTH, textModel });
    await sendProductionReport(deps, job);
    expect(asked).toHaveLength(2);
    for (const system of asked) expect(system).toContain('Write in pt-BR.');
  });

  test('a merge that fails still sends every change, by title', async () => {
    const textModel = mergingModel(() => {
      throw new TextModelError('timeout', 'slow');
    });
    const { deps, posted } = await setup(twoEnvironments, { report: BOTH, textModel });
    await sendProductionReport(deps, job);
    expect(posted.map((p) => p.msg.fallbackText.split('\n').slice(1))).toEqual([
      [
        'Live in production',
        '- printing warning',
        '- reprint',
        '- export',
        '---',
        'In staging',
        '- pix',
        '- pix receipt',
      ],
    ]);
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
  });

  test('a pull request already in production is not listed under staging', async () => {
    const before = '2026-11-19T12:00:00.000Z';
    const { deps } = await setup(
      [
        { text: pr(3, 'feat: hotfix'), reachedAt: before, recordedAt: before },
        { text: pr(3, 'feat: hotfix'), branch: 'homolog' },
        { text: pr(4, 'feat: release'), branch: 'homolog' },
        { text: pr(4, 'feat: release') },
      ],
      { report: BOTH },
    );
    await sendProductionReport(deps, job);
    const items = await storedItems();
    expect(items.filter((i) => i.environment === 'staging')).toEqual([]);
    expect(items.map((i) => [i.title, i.environment])).toEqual([['release', 'production']]);
  });

  test('changes on any of the production branches are one list, and share an item across repositories', async () => {
    const onMaster = (number: number, title: string, headRef: string): Pull => ({
      text: pr(number, title, {
        url: `https://github.com/acme/web/pull/${number}`,
        headRef,
        baseRef: 'master',
      }),
      repository: 'web',
      branch: 'master',
    });
    const { deps, posted } = await setup(
      [
        { text: pr(1, 'feat: pix', { headRef: 'feat/pay-12-api' }) },
        onMaster(2, 'feat: pix screen', 'feat/pay-12-web'),
        onMaster(3, 'feat: export', 'feat/export'),
      ],
      { report: { productionBranch: 'main, master' } },
    );
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.links.map((l) => l.label))).toEqual([
      ['api#1', 'web#2'],
      ['web#3'],
    ]);
    expect(posted.map((p) => p.msg.fallbackText.split('\n').slice(1))).toEqual([
      ['- pix', '- export'],
    ]);
  });

  test('a pull request live on any of the production branches is not listed under staging', async () => {
    const before = '2026-11-19T12:00:00.000Z';
    const { deps } = await setup(
      [
        { text: pr(3, 'feat: hotfix'), branch: 'master', reachedAt: before, recordedAt: before },
        { text: pr(3, 'feat: hotfix'), branch: 'homolog' },
        { text: pr(4, 'feat: release'), branch: 'homolog' },
      ],
      { report: { ...BOTH, productionBranch: 'main, master' } },
    );
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.title, i.environment])).toEqual([
      ['release', 'staging'],
    ]);
  });

  test('a staging revert never makes a Removed item', async () => {
    const { deps } = await setup(
      [
        { text: pr(8, 'Revert "feat: export"', { body: 'Reverts acme/api#7' }), branch: 'homolog' },
        { text: pr(9, 'feat: import'), branch: 'homolog' },
      ],
      { report: BOTH },
    );
    await earlierReport('production');
    await sendProductionReport(deps, job);
    const items = await storedItems();
    expect(items.filter((i) => i.kind === 'removed')).toEqual([]);
    expect(items.flatMap((i) => i.links.map((l) => l.label))).not.toContain('api#8');
    expect(items.map((i) => [i.title, i.environment])).toEqual([['import', 'staging']]);
  });

  test('a stored report without environment still feeds Removed', async () => {
    const { deps } = await setup(
      [{ text: pr(8, 'Revert "feat: export"', { body: 'Reverts acme/api#7' }) }],
      { report: BOTH },
    );
    await earlierReport();
    await sendProductionReport(deps, job);
    expect(await storedItems()).toEqual([
      {
        kind: 'removed',
        environment: 'production',
        title: 'Export to CSV',
        liveSince: INSIDE,
        links: [{ label: 'api#8', url: 'https://github.com/acme/api/pull/8' }],
      },
    ]);
  });

  test('a production revert ignores an earlier staging item', async () => {
    const { deps } = await setup(
      [{ text: pr(8, 'Revert "feat: export"', { body: 'Reverts acme/api#7' }) }],
      { report: BOTH },
    );
    await earlierReport('staging');
    await sendProductionReport(deps, job);
    expect((await storedItems()).filter((i) => i.kind === 'removed')).toEqual([]);
  });

  test('staging only with the production branch as staging branch lists its pull requests', async () => {
    const { deps } = await setup([{ text: pr(1, 'feat: pix') }], {
      report: { environments: 'staging', stagingBranch: 'main' },
    });
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.title, i.environment])).toEqual([
      ['pix', 'staging'],
    ]);
  });

  test('staging only on one of the production branches leaves out what is live on the others', async () => {
    const { deps } = await setup(
      [
        { text: pr(1, 'feat: pix') },
        { text: pr(2, 'feat: export') },
        { text: pr(2, 'feat: export'), branch: 'master' },
      ],
      {
        report: {
          environments: 'staging',
          stagingBranch: 'main',
          productionBranch: 'main, master',
        },
      },
    );
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.title, i.environment])).toEqual([
      ['pix', 'staging'],
    ]);
  });

  test('a retried report renders with the environments it was built with', async () => {
    const { deps, posted } = await setup([], { report: { environments: 'production' } });
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: DATE,
      windowStart: CUTOFF,
      windowEnd: WINDOW_END,
      items: [
        {
          kind: 'new',
          environment: 'staging',
          title: 'Pix checkout',
          liveSince: INSIDE,
          links: [],
        },
      ],
    });
    await sendProductionReport(deps, job);
    const text = posted[0]?.msg.fallbackText ?? '';
    expect(text).toContain('In staging');
    expect(text).not.toContain('Live in production');
  });

  test('a retry splits the stored report the same way after the environments setting changes', async () => {
    const { deps, posted, hooks, failWith } = await setup([], { report: BOTH });
    const name = (i: number) => `Item ${String(i).padStart(2, '0')} ${'x'.repeat(90)}`;
    await saveProductionReport(db, INST, {
      teamName: 'Alpha',
      date: DATE,
      windowStart: CUTOFF,
      windowEnd: WINDOW_END,
      items: Array.from({ length: 30 }, (_, i) => ({
        kind: 'new' as const,
        environment: 'production' as const,
        title: name(i),
        liveSince: INSIDE,
        links: [],
      })),
    });
    hooks.afterSend = async () => {
      failWith(new ChatDeliveryError('ratelimited', 'slow down'));
    };
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ChatDeliveryError);
    expect(posted).toHaveLength(1);

    hooks.afterSend = undefined;
    failWith(null);
    await enableReport({ environments: 'production' });
    await sendProductionReport(deps, job);
    expect(posted).toHaveLength(2);

    const text = posted.map((p) => p.msg.fallbackText).join('\n');
    for (let i = 0; i < 30; i++) expect(text.split(name(i))).toHaveLength(2);
  });

  test('staging only reads only the staging branch', async () => {
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: pix'), branch: 'homolog' }, { text: pr(2, 'feat: export') }],
      { report: { environments: 'staging', stagingBranch: 'homolog' } },
    );
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.title, i.environment])).toEqual([
      ['pix', 'staging'],
    ]);
    expect(posted[0]?.msg.fallbackText.startsWith('In staging ·')).toBe(true);
  });

  test('team members are resolved once per report', async () => {
    const { deps } = await setup(
      [{ text: pr(1, 'feat: pix'), branch: 'homolog' }, { text: pr(2, 'feat: export') }],
      { cfg: config('[alice, "@acme/ghosts"]'), report: BOTH },
    );
    const logged: unknown[][] = [];
    const spy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    try {
      await sendProductionReport(deps, job);
    } finally {
      spy.mockRestore();
    }
    const incomplete = logged.filter((l) => l[0] === 'production report team members incomplete');
    expect(incomplete).toHaveLength(1);
    expect((await storedItems()).map((i) => i.environment)).toEqual(['staging', 'production']);
  });

  const UNREADABLE = 'not json SECRET-MARKER';
  const written = (user: string) => titleModel.completeJson({ system: '', user });
  const itemKey = (number: number) => ({
    ...job,
    kind: 'production_report_item' as const,
    subject: `https://github.com/acme/api/pull/${number}`,
  });
  const itemFailures = async () =>
    (await listFailedTeamDeliveries(db, INST, 50)).filter(
      (f) => f.kind === 'production_report_item',
    );

  async function errorsLogged(run: () => Promise<unknown>): Promise<unknown[][]> {
    const logged: unknown[][] = [];
    const spy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    try {
      await run();
    } finally {
      spy.mockRestore();
    }
    return logged;
  }

  test('a report that fails is logged with the team and the reason', async () => {
    const failures: [string, string, (deps: WorkerDeps) => void][] = [
      ['no_chat_connection', 'no_chat_connection', (deps) => (deps.chatFor = async () => null)],
      [
        'report_llm_unavailable',
        'report_llm_unavailable',
        (deps) => (deps.textModelFor = async () => null),
      ],
      [
        'report_llm_failed: timeout api#1',
        'report_llm_failed: timeout api#1',
        (deps) => {
          const { textModel } = rewriter(() => {
            throw new TextModelError('timeout', 'slow');
          });
          deps.textModelFor = async () => textModel;
        },
      ],
      [
        'internal_error: unexpected error',
        'github down',
        (deps) => {
          deps.githubProduction.getPullRequestText = async () => {
            throw new Error('github down');
          };
        },
      ],
    ];
    for (const [i, [reason, message, breakIt]] of failures.entries()) {
      const date = `2026-11-${23 + i}`;
      const { deps } = await setup(
        [{ text: pr(1, 'feat: export'), reachedAt: '2026-11-21T12:00:00.000Z' }],
        { report: { cutoff: CUTOFF } },
      );
      breakIt(deps);
      const logged = await errorsLogged(() =>
        sendProductionReport(deps, { ...job, date }).catch(() => {}),
      );
      expect(logged.filter((l) => l[0] === 'production report failed')).toEqual([
        ['production report failed', expect.objectContaining({ team: 'Alpha', reason, message })],
      ]);
      expect((await getDelivery(db, { ...reportKey, date }))?.error).toBe(reason);
    }
  });

  test('an unlinked Google Chat space is logged with the team and the reason', async () => {
    const parsed = parseConfig(`
teams:
  - name: Alpha
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [alice]
    members: [alice, bob]
    chat: { provider: google-chat, channel: spaces/TEAM }
`);
    if (!parsed.ok) throw new Error('bad config');
    const { deps } = await setup([{ text: pr(1, 'feat: export') }], {
      cfg: parsed.config,
      report: { channel: 'spaces/REPORTS' },
    });
    const logged = await errorsLogged(() => sendProductionReport(deps, job));
    expect(logged.filter((l) => l[0] === 'production report failed')).toEqual([
      [
        'production report failed',
        expect.objectContaining({
          team: 'Alpha',
          reason: 'space_not_linked: the space is not linked to this organization',
        }),
      ],
    ]);
  });

  test('days that no report covers are logged once, by the next report', async () => {
    const { deps, setNow } = await setup(
      [{ text: pr(1, 'feat: export'), reachedAt: '2026-11-25T12:00:00.000Z' }],
      { report: { frequency: 'daily' } },
    );
    const logged = await errorsLogged(async () => {
      for (const date of ['2026-11-26', DATE]) {
        setNow(new Date(`${date}T12:05:00.000Z`));
        await sendProductionReport(deps, { ...job, date });
      }
    });
    expect(logged.filter((l) => l[0] === 'production report days left out')).toEqual([
      [
        'production report days left out',
        expect.objectContaining({
          team: 'Alpha',
          from: CUTOFF.toISOString(),
          to: '2026-11-25T03:00:00.000Z',
        }),
      ],
    ]);
  });

  async function expectSecondLeftOut(fail: () => string, code: string) {
    const model = rewriter((user) => (user.includes('RAW-TITLE-MARKER') ? fail() : written(user)));
    const { deps, posted } = await setup(
      [
        { text: pr(1, 'feat: export') },
        { text: pr(2, 'feat: RAW-TITLE-MARKER') },
        { text: pr(3, 'feat: import') },
      ],
      { textModel: model.textModel },
    );
    const logged = await errorsLogged(() => sendProductionReport(deps, job));
    expect((await storedItems()).map((i) => i.title)).toStrictEqual(['export', 'import']);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.msg.fallbackText).toContain('export');
    expect(posted[0]?.msg.fallbackText).toContain('import');
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(WINDOW_END);
    const row = await getDelivery(db, itemKey(2));
    expect(row).toMatchObject({ status: 'failed', error: `report_item_skipped: ${code} api#2` });
    expect(logged.find((l) => l[0] === 'production report item skipped')?.[1]).toMatchObject({
      team: 'Alpha',
      code,
      pullRequest: 'api#2',
    });
    const seen = JSON.stringify([row, posted, logged]);
    expect(seen).not.toContain('SECRET-MARKER');
    expect(seen).not.toContain('RAW-TITLE-MARKER');
  }

  test('an item the model cannot write is left out and listed as a failed item', () =>
    expectSecondLeftOut(() => UNREADABLE, 'bad_response'));

  test('a 400 from DeepSeek on one item leaves that item out', () =>
    expectSecondLeftOut(() => {
      throw new TextModelError('rejected_input', 'text model rejected the request (400)');
    }, 'rejected_input'));

  test('a timeout on one item fails the report even after another item was left out', async () => {
    let exportTries = 0;
    let exportLeftOut = () => {};
    const exportDone = new Promise<void>((resolve) => {
      exportLeftOut = resolve;
    });
    const model = rewriter(async (user) => {
      if (user.includes('export')) {
        exportTries++;
        if (exportTries === 3) exportLeftOut();
        return UNREADABLE;
      }
      await exportDone;
      throw new TextModelError('timeout', 'slow');
    });
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: export') }, { text: pr(2, 'feat: import') }],
      { textModel: model.textModel },
    );
    const logged = await errorsLogged(async () => {
      await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ReportItemFailed);
    });
    expect(model.calls.map(titleOf)).toEqual([
      'feat: export',
      'feat: import',
      'feat: export',
      'feat: export',
      'feat: import',
      'feat: import',
    ]);
    expect(logged.some((l) => l[0] === 'production report item skipped')).toBe(false);
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_failed: timeout api#2');
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(CUTOFF);
    expect(await itemFailures()).toEqual([]);
  });

  test('a bug outside the reply fails the report instead of leaving the item out', async () => {
    const broken = pr(2, 'feat: import', { labels: null as unknown as string[] });
    const { deps, posted } = await setup([{ text: pr(1, 'feat: export') }, { text: broken }]);
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(TypeError);
    expect((await getDelivery(db, reportKey))?.status).toBe('failed');
    expect(await itemFailures()).toEqual([]);
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
  });

  test('when every item fails the report is not sent', async () => {
    const model = rewriter(() => UNREADABLE);
    const pulls = [1, 2, 3].map((n) => ({ text: pr(n, `feat: item ${n}`) }));
    const { deps, posted } = await setup(pulls, { textModel: model.textModel });
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ReportItemFailed);
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_failed: bad_response api#1');
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(CUTOFF);
    expect(await itemFailures()).toEqual([]);
  });

  test('the model stops once DESCRIBE_CONCURRENCY items fail with none written', async () => {
    const model = rewriter(() => UNREADABLE);
    const sources = DESCRIBE_CONCURRENCY * DESCRIBE_ATTEMPTS * 3;
    const pulls = Array.from({ length: sources }, (_, i) => ({
      text: pr(i + 1, `feat: item ${i}`),
    }));
    const { deps, posted } = await setup(pulls, { textModel: model.textModel });
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ReportItemFailed);
    expect(model.calls.length).toBeLessThanOrEqual(
      (2 * DESCRIBE_CONCURRENCY - 1) * DESCRIBE_ATTEMPTS,
    );
    expect((await getDelivery(db, reportKey))?.error).toBe('report_llm_failed: bad_response api#1');
    expect(await itemFailures()).toEqual([]);
    expect(posted).toEqual([]);
    expect(await storedItems()).toEqual([]);
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(CUTOFF);
  });

  test('an item left out in one environment does not hold back the other', async () => {
    const model = rewriter((user) => (user.includes('pix') ? UNREADABLE : written(user)));
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: pix'), branch: 'homolog' }, { text: pr(2, 'feat: export') }],
      { report: BOTH, textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => [i.title, i.environment])).toEqual([
      ['export', 'production'],
    ]);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.msg.fallbackText).toContain('export');
    expect(await getDelivery(db, itemKey(1))).toMatchObject({
      status: 'failed',
      error: 'report_item_skipped: bad_response api#1',
    });
  });

  test('an item left out next to internal answers posts nothing and moves the cutoff', async () => {
    const model = rewriter((user) =>
      user.includes('import') ? UNREADABLE : '{"kind":"internal"}',
    );
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: export') }, { text: pr(2, 'feat: import') }],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    expect(posted).toEqual([]);
    expect((await getDelivery(db, reportKey))?.status).toBe('sent');
    expect((await getTeamReport(db, INST, 'Alpha'))?.cutoffAt).toEqual(WINDOW_END);
    expect(await getDelivery(db, itemKey(2))).toMatchObject({
      status: 'failed',
      error: 'report_item_skipped: bad_response api#2',
    });
  });

  test('a retry that reuses the stored report does not list items again', async () => {
    const model = rewriter((user) => (user.includes('import') ? UNREADABLE : written(user)));
    const { deps, posted, failWith } = await setup(
      [{ text: pr(1, 'feat: export') }, { text: pr(2, 'feat: import') }],
      { textModel: model.textModel },
    );
    failWith(new ChatDeliveryError('ratelimited', 'slow down'));
    await expect(sendProductionReport(deps, job)).rejects.toBeInstanceOf(ChatDeliveryError);
    const listed = await getDelivery(db, itemKey(2));
    expect(listed?.status).toBe('failed');
    const calls = model.calls.length;

    failWith(null);
    await sendProductionReport(deps, job);
    expect(model.calls).toHaveLength(calls);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.msg.fallbackText).toContain('export');
    expect((await getDelivery(db, itemKey(2)))?.updatedAt).toEqual(listed?.updatedAt);
  });

  test('a left-out item that cannot be listed saves no report, so the retry rebuilds the report and lists the item', async () => {
    const model = rewriter((user) => (user.includes('import') ? UNREADABLE : written(user)));
    const { deps, posted } = await setup(
      [{ text: pr(1, 'feat: export') }, { text: pr(2, 'feat: import') }],
      { textModel: model.textModel },
    );
    await db.execute(
      "ALTER TABLE deliveries ADD CONSTRAINT item_rows_down CHECK (kind <> 'production_report_item')",
    );
    try {
      await expect(sendProductionReport(deps, job)).rejects.toThrow();
    } finally {
      await db.execute('ALTER TABLE deliveries DROP CONSTRAINT item_rows_down');
    }
    expect(await getProductionReport(db, INST, 'Alpha', DATE)).toBeNull();
    expect((await getDelivery(db, reportKey))?.status).toBe('failed');
    expect(posted).toEqual([]);

    await sendProductionReport(deps, job);
    expect((await storedItems()).map((i) => i.title)).toEqual(['export']);
    expect(await getDelivery(db, itemKey(2))).toMatchObject({
      status: 'failed',
      error: 'report_item_skipped: bad_response api#2',
    });
    expect(posted).toHaveLength(1);
  });
});

describe('posted text', () => {
  test('no message contains an author login', async () => {
    const model = rewriter((user) => {
      if (user.includes('import')) return '{"kind":"fixed","title":"Import crash, thanks @bob"}';
      return '{"kind":"new","title":"Export by @alice","summary":"Thanks @alice and (@bob) for it"}';
    });
    const { deps, posted } = await setup(
      [
        { text: pr(1, 'feat: export', { body: 'by alice' }) },
        { text: pr(2, 'fix: import crash, thanks @bob'), author: 'bob' },
      ],
      { textModel: model.textModel },
    );
    await sendProductionReport(deps, job);
    const allPostedText = JSON.stringify(posted);
    expect(allPostedText).toContain('Export by');
    expect(allPostedText).not.toContain('alice');
    expect(allPostedText).not.toContain('bob');
  });
});
