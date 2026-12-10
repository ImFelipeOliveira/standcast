# Google Chat Linking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Google Chat setup work without hand-offs. A mention re-issues the space link code, the code message links straight to the setup page, linked spaces are picked from a list, and a direct message to the app gives useful answers.

**Architecture:**
- The orchestrator's Google Chat event handler gets two new branches: a mention in a space that is not linked, and a direct message.
- The web app gets a `/link/google-chat-space` route and a `link_code` prefill on the setup page.
- The `standcast.yml` editor gets a space select.
- The existing link endpoint and code storage stay as they are.

**Tech Stack:** Bun, TypeScript, Drizzle/Postgres (`packages/db`), React and TanStack Router (`apps/web`), bun:test.

**Spec:** `docs/superpowers/specs/2026-12-03-google-chat-linking-design.md`

## Global Constraints

- No comments in code.
- Copy in en and pt-BR:
  - bot texts go in `packages/core/src/i18n.ts`, and both language maps must have the same keys;
  - web texts go in `apps/web/src/i18n/en.ts` and `pt-BR.ts`.
- Bot messages are plain text. A URL goes on its own line.
- No new dependencies and no new API endpoints.
- Docs change in `docs/site` and `docs/site/pt-BR` together, with changelog bullets under Unreleased / Não lançado.
- Conventional Commits.
- Checks: `bun run lint` (5 warnings and 1 info are pre-existing), `bun run typecheck`, `bun test` for the touched packages, and `bun run web:build` and `bun run check-docs` when relevant.

## Review Focus

- A mention in a linked space must still link the person, not issue a code.
- With an empty `appUrl`, the code message has no link line and no `undefined`.
- `/link/google-chat-space` with no `code` must not navigate to a settings URL carrying `link_code=`.
- The editor's space select must keep a channel value that is not in the linked list, such as an old config, and show it through "Other space name…".
- The DM answer must not reveal another person's logins, only those linked to the sender's own Google Chat user id.

---

### Task 1: A mention re-issues the code, and the code message carries a link

**Files:**
- Modify:
  - `packages/orchestrator/src/modules/chat/google-chat-events.ts`;
  - `packages/core/src/i18n.ts`: `googleChat.linkCode` in en and pt-BR, plus a new `googleChat.linkCodeNoUrl` without the URL line.
- Test: `packages/orchestrator/test/use-cases/` (find the existing Google Chat events test; search `handleGoogleChatEvent`).

**Interfaces:**
- `linkSpaceUrl(appUrl: string, code: string): string` returns `${appUrl}/link/google-chat-space?code=${code}`. Export it from `google-chat-events.ts`, next to `signInLinkUrl`.
- `issueLinkCode` uses `googleChat.linkCode` with `{ code, url }` when `deps.env.appUrl` is non-empty, and `googleChat.linkCodeNoUrl` with `{ code }` otherwise.

**Copy:**
- en `googleChat.linkCode`: "Standcast is in this space. To get digests here, an admin of your GitHub organization on Standcast opens this link and clicks Link space:\n{url}\nOr they paste this code in the Google Chat card of the setup page: {code}. The code is valid for 24 hours. To get a new one, mention me here."
- pt-BR `googleChat.linkCode`: "O Standcast está neste espaço. Para receber os consolidados aqui, um admin da sua organização do GitHub no Standcast abre este link e clica em Vincular espaço:\n{url}\nOu cola este código no card do Google Chat da página de setup: {code}. O código vale por 24 horas. Para receber outro, me mencione aqui."
- `googleChat.linkCodeNoUrl` is the same text without the link sentence and the URL line. It starts with "…an admin of your GitHub organization pastes this code in the Google Chat card of Standcast's setup page: {code}…".

- [ ] **Step 1: Write failing tests:**
  - a `MESSAGE` in a space that is not linked returns a reply whose text contains `/link/google-chat-space?code=`, and it is not `privateTo` anyone;
  - after a second mention, redeeming the first code fails and the second succeeds (use the existing `linkGoogleChatSpace` test helpers);
  - a `MESSAGE` in a linked space still links or answers the person, as before (keep the existing tests green);
  - with `appUrl: ''`, the reply has no `http` and no `undefined`;
  - `ADDED_TO_SPACE` text contains the URL line.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement.** In `handleGoogleChatEvent`, for `event.type === 'MESSAGE'` in a space, check `getLinkedGoogleChatSpaceInstallation(deps.db, space.name)`. If it returns `null`, return `issueLinkCode(deps, space)`. Otherwise, keep `linkFromSpace`. `CARD_CLICKED` keeps today's path.
- [ ] **Step 4: Run** `bun test packages/orchestrator packages/core` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(google-chat): a mention re-issues the space link code, and the code message links to the setup page`.

### Task 2: Organization picker route and code prefill

**Files:**
- Create: `apps/web/src/pages/GoogleChatSpaceLink.tsx`
- Modify:
  - `apps/web/src/router.tsx`: the new route `/link/google-chat-space`, and `link_code` in the settings route's `validateSearch`;
  - `apps/web/src/pages/configuracao/ConfiguracaoPage.tsx` and `Connections.tsx`: pass `linkCode` down to the Google Chat card's input as its initial value, and make sure the card has `id="setup-google-chat"`;
  - `apps/web/src/i18n/en.ts` and `pt-BR.ts`.
- Test: a new `apps/web/src/pages/google-chat-space-link.test.tsx`, plus a prefill case in `configuracao.test.tsx`.

**Interfaces:**
- `spaceLinkTarget(installations: { id: number }[], code: string): { kind: 'redirect'; to: string } | { kind: 'pick' } | { kind: 'none' }`:
  - an empty `code` gives `{ kind: 'none' }`;
  - one installation gives `redirect` to `/orgs/<id>/settings?link_code=<encoded code>`;
  - several give `pick`;
  - zero give `none`.
- `GoogleChatSpaceLink({ code, installations })` renders:
  - for `pick`: the title "Which organization should this Google Chat space join?" (pt-BR: "Em qual organização este espaço do Google Chat deve entrar?"), and one link per installation, labeled with the owner, to the settings URL with `link_code`;
  - for `none` with an installation-less session: the existing no-installations screen;
  - for `none` with an empty code: a short "This link is incomplete. Mention the Standcast app in the space to get a new one." (pt-BR equivalent).
- The settings route search gains `link_code?: string`. A non-empty value prefills the Link code input and scrolls the card into view. Use `scrollIntoView` in an effect, guarded for tests.

- [ ] **Step 1: Write failing tests:**
  - `spaceLinkTarget` covers all four cases;
  - the pick page lists both owners with hrefs containing `link_code=ABC12345`;
  - the setup page, rendered with `linkCode: 'ABC12345'`, has the Link code input with `value="ABC12345"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** For the redirect case, use the router's `redirect` in `beforeLoad` after `ensureQueryData(sessionQuery)`. Mirror how `/setup` and `/link/google-chat` are written.
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck`, `bun run lint` and `bun run web:build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Google Chat space link opens the setup page with the code filled in`.

### Task 3: Pick a linked space in the standcast.yml editor

**Files:**
- Modify: `apps/web/src/pages/configuracao/ConfigEditor.tsx`, `apps/web/src/i18n/en.ts` and `pt-BR.ts`.
- Test: `apps/web/src/pages/configuracao/config-editor.test.tsx`.

**Interfaces:**
- The editor receives `spaces: { name: string; displayName: string }[]`. Find where `ConfigEditor` is rendered (the settings `standcast.yml` tab route) and pass `status.googleChat.spaces` from the setup status query that route already uses, or call `useSetupStatus` there.
- `spaceChoice(channel: string, spaces): string`, a pure helper. It returns `channel` when it is in `spaces`, and `'other'` otherwise.

**Behavior:**
- For a `google-chat` team with `spaces.length > 0`: a select with one option per space, labeled `displayName (name)`, plus "Other space name…" / "Outro nome de espaço…". Choosing "Other" shows the existing text input.
- A current channel that is not in the list selects "Other" and shows the input with the value.
- With no spaces, today's text input stays.
- Switching the provider to `google-chat` sets the channel to `spaces[0].name` when there are spaces, and to `spaces/` otherwise.
- `editor.spaceHint`:
  - en: "Pick a space linked on the setup page, or type its name (spaces/…)."
  - pt-BR: "Escolha um espaço vinculado na página de setup, ou digite o nome (spaces/…)."

- [ ] **Step 1: Write failing tests:**
  - with spaces `[{ name: 'spaces/AAA1', displayName: 'Daily' }]`, the google-chat team renders an option "Daily (spaces/AAA1)";
  - a channel `spaces/OLD` renders "Other" selected and the input holding `spaces/OLD`;
  - `spaceChoice` cases;
  - provider switch presets `spaces/AAA1`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, using the repo's `Select` component from `apps/web/src/components/ui`, matching how other selects in `ConfigEditor.tsx` are built.
- [ ] **Step 4: Run** `bun test apps/web`, `bun run typecheck`, `bun run lint` and `bun run web:build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): pick a linked Google Chat space in the standcast.yml editor`.

### Task 4: Direct messages answer with link status

**Files:**
- Modify:
  - `packages/db/src/` (the module with `findMemberByIdentity`): add `findGoogleChatIdentities`;
  - `packages/orchestrator/src/modules/chat/google-chat-events.ts`;
  - `packages/core/src/i18n.ts`: new keys `googleChat.dmLinked` and `googleChat.dmNotLinked` in en and pt-BR. Remove `googleChat.useSpace` if nothing else uses it.
- Test: the db identity tests and the orchestrator Google Chat events test.

**Interfaces:**
- `findGoogleChatIdentities(db: Db, chatUserId: string): Promise<{ installationId: number; login: string }[]>` returns the members with a `google-chat` identity whose external id equals `chatUserId`, ordered by `installationId`, then `login`.
- DM language: the first row's installation, resolved through the same config language lookup the space replies use (`googleChatSpaceLanguage`, or the installation's operational config's first team `language`). `'en'` when there are no rows or no config.

**Copy:**
- en `googleChat.dmLinked`: "Reminders and blocker messages from Standcast will reach you here. You're linked as {logins}."
- pt-BR `googleChat.dmLinked`: "Lembretes e mensagens de impedimento do Standcast vão chegar aqui. Você está vinculado como {logins}."
- en `googleChat.dmNotLinked`: "Reminders and blocker messages from Standcast will reach you here once your account is linked. To link it, click Link my account under your team's digest, or mention me in your team's space."
- pt-BR `googleChat.dmNotLinked`: "Lembretes e mensagens de impedimento do Standcast vão chegar aqui quando a sua conta estiver vinculada. Para vincular, clique em Vincular minha conta embaixo do consolidado do time, ou me mencione no espaço do time."

- [ ] **Step 1: Write failing tests:**
  - a DM `MESSAGE` from a user linked as `alice` in one installation returns text containing `@alice` and "reach you here";
  - a DM from an unlinked user returns the not-linked text;
  - a user linked in two installations as `alice` and `alice2` gets both, joined by ", ";
  - another person's identity is never listed: seed bob with a different id, and his login must not appear;
  - `ADDED_TO_SPACE` in a DM behaves the same.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test packages/db packages/orchestrator packages/core` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(google-chat): direct messages say that reminders arrive there and show link status`.

### Task 5: Texts and docs

**Files:**
- Modify:
  - `packages/core/src/i18n.ts`: `googleChat.ambiguous`, `checkRun.publicIdentity.message`, `googleChat.notFound` with an `{email}` variant;
  - `packages/orchestrator/src/modules/chat/google-chat-events.ts`: pass `email` to the not-found text in `offerSignInLink`;
  - `apps/web/src/i18n/en.ts` and `pt-BR.ts`: `setup.teams.spaceNotLinked` and `setup.googleChat.instructions`;
  - `docs/site/admin/google-chat.md`, `docs/site/pt-BR/admin/google-chat.md`, `docs/site/troubleshooting.md`, `docs/site/pt-BR/troubleshooting.md`, and both changelogs.

**Copy (en; write pt-BR with the same meaning):**
- `googleChat.ambiguous`: "This email belongs to more than one GitHub account on Standcast, so I linked none of them. Ask an admin to set `google_chat` for you under `members` in standcast.yml, or keep the email only on your own GitHub account and sign in to Standcast again (ask Claude Code to sign in again, or run `standcast login`)."
- `checkRun.publicIdentity.message`: replace "the GitHub verified e-mail at standcast login and the Google Chat direct message" with "the verified GitHub email when people sign in, and Link my account in Google Chat".
- `googleChat.notFoundEmail`: "No Standcast account in this organization uses the email {email}. If your GitHub account uses another email, sign in with the link below." Use it in `offerSignInLink`, and keep `googleChat.notFound` for the case with no email.
- `setup.teams.spaceNotLinked`: "Team {team}: this Google Chat space ({reference}) is not linked to this organization yet. Add the Standcast app to the space, then open the link it posts or paste its code in the Google Chat card on this page. Mention the app in the space to get a new code."
- `setup.googleChat.instructions`: "Add the Standcast app to a Google Chat space; it posts a link and a code. Open the link or paste the code here. If the code expired, mention the app in the space to get a new one."

**Docs:**
- `google-chat.md` (en and pt-BR):
  - describe the code message with its link;
  - the organization picker;
  - the `link_code` prefill;
  - a mention re-issuing the code (remove "remove and re-add" advice);
  - the editor's space select;
  - the DM answers;
  - every quoted bot text updated to the new copy;
  - sign-in mentions say `/daily` in Claude Code or `standcast login`.
- `troubleshooting.md` (en and pt-BR): the Google Chat entry quotes the current `googleChat.notConnected` text.
- Changelog bullets, en and pt-BR, one per user-visible change: the mention re-issues the code, the link with the code filled in, the space picker, and the DM answers.

- [ ] **Step 1: Update or write failing tests:**
  - the not-found reply contains the email;
  - grep the tests for the old copy strings and update them.
- [ ] **Step 2: Implement** the copy and docs changes.
- [ ] **Step 3: Run** `bun test packages/core packages/orchestrator apps/web`, `bun run check-docs`, `bun run docs:build`, `bun run lint` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 4: Commit** `fix(google-chat): up-to-date sign-in and linking texts` and `docs: Google Chat linking with the code link, the space picker and DM answers`.
