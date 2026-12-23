# Short Daily Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The production report covers only the previous day and lists every change of that day in short lines, with production and staging apart.

**Architecture:** `sendProductionReport` computes the window from the report's date in the team's time zone instead of from the last sent report. After the items of an environment are written, `mergeItems` asks the model for lines that cover several items and stores each line on the items it covers. `buildProductionReport` renders one list per environment from those lines, or from the title of an item without one.

**Tech Stack:** Bun, TypeScript, zod, drizzle (Postgres via testcontainers in tests).

**Spec:** `docs/superpowers/specs/2026-12-22-short-daily-report-design.md`

## Global Constraints

- No comments in code.
- Repo text is in English, except pt-BR copy and the pt-BR docs pages. Commits are conventional.
- The repo is public. No customer names, repositories or report contents anywhere. Use `acme`, `alice` and generic branches.
- `LINE_MAX = 200` characters after `clean`, `LINE_ITEMS_MAX = 4` changes per line, `DESCRIBE_ATTEMPTS = 3`.
- No migration. `cutoffAt` and `WINDOW_SETTLE_MS = 60_000` stay.
- Before each commit: `bun run typecheck`, `bun run lint`, `bun run check-layers` and the test files the task touches.

## Review Focus

- A reply that skips a change, or puts the whole day in one line: each of those changes still appears, by its title (Task 3).
- The merge call fails for good: the report goes out with one title per change instead of losing the day (Task 3).
- A report turned on today: nothing is posted today, and tomorrow's report does not reach back before the report was turned on (Task 1).
- A day nobody reported because the report failed: the next report does not pick it up (Task 1).
- A report stored before this change, without `line`, reused by a retry: it renders by titles (Task 2).

---

### Task 1: The window is the previous day

**Files:**
- Modify: `packages/orchestrator/src/modules/report/send-production-report.ts`
- Test: `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Consumes: `previousWorkday`, `addCalendarDays`, `startOfLocalDay`, `localDate` from `@standcast/core`.
- Produces: `Context` with `windowStart: Date` and `windowEnd: Date`; nothing reads `report.cutoffAt` outside the function that computes them.

- [ ] **Step 1: Write the failing tests.** The team is in `America/Sao_Paulo` (UTC−3), so a local day starts at 03:00Z. Replace `SETTLED` with `WINDOW_END = new Date('2026-11-27T03:00:00.000Z')`.
  - `a daily report covers only the previous day, even after days without a report`: daily, cutoff 2026-11-20, job of Wednesday 2026-11-25. Pull requests recorded at `2026-11-24T02:59:59Z` (Monday) and `2026-11-25T03:00:01Z` (report day) are out; `2026-11-24T03:00:01Z` and `2026-11-25T02:59:59Z` are in. The posted title ends in `· Alpha · 2026-11-24`.
  - `a daily report on Monday covers Friday to Sunday`: job of 2026-11-30, pull requests on Thursday 26 (out), Friday 27, Sunday 29 (in), Monday 30 (out). The title has `2026-11-27 to 2026-11-29`.
  - `a weekly report covers the seven days before it`: job of 2026-11-27 with the cutoff moved back to 2026-11-01; `2026-11-20T02:59:59Z` is out, `2026-11-20T03:00:01Z` is in. The title has `2026-11-20 to 2026-11-26`.
  - `a report turned on today posts nothing and keeps its cutoff`: daily, cutoff `2026-11-25T11:00:00Z`, job of 2026-11-25, one pull request recorded the day before and one at `2026-11-25T11:30:00Z`. Nothing is posted, the delivery is `sent`, `cutoffAt` is unchanged, and the job of 2026-11-26 lists only the second one.
  - `a report set to midnight waits until the day before has settled`: time `00:00`, no job at `2026-11-25T03:00:30Z`, one job at `2026-11-25T03:01:00Z`.
  - In `only pull requests of team members…`, replace the two pull requests after the window with one recorded at `2026-11-27T03:00:01Z`.
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/send-production-report.test.ts`. Expect the new tests to FAIL.
- [ ] **Step 3: Implement.** `reportWindow(report: TeamReportRow, team: TeamConfig, date: string): { windowStart: Date; windowEnd: Date }`: the start is the later of `cutoffAt` and the start of the first covered day; the end is the later of the start of `date` and `windowStart`, which keeps the cutoff from moving back. The enqueue check skips a tick earlier than the start of the day plus `WINDOW_SETTLE_MS`. The title goes from `localDate(stored.windowStart)` to the day before `job.date`.
- [ ] **Step 4: Run** the same file. Expect PASS.
- [ ] **Step 5: Commit** `fix: report only the previous day`.

### Task 2: One short list per environment

**Files:**
- Modify: `packages/core/src/production-report.ts`, `packages/core/src/i18n.ts`
- Modify: `packages/orchestrator/src/modules/report/send-production-report.ts` (drop `KIND_ORDER` and the sort)
- Test: `packages/core/test/production-report.test.ts`, `packages/adapters/slack/test/render.test.ts`, `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Produces: `ReportItem.line?: string`. `buildProductionReport` keeps its signature. The order of `items` is the order of the lines.

- [ ] **Step 1: Write the failing tests** in core.
  - `production comes first, each environment is one list, and removed items have their own heading`: the plain text equals the whole expected message.
  - `items that share a line show it once, and an item without a line shows its title`.
  - `a line has no summary and no links`.
  - The two splitting tests stay, without links. The `item lines` block and the test about a line that fills the budget go away.
  - Slack: a report of 30 items titled `&` × 120 plus the index renders with no text ending in `…`, and every title is there.
- [ ] **Step 2: Run** the three files. Expect FAIL.
- [ ] **Step 3: Implement.** A section is `{ environment, removed, lines }`. The text of an item is `item.line ?? item.title`, once per section. Delete `line`, `lineText`, `linkInlines`, `fitted`, `KINDS` and the texts `report.section.new` and `report.section.fixed`. `report.env.both` becomes `Production and staging` and `Produção e homologação`.
- [ ] **Step 4: Run** the three files. Expect PASS.
- [ ] **Step 5: Commit** `fix: list the report's changes in one short list per environment`.

### Task 3: Changes about the same subject share a line

**Files:**
- Modify: `packages/orchestrator/src/modules/report/describe-item.ts`, `packages/orchestrator/src/modules/report/send-production-report.ts` (`describeAll` returns the merged items)
- Test: `packages/orchestrator/test/describe-item.test.ts`, `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Consumes: `ReportItem.line` from Task 2.
- Produces: `mergeItems(model: TextModel, items: ReportItem[], lang: Language): Promise<ReportItem[]>`, `LINE_MAX`, `LINE_ITEMS_MAX`. The attempts loop of `describeItem` becomes `withAttempts`, used by both.

- [ ] **Step 1: Write the failing tests.** For five items A to E:
  - `items covered by a line carry it, in the order of the lines`: `{"lines":[{"items":[3,1],"text":"Printing: …"},{"items":[2],"text":"…"}]}`.
  - `an item no usable line covers keeps its title, at the end`: a skipped number, an unknown number, an empty text, a text over `LINE_MAX`, and a line with 5 items.
  - `an item in two lines goes in the first`.
  - `links and contacts are removed from a line`.
  - `a merge that keeps failing returns the items as they were`: bad JSON and `timeout` after 3 calls, `rejected_key` after 1. An error that is not a `TextModelError` is thrown.
  - `fewer than two items need no call`.
  - `the prompt numbers the changes, marks them as data and names the language`, and a `</changes>` in a title cannot close the tag.
  - Use case: `changes about the same subject share a line in the message` for production and staging, and `a merge that fails still sends every change`.
- [ ] **Step 2: Run** both files. Expect FAIL.
- [ ] **Step 3: Implement** as in the spec's Merging section.
- [ ] **Step 4: Run** both files. Expect PASS.
- [ ] **Step 5: Try the prompt** on a list of about 30 made-up changes with a small model and read the lines. Adjust the wording if a change is missing from the text.
- [ ] **Step 6: Commit** `feat: merge related changes into one line of the report`.

### Task 4: Every failed report is logged

**Files:**
- Modify: `packages/orchestrator/src/modules/report/send-production-report.ts`
- Test: `packages/orchestrator/test/use-cases/send-production-report.test.ts`

**Interfaces:**
- Produces: one log label, `production report failed`, with `team` and `reason`. It replaces `production report skipped: no model`.

- [ ] **Step 1: Write the failing test** `a report that fails is logged with the team and the reason`, for no model, no chat connection, a GitHub error and a model timeout.
- [ ] **Step 2: Run** the file. Expect FAIL.
- [ ] **Step 3: Implement** one local `fail(error: unknown, reason: string)` that logs and calls `failDelivery`, used by the four failure paths.
- [ ] **Step 4: Run** the file. Expect PASS.
- [ ] **Step 5: Commit** `fix: log every production report that fails`.

### Task 5: Docs

**Files:**
- Modify: `docs/site/admin/production-report.md`, `docs/site/pt-BR/admin/production-report.md`, `docs/site/changelog.md`, `docs/site/pt-BR/changelog.md`

- [ ] **Step 1: Update both pages** where they describe the window, a failed report, the message, and what DeepSeek does. Nothing may still say that the next report covers a failed day.
- [ ] **Step 2: Add one bullet** under `Unreleased` and `Não lançado`.
- [ ] **Step 3: Run** `bun run check-docs` and `SUPPORT_EMAIL=support@example.com bun run docs:build`. Expect no problems.
- [ ] **Step 4: Commit** `docs: describe the short daily report`.
