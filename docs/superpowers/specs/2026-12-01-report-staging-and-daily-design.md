# Production report: staging and daily reports

Date: 2026-12-01. Builds on `2026-11-24-production-report-design.md`.

## Intent

The production report tells sales and support, in plain language, what reached production. The same people also want to know what reached staging (homologação), so they can get ready before it goes live. Some teams also want the report every day instead of once a week.

Two changes to the team report settings:

1. **Frequency:** daily or weekly.
2. **Environments:** staging, production, or both. With both, one message lists staging and production in separate blocks.

Readers are the same for both environments (sales and support), so both go to the same channel, on the same schedule, in the same message.

## Goals

- A team chooses daily or weekly. Weekly keeps today's behavior (one weekday plus a time).
- A team chooses which environments the report covers: production (today's behavior), staging, or both.
- A team sets a staging branch when the report covers staging.
- Staging items read "In staging" and production items read "In production", in the message and in each item's reply.
- Existing team reports keep working unchanged: weekly, production only.

## Non-goals

- Separate schedules or channels per environment. The user confirmed that both environments go together.
- **Removed** items for staging. A revert in staging never produces a Removed entry.
- Per-environment cutoffs. One window per team covers both environments.
- Renaming the `production_*` tables, job names (`record-production-push`, `send-production-report`) or delivery kinds. Renaming them is churn with no user-visible effect.
- Tracking deploys any other way than pushes to a branch.

## Anti-goals

- A change shown as "In production" when it only reached staging. This misinforms sales.
- Items lost when a team switches frequency or environments.

## Constraints

- `production_pull_requests` stores one row per (installation, repository, number, branch). Staging rows fit as rows with the staging branch. Recording, the settle window and the cutoff already work per branch.
- Reports and deliveries are keyed by team and date (`production_reports` is unique on installation, team and date; the `production_report` delivery key is per team and date). One report per team per day fits a daily schedule.
- A team's `workdays` (default Monday to Friday) live in `standcast.yml` (`TeamConfig.workdays`).
- Settings change through `POST /app/.../teams/:team/report` (`teamReportBody` in `apps/api/src/routes/app.ts`) and `saveTeamReport` in `packages/orchestrator/src/modules/report/report-settings.ts`. The web form is `apps/web/src/pages/configuracao/ReportsTab.tsx`.
- Migrations are generated with drizzle-kit into `packages/db/migrations`.

## Approaches

1. **Extend the team report with frequency, environments and a staging branch; one message groups items by environment.** (Picked.) One schedule, one cutoff and one stored report per team per date. Each stored item gets an `environment`. The message renders an environment block, then the existing New, Fixed and Removed sections inside it. It matches what the user described: same readers, same channel, sent together.
2. **One team report per environment, each with its own schedule and channel.** More flexible: staging could be daily and production weekly. It doubles the settings screen and changes the unique key of `team_reports`, `production_reports` and the delivery keys. The user confirmed that both environments go together, so the flexibility is not needed.
3. **Keep one list and tag each item "(staging)".** The smallest change to the message builder. Readers cannot see at a glance what is live and what is not. That works against the anti-goal.

## Design

### Settings (`team_reports`)

New columns, through a drizzle migration:

| Column | Type | Default | Meaning |
| --- | --- | --- | --- |
| `frequency` | text, not null | `'weekly'` | `'daily'` or `'weekly'` |
| `environments` | text, not null | `'production'` | `'production'`, `'staging'` or `'both'` |
| `staging_branch` | text, null | null | Branch that means "in staging" |

The defaults keep existing rows weekly and production only.

Validation in `validateTeamReport`:

- `frequency` is `daily` or `weekly`.
- `weekday` is still required and stored, but is used only when weekly. Keeping it means switching back to weekly restores the chosen day.
- With `staging` or `both`, `stagingBranch` is required and follows the same rules as `productionBranch` (1 to 200 characters, no whitespace, no `refs/` prefix). With `both`, it must differ from `productionBranch`. With `staging` alone the production branch is hidden in the form, so the check does not apply.
- `productionBranch` stays required in every mode, so switching to production later needs no new input.

API body (`teamReportBody`) and the settings view (`TeamReportView['report']`) gain `frequency`, `environments` and `stagingBranch` (string or null).

### Recording

`listProductionBranches` returns the production branch of each enabled report, plus its staging branch when its `environments` is `staging` or `both`. `enqueueProductionPush` and `recordProductionPush` are unchanged: they already record by branch, and the nested-PR lookup already uses `job.branch` (feature PRs behind a `staging → main` release PR are found through the release PR's commits).

### Schedule

`enqueueProductionReportsIfDue`:

- weekly: due when `weekdayOf(date) === report.weekday` (today's check);
- daily: due when `weekdayOf(date)` is in `team.workdays`.

The time check (`isDue`) and the duplicate checks are unchanged. A daily report with nothing new posts nothing, as today.

### Building the report

One window per team, `(cutoffAt, windowEnd]`, as today.

1. Read the rows of each configured branch in the window: `listProductionPullRequests` once per branch, or once with a branch list.
2. Tag each row with its environment from its branch.
3. Drop a staging row when the same pull request (repository and number) has a production row recorded up to `windowEnd`, in this window or before it. This covers two cases: a pull request that reached both environments in one window, and `main` merged back into staging (after a hotfix, or to sync a squash release). A back-merge records new staging rows for the hotfix pull requests and for the `staging → main` release pull request, which are already live. Without this rule they would read "In staging" after the report already said "In production".
4. Production rows go through today's flow unchanged: member filter, internal filter, reverts (with **Removed** against earlier production items), card grouping and DeepSeek.
5. Staging rows go through the same member filter, internal filter, card grouping and DeepSeek. For reverts, a revert and its target in the same staging window both drop out (today's in-window rule). The revert pull request is never listed, and no Removed item is made.
6. Card grouping happens inside each environment. A card can therefore be one item in staging and another in production.

`ReportItem` (core) gets `environment?: 'staging' | 'production'`. When it is absent, the item is production, which keeps reports already stored readable. Earlier reports read for reverts use only their production items.

### Message

Titles (core i18n), chosen by `environments`:

| environments | pt-BR | en |
| --- | --- | --- |
| production | `Em produção · {team} · {from} a {to}` (today) | `Live in production · {team} · {from} to {to}` (today) |
| staging | `Em homologação · {team} · {from} a {to}` | `In staging · {team} · {from} to {to}` |
| both | `Homologação e produção · {team} · {from} a {to}` | `Staging and production · {team} · {from} to {to}` |

When `from` and `to` are the same date, which is common for daily reports, the title shows the date once.

With `both`, the message has a block heading per environment (`Em homologação` / `In staging`, then `Em produção` / `In production`), staging first, each with its New, Fixed and Removed sections. A divider separates the two blocks, because the message format has only one heading level (`packages/core/src/message.ts`). A block with no items is left out. With a single environment there is no block heading, because the title already says which one.

The message budget and the split into continued messages work as today. A continued message repeats the block heading of the block it continues. Every item index still appears exactly once.

Item reply: staging items say `Em homologação desde` / `In staging since` where production items say `Em produção desde` / `Live since`.

### Web

In `ReportsTab`:

- **Frequency** select: Daily / Weekly (pt-BR: Diário / Semanal). The weekday select shows only when weekly.
- **Environments** select: Production / Staging / Staging and production (pt-BR: Produção / Homologação / Homologação e produção).
- **Staging branch** input: shown when staging is included. The production branch input shows when production is included.

Hidden fields keep their values.

### Docs

Update `docs/site/admin/production-report.md` and its pt-BR copy: frequency, environments, staging branch, "In staging since", and the rule that a pull request already in production is not listed under staging. Add the changelog entry under Unreleased in `docs/site/changelog.md` and `docs/site/pt-BR/changelog.md` (CONTRIBUTING.md; the root `CHANGELOG.md` is written by release-please).

The DeepSeek prompt in `describe-item.ts` says "weekly report". Drop "weekly".

### Changing the settings

- Switching frequency loses nothing: the window still starts at the last cutoff.
- Adding an environment loses nothing. Its rows are recorded from when its branch is configured. If another team already records that branch, rows since the cutoff are included.
- Removing an environment drops its rows since the last report, because the team has one cutoff (per-environment cutoffs are a non-goal). The user chose to stop reporting that environment.

## Left to the builder

- Whether `listProductionPullRequests` takes a branch list or is called per branch.
- How the report builder is split for the per-environment pass, as long as production behavior and its tests stay as they are.
- Exact pt-BR and en strings beyond the ones above, in the style of the existing ones.
- Test layout, following the existing tests for each module.
