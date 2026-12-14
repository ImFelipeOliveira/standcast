# Admin Setup Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guide a new admin through Standcast setup from the setup page alone, using an ordered Get started checklist, a `standcast.yml` template that works when committed, and docs that match the screen.

**Architecture:**
- A pure `setupSteps(status)` in the web app turns the existing `SetupStatus` into ordered steps. A `GetStarted` card renders them on the General tab, and the header badge derives its progress from the same steps.
- The template becomes one team, with the connected chat and the browser's timezone.
- No new endpoints. The only server change is adding `chat` to `SetupTeam`.

**Tech Stack:** Bun, TypeScript, React (apps/web, Vite, Tailwind, the repo's UI kit in `apps/web/src/components/ui`), bun:test.

**Spec:** `docs/superpowers/specs/2026-12-03-admin-setup-guide-design.md`

## Global Constraints

- No comments in code (CONTRIBUTING.md).
- All user-facing copy goes in both `apps/web/src/i18n/en.ts` and `apps/web/src/i18n/pt-BR.ts`, and every key exists in both.
- Docs change in `docs/site` and `docs/site/pt-BR` together. A person-visible change gets a bullet under `### Unreleased` in `docs/site/changelog.md` and `### Não lançado` in `docs/site/pt-BR/changelog.md`.
- No new dependencies. No new API endpoints.
- `localStorage` access is wrapped in try/catch, and the page renders correctly without it.
- Conventional Commits (`feat(web): …`, `docs: …`).
- Checks that must pass:
  - `bun run lint` (5 warnings and 1 info are pre-existing);
  - `bun run typecheck`;
  - `bun test` for the touched packages;
  - `bun run web:build` for web changes;
  - `bun run check-docs` for docs.

## Review Focus

- A Google Chat team whose `chat.channel` is not a linked space must leave the `chat` step `todo`, even when Slack is connected.
- An invalid config (`status: 'invalid'`) shows the `config` step as `error`, and the next step moves past it only when it is `done`.
- Non-admins see the steps and their states but no connect or create buttons.
- The badge count equals the counted steps marked `done`, and Linear counts only when a team uses it.
- A browser whose timezone is not a valid IANA name produces `UTC` in the template, never an empty value.

---

### Task 1: Setup steps logic

**Files:**
- Modify: `packages/orchestrator/src/modules/setup/get-setup-status.ts`. `SetupTeam` gains `chat: ChatProvider`, and `setupTeams` fills it from `team.chat.provider`.
- Create: `apps/web/src/pages/configuracao/setup-steps.ts`
- Modify: `apps/web/src/pages/configuracao/Connections.tsx`. `setupProgress` is re-exported from `setup-steps.ts` and computed there. Remove `chatConnected` if nothing else uses it.
- Test: `apps/web/src/pages/configuracao/setup-steps.test.ts`. Also update any orchestrator setup-status test that asserts `teams` objects (search `remindAt` in `packages/orchestrator/test`).

**Interfaces:**
- Produces:
  - `type SetupStepId = 'github' | 'chat' | 'config' | 'linear' | 'team'`
  - `type SetupStepState = 'done' | 'todo' | 'error'`
  - `type SetupStep = { id: SetupStepId; state: SetupStepState; counted: boolean }`
  - `setupSteps(status: SetupStatus): SetupStep[]`
  - `nextStep(steps: SetupStep[]): SetupStepId | null`: the first counted step that is not `done`.
  - `setupProgress(status: SetupStatus): { done: number; total: number }`: the counted steps.
  - `SetupTeam.chat: 'slack' | 'google-chat'`.

- [ ] **Step 1: Write the failing tests** in `setup-steps.test.ts`. Use a `status()` fixture builder with these defaults: no Slack, no spaces, unconfigured config, no teams, Linear not connected.
  - `github` is always `{ state: 'done', counted: true }`, and `team` is always last with `counted: false`.
  - With no teams: `chat` is `done` when Slack is connected, `done` when one Google Chat space is linked, and `todo` otherwise.
  - With a Slack team and a Google Chat team on `spaces/A`, Slack connected, and the linked spaces `[]`: `chat` is `todo`. With `spaces/A` linked, it is `done`.
  - `config`: `configured` gives `done`, `invalid` gives `error`, and `unconfigured` gives `todo`.
  - `linear` is absent when no team has `tracker: 'linear'`. With such a team: not connected gives `todo`, connected and `invalid: true` gives `error`, and connected and valid gives `done`.
  - `nextStep` returns `'chat'` when only `github` is done. It returns `'config'` when `chat` is done and `config` is `error`. It returns `null` when all counted steps are done.
  - `setupProgress` gives `{ done: 2, total: 3 }` with no Linear team, Slack connected and config unconfigured. It gives `total: 4` with a Linear team.
- [ ] **Step 2: Run** `bun test apps/web/src/pages/configuracao/setup-steps.test.ts`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement** `SetupTeam.chat`, `setup-steps.ts`, and `setupProgress` moved to `setup-steps.ts`. `Connections.tsx` and `ConfiguracaoPage.tsx` keep working by importing it from there.
- [ ] **Step 4: Run** `bun test apps/web packages/orchestrator/test/use-cases` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): compute ordered setup steps from the setup status`.

### Task 2: Get started card

**Files:**
- Create: `apps/web/src/pages/configuracao/GetStarted.tsx`
- Modify:
  - `apps/web/src/pages/configuracao/ConfiguracaoPage.tsx`: render `<GetStarted status={status} installationId={installationId} />` on the General tab, before `<Connections>`.
  - `Connections.tsx`: add `id`s on the Slack, Google Chat and Linear cards. `ConfigFile.tsx`: add an `id` on its card.
  - `apps/web/src/i18n/en.ts` and `pt-BR.ts`.
- Test: `apps/web/src/pages/configuracao/get-started.test.tsx`. Follow the render approach of `configuracao.test.tsx`.

**Interfaces:**
- Consumes `setupSteps`, `nextStep` and `SetupStep` from Task 1.
- Produces `GetStarted({ status, installationId }: { status: SetupStatus; installationId: number })`.
- Anchor ids: `setup-slack`, `setup-google-chat`, `setup-linear`, `setup-config`.
- The config step's action reuses the config card's action. Export a `ConfigAction({ status })` component from `ConfigFile.tsx` holding today's `action` logic, and use it in both places.

**Rendering:**
- Title: "Get started". When `nextStep` is `null`, the title is "Setup complete".
- An `<ol>` with one `<li>` per step. Each shows its number, title, state badge and description:
  - the next step: `variant="ok"`-style accent, label "Next";
  - `done`: "Done";
  - `error`: "Needs attention";
  - other `todo`: "To do".
- The next step's `<li>` has `aria-current="step"` and shows its action:
  - `chat`: for an admin, a Connect Slack link button (same URL as the Slack card), plus the Google Chat line linking to `#setup-google-chat`. A non-admin gets the line "An admin of your organization does this."
  - `config`: `ConfigAction` when unconfigured, or a link to `#setup-config` when invalid.
  - `linear`: Connect or Reconnect Linear for an admin, the same URL as the Linear card.
- The `team` step always shows the member guide URL, `${DOCS_URL}/members/getting-started` (pt-BR adds `/pt-BR`; use `docsUrl` or `DOCS_URL` from `apps/web/src/lib/links.ts`), a Copy button using the repo's existing copy helper (`copyText` in `apps/web/src/pages/history` if it is exported, otherwise `navigator.clipboard.writeText` in try/catch), and, for admins, a link to the People tab route.
- When complete, a "Hide" button stores `standcast.getStarted.hidden.<installationId>` = `'1'` in `localStorage` (try/catch), and the card then renders nothing. The read is also in try/catch, and hidden is false on error.
- Copy keys under `setup.start.*` in both languages. For example:
  - en `setup.start.config.description`: "Standcast reads your teams from standcast.yml in your organization's private .github-private repository. Private, so people's emails and chat ids stay out of public view."
  - pt-BR: "O Standcast lê os times do standcast.yml no repositório privado .github-private da sua organização. Privado, para os e-mails e ids de chat das pessoas não ficarem públicos."

- [ ] **Step 1: Write failing render tests:**
  - with only `github` done and admin true, the `chat` row has `aria-current="step"` and contains the Connect Slack link;
  - with admin false, there is no Connect Slack link and the "An admin of your organization does this" line is present;
  - with chat done and config unconfigured with the repo existing, the config row shows the "Create standcast.yml from the template" link;
  - with config invalid, the row shows "Needs attention" and a `#setup-config` link;
  - with all counted steps done, the title is "Setup complete" and the Hide button is present;
  - the `team` row always contains `members/getting-started`;
  - the pt-BR rendering uses the Portuguese strings and the `/pt-BR/members/getting-started` URL.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement** `GetStarted`, `ConfigAction`, the anchors and the i18n keys.
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck`, `bun run lint` and `bun run web:build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Get started checklist on the setup page`.

### Task 3: Template that works

**Files:**
- Modify: `apps/web/src/pages/configuracao/ConfigFile.tsx` (`standcastYmlTemplate`, and its call site), `apps/web/src/i18n/en.ts` and `pt-BR.ts` (`setup.config.templateHint`).
- Delete: `apps/api/src/web/config-template.ts` and `apps/api/test/config-template.test.ts`. They are dead: check that nothing imports them before deleting.
- Test: the existing template tests (search `standcastYmlTemplate` in `apps/web`), updated, plus new cases.

**Interfaces:**
- `standcastYmlTemplate(input: { login: string; teamName: string; lang: Lang; timezone: string; chat: { provider: 'slack' | 'google-chat'; channel: string } }): string`
- `browserTimezone(): string` returns `Intl.DateTimeFormat().resolvedOptions().timeZone` when it is non-empty and accepted by `new Intl.DateTimeFormat('en', { timeZone })`, and `'UTC'` otherwise.
- `templateChat(status: SetupStatus): { provider; channel }` gives `{ provider: 'google-chat', channel: status.googleChat.spaces[0].name }` when Slack is not connected and a space is linked, and `{ provider: 'slack', channel: '#daily' }` otherwise.

- [ ] **Step 1: Write failing tests:**
  - the template has exactly one `- name:` entry;
  - it contains `timezone: Europe/Lisbon` when given that timezone;
  - `templateChat` with no Slack and spaces `[{ name: 'spaces/AAA1', displayName: 'Daily' }]` gives the google-chat channel `spaces/AAA1`, and with Slack connected gives slack `#daily`;
  - `browserTimezone` returns `'UTC'` when `Intl` resolves an empty or invalid zone (stub `Intl.DateTimeFormat` for that case);
  - the template parses as valid with `parseConfig` from `@standcast/core`, for both providers.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `setup.config.templateHint` becomes:
  - en: "Change the channel to your team's channel and add your team's GitHub logins to members before committing."
  - pt-BR: "Troque o canal pelo canal do seu time e adicione os logins do GitHub do time em members antes de fazer o commit."
- [ ] **Step 4: Run** `bun test apps/web apps/api`, `bun run typecheck` and `bun run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): standcast.yml template with one team, the connected chat and the browser timezone`.

### Task 4: Setup pending page retries by itself

**Files:**
- Modify: `apps/web/src/pages/SetupPending.tsx`, `apps/web/src/i18n/en.ts` and `pt-BR.ts`.
- Test: the existing SetupPending or router test (search `SetupPending` in `apps/web/src`). If none exists, create `apps/web/src/pages/setup-pending.test.tsx`.

**Interfaces:**
- `SETUP_RETRY_MS = 3000` and `SETUP_MAX_RETRIES = 20`.
- The retry count is carried in the URL as `&retry=N`.
- `SetupPending({ installationId, retry }: { installationId: number; retry: number })`. The router passes `retry`, parsed from the query, defaulting to `0` and clamped to `0..20`.
- While `retry < 20`, a `setTimeout` of 3000 ms calls `window.location.assign('/setup?installation_id=N&resynced=1&retry=<retry+1>')`, cleared on unmount, and the body shows "Checking again…" (pt-BR: "Verificando de novo…").
- At 20, no timer, and the existing text and Refresh button stay.

- [ ] **Step 1: Write failing tests:**
  - with `retry` 0, the rendered output contains "Checking again";
  - with `retry` 20, it does not;
  - a pure helper `nextSetupUrl(installationId, retry): string | null` returns the URL with `retry=1` for 0 and `null` for 20.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, including the router change that passes `retry`.
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck` and `bun run web:build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the setup pending page checks again by itself`.

### Task 5: Docs match the screen

**Files:**
- Modify:
  - `docs/site/admin/install.md` and `docs/site/pt-BR/admin/install.md`;
  - `docs/site/admin/web-app.md` and `docs/site/pt-BR/admin/web-app.md`;
  - `docs/site/changelog.md` and `docs/site/pt-BR/changelog.md`.

- [ ] **Step 1: Rewrite `install.md` (en and pt-BR)** around the Get started checklist:
  - the heading says five steps: Install the GitHub App, Connect Slack or Google Chat, Create standcast.yml, Connect Linear (listed only when a team uses Linear), Bring your team;
  - the step names and order match the card's copy from Task 2;
  - describe the badge and the "Setup complete" state, and that the card can be hidden;
  - remove the side column and per-step icon claims, and the claims about Linear coming before standcast.yml and Google Chat coming last;
  - describe the new template (one team, connected chat, browser timezone) and the setup pending page that checks again by itself.
  - Keep the existing sections that are still true (config states, next steps), and keep the anchors other pages link to. Run `bun run check-docs`, which checks links and anchors.
- [ ] **Step 2: Update `web-app.md` (en and pt-BR):** Settings has five tabs: General, People and links, standcast.yml, API and webhooks, Reports. Admins see all of them; other members see General and Reports.
- [ ] **Step 3: Changelog bullets** (en and pt-BR, same news):
  - the Get started checklist with the next step and its action;
  - the template with one team, the connected chat and the browser timezone;
  - the setup pending page checking again by itself.
- [ ] **Step 4: Run** `bun run check-docs` and `bun run docs:build`. Expected: PASS.
- [ ] **Step 5: Commit** `docs: install guide follows the Get started checklist`.
