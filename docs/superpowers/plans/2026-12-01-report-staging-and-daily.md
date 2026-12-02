# Staging and Daily Production Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Team reports can be daily or weekly and can cover staging, production or both, in one message with a block per environment.

**Architecture:** `team_reports` gains `frequency`, `environments` and `staging_branch`. Recording already works per branch, so the staging branch is added to the recorded branches. Building reads one window per team: production through today's flow, and staging through the same filters, minus pull requests that already have a production row. Stored items carry an `environment`, and the core message builder groups items by environment.

**Tech Stack:** Bun, TypeScript, Drizzle (Postgres), Hono + Zod (API), React (web), `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-01-report-staging-and-daily-design.md`

## Global Constraints

- Column defaults (needed by the migration for any existing row): `frequency` `'weekly'`, `environments` `'production'`, `staging_branch` null. The API body has no defaults: no client uses the feature yet, so the three fields are required.
- `ReportItem.environment` absent means `'production'`. Reports already stored must keep rendering and keep feeding reverts.
- Staging never produces a `removed` item. Reverts look up only earlier production items.
- A staging row is dropped when the same repository and number has a production-branch row with `recorded_at <= windowEnd`, in this window or before it.
- With `both`, staging comes first, a `divider` separates the blocks, and each block has its own heading. With a single environment there is no block heading.
- Daily reports are due only on `team.workdays`. Weekly reports are due on `report.weekday`.
- With `both`, `stagingBranch` must differ from `productionBranch`. With `staging` alone, that check does not apply.
- Do not rename `production_*` tables, jobs or delivery kinds.
- pt-BR copy: `Em homologação`, `Homologação e produção`, `Em homologação desde`, `Diário`, `Semanal`, `Produção`, `Homologação`. en: `In staging`, `Staging and production`, `In staging since`, `Daily`, `Weekly`, `Production`, `Staging`.

## Review Focus

1. `main` merged back into staging records already-live PRs on the staging branch. They must not appear under staging. Test in Task 5.
2. A daily report on a team's non-workday (for example Saturday) is not enqueued. Test in Task 4.
3. Staging only, with staging branch `main` and the default production branch `main`, saves. Test in Task 3.
4. A report stored before this change (items without `environment`) still renders as production and still feeds **Removed**. Tests in Tasks 2 and 5.
5. A long `both` report split into several messages repeats the environment heading in the continued message, and every item index appears exactly once. Test in Task 2.

---

### Task 1: Settings columns, branch helper and recording branches

**Files:**
- Modify: `packages/core/src/production-report.ts` (types and `reportBranches`)
- Modify: `packages/db/src/schema.ts:380-396` (`teamReports`)
- Create: `packages/db/migrations/0025_*.sql` (generated)
- Modify: `packages/db/src/repo/production-reports.ts` (`TeamReportRow`, `teamReportColumns`, `upsertTeamReport`, `listProductionBranches`, new `pullRequestsOnBranch`)
- Test: `packages/core/test/production-report.test.ts`, `packages/db/test/production-reports.test.ts`, `packages/orchestrator/test/use-cases/handle-github-event.test.ts`

**Interfaces:**
- Produces (core, exported from `@standcast/core`):
  - `type ReportEnvironment = 'staging' | 'production'`
  - `type ReportEnvironments = 'production' | 'staging' | 'both'`
  - `type ReportFrequency = 'daily' | 'weekly'`
  - `function reportBranches(report: { environments: ReportEnvironments; productionBranch: string; stagingBranch: string | null }): { environment: ReportEnvironment; branch: string }[]`. Staging comes first. Staging is included only when `environments` is not `'production'` and `stagingBranch` is set. Production is included only when `environments` is not `'staging'`.
- Produces (db): `TeamReportRow` gains `frequency: ReportFrequency; environments: ReportEnvironments; stagingBranch: string | null`. `upsertTeamReport` stores them.
- Produces (db): `pullRequestsOnBranch(db: Db, input: { installationId: number; branch: string; upTo: Date; numbers: number[] }): Promise<{ repository: string; number: number }[]>` returns rows of `branch` with `recordedAt <= upTo` and `number` in `numbers`, with no lower bound. It returns `[]` when `numbers` is empty.
- Produces (db): `listProductionBranches` returns the distinct branches from `reportBranches` of every enabled report.

- [ ] **Step 1: Write the failing tests**

Core: `test('reportBranches lists staging first and only the configured environments')`:
```ts
const base = { productionBranch: 'main', stagingBranch: 'homolog' };
expect(reportBranches({ ...base, environments: 'production' })).toEqual([{ environment: 'production', branch: 'main' }]);
expect(reportBranches({ ...base, environments: 'staging' })).toEqual([{ environment: 'staging', branch: 'homolog' }]);
expect(reportBranches({ ...base, environments: 'both' })).toEqual([
  { environment: 'staging', branch: 'homolog' },
  { environment: 'production', branch: 'main' },
]);
expect(reportBranches({ ...base, stagingBranch: null, environments: 'both' })).toEqual([{ environment: 'production', branch: 'main' }]);
```
Db: `test('a team report keeps weekly production defaults and stores frequency, environments and staging branch')`. Insert a row with only the old columns: `db.insert(teamReports).values({ installationId: INST, teamName: 'core', enabled: true, channel: '#c', weekday: 'fri', time: '09:00', cutoffAt: T0 })`. `getTeamReport` then returns `frequency: 'weekly'`, `environments: 'production'` and `stagingBranch: null`. Next, `upsertTeamReport` with `{ ...teamInput(), frequency: 'daily', environments: 'both', stagingBranch: 'homolog' }` reads back those three values.

Db: `test('recorded branches include the staging branch of reports that cover staging')`. With one enabled report on `both` (`main`, `homolog`) and one disabled report on `staging` (`qa`), `listProductionBranches` sorted is `['homolog', 'main']`.

Db: `test('pullRequestsOnBranch finds rows up to upTo with no lower bound')`. Record api#1 on `main` at T0 and api#2 on `main` at T2. With `upTo: T1, numbers: [1, 2, 3]`, expect `[{ repository: 'api', number: 1 }]`. With `numbers: []`, expect `[]`.

Orchestrator (`handle-github-event.test.ts`): `test('a push to the staging branch of a report that covers staging is recorded')`. With a team report `{ environments: 'both', stagingBranch: 'homolog' }`, a push to `refs/heads/homolog` enqueues one `record-production-push` job with `branch: 'homolog'`.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/core/test/production-report.test.ts packages/db/test/production-reports.test.ts packages/orchestrator/test/use-cases/handle-github-event.test.ts`
Expected: FAIL (`reportBranches` not exported, unknown columns).

- [ ] **Step 3: Implement**

Add the three columns to `teamReports` (`frequency` text not null default `'weekly'` typed `ReportFrequency`; `environments` text not null default `'production'` typed `ReportEnvironments`; `staging_branch` text, nullable). Generate the migration with `cd packages/db && bun run generate`. Check that the SQL only adds the three columns. Add the fields to `TeamReportRow`, `teamReportColumns` and the `onConflictDoUpdate` set. Change `listProductionBranches` to select `productionBranch`, `stagingBranch` and `environments` of enabled reports and dedupe `reportBranches(...)` branches. Add `pullRequestsOnBranch`. Fix any test helper (`teamInput`, `enableReport`, fakes) whose `upsertTeamReport` input now misses the new fields: pass `frequency: 'weekly', environments: 'production', stagingBranch: null`.

- [ ] **Step 4: Run them to see them pass**

Run the Step 2 command, then `bun run typecheck`.
Expected: PASS, and no type errors.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/db packages/orchestrator/test
git commit -m "feat(report): store report frequency, environments and staging branch"
```

---

### Task 2: Message grouped by environment

**Files:**
- Modify: `packages/core/src/production-report.ts` (`ReportItem`, `buildProductionReport`, `buildProductionReportItem`)
- Modify: `packages/core/src/i18n.ts` (pt-BR around line 232, en around line 538)
- Test: `packages/core/test/production-report.test.ts`

**Interfaces:**
- Consumes: `ReportEnvironment`, `ReportEnvironments` (Task 1).
- Produces: `ReportItem.environment?: ReportEnvironment`.
- Produces: `buildProductionReport(input: { lang; team; from; to; items; environments: ReportEnvironments })`. The return type is unchanged: `{ message: Message; items: number[] }[]`.
- Produces: `buildProductionReportItem` uses `report.field.stagingSince` for staging items.
- i18n keys (replace `report.title` and `report.titleContinued`):
  - `report.env.production`: `Em produção` / `Live in production`
  - `report.env.staging`: `Em homologação` / `In staging`
  - `report.env.both`: `Homologação e produção` / `Staging and production`
  - `report.title`: `{env} · {team} · {from} a {to}` / `{env} · {team} · {from} to {to}`
  - `report.titleDay`: `{env} · {team} · {date}` (both languages)
  - `report.titleContinued`: `{env} · {team} (continuação)` / `{env} · {team} (continued)`
  - `report.field.stagingSince`: `Em homologação desde` / `In staging since`

Block headings with `both` use `report.env.staging` and `report.env.production`.

- [ ] **Step 1: Write the failing tests**

Add `environments: 'production'` to the existing `buildProductionReport` calls. The existing assertions (`Em produção · Pagamentos · 17/11/2026 a 21/11/2026`, item order, budget) must keep passing.

`test('both lists staging first under its own heading, a divider, then production')`: items `[{...item('new','Pix'), environment: 'production'}, {...item('fixed','Recibo'), environment: 'staging'}]`, `environments: 'both'`, `lang: 'pt-BR'`.
```ts
expect(text).toContain('Homologação e produção · Pagamentos · 17/11/2026 a 21/11/2026');
expect(text.indexOf('Em homologação')).toBeLessThan(text.indexOf('Recibo'));
expect(text.indexOf('Recibo')).toBeLessThan(text.indexOf('Em produção'));
expect(text.indexOf('Em produção')).toBeLessThan(text.indexOf('Pix'));
expect(chunk?.message.blocks.some((b) => b.type === 'divider')).toBe(true);
expect(chunk?.items).toEqual([1, 0]);
```
`test('a block with no items is left out and a single environment has no block heading')`: with `both` and only production items, there is no `Em homologação` and no divider. With `environments: 'staging'` and staging items, the title starts `Em homologação ·`, and `Em homologação` appears exactly once.

`test('an item without environment renders as production')`: `both` with `item('new','Old')` (no environment) puts `Old` after `Em produção`.

`test('a one-day window shows the date once')`: with `from === to === '2026-11-21'` and `lang: 'en'`, the title is `Live in production · T · 2026-11-21`.

`test('a continued message repeats the environment heading and keeps every item once')`: 120 staging items with 40-character titles plus 2 production items, `both`, `en`. Every chunk is `<= REPORT_MESSAGE_BUDGET`. The second chunk's plain text contains `(continued)` and `In staging`. The sorted union of `chunk.items` equals `0..121`.

`test('a staging reply says In staging since')`: `buildProductionReportItem` for `{ kind: 'new', environment: 'staging', ... }` in pt-BR contains `Em homologação desde:`.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/core/test/production-report.test.ts`
Expected: FAIL (no `environments` input, no block headings).

- [ ] **Step 3: Implement**

`Section` gains `environment`. Iterate environments in the order `['staging', 'production']`, then kinds in `KINDS` order, with `item.environment ?? 'production'`. `render(heading, sections)` emits the title heading, and with `environments === 'both'`, before the first section of each environment, a `divider` (except before the first environment in the message) and a heading `t(lang, `report.env.${env}`)`. The title is `report.titleDay` when `from === to`, otherwise `report.title`, with `env: t(lang, `report.env.${input.environments}`)`. Budget checks, `fitted` and `flush` are unchanged. They measure the rendered blocks, so headings and dividers are counted.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test packages/core`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(report): group report items by staging and production"
```

---

### Task 3: Settings API, validation and view

**Files:**
- Modify: `packages/orchestrator/src/modules/report/report-settings.ts` (`SaveTeamReportInput`, `validateTeamReport`, `reportView`, `saveTeamReport`)
- Modify: `apps/api/src/routes/app.ts:91-97` (`teamReportBody`)
- Test: `packages/orchestrator/test/use-cases/report-settings.test.ts`, `apps/api/test/app-reports.test.ts`

**Interfaces:**
- Consumes: `TeamReportRow` fields (Task 1).
- Produces: `SaveTeamReportInput` gains `frequency: ReportFrequency; environments: ReportEnvironments; stagingBranch: string | null`. `TeamReportView['report']` gains the same fields, because it is derived from `TeamReportRow`.
- Produces: `teamReportBody` requires `frequency: z.enum(['daily','weekly'])`, `environments: z.enum(['production','staging','both'])` and `stagingBranch: z.string().nullable()`. No client uses the feature yet, so the body does not stay compatible with the old shape.

- [ ] **Step 1: Write the failing tests**

Orchestrator `test.each` invalid cases (`DomainError` code `invalid_request`):
- `['staging branch missing', { environments: 'both', stagingBranch: null }]`
- `['staging branch with spaces', { environments: 'staging', stagingBranch: 'my branch' }]`
- `['staging branch equal to production with both', { environments: 'both', stagingBranch: 'main' }]` (input `productionBranch: 'main'`)

`test('staging only accepts the production branch name as its staging branch')`: `{ environments: 'staging', stagingBranch: 'main', productionBranch: 'main' }` saves. `getTeamReport` returns `environments: 'staging'` and `stagingBranch: 'main'`.

`test('a production-only report stores no staging branch')`: `{ environments: 'production', stagingBranch: 'homolog' }` saves with `stagingBranch: null`.

`test('the report view returns frequency, environments and staging branch')`: after saving `{ frequency: 'daily', environments: 'both', stagingBranch: 'homolog' }`, `getReportSettings(...).teams[0].report` matches them.

API: update the existing report bodies in `app-reports.test.ts` with the three fields. `test('a report body without frequency, environments or stagingBranch, or with an unknown frequency, is rejected')`: a body missing the fields, and a body with `frequency: 'monthly'`, each give 400 `invalid_request`.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/orchestrator/test/use-cases/report-settings.test.ts apps/api/test/app-reports.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Validation messages: `frequency is not valid`, `environments is not valid`, `staging branch is not valid`, `staging branch must differ from the production branch`. Reuse the existing branch rule (1 to 200 characters, no whitespace, no `refs/` prefix) for `stagingBranch`, through a small local `validBranch(name)`. Store `stagingBranch: environments === 'production' ? null : input.stagingBranch`.

- [ ] **Step 4: Run them to see them pass**

Run the Step 2 command.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/api
git commit -m "feat(report): save report frequency, environments and staging branch"
```

---

### Task 4: Daily schedule

**Files:**
- Modify: `packages/orchestrator/src/modules/report/send-production-report.ts:76-95` (`enqueueProductionReportsIfDue`)
- Test: `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Consumes: `TeamReportRow.frequency` (Task 1), `TeamConfig.workdays`.

- [ ] **Step 1: Write the failing test**

`test('a daily report is due every workday at its time and never on other days')`: with `frequency: 'daily'`, `time: '09:00'`, a team in `America/Sao_Paulo` with the default workdays, and `now` at 09:05 local on Wednesday 2026-11-25, one `send-production-report` job is enqueued for `date: '2026-11-25'`. At 09:05 on Saturday 2026-11-28, no job. At 08:55 on Wednesday, no job.

`test('a weekly report is still due only on its weekday')`: the existing weekly behavior with `frequency: 'weekly'`, `weekday: 'fri'`. Due on 2026-11-27 and not on 2026-11-25.

- [ ] **Step 2: Run it to see it fail**

Run: `bun test packages/orchestrator/test/use-cases/send-production-report.test.ts -t "daily report is due"`
Expected: FAIL (Wednesday not enqueued).

- [ ] **Step 3: Implement**

Replace `if (weekdayOf(date) !== report.weekday) continue;` with a day check: daily means `team.workdays.includes(weekdayOf(date))`, weekly means `weekdayOf(date) === report.weekday`.

- [ ] **Step 4: Run it to see it pass**

Run: `bun test packages/orchestrator/test/use-cases/send-production-report.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator
git commit -m "feat(report): send daily reports on the team's workdays"
```

---

### Task 5: Build the report per environment

**Files:**
- Modify: `packages/orchestrator/src/modules/report/send-production-report.ts` (`windowPullRequests`, `applyReverts`, `buildReport`, the `buildProductionReport` call in `sendProductionReport`)
- Modify: `packages/orchestrator/src/modules/report/describe-item.ts:33` (drop "weekly" from the system prompt)
- Test: `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Consumes: `reportBranches` (Task 1), `pullRequestsOnBranch` (Task 1), `listProductionPullRequests` (unchanged, called once per branch), `ReportItem.environment` and `buildProductionReport({ ..., environments })` (Task 2).
- Produces: stored items always carry `environment`.

- [ ] **Step 1: Write the failing tests**

Extend `enableReport` to accept `frequency`, `environments` and `stagingBranch`, and `record` to accept `branch` (it already does). The record helper defaults `branch` to `main`.

`test('both lists staging and production items in one message, staging first')`: `environments: 'both'`, `stagingBranch: 'homolog'`, with api#1 `feat: pix` on `homolog` and api#2 `feat: export` on `main`. Stored items: `[{title:'pix', environment:'staging'}, {title:'export', environment:'production'}]` (`toMatchObject`). One post. Its text contains `In staging` before `pix` and `Live in production` before `export` (config language en).

`test('a pull request already in production is not listed under staging')`: api#3 recorded on `main` before the cutoff (`recordedAt` before `CUTOFF`). In the window, api#3 is on `homolog` (back-merge) and api#4 is on `homolog` and on `main`. The stored items have no staging item for api#3 or api#4. api#4 appears once, as production.

`test('a staging revert never makes a Removed item')`: an earlier stored report has a production item linking api#7. In the window, `homolog` has a revert PR whose body is `Reverts acme/api#7`. The stored items have no `kind: 'removed'` and do not list the revert.

`test('a stored report without environment still feeds Removed')`: an earlier report saved with items that lack `environment` links api#7. A production revert of api#7 in the window gives one `removed` item.

`test('staging only reads only the staging branch')`: `environments: 'staging'` with rows on `homolog` and `main` stores only the `homolog` item, and the title starts `In staging ·`.

`test('team members are resolved once per report')`: with `both`, the fake `resolveTeamMembers` is called once.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/orchestrator/test/use-cases/send-production-report.test.ts`
Expected: the new tests FAIL. Existing tests still pass.

- [ ] **Step 3: Implement**

In `buildReport`, for each `{ environment, branch }` of `reportBranches(ctx.report)`, read rows with `listProductionPullRequests({ branch, after: cutoffAt, upTo: windowEnd })`. For staging, drop rows whose `repository` and `number` appear in `pullRequestsOnBranch({ branch: ctx.report.productionBranch, upTo: windowEnd, numbers })`. Resolve members once. Filter and read texts as today. Run `applyReverts` per environment: production as today, with `earlier` limited to items whose `(item.environment ?? 'production') === 'production'`; staging with no `removed` output and no `earlier` lookup. Group by card and describe per environment, then set `environment` on every item. Sort by environment (staging first), then by `KIND_ORDER`, then by `liveSince`. Pass `environments: ctx.report.environments` to `buildProductionReport` in `sendProductionReport`. In `describe-item.ts`, change `a weekly report` to `a report`.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test packages/orchestrator`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator
git commit -m "feat(report): build staging and production items in one report"
```

---

### Task 6: Settings form

**Files:**
- Modify: `apps/web/src/pages/configuracao/ReportsTab.tsx` (form, `teamReportBody`)
- Modify: `apps/web/src/i18n/en.ts`, `apps/web/src/i18n/pt-BR.ts`
- Test: `apps/web/src/pages/configuracao/reports.test.tsx`

**Interfaces:**
- Consumes: `TeamReportView['report']` with `frequency`, `environments`, `stagingBranch` (Task 3). `TeamReportInput` follows from it.
- Produces: `teamReportBody(form)` returns the new fields. `stagingBranch` is trimmed, and is `null` when empty or when `environments === 'production'`.
- i18n keys:
  - `report.team.frequency`: `Frequency` / `Frequência`
  - `report.frequency.daily`: `Daily` / `Diário`
  - `report.frequency.weekly`: `Weekly` / `Semanal`
  - `report.team.environments`: `Environments` / `Ambientes`
  - `report.environments.production`: `Production` / `Produção`
  - `report.environments.staging`: `Staging` / `Homologação`
  - `report.environments.both`: `Staging and production` / `Homologação e produção`
  - `report.team.stagingBranch`: `Staging branch` / `Branch de homologação`
- Copy changes: `report.team.enabled` becomes `Send the report` / `Enviar o report`. `report.team.removeBody` drops "weekly" (en: `The report stops and its settings are deleted.`; pt-BR: the equivalent without "semanal").

- [ ] **Step 1: Write the failing tests**

`test('teamReportBody trims the staging branch and clears it for production only')`:
```ts
expect(teamReportBody({ ...form, environments: 'both', stagingBranch: ' homolog ' }).stagingBranch).toBe('homolog');
expect(teamReportBody({ ...form, environments: 'production', stagingBranch: 'homolog' }).stagingBranch).toBeNull();
expect(teamReportBody({ ...form, environments: 'staging', stagingBranch: '  ' }).stagingBranch).toBeNull();
```
`test('the weekday shows only for weekly and the staging branch only when staging is included')`: render the form with `frequency: 'daily', environments: 'production'`. There is no `Day of the week` and no `Staging branch`, and `Production branch` is present. With `frequency: 'weekly', environments: 'staging'`, `Day of the week` and `Staging branch` are present and `Production branch` is absent. Follow how `reports.test.tsx` renders the tab today.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/pages/configuracao/reports.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

Add two `Select`s (frequency, environments), like the weekday `Select`, and a staging branch `Input`, like the production branch one. Show the weekday when weekly, the staging branch when `environments !== 'production'`, and the production branch when `environments !== 'staging'`. Hidden fields keep their form values.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test apps/web && bun run typecheck && bun run web:build`
Expected: PASS, and the build succeeds.

- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat(web): choose report frequency, environments and staging branch"
```

---

### Task 7: Docs and changelog

**Files:**
- Modify: `docs/site/admin/production-report.md`, `docs/site/pt-BR/admin/production-report.md`
- Modify: `docs/site/changelog.md`, `docs/site/pt-BR/changelog.md` (under Unreleased)

- [ ] **Step 1: Update the guide**

In both languages:
- The settings table gains Frequency (daily on the team's `workdays`, weekly on the chosen day), Environments and Staging branch.
- "How it works" says that staging items read "In staging since", and that a pull request already in production is not listed under staging.
- With both environments, one message has a staging block, then a production block.
- **Removed** is production only.
- Replace "weekly" where the page assumes it.

- [ ] **Step 2: Changelog**

One entry per language under Unreleased. Example (en): `- Team reports can be daily or weekly and can cover staging, production or both. See [Production report](/admin/production-report).`

- [ ] **Step 3: Verify**

Run: `SUPPORT_EMAIL=support@example.com bun run docs:build && bun run check-docs`
Expected: `docs: all checks passed`.

- [ ] **Step 4: Commit**

```bash
git add docs/site
git commit -m "docs: staging and daily production reports"
```

---

### Final check

Run: `bun run lint && bun run check-pins && bun run check-deps && bun run check-layers && bun run typecheck && bun test`
Expected: all pass (lint may show the 5 existing warnings that `dev` already has).
