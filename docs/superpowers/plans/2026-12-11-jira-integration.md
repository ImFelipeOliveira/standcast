# Jira Cloud Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teams on Jira Cloud get what Linear teams get today: issues in the draft, the pending panel, stale-card suggestions, blocker routing, `KEY-123` labels and production report text. An admin connects Jira once, and people are linked without editing `standcast.yml`.

**Architecture:**
- A new `@standcast/jira` adapter calls Jira REST v3 over `fetch`, the same way the Linear adapter does.
- The orchestrator gets a provider-neutral tracker layer (`modules/tracker`), with a `JiraTracker` next to the `LinearTracker`.
- The Jira connection, with rotating refresh tokens, lives in a new `modules/jira`. So do three ways of linking people: by email, by the person linking their own account in the browser (self-link), and by `standcast.yml`.
- A daily job reports stored account ids to Atlassian when their cycle is due. Pruning deletes Jira links 14 days after a connection breaks.
- The web app, CLI, `/daily` skill and docs present Jira as available.

**Tech Stack:** Bun, TypeScript, zod 4, Hono, drizzle + Postgres, pg-boss, React (apps/web), VitePress.

**Spec:** `docs/superpowers/specs/2026-12-11-jira-integration-design.md`

## Global Constraints

- **Branch:** `feat/jira`, in the worktree `.worktrees/jira`. The PR targets `dev`.
- **Code style:** no comments in code, none at all.
- **Language:** commits, PR text and engineering docs are in English, with conventional commits.
- **Public repo:** examples use `acme`, `acme.atlassian.net`, project `ENG`, and people `alice`, `bruno-dev` and `chris`. Never use a real customer or person.
- **Scope:** Jira Cloud only, so card URLs are on `https://<site>.atlassian.net`. Standcast never writes to Jira.
- **Atlassian endpoints:**
  - authorize: `https://auth.atlassian.com/authorize`
  - token: `https://auth.atlassian.com/oauth/token`
  - sites: `https://api.atlassian.com/oauth/token/accessible-resources`
  - REST base: `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3`
  - identity: `https://api.atlassian.com/me`
  - account reports: `https://api.atlassian.com/app/report-accounts/`
- **Scopes:** the admin connection and self-link ask for the same scopes, `read:jira-work read:jira-user read:me offline_access`. Atlassian keeps one grant per app per account, and a narrower consent would override a wider one: an admin linking themselves with `read:me` alone would break the admin connection. Self-link keeps no token.
- **Every Jira HTTP call:** a 10-second timeout, explicit `fields`, and at most 50 results.
- **Environment variables:** `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` are optional on the api and the worker, but must be set together. Without them, Jira is "not available on this server" and nothing else changes.
- **`standcast.yml`:**
  - For a Jira tracker, `team` is a project key matching `^[A-Z][A-Z0-9_]{1,9}$`.
  - `members.<login>.jira` holds an Atlassian account id.
- **Public API changes are additive only:**
  - tracker link provider `jira`;
  - link source `self`;
  - draft warning sources `jira_activity`, `jira_pending` and `jira_plan`;
  - warning code `query_failed`.

  The Linear names stay as they are.
- **Personal data:**
  - Report every stored account id to Atlassian in batches of 90, following `Cycle-Period` (7 days by default).
  - Delete an installation's Jira links 14 days after its connection became invalid.
- **Docs:** every user-facing docs page changes in English and in `docs/site/pt-BR/` together.
- **Checks before each commit:** `bun test <touched test files>`, `bun run lint` and `bun run typecheck`. The orchestrator use-case, db and API tests run Postgres through testcontainers and need Docker running.

## Rulings on the spec

The plan departs from the spec in these points. Each keeps the spec's intent, and each is listed again in the handoff.

1. **Self-link is tied to a browser session.** It is not a URL made by `POST /v1/me/links/jira`.
   - **The flow:**
     - The person opens `GET /connect/jira/me?org=<login>` while signed in to the web app. If they are not signed in, they sign in with GitHub first and come back.
     - The signed state carries a hash of their web session and expires in 10 minutes, the existing `STATE_TTL_MS`. Atlassian's authorization code can be used only once, so the flow is single-use.
     - `standcast link jira` and the account page both open that URL.
   - **Why:** a URL made from the CLI could be finished with someone else's Atlassian account. That would link the wrong account to the member (the cross-site request forgery that can hit any OAuth account-linking flow).
2. **"Not linked" uses the existing link line, not a new `not_linked` warning.**
   - The draft already carries `links.tracker` with `status: missing`, and the skill already turns that into one line.
   - Jira gets its own sentence. A warning as well would say the same thing twice.
3. **The blocking link type is read from each issue link's own `type`.** The match is the name `Blocks`, or else the inward text `is blocked by`. So there is no link-type call and no cache for it. Priorities are still cached for 24 hours.
4. **Lookups by key use `POST /rest/api/3/issue/bulkfetch` instead of `key in (...)` JQL.** Bulkfetch is documented to leave out issues that are missing or hidden, without failing the call; JQL's behavior with a missing key is only described in a 2021 forum post.
5. **A JQL `400` becomes the draft warning code `query_failed`.** A common cause is a project key the connecting account cannot see. The rest of the draft still loads.
6. **A config override for a closed account is removed from Standcast's stored copy of the config.**
   - The People tab then shows that person as not linked.
   - A separate setup notice would mean keeping the closed account id.
7. **`jira_coming_soon` is removed with no alias.** The web app and the API ship in the same release.

## Review Focus

1. **Emails hidden for everyone, the usual Jira Cloud setting.**
   - The email job links nobody and never deletes a self link.
   - The person still sees a line asking them to run `standcast link jira`.
   - Tests: Task 10 (`a hidden email links nobody and keeps a self link`), Task 13 (`a Jira team shows the person's Jira link and its source`) and Task 16 (skill sentence).
2. **A planned or blocking issue that was deleted, moved or cannot be seen.** Only that issue is unknown; the rest of the lookup and the draft still work. Tests: Task 6 (`a missing or unassigned issue is not ok`) and Task 7 (`a blocker that cannot be read is skipped`).
3. **The team's project key is wrong, or the connecting account cannot see it.** Jira answers `400`. The draft shows one `query_failed` warning per Jira source, and GitHub activity still loads. Tests: Task 5 (`400 answers carry Jira's messages`) and Task 11 (`a Jira query error becomes a query_failed warning`).
4. **Two processes refresh the Jira token at the same moment.** One code exchange happens, the rotated refresh token is stored, and the connection stays valid. Test: Task 8 (`two concurrent reads refresh once`).
5. **One Jira issue pasted in two URL forms (a board's `selectedIssue` link and `/browse/`).** It is labeled `ENG-42`, routed once and matched by the plan check. Tests: Task 2 (digest, plan targets, `normalizeRefUrl`).

## File map

| Path | Responsibility |
| --- | --- |
| `packages/core/src/card-ref.ts` | `parseCardUrl`: Linear and Jira card URLs, with Jira normalized to `/browse/KEY` |
| `packages/db/src/repo/jira.ts` | Jira links with their source, site choices waiting for an admin, report due dates, purges |
| `packages/adapters/jira/src/client.ts`, `errors.ts` | HTTP client, error mapping, rate-limit signals |
| `packages/adapters/jira/src/oauth.ts` | Authorize URL, code exchange, refresh, sites, `/me` |
| `packages/adapters/jira/src/search.ts`, `priorities.ts`, `plan.ts` | Searches for the draft and the plan check |
| `packages/adapters/jira/src/issue.ts`, `users.ts`, `report.ts` | Issue owners and text, email search, account reports |
| `packages/orchestrator/src/modules/tracker/` | `ProjectTracker` port, `createTrackerFor` dispatcher, `teamForProvider` |
| `packages/orchestrator/src/modules/jira/` | Access and refresh, connect, site choice, disconnect, linking, self-link, tracker, reports |
| `apps/cli/src/commands/link.ts` | `standcast link jira` |
| `docs/jira-app.md` | Operator runbook for the Atlassian app |

---

### Task 1: Confirm the Atlassian API facts

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-jira-integration-design.md`, the section "To verify in the first task of the plan"

**Interfaces:**
- Produces: a "Verified facts" section that the controller reads before Task 5. Wherever a fact differs from what Tasks 5–14 assume, add `Plan impact: Task <n>: <change>` under it.

- [ ] **Step 1: Answer each question from Atlassian's developer documentation (developer.atlassian.com), with its source URL**
  1. **OAuth 2.0 (3LO):**
     - May an authorization request ask for a subset of the app's scopes, such as `read:me` alone?
     - What does the token endpoint return when a refresh token is reused after rotation, or revoked? Give the status and the `error` value.
     - What fields does each `accessible-resources` entry have (`id`, `name`, `url`, `scopes`)?
  2. **`GET /rest/api/3/search/jql`:**
     - Parameters: `jql`, `fields`, `maxResults`, `nextPageToken`.
     - Response: `issues`, `nextPageToken`, `isLast`.
     - Is `statuscategorychangedate` returned as a field?
     - Is `status.statusCategory.key` one of `new`, `indeterminate` and `done`?
  3. **JQL forms:**
     - relative dates: `updated >= -2880m`;
     - status category ids: `statusCategory = 4` (To Do is 2, In Progress 4, Done 3);
     - priority ids: `priority in (1, 2)`.
  4. **Priorities:** which endpoint lists them now (`GET /rest/api/3/priority/search`, or whatever replaced `GET /rest/api/3/priority`), and does it return them highest first?
  5. **`POST /rest/api/3/issue/bulkfetch`:**
     - its scope and its key limit;
     - `issueErrors` for missing keys;
     - whether `key in (...)` JQL fails when one key does not exist.
  6. **`GET /rest/api/3/user/search?query=<email>`:** is `emailAddress` present only when visible, and what is `accountType`?
  7. **`GET https://api.atlassian.com/me` with `read:me`:** the `account_id` field.
  8. **Personal data reporting API for 3LO apps:**
     - Which token authorizes `POST /app/report-accounts/`?
     - What are the request and response bodies, and is the answer `204` when nothing changed?
     - What does `Cycle-Period` mean, and in what unit?
     - May the account id of a closed account be kept?
- [ ] **Step 2: Rewrite the spec section** as "Verified facts (<date>)", one line per question with the answer and URL, plus `Plan impact` lines where needed.
- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/specs/2026-12-11-jira-integration-design.md
git commit -m "docs: record verified Atlassian API facts for the Jira integration"
```

### Task 2: Jira card URLs

**Files:**
- Create: `packages/core/src/card-ref.ts`
- Modify:
  - `packages/core/src/index.ts`
  - `packages/core/src/digest.ts:6,22-26`
  - `packages/core/src/daily-plan.ts:4,50-56,78-86`
  - `packages/orchestrator/src/modules/delivery/events.ts:57-72`
  - `packages/orchestrator/src/modules/report/report-items.ts:11-58`
  - `apps/cli/src/draft/work-items.ts:2,28-31,93-98`
  - `apps/web/src/pages/hoje/refLabel.ts`
- Test:
  - `packages/core/test/card-ref.test.ts` (new)
  - `packages/core/test/digest.test.ts`
  - `packages/core/test/daily-plan.test.ts`
  - `packages/orchestrator/test/events.test.ts`
  - `packages/orchestrator/test/report-items.test.ts`
  - `apps/cli/test/draft/work-items.test.ts`
  - `apps/web/src/pages/hoje/refLabel.test.ts` (create if missing)

**Interfaces:**
- Produces (exported from `@standcast/core`):

```ts
export type TrackerProvider = 'linear' | 'jira';
export type ParsedCard = { provider: TrackerProvider; workspace: string; identifier: string; url: string };
export function parseCardUrl(url: string): ParsedCard | null;
export function jiraIssueUrl(host: string, key: string): string;
```

- **Jira URLs:**
  - Only `https:`, and the lowercased host must match `^[a-z0-9][a-z0-9-]*\.atlassian\.net$`.
  - The key comes from one of three places: `/browse/<KEY>`; the last path segment of a path starting with `/jira/`; or the `selectedIssue` query parameter.
  - A key matches `^[A-Za-z][A-Za-z0-9_]+-\d+$` and is uppercased.
  - `workspace` is the host. `url` is `jiraIssueUrl(host, key)`, which is `https://<host>/browse/<KEY>`.
- **Linear URLs:** the same match as `parseLinearIssueUrl`. `workspace` is as written in the URL, and `url` is the trimmed input. `parseLinearIssueUrl` stays, because the Linear adapter uses it. Every other caller listed above switches to `parseCardUrl`.
- **`normalizeRefUrl`** returns `parsed.url` for Jira cards, so every form of one issue gives one blocker route id.
- **`cardIdentifiers`:**
  - also finds `https://<site>.atlassian.net/...` URLs in pull request text and returns `{ identifier, workspace: host }`;
  - runs the bare-key scan on the text with both kinds of URL removed.
- **The web app** keeps its own copy, because it does not bundle `@standcast/core`. Add `jiraLabel(url)` to `refLabel.ts`, accepting the same three forms.

- [ ] **Step 1: Write the failing tests**

```ts
const ENG_42 = { provider: 'jira', workspace: 'acme.atlassian.net', identifier: 'ENG-42', url: 'https://acme.atlassian.net/browse/ENG-42' };

test('every Jira Cloud form of an issue parses to its browse URL', () => {
  for (const url of [
    'https://acme.atlassian.net/browse/ENG-42',
    'https://Acme.atlassian.net/browse/eng-42/?focusedCommentId=10',
    'https://acme.atlassian.net/jira/software/c/projects/ENG/issues/ENG-42',
    'https://acme.atlassian.net/jira/servicedesk/projects/ENG/queues/custom/1/ENG-42',
    'https://acme.atlassian.net/jira/software/projects/ENG/boards/3?selectedIssue=ENG-42',
  ]) expect(parseCardUrl(url)).toEqual(ENG_42);
});

test('other hosts and pages without an issue are not cards', () => {
  for (const url of [
    'http://acme.atlassian.net/browse/ENG-42',
    'https://acme.atlassian.net.evil.com/browse/ENG-42',
    'https://jira.acme.com/browse/ENG-42',
    'https://acme.atlassian.net/jira/software/projects/ENG/boards/3',
    'https://acme.atlassian.net/browse/ENG',
  ]) expect(parseCardUrl(url)).toBeNull();
});

test('Linear issue URLs keep their workspace and URL', () => {
  expect(parseCardUrl(' https://linear.app/acme/issue/eng-12/fix-login ')).toEqual({
    provider: 'linear', workspace: 'acme', identifier: 'ENG-12', url: 'https://linear.app/acme/issue/eng-12/fix-login',
  });
});
```

In the existing test files:
- `digest.test.ts`, test `a Jira card is labeled with its key`: a blocker whose ref is the board form above renders the label `ENG-42`.
- `daily-plan.test.ts`, test `two forms of one Jira issue make one plan target`: `planTargets` over the browse form and the board form gives one card, with `key: 'card:acme.atlassian.net/ENG-42'`.
- `events.test.ts`, test `every form of a Jira issue normalizes to its browse URL`: `normalizeRefUrl` of the board form and of `https://ACME.atlassian.net/browse/eng-42` both equal `https://acme.atlassian.net/browse/ENG-42`.
- `report-items.test.ts`, test `Jira URLs in pull request text are card references`: `cardIdentifiers('Closes https://acme.atlassian.net/browse/ENG-42.')` equals `[{ identifier: 'ENG-42', workspace: 'acme.atlassian.net' }]`.
- `work-items.test.ts`, test `Jira cards group with sessions that name their key`: a `card_done` activity at `https://acme.atlassian.net/browse/ENG-42`, plus a session whose title names `ENG-42`, make one work item with key `card:ENG-42`.
- `refLabel.test.ts`, test `Jira URLs are labeled with their key`: the board form gives `ENG-42`.

- [ ] **Step 2: Run the tests and see them fail**

Run: `bun test packages/core/test/card-ref.test.ts packages/core/test/digest.test.ts packages/core/test/daily-plan.test.ts packages/orchestrator/test/events.test.ts packages/orchestrator/test/report-items.test.ts apps/cli/test/draft/work-items.test.ts apps/web/src/pages/hoje`
Expected: FAIL (`parseCardUrl` is not exported).

- [ ] **Step 3: Implement `card-ref.ts` and switch the callers**

- [ ] **Step 4: Run the same command**
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core apps/cli/src/draft apps/cli/test/draft apps/web/src/pages/hoje packages/orchestrator/src/modules/delivery/events.ts packages/orchestrator/src/modules/report/report-items.ts packages/orchestrator/test/events.test.ts packages/orchestrator/test/report-items.test.ts
git commit -m "feat(core): parse Jira Cloud issue URLs as cards"
```

### Task 3: Jira rules in `standcast.yml`

**Files:**
- Modify: `packages/core/src/config.ts:99-104,140-141`
- Test: `packages/core/test/config.test.ts`

**Interfaces:**
- Produces: `parseConfig` rejects a Jira tracker team that is not a project key, and a `members.<login>.jira` that is not an account id.
- **The rules:**
  - For a Jira tracker, `team` must match `^[A-Z][A-Z0-9_]{1,9}$`. This applies only when `provider` is `jira`.
  - `members.<login>.jira` must match `^[A-Za-z0-9:-]{10,128}$`.
- **The error messages, word for word:**
  - `team must be a Jira project key such as ENG`, at path `teams.<i>.tracker.team`;
  - `jira must be an Atlassian account id`, at path `members.<login>.jira`.

- [ ] **Step 1: Write the failing tests** (use the file's `toYaml` and `team` helpers)

```ts
test('a Jira tracker team must be a project key', () => {
  const bad = parseConfig(toYaml([team({ tracker: { provider: 'jira', team: 'eng' } })]));
  expect(bad.ok).toBe(false);
  if (bad.ok) return;
  expect(bad.errors[0]).toEqual({ path: 'teams.0.tracker.team', message: expect.stringContaining('team must be a Jira project key such as ENG') });
  expect(parseConfig(toYaml([team({ tracker: { provider: 'jira', team: 'ENG' } })])).ok).toBe(true);
  expect(parseConfig(toYaml([team({ tracker: { provider: 'linear', team: 'eng-core' } })])).ok).toBe(true);
});

test('a Jira member override must be an Atlassian account id', () => {
  for (const id of ['557058:f58131cb-b67d-43c7-b30d-6b58d40bd077', '5b10a2844c20165700ede21g']) {
    expect(parseConfig(JSON.stringify({ teams: [team()], members: { alice: { jira: id } } })).ok).toBe(true);
  }
  const bad = parseConfig(JSON.stringify({ teams: [team()], members: { alice: { jira: 'alice@acme.com' } } }));
  expect(bad.ok).toBe(false);
  if (bad.ok) return;
  expect(bad.errors[0]?.path).toBe('members.alice.jira');
  expect(bad.errors[0]?.message).toContain('jira must be an Atlassian account id');
});
```

The existing test `still parses tracker provider jira` keeps `team: 'BE'`, which is valid.

- [ ] **Step 2: Run** `bun test packages/core/test/config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two rules in `config.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/core/src/config.ts packages/core/test/config.test.ts
git commit -m "feat(core): check Jira project keys and account ids in standcast.yml"
```

### Task 4: Storage for Jira links, site choices and reports

**Files:**
- Modify: `packages/db/src/schema.ts:85-109`
- Create:
  - the migration `packages/db/migrations/0026_*.sql`, generated with `bun run --cwd packages/db generate`;
  - `packages/db/src/repo/jira.ts`.
- Modify:
  - `packages/db/src/index.ts`, to export `./repo/jira`;
  - `packages/db/src/repo/connections.ts:17-59`, for `saveConnection` and a new `deleteConnection`;
  - `packages/db/src/repo/members.ts:345-360`, so `listMemberIdentities` also returns `source`.
- Test: `packages/db/test/jira.test.ts` (new) and the existing connections test file in `packages/db/test`.

**Interfaces:**
- **Schema changes:**
  - `memberIdentities` gains `source: text('source').$type<IdentitySource>()`, which is nullable; existing rows stay null.
  - `memberIdentities` gains `updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()`.
  - `connections` gains `reportDueAt: timestamp('report_due_at', { withTimezone: true })`.
  - A new table `pendingConnections`, with primary key `(installationId, provider)`. Its columns are `installationId` (references installations, on delete cascade), `provider`, `secretCiphertext`, `choices` (`jsonb`, typed `SiteChoice[]`), `expiresAt` and `createdAt`.
- **Produced by `repo/jira.ts`:**

```ts
export type IdentitySource = 'email' | 'self';
export type SiteChoice = { cloudId: string; name: string; host: string };
export type JiraWrite = 'written' | 'kept' | 'taken' | 'not_connected';
export function writeJiraIdentity(db: Db, input: { installationId: number; memberId: string; accountId: string; source: IdentitySource }): Promise<JiraWrite>;
export function clearJiraEmailIdentity(db: Db, installationId: number, memberId: string): Promise<void>;
export function listJiraIdentities(db: Db, installationId: number): Promise<{ memberId: string; login: string; accountId: string; source: IdentitySource | null; updatedAt: Date }[]>;
export function deleteJiraIdentitiesByAccount(db: Db, installationId: number, accountIds: string[]): Promise<number>;
export function deleteProviderIdentities(db: Db, installationId: number, provider: Provider): Promise<void>;
export function deleteIdentitiesOfInvalidConnections(db: Db, provider: Provider, invalidBefore: Date): Promise<number>;
export function removeJiraOverrides(db: Db, installationId: number, accountIds: string[]): Promise<string[]>;
export function savePendingConnection(db: Db, input: { installationId: number; provider: Provider; secret: string; choices: SiteChoice[]; expiresAt: Date }, key: Uint8Array): Promise<void>;
export function getPendingConnection(db: Db, installationId: number, provider: Provider, key: Uint8Array, now: Date): Promise<{ secret: string; choices: SiteChoice[] } | null>;
export function deletePendingConnection(db: Db, installationId: number, provider: Provider): Promise<void>;
export function pruneExpiredPendingConnections(db: Db, now: Date): Promise<number>;
export function listConnectionsDueForReport(db: Db, provider: Provider, now: Date): Promise<number[]>;
export function setReportDueAt(db: Db, installationId: number, provider: Provider, at: Date): Promise<void>;
```

- In `connections.ts`:
  - `export function deleteConnection(db: Db, installationId: number, provider: Provider): Promise<void>`;
  - `saveConnection` no longer deletes identities when the provider is `jira` and the site changes.
- **`writeJiraIdentity`, in one transaction:**
  1. Lock the Jira connection row `for share`. If there is none, or it is invalidated, return `'not_connected'`.
  2. Take `pg_advisory_xact_lock(hashtext('identity:<installationId>:jira:<accountId>'))`.
  3. If another member of the installation holds `accountId`, return `'taken'`.
  4. If the member's current row has source `self` and the input source is `email`, return `'kept'`.
  5. Otherwise, upsert `{ externalId: accountId, source, updatedAt: now() }` and return `'written'`.
- **The other functions:**
  - `clearJiraEmailIdentity` deletes the member's Jira row only when its source is `email`.
  - `removeJiraOverrides` locks the installation row and deletes `members.<login>.jira` from the stored config wherever it equals one of `accountIds`. It returns the affected logins, lowercased.
  - `deleteIdentitiesOfInvalidConnections` deletes the `provider` identities of installations whose connection for that provider has `invalidated_at < invalidBefore`.
  - `listConnectionsDueForReport` returns the installation ids with a valid connection for `provider` where `report_due_at` is null or not after `now`.

- [ ] **Step 1: Write the failing tests** in `packages/db/test/jira.test.ts`:
  - `an email match is stored and an account linked to someone else is refused`: alice's email write of account `acc-1` returns `'written'`; bruno-dev's self write of `acc-1` returns `'taken'`.
  - `an email match never replaces a self link`: alice self-links `acc-1` (`'written'`); alice's email write of `acc-2` returns `'kept'`; the row still holds `acc-1` with source `self`.
  - `clearing an email match keeps a self link`.
  - `writes need a valid Jira connection`: after `markConnectionInvalid`, `writeJiraIdentity` returns `'not_connected'`.
  - `Jira links survive a change of site but Linear links do not`: `saveConnection` with a new `externalId` keeps the Jira identities and deletes the Linear ones.
  - `Jira links of a connection broken for more than 14 days are deleted`: connections invalidated 15 days ago, 13 days ago, and a valid one. Only the first installation loses its links.
  - `pending site choices expire`: `getPendingConnection` returns `null` after `expiresAt`, and `pruneExpiredPendingConnections` deletes the row.
  - `closed accounts are removed from the stored config`: `removeJiraOverrides` returns `['alice']`. The stored config no longer has `members.alice.jira`, and alice's other overrides stay.
  - `connections due for a report`: null due → listed, a future due date → not listed, invalidated → not listed.
- [ ] **Step 2: Run** `bun test packages/db/test/jira.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema change, the migration, `repo/jira.ts` and the `connections.ts` changes.
- [ ] **Step 4: Run** `bun test packages/db`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/db
git commit -m "feat(db): store Jira links with their source, site choices and report dates"
```

### Task 5: `@standcast/jira` client, errors and OAuth

**Files:**
- Create:
  - `packages/adapters/jira/package.json`: name `@standcast/jira`, depending on `@standcast/core` and `zod`, like `@standcast/linear`;
  - `packages/adapters/jira/src/index.ts`, `src/client.ts`, `src/errors.ts`, `src/oauth.ts`;
  - `packages/adapters/jira/test/helpers.ts`, copying `fakeFetch` and `hangingFetch` from the Linear adapter's test helpers;
  - `packages/adapters/jira/test/client.test.ts` and `test/oauth.test.ts`.
- Modify: `packages/orchestrator/package.json`, adding the dependency `"@standcast/jira": "workspace:*"`; then run `bun install`.

**Interfaces:**
- Produces:

```ts
export class JiraAuthError extends Error {}
export class JiraRateLimitError extends Error { constructor(public retryAfterSeconds: number | null, public reason: string | null) }
export class JiraNotFoundError extends Error {}
export class JiraQueryError extends Error { constructor(public messages: string[]) }
export class JiraHttpError extends Error { constructor(public status: number) }

export const ATLASSIAN_API = 'https://api.atlassian.com';
export const JIRA_TIMEOUT_MS = 10_000;
export type JiraFetch = typeof fetch;
export type JiraResponse<T> = { status: number; headers: Headers; data: T | null };
export type JiraClient = {
  get<T>(path: string, query?: Record<string, string>): Promise<JiraResponse<T>>;
  post<T>(path: string, body: unknown): Promise<JiraResponse<T>>;
};
export function jiraApiBase(cloudId: string): string;
export function createJiraClient(input: { accessToken: string; baseUrl: string; fetch?: JiraFetch; timeoutMs?: number; onNearLimit?: () => void }): JiraClient;

export const JIRA_ADMIN_SCOPES: readonly string[];
export const JIRA_SELF_SCOPES: readonly string[];
export type JiraTokens = { accessToken: string; refreshToken: string | null; expiresAt: string | null };
export type JiraSite = { cloudId: string; name: string; host: string };
export function jiraAuthorizeUrl(input: { clientId: string; redirectUri: string; state: string; scopes: readonly string[] }): string;
export function exchangeJiraCode(input: { clientId: string; clientSecret: string; code: string; redirectUri: string }, fetchImpl?: JiraFetch, timeoutMs?: number): Promise<JiraTokens>;
export function refreshJiraToken(input: { clientId: string; clientSecret: string; refreshToken: string }, fetchImpl?: JiraFetch, timeoutMs?: number): Promise<JiraTokens>;
export function listJiraSites(accessToken: string, fetchImpl?: JiraFetch, timeoutMs?: number): Promise<JiraSite[]>;
export function getMyAccountId(accessToken: string, fetchImpl?: JiraFetch, timeoutMs?: number): Promise<string>;
```

- **The client:**
  - `jiraApiBase(cloudId)` is `${ATLASSIAN_API}/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3`. `path` is appended to `baseUrl`.
  - Every request sends the headers `authorization: Bearer <token>` and `accept: application/json`, with `content-type: application/json` on POST, and uses `AbortSignal.timeout(timeoutMs)`.
  - Each answer maps as follows:

    | Answer | Result |
    | --- | --- |
    | `401` | `JiraAuthError` |
    | `429` | `JiraRateLimitError`, built from `Retry-After` in seconds and `RateLimit-Reason` |
    | `400` | `JiraQueryError`, built from `errorMessages` |
    | `404` | `JiraNotFoundError` |
    | any other non-2xx | `JiraHttpError(status)` |
    | `204` | `data: null` |
    | 2xx with a body that is not JSON | `Error('jira invalid response')` |
    | header `x-ratelimit-nearlimit: true` | the client calls `onNearLimit()` |
- **OAuth:**
  - `JIRA_ADMIN_SCOPES` is `['read:jira-work', 'read:jira-user', 'read:me', 'offline_access']`, and `JIRA_SELF_SCOPES` is the same list (see Global Constraints, Scopes).
  - `jiraAuthorizeUrl` builds `https://auth.atlassian.com/authorize` with `audience=api.atlassian.com`, `client_id`, `scope` (joined by spaces), `redirect_uri`, `state`, `response_type=code` and `prompt=consent`.
  - Code exchange and refresh POST JSON to `https://auth.atlassian.com/oauth/token`. An `error` of `invalid_grant` or `unauthorized_client`, with any status, throws `JiraAuthError`. `expiresAt` is now plus `expires_in` seconds, as ISO.
  - `listJiraSites` keeps the entries whose `scopes` include `read:jira-work` and whose `url` host ends with `.atlassian.net`. `host` is that host, lowercased.
  - `getMyAccountId` reads `account_id` from `GET ${ATLASSIAN_API}/me`.

- [ ] **Step 1: Write the failing tests**
  - `client.test.ts`:
    - `requests carry the bearer token and return parsed JSON`
    - `401 is an auth error`
    - `429 carries the wait and the reason` (`Retry-After: 30`, `RateLimit-Reason: jira-quota-global-based` → `retryAfterSeconds` 30 and `reason` `'jira-quota-global-based'`)
    - `400 answers carry Jira's messages`
    - `404 is a not found error`
    - `204 has no data`
    - `Atlassian's near-limit header is reported`
    - `requests time out` (`hangingFetch`, `timeoutMs: 10`)
  - `oauth.test.ts`:
    - `the authorize URL asks for consent with the given scopes` (assert every query parameter)
    - `a code exchange posts JSON and computes expiresAt`
    - `a refresh returns the rotated refresh token`
    - `an invalid_grant refresh is an auth error` (`403` with `{ "error": "invalid_grant" }`)
    - `an unauthorized_client refresh is an auth error` (`403` with `{ "error": "unauthorized_client" }`)
    - `only Jira sites are listed` (a resource without `read:jira-work` is dropped)
    - `the account id comes from /me`
- [ ] **Step 2: Run** `bun test packages/adapters/jira`. Expected: FAIL.
- [ ] **Step 3: Implement** the package.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/adapters/jira packages/orchestrator/package.json bun.lock
git commit -m "feat(jira): add the Jira Cloud client and OAuth helpers"
```

### Task 6: Jira searches for the draft and the plan check

**Files:**
- Create: `packages/adapters/jira/src/search.ts`, `src/priorities.ts`, `src/plan.ts`, and fixtures under `packages/adapters/jira/test/fixtures/`
- Modify: `packages/adapters/jira/src/index.ts`
- Test: `packages/adapters/jira/test/search.test.ts`, `test/priorities.test.ts`, `test/plan.test.ts`

**Interfaces:**
- Consumes: `JiraClient` (Task 5); `parseCardUrl` and `jiraIssueUrl` (Task 2); `ActivityItem`, `CardSnapshot`, `Pending`, `PendingItem`, `CardTarget`, `PlanLookupResult` and `clampTitle` from `@standcast/core`.
- Produces:

```ts
export const JIRA_PAGE_SIZE = 50;
export const PLANNED_KEYS_MAX = 10;
export type JiraScope = { host: string; projectKey: string; accountId: string };
export type JiraPriority = { id: string; name: string };
export function listIssueActivity(client: JiraClient, input: JiraScope & { since: Date; now: Date }): Promise<ActivityItem[]>;
export function listStaleInProgress(client: JiraClient, input: JiraScope): Promise<{ cards: CardSnapshot[]; truncated: boolean }>;
export function listPriorities(client: JiraClient): Promise<JiraPriority[]>;
export function listAssignedOpen(client: JiraClient, input: JiraScope & { priorities: JiraPriority[] }): Promise<Pending>;
export function lookupPlannedIssues(client: JiraClient, input: { host: string; accountId: string; since: Date; targets: CardTarget[] }): Promise<Map<string, PlanLookupResult>>;
```

- **Searches** go to `GET /search/jql` with `jql`, `fields` (comma-joined) and `maxResults=50`, on one page only. `truncated` is true when the answer has a `nextPageToken`. Wherever `ENG` and `<id>` appear below, they come from the input and are quoted in the JQL.
- **Activity:**
  - JQL: `project = "ENG" AND assignee = "<id>" AND updated >= "-<m>m" ORDER BY updated DESC`, where `m = max(1, ceil((now - since) / 60000))`. The relative date is quoted: Jira reads an unquoted number as milliseconds.
  - Fields: `summary,status,statuscategorychangedate`.
  - When the status category is `done` and changed at or after `since`, the result is `card_done`, with `at` set to the change date.
  - Otherwise, when the category is `indeterminate` and changed at or after `since`, it is `card_started`.
  - Every item has `title` = summary, `url = jiraIssueUrl(host, key)` and `repo` = project key.
- **Stale cards:**
  - JQL: `project = "ENG" AND assignee = "<id>" AND statusCategory = "In Progress" ORDER BY updated DESC`.
  - Fields: `summary,statuscategorychangedate`.
  - Each `CardSnapshot` is `{ id, identifier: key, url, title, startedAt: statuscategorychangedate }`.
- **Assigned and open:**
  - JQL: `project = "ENG" AND assignee = "<id>" AND (statusCategory = "In Progress" OR (statusCategory = "To Do" AND priority in (<id0>, <id1>))) ORDER BY updated DESC`. The two ids are those of the first two priorities. Without priorities the JQL is `... AND statusCategory = "In Progress" ...`.
  - Fields: `summary,status,priority,updated`.
  - Each item is `kind: 'card'`, `ref: { kind: 'card', url, title }`, `title: clampTitle(summary)`, `since: updated`, `state: status.name`.
  - `priority` follows the priority's position in the list: 0 → `urgent`, 1 → `high`, 2 → `medium`, 3 and beyond → `low`. An unknown or missing priority is `none`.
- **Priorities:** `listPriorities` reads `GET /priority`. It is deprecated, but its replacement `/priority/search` needs `manage:jira-configuration`. It keeps Jira's order and treats it as highest first (Jira's default list is Highest, High, Medium, Low, Lowest; the order is to be confirmed on a real site during the beta). A `JiraNotFoundError` gives `[]`, so the JQL without priorities applies.
- **Plan lookup:**
  1. Keep the targets whose `parseCardUrl(url)` is a Jira card on `host`, at most `PLANNED_KEYS_MAX`.
  2. Call `POST /issue/bulkfetch` with `{ issueIdsOrKeys: keys, fields: ['status', 'statuscategorychangedate', 'comment', 'assignee'] }`.
  3. Each target's result is one of:
     - `{ ok: false }` when the key is absent from `issues` (Jira leaves missing and hidden issues out; `issueErrors` holds only retriable errors) or its assignee is not `accountId`.
     - Otherwise, evidence:
       - `state_changed`, at the change date with the issue URL, when the status category changed at or after `since`;
       - `comment`, the person's own latest comment at or after `since`, with url `<issue url>?focusedCommentId=<comment id>`. Its text is never read.
     - With no evidence, `{ ok: false }` when `comment.total` is greater than the comments returned; otherwise `{ ok: true, evidence: [] }`.
  4. Results are keyed by `target.key`.

- [ ] **Step 1: Write the failing tests**
  - `search.test.ts`:
    - `activity asks for the team's project, the person and the window in minutes` (`since` two days before `now` gives `"-2880m"`; assert `jql`, `fields` and `maxResults: '50'`)
    - `issues done or started in the window become card activity` (three issues: done in the window, in progress in the window, to do; expect two items with their kind, `at`, browse URL and `repo: 'ENG'`)
    - `stale cards are in-progress issues and report truncation`
    - `assigned open asks for in-progress issues or the two highest priorities` (JQL contains `priority in (1, 2)`)
    - `priorities map to urgent, high, medium and low by position`
    - `without priorities only in-progress issues are asked`
  - `priorities.test.ts`:
    - `priorities keep Jira's order`
    - `a priority list that no longer exists gives no priorities`
  - `plan.test.ts`:
    - `planned issues are read in one bulk call` (assert the body keys)
    - `a missing or unassigned issue is not ok` (the fixture leaves the missing issue out of `issues`)
    - `a status change and the person's own comment are evidence`
    - `other people's comments are not evidence`
    - `comments that may be cut off without evidence are not ok`
    - `targets on another site are not read`
- [ ] **Step 2: Run** `bun test packages/adapters/jira`. Expected: FAIL.
- [ ] **Step 3: Implement** the three modules.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/adapters/jira
git commit -m "feat(jira): read issue activity, pending issues and planned issues"
```

### Task 7: Issue owners, issue text, users and account reports

**Files:**
- Create: `packages/adapters/jira/src/issue.ts`, `src/users.ts`, `src/report.ts`
- Modify: `packages/adapters/jira/src/index.ts`
- Test: `packages/adapters/jira/test/issue.test.ts`, `test/users.test.ts`, `test/report.test.ts`

**Interfaces:**
- Consumes: `JiraClient`, `JiraNotFoundError` and `jiraIssueUrl`.
- Produces:

```ts
export type JiraIssueOwners = { key: string; assignee: string | null; reporter: string | null; blockers: { key: string; assignee: string | null }[] };
export function getIssueOwners(client: JiraClient, key: string): Promise<JiraIssueOwners | null>;
export type JiraIssueText = { identifier: string; url: string; title: string; description: string; labels: string[] };
export function getIssueText(client: JiraClient, host: string, key: string): Promise<JiraIssueText | null>;
export function adfToText(doc: unknown): string;
export function findUserByEmail(client: JiraClient, email: string): Promise<string | null>;
export const REPORT_BATCH_MAX = 90;
export type AccountReport = { closed: string[]; updated: string[]; cyclePeriodDays: number | null };
export function reportAccounts(client: JiraClient, accounts: { accountId: string; updatedAt: Date }[]): Promise<AccountReport>;
```

- **`getIssueOwners`** returns account ids:
  1. `GET /issue/<key>?fields=assignee,reporter,issuelinks`. A `JiraNotFoundError` gives `null`.
  2. The blockers are the `issuelinks` entries that have an `inwardIssue` and whose `type.name` is `Blocks` or whose `type.inward` matches `/is blocked by/i`.
  3. Their assignees come from one `POST /issue/bulkfetch`, with fields `['assignee']` and at most 50 keys. A blocker that cannot be read gets `assignee: null`.
- **`getIssueText`:** `GET /issue/<key>?fields=summary,description,labels`, with `description: adfToText(description)`. A `JiraNotFoundError` gives `null`.
- **`adfToText`:**
  - Text nodes are joined.
  - Paragraphs, headings, list items, code blocks and block quotes each end a line. `hardBreak` is a new line.
  - A `mention` becomes `attrs.text`, and an `inlineCard` or `blockCard` becomes `attrs.url`.
  - Unknown nodes give their children's text.
  - The result is trimmed, and runs of more than one blank line are collapsed.
- **`findUserByEmail`:** `GET /user/search?query=<email>&maxResults=10`. The account id comes only from a user whose `accountType` is `atlassian` and whose `emailAddress` equals `email`, ignoring case. Otherwise it is `null`.
- **`reportAccounts`:**
  - It needs a client whose `baseUrl` is `ATLASSIAN_API`, and posts `/app/report-accounts/` with `{ accounts: [{ accountId, updatedAt: ISO }] }`.
  - More than `REPORT_BATCH_MAX` accounts throws before any call.
  - A `200` answer's `accounts[].status` (`closed` or `updated`) fills the lists. A `204` gives empty lists.
  - `cyclePeriodDays` is the `Cycle-Period` header read as a whole number of days from 1 to 30, or `null` for anything else (Atlassian staff say the unit is days; the guide does not).

- [ ] **Step 1: Write the failing tests**
  - `issue.test.ts`:
    - `owners are the assignee, the reporter and the assignees of blocking issues` (fixture links: an inward `Blocks`, which counts; an outward `Blocks`, which is ignored; an inward `Relates`, which is ignored)
    - `a renamed blocking link type is found by its inward text` (`type.name: 'Impedes'`, `type.inward: 'is blocked by'`)
    - `a blocker that cannot be read is skipped` (bulkfetch leaves it out of `issues`; `assignee: null`)
    - `a missing issue has no owners`
    - `issue text turns the description into plain text` (an ADF fixture with a paragraph, a mention, a list and a link card; assert the exact text)
  - `users.test.ts`:
    - `a visible matching email gives the account id` (case differs)
    - `a hidden email gives nothing` (the user has no `emailAddress`)
    - `apps and other accounts are ignored`
  - `report.test.ts`:
    - `accounts are sent with their update time`
    - `more than 90 accounts are refused before any call`
    - `closed and updated accounts and the cycle period are read` (`Cycle-Period: 7`)
    - `a cycle period outside 1 to 30 days is ignored` (`Cycle-Period: 604800` → `null`)
    - `no content means nothing changed`
- [ ] **Step 2: Run** `bun test packages/adapters/jira`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/adapters/jira
git commit -m "feat(jira): read issue owners and text, find users and report accounts"
```

### Task 8: Jira access, token refresh and server configuration

**Files:**
- Create: `packages/orchestrator/src/modules/jira/jira-access.ts`, `packages/orchestrator/src/modules/jira/index.ts`
- Modify:
  - `packages/orchestrator/src/index.ts`, to export `./modules/jira`;
  - `packages/orchestrator/src/deps.ts`, adding `jira: JiraDeps | null` to `Deps` and `'jira'` to the `WorkerDeps` pick;
  - `apps/api/src/env.ts`, `apps/api/src/main.ts`, `apps/worker/src/env.ts`, `apps/worker/src/main.ts`;
  - `.env.example`;
  - `packages/orchestrator/test/use-cases/fakes.ts`, where deps get `jira: null` by default plus a helper that builds `JiraDeps` with a fake fetch.
- Test: `packages/orchestrator/test/use-cases/jira-access.test.ts`, `apps/api/test/env.test.ts` and `apps/worker/test/env.test.ts`.

**Interfaces:**
- Consumes: `refreshJiraToken`, `createJiraClient`, `jiraApiBase`, `ATLASSIAN_API` and `JiraAuthError` (Task 5); `getConnectionSnapshot`, `rotateConnectionSecret` and `markConnectionInvalid` from `@standcast/db`.
- Produces:

```ts
export type JiraDeps = { clientId: string; clientSecret: string; fetch?: JiraFetch };
export type JiraAccessDeps = Pick<Deps, 'db' | 'encryptionKey' | 'jira' | 'now'>;
export type JiraAccess = { client: JiraClient; reports: JiraClient; cloudId: string; host: string; name: string; invalidate: () => Promise<void> };
export function jiraClientFor(deps: JiraAccessDeps, installationId: number): Promise<JiraAccess | null>;
```

- **Mirror `linear-access.ts`:**
  - Refresh when the token is within 5 minutes of `expiresAt`. The refresh runs inside `rotateConnectionSecret(db, id, 'jira', key, rotate)` and stores the new refresh token every time; if the answer lacks one, the old token is kept.
  - A `JiraAuthError` during refresh, or an unreadable secret, calls `markConnectionInvalid` and returns `null`.
  - Any other refresh error falls back to a connection that is still valid; if there is none, it rethrows.
  - `deps.jira === null`, a missing connection or an invalid one returns `null`.
  - `cloudId`, `name` and `host` come from `externalId`, `externalName` and `externalKey`.
  - `client` uses `jiraApiBase(cloudId)`, and `reports` uses `ATLASSIAN_API`.
  - Both clients get `onNearLimit: () => logError('jira rate limit near', new Error('near_limit'), { installationId })`.
- **Environment:**
  - `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` are optional, and `''` counts as missing.
  - A `superRefine` requires both or neither, with the messages `is required when JIRA_CLIENT_ID is set` and `is required when JIRA_CLIENT_SECRET is set`.
  - `main.ts` sets `jira: { clientId, clientSecret }` when both are present, and `null` otherwise.

- [ ] **Step 1: Write the failing tests**
  - `jira-access.test.ts`:
    - `a token close to expiry is refreshed once and the rotated refresh token is stored`
    - `two concurrent reads refresh once` (`Promise.all` of two `jiraClientFor` calls → one token request)
    - `a rejected refresh marks the connection invalid`
    - `without Jira credentials on the server there is no access`
    - `the near-limit header is logged`
  - `env.test.ts` (api and worker): `Jira credentials are optional but come together` (both → configured; neither → none; only one → the error with its message)
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/jira-access.test.ts apps/api/test/env.test.ts apps/worker/test/env.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep every existing test passing with `jira: null`.
- [ ] **Step 4: Run** the same command, plus `bun test packages/orchestrator`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/api/src apps/api/test/env.test.ts apps/worker .env.example
git commit -m "feat(orchestrator): read and refresh the Jira connection"
```

### Task 9: Admins connect Jira, pick a site and disconnect

**Files:**
- Create in `packages/orchestrator/src/modules/jira/`: `start-jira-connect.ts`, `complete-jira-connect.ts`, `choose-jira-site.ts`, `disconnect-jira.ts`
- Modify:
  - `packages/orchestrator/src/state-token.ts`: add `JiraState`, `JiraIdentityState` and `peekStateKind`;
  - `packages/orchestrator/src/modules/access/errors.ts`: the new codes;
  - `apps/api/src/http/errors.ts`;
  - `apps/api/src/web/error.tsx`;
  - `packages/core/src/i18n.ts`: `web.error.jira_*` in en and pt-BR;
  - `apps/api/src/routes/web.tsx`;
  - `apps/api/src/routes/app.ts`.
- Test: `packages/orchestrator/test/use-cases/jira-connect.test.ts`, `packages/orchestrator/test/state-token.test.ts` and `apps/api/test/jira.test.ts` (new).

**Interfaces:**
- Consumes: `exchangeJiraCode`, `listJiraSites`, `jiraAuthorizeUrl` and `JIRA_ADMIN_SCOPES` (Task 5); `saveConnection`, `savePendingConnection`, `getPendingConnection`, `deletePendingConnection`, `deleteConnection` and `deleteProviderIdentities` (Task 4); `enqueueLinkTrackerIdentities` (existing); `requireAdmin`.
- Produces:

```ts
export type JiraState = { kind: 'jira'; installationId: number; sessionHash: string };
export type JiraIdentityState = { kind: 'jira_identity'; installationId: number; memberId: string; sessionHash: string };
export function peekStateKind(state: string): StatePayload['kind'] | null;
export const jiraRedirectUri: (deps: Pick<Deps, 'env'>) => string;
export function startJiraConnect(deps: Deps, isMember: MembershipCheck, member: MemberRow, input: { sessionToken: string; installationId: number | undefined }): Promise<{ url: string }>;
export type JiraConnectOutcome = 'connected' | 'choose_site';
export function completeJiraConnect(deps: Deps, isMember: MembershipCheck, member: MemberRow, input: { sessionToken: string; code?: string; state?: string; error?: string }): Promise<{ installationId: number; outcome: JiraConnectOutcome }>;
export function chooseJiraSite(deps: Deps, isMember: MembershipCheck, member: MemberRow, input: { installationId: number; cloudId: string }): Promise<void>;
export function disconnectJira(deps: Deps, isMember: MembershipCheck, member: MemberRow, installationId: number): Promise<void>;
```

- **New error codes and their HTTP statuses:**

  | Code | Status |
  | --- | --- |
  | `jira_oauth_failed` | 502 |
  | `jira_unavailable` | 404 |
  | `jira_no_site` | 409 |
  | `jira_account_taken` | 409 |
  | `jira_not_connected` | 409 |

  The last two are used in Task 10 and added here. Each code gets an error page title and text in en and pt-BR.
- **The OAuth state:** `peekStateKind` decodes the `kind` without verifying, only to pick a handler; each handler then verifies its own state. `jiraRedirectUri` is `${publicUrl}/oauth/jira/callback`.
- **`startJiraConnect`:** throws `jira_unavailable` when `deps.jira` is null. Otherwise it calls `requireAdmin` and returns the authorize URL with the state `{ kind: 'jira', installationId, sessionHash }` and `JIRA_ADMIN_SCOPES`.
- **`completeJiraConnect`:**
  1. Error checks: `access_denied` gives `DomainError('access_denied')`. A bad state, a missing code or a different session gives `invalid_state`. A failed exchange gives `jira_oauth_failed`. No sites gives `jira_no_site`.
  2. **One site:** `saveConnection(db, id, 'jira', cloudId, JSON.stringify(tokens), key, name, host)`, then `enqueueLinkTrackerIdentities`. The outcome is `connected`.
  3. **Several sites:** `savePendingConnection` with `expiresAt` set to now plus 10 minutes. The outcome is `choose_site`. Tokens never appear in a URL or a log.
- **`chooseJiraSite`** (admin): the `cloudId` must be among the pending choices; otherwise it throws `invalid_request`. It saves the connection, deletes the pending row and enqueues linking.
- **`disconnectJira`** (admin): deletes the connection, every Jira identity and the pending row.
- **Routes:**
  - `GET /connect/jira`: the same shape as `/connect/linear`.
  - `GET /oauth/jira/callback`: when `peekStateKind` is `'jira'`, it calls `completeJiraConnect` and redirects to `${appUrl}/orgs/<id>/settings?connected=jira`, or to `?jira=choose_site`. Task 10 adds the `'jira_identity'` branch.
  - `POST ${ORG}/jira/site` with the body `{ cloudId: string }` answers `204`.
  - `DELETE ${ORG}/jira` answers `204`.

- [ ] **Step 1: Write the failing tests**
  - `jira-connect.test.ts`:
    - `one site connects and starts linking`
    - `several sites wait for a choice and keep the tokens out of the redirect`
    - `a site that was not offered cannot be chosen`
    - `a denied consent and a forged state are refused`
    - `Jira is unavailable without server credentials`
    - `disconnecting removes the connection and every Jira link`
    - `only admins connect, choose a site or disconnect`
  - `state-token.test.ts`: `the kind of a state can be read before it is verified`
  - `apps/api/test/jira.test.ts`:
    - `connecting redirects to Atlassian with consent and the admin scopes`
    - `the callback sends the admin back to the settings page`
    - `choosing a site and disconnecting answer 204`
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/jira-connect.test.ts packages/orchestrator/test/state-token.test.ts apps/api/test/jira.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator packages/core/src/i18n.ts apps/api
git commit -m "feat: let admins connect a Jira Cloud site"
```

### Task 10: Linking people to their Jira accounts

**Files:**
- Create: `packages/orchestrator/src/modules/jira/jira-identity.ts` and `packages/orchestrator/src/modules/jira/self-link.ts`
- Modify:
  - `packages/orchestrator/src/modules/linear/tracker-identity.ts`, so the link jobs also link Jira;
  - `apps/api/src/routes/web.tsx`, adding `GET /connect/jira/me` and the callback's `jira_identity` branch.
- Test: `packages/orchestrator/test/use-cases/jira-identity.test.ts` and `apps/api/test/jira.test.ts`.

**Interfaces:**
- Consumes:
  - from Task 4: `writeJiraIdentity`, `clearJiraEmailIdentity`;
  - from Task 5: `findUserByEmail`, `getMyAccountId`, `JIRA_SELF_SCOPES`, `JiraAuthError`, `JiraRateLimitError`;
  - from Task 8: `jiraClientFor`;
  - existing: `getIdentityByLogin`, `findMemberByIdentity`, `memberOverrides`, `findMemberOrg`, `getConnectionInfo`.
- Produces:

```ts
export function jiraAccountIdFor(deps: Pick<Deps, 'db'>, installationId: number, config: StandcastConfig, login: string): Promise<string | null>;
export function loginForJiraAccount(deps: Pick<Deps, 'db'>, installationId: number, config: StandcastConfig, logins: ReadonlySet<string>, accountId: string): Promise<string | null>;
export function linkJiraByEmail(deps: JiraAccessDeps, access: JiraAccess, installationId: number, config: StandcastConfig, member: { id: string; login: string; email: string | null }): Promise<void>;
export function startJiraSelfLink(deps: Deps, isMember: MembershipCheck, member: MemberRow, input: { sessionToken: string; org: string }): Promise<{ url: string }>;
export function completeJiraSelfLink(deps: Deps, isMember: MembershipCheck, member: MemberRow, input: { sessionToken: string; code?: string; state?: string; error?: string }): Promise<{ installationId: number }>;
```

- **`jiraAccountIdFor`:** `memberOverrides(config, login).jira`, else `getIdentityByLogin(db, id, 'jira', login)`.
- **`loginForJiraAccount`:**
  - First, the config overrides equal to `accountId` among `logins`. Several matches log `ambiguous_override` and return `null`.
  - Then `findMemberByIdentity(db, id, 'jira', accountId)`, but only if that member's login is in `logins`.
- **`linkJiraByEmail`:**
  - It skips members who have a config override.
  - No email calls `clearJiraEmailIdentity`.
  - Otherwise it calls `findUserByEmail`: a match calls `writeJiraIdentity` with source `email`; no match calls `clearJiraEmailIdentity`.
  - A `JiraAuthError` invalidates the access and stops Jira linking with the reason `auth`. A `JiraRateLimitError` stops it with the reason `rate_limited`, and the job is rethrown so it runs again.
- **`linkTrackerIdentity` and `linkTrackerIdentities`:** they keep their names and job payloads. Each member is now linked for every tracker the installation has connected, Linear and Jira. A stop for one provider stops that provider only; the Linear behavior is unchanged.
- **`startJiraSelfLink`:**
  - `deps.jira` null throws `jira_unavailable`.
  - The member must belong to `org`, and the installation must have a valid Jira connection; otherwise it throws `jira_not_connected`.
  - The state is `{ kind: 'jira_identity', installationId, memberId, sessionHash }`, with `JIRA_SELF_SCOPES`.
- **`completeJiraSelfLink`:**
  1. Verify the state, the session hash, and that `memberId` is the session's member. Otherwise throw `invalid_state`.
  2. Exchange the code and call `getMyAccountId` with the access token. Keep no token anywhere.
  3. `writeJiraIdentity` with source `self`: `'taken'` throws `jira_account_taken`; `'not_connected'` throws `jira_not_connected`.
- **Routes:**
  - `GET /connect/jira/me?org=<login>`: without a web session it redirects to sign-in and back, through the existing `loginRedirect`. With one, it redirects to Atlassian.
  - The callback with a `jira_identity` state redirects to `${appUrl}/orgs/<id>/account?linked=jira`.

- [ ] **Step 1: Write the failing tests**
  - `jira-identity.test.ts`:
    - `a visible matching email links the member`
    - `a hidden email links nobody and keeps a self link`
    - `a config override skips the email search`
    - `a self link stores the account id and keeps no token` (afterwards: the identity's source is `self`; the Jira connection secret is the admin's, unchanged; no pending rows)
    - `a self link refuses an account linked to another member`
    - `a self link needs the browser session that started it`
    - `a self link needs a valid Jira connection`
    - `the reverse lookup prefers the config override and ignores people outside the teams`
    - `the forward lookup reads the config override before the stored link`
    - `the link jobs link Jira and Linear independently` (a Linear rate limit does not stop Jira, and the reverse)
  - `apps/api/test/jira.test.ts`:
    - `linking my Jira account without a session goes through sign-in and back`
    - `a self-link callback sends the person to their account page`
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/jira-identity.test.ts apps/api/test/jira.test.ts packages/orchestrator/test/tracker-identity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/api
git commit -m "feat: link people to Jira by email or by their own account"
```

### Task 11: A tracker layer that serves Linear and Jira

**Files:**
- Create:
  - `packages/orchestrator/src/modules/tracker/project-tracker.ts`, moved from `modules/linear/project-tracker.ts`;
  - `packages/orchestrator/src/modules/tracker/tracker-for.ts`;
  - `packages/orchestrator/src/modules/tracker/index.ts`.
- Delete: `packages/orchestrator/src/modules/linear/project-tracker.ts`
- Modify:
  - `packages/orchestrator/src/modules/linear/linear-tracker.ts`: export `createLinearTracker` with `provider = 'linear'`, and drop `createTrackerFor` from it;
  - `modules/linear/index.ts` and `packages/orchestrator/src/index.ts`;
  - the importers: `deps.ts`, `modules/daily/get-draft.ts`, `draft-pending.ts`, `draft-plan.ts`, `modules/github/scan-member-signals.ts`, `modules/delivery/route-blocker.ts`, `modules/report/report-items.ts`, `send-production-report.ts`;
  - `modules/daily/draft-warnings.ts`;
  - `apps/api/src/openapi/schemas.ts:192-204`;
  - `apps/api/src/main.ts` and `apps/worker/src/main.ts`, which keep calling `createTrackerFor`, now from `modules/tracker`.
- Test:
  - `packages/orchestrator/test/use-cases/get-draft.test.ts`
  - `packages/orchestrator/test/use-cases/route-blocker.test.ts`
  - `packages/orchestrator/test/linear-tracker.test.ts`
  - `apps/api/test/openapi.test.ts`

**Interfaces:**
- Consumes: `TrackerProvider` and `parseCardUrl` (Task 2); `JiraAccessDeps` (Task 8); `JiraAuthError`, `JiraRateLimitError` and `JiraQueryError` (Task 5).
- Produces:

```ts
export type CardText = { identifier: string; url: string; title: string; description: string; labels: string[] };
export interface ProjectTracker {
  readonly connected: boolean;
  readonly provider: TrackerProvider | null;
  cardOwners(ref: Ref): Promise<CardOwners | null>;
  cardText(identifier: string, workspace?: string): Promise<CardText | null>;
  listActivity(login: string, since: Date): Promise<ActivityItem[]>;
  listStaleInProgress(login: string): Promise<StaleCards>;
  listAssignedOpen(login: string): Promise<Pending>;
  lookupCards(login: string, refs: CardTarget[], since: Date): Promise<Map<string, PlanLookupResult>>;
}
export const nullTracker: ProjectTracker;
export type TrackerDeps = LinearAccessDeps & JiraAccessDeps & Pick<Deps, 'github'>;
export type TrackerFor = (installationId: number, owner: string, config: StandcastConfig, team: TeamConfig) => Promise<ProjectTracker>;
export function createTrackerFor(deps: TrackerDeps): TrackerFor;
export function teamForProvider(config: StandcastConfig, preferred: readonly TeamConfig[], provider: TrackerProvider): TeamConfig | null;
export function trackerSource(team: TeamConfig | undefined, part: 'activity' | 'pending' | 'plan'): DraftWarningSource;
```

- `CardOwners` and `StaleCards` move unchanged. `nullTracker.provider` is `null`.
- **`createTrackerFor`:** a team with `provider: 'linear'` gets `createLinearTracker(deps)(...)`. In this task, `jira` gets `nullTracker`; Task 12 wires in `createJiraTracker`.
- **`teamForProvider`:** the first `preferred` team with that provider, else the first config team with it, else `null`.
- **Draft warnings:**
  - `DRAFT_WARNING_SOURCES` gains `'jira_activity'`, `'jira_pending'` and `'jira_plan'`, after the Linear sources.
  - `trackerSource` gives `jira_<part>` for a Jira team and `linear_<part>` otherwise.
  - `get-draft.ts`, `draft-pending.ts` and `draft-plan.ts` use `trackerSource(ctx.mine[0], ...)`.
  - `warningCode` maps `JiraRateLimitError` to `rate_limited`, `JiraAuthError` to `auth` and `JiraQueryError` to `query_failed`.
  - The OpenAPI `DraftWarningSchema.source` enum gains the three Jira values.
- **Blocker routing:** `cardTarget` parses the ref with `parseCardUrl`. It picks the team with `teamForProvider(ctx.config, [ctx.firstTeam], parsed.provider)`, and uses `nullTracker` when there is none.

- [ ] **Step 1: Write the failing tests**
  - `get-draft.test.ts`:
    - `a Jira team's draft names Jira in its warnings` (the fake tracker throws `JiraRateLimitError` from `listActivity` → `{ source: 'jira_activity', code: 'rate_limited' }`)
    - `a Jira query error becomes a query_failed warning`, and the GitHub activity still loads
  - `route-blocker.test.ts`: `a Jira blocker routes through Jira when the author's first team uses Linear` (teams `core` on Linear and `ops` on Jira; the fake `trackerFor` records the team it was asked for → `ops`)
  - `openapi.test.ts`: `draft warnings list the Jira sources`
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/get-draft.test.ts packages/orchestrator/test/use-cases/route-blocker.test.ts apps/api/test/openapi.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the move and the changes. Update the imports in tests that referenced `modules/linear/project-tracker`.
- [ ] **Step 4: Run** `bun test packages/orchestrator apps/api`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/api apps/worker/src/main.ts
git commit -m "refactor(orchestrator): make the tracker layer provider-neutral"
```

### Task 12: Reading Jira issues for drafts, suggestions, routing and reports

**Files:**
- Create: `packages/orchestrator/src/modules/jira/jira-tracker.ts` and `packages/orchestrator/src/modules/jira/site-priorities.ts`
- Modify: `packages/orchestrator/src/modules/tracker/tracker-for.ts`, so `jira` calls `createJiraTracker(deps)`.
- Test: `packages/orchestrator/test/jira-tracker.test.ts` (new) and `packages/orchestrator/test/use-cases/send-production-report.test.ts`.

**Interfaces:**
- Consumes:
  - from Tasks 6 and 7: `listIssueActivity`, `listStaleInProgress`, `listAssignedOpen`, `listPriorities`, `lookupPlannedIssues`, `getIssueOwners`, `getIssueText`;
  - from Task 8: `jiraClientFor`;
  - from Task 10: `jiraAccountIdFor`, `loginForJiraAccount`;
  - existing: `configPeople`;
  - from Task 2: `parseCardUrl`.
- Produces:

```ts
export function createJiraTracker(deps: TrackerDeps): TrackerFor;
export const PRIORITY_CACHE_MS = 24 * 60 * 60 * 1000;
export function sitePriorities(access: JiraAccess, now: Date): Promise<JiraPriority[]>;
```

- **`JiraTracker`** has `provider = 'jira'` and `connected = true`.
  - **It reads only its own site and project:**
    - Refs must parse as Jira cards on `access.host`.
    - `cardText(identifier, workspace)` returns `null` without a call when the key's project is not the team's project key, or when `workspace` is given and is not `access.host`.
  - **The person methods** resolve the account id with `jiraAccountIdFor`. Without one they return empty results and make no call.
  - **`cardOwners`** maps account ids to logins with `loginForJiraAccount` over `configPeople`, cached per tracker as Linear does. `CardOwners.creator` is the reporter.
  - **Errors:**
    - A `JiraAuthError` invalidates the connection quietly. It is rethrown from the person methods, and gives `null` from `cardOwners` and `cardText`.
    - A `JiraNotFoundError` gives `null`.
    - Other errors are rethrown from the person methods and from `cardText`. `cardOwners` logs them and returns `null`.
- **`sitePriorities`** caches per `cloudId` in a module-level map for `PRIORITY_CACHE_MS`.

- [ ] **Step 1: Write the failing tests**
  - `jira-tracker.test.ts`:
    - `a person without a Jira link gets no issues and Jira is not called`
    - `the config override account id is used in searches`
    - `blocker owners map account ids to logins and fall back to the reporter` (blocker assignee `bruno-dev`, assignee `alice`, reporter `chris` → `{ blockers: ['bruno-dev'], assignee: 'alice', creator: 'chris' }`)
    - `refs on another site are not read`
    - `priorities are read once a day per site` (two `listAssignedOpen` calls → one priority request; after 24 hours and 1 ms → a second one)
    - `an expired grant invalidates the connection`
    - `card text of another project is not read`
  - `send-production-report.test.ts`: `a Jira team's report reads the issue named in a pull request` (PR body with `https://acme.atlassian.net/browse/ENG-42` → the item carries that issue's text)
  - `scan-member-signals.test.ts`: `a Jira issue in progress for too long becomes a card_stale suggestion` (Jira team, `signals.card_stale_days: 5`, issue moved to In Progress 6 days ago → one `card_stale` suggestion with ref `https://acme.atlassian.net/browse/ENG-42`)
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/jira-tracker.test.ts packages/orchestrator/test/use-cases/send-production-report.test.ts packages/orchestrator/test/use-cases/scan-member-signals.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test packages/orchestrator`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator
git commit -m "feat(orchestrator): read Jira issues for drafts, suggestions, routing and reports"
```

### Task 13: Jira links and the setup status

**Files:**
- Modify:
  - `packages/orchestrator/src/modules/people/get-people-links.ts`
  - `packages/orchestrator/src/modules/people/get-my-links.ts`
  - `packages/orchestrator/src/modules/setup/get-setup-status.ts:60-117`
  - `apps/api/src/openapi/schemas.ts:250-345`
- Test:
  - `packages/orchestrator/test/use-cases/get-my-links.test.ts`
  - `packages/orchestrator/test/use-cases/get-setup-status.test.ts`
  - `apps/api/test/app-people.test.ts`
  - `apps/api/test/openapi.test.ts`

**Interfaces:**
- Consumes: `listMemberIdentities` with `source` and `getPendingConnection` (Task 4); `getConnectionInfo`; `linkTrackerIdentity` (Task 10).
- Produces:

```ts
export type LinkSource = 'config' | 'identity' | 'self' | null;
export type PersonTrackerLink = { provider: TrackerProvider; status: LinkStatus; source: LinkSource };
export function personLinks(config: StandcastConfig, teams: readonly ResolvedTeam[], login: string, identityOf: (provider: Provider) => { source: IdentitySource | null } | null): Omit<PersonLinks, 'cli'>;
```

  and, in `SetupStatus`:

```ts
jira:
  | { available: false }
  | { available: true; connected: false; choices: SiteChoice[] }
  | { available: true; connected: true; site: string; host: string; invalid: boolean; invalidSince: string | null; choices: SiteChoice[] };
export type TrackerNotice = 'linear_not_connected' | 'jira_not_connected' | 'jira_unavailable';
```

- **`personLinks`:**
  - There is one tracker link per tracker provider used by the person's teams, sorted by provider name.
  - Its source:
    - a config override gives `config`;
    - an identity with source `self` gives `self`;
    - any other identity gives `identity`;
    - no identity gives `missing`.
- **`getMyLinks`:** when any tracker link is `missing` and that provider has a connection, it runs `linkTrackerIdentity` inline within the existing 5-second budget.
- **Setup notices:**
  - A Jira team without server credentials gives `jira_unavailable`.
  - With credentials but no connection, it gives `jira_not_connected`.
  - `jira_coming_soon` is gone.
- **OpenAPI:** the tracker `provider` becomes `z.enum(['linear', 'jira'])`, and `LinkSourceSchema` gains `'self'`.

- [ ] **Step 1: Write the failing tests**
  - `get-my-links.test.ts`:
    - `a Jira team shows the person's Jira link and its source` (`self`, `identity`, `config`, `missing`). This replaces the existing test "a Jira team shows no tracker link".
    - `a person in a Linear team and a Jira team has both tracker links`
    - `a missing Jira link is looked up inline when Jira is connected`
  - `get-setup-status.test.ts`:
    - `Jira notices say unavailable without server credentials and not connected before an admin connects`
    - `the Jira block shows the site, the broken state and since when`
    - `site choices show while a consent waits for one` (also when Jira is already connected and a reconnect found several sites)
  - `app-people.test.ts`: `the People list shows Jira links`
  - `openapi.test.ts`: `links accept the jira provider and the self source`
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/get-my-links.test.ts packages/orchestrator/test/use-cases/get-setup-status.test.ts apps/api/test/app-people.test.ts apps/api/test/openapi.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/api
git commit -m "feat: show Jira links and the Jira connection in setup"
```

### Task 14: Reporting stored Atlassian accounts and erasing links

**Files:**
- Create: `packages/orchestrator/src/modules/jira/report-jira-accounts.ts` and `apps/worker/src/jobs/report-jira-accounts.ts`
- Modify:
  - `packages/orchestrator/src/modules/retention/prune-data.ts`
  - `apps/worker/src/main.ts`, to register the job and schedule it at `'29 4 * * *'`
- Test: `packages/orchestrator/test/use-cases/report-jira-accounts.test.ts` and `packages/orchestrator/test/use-cases/prune-data.test.ts`.

**Interfaces:**
- Consumes:
  - from Task 4: `listConnectionsDueForReport`, `listJiraIdentities`, `deleteJiraIdentitiesByAccount`, `removeJiraOverrides`, `setReportDueAt`, `deleteIdentitiesOfInvalidConnections`, `pruneExpiredPendingConnections`;
  - from Task 7: `reportAccounts`, `REPORT_BATCH_MAX`;
  - from Task 8: `jiraClientFor`;
  - existing: `enqueueLinkTrackerIdentity`.
- Produces:

```ts
export const REPORT_JIRA_ACCOUNTS_JOB = 'report-jira-accounts';
export const DEFAULT_CYCLE_DAYS = 7;
export const JIRA_LINK_GRACE_DAYS = 14;
export function reportJiraAccounts(deps: WorkerDeps): Promise<void>;
export function reportInstallationAccounts(deps: WorkerDeps, installationId: number): Promise<'reported' | 'skipped' | 'rate_limited'>;
```

- **For each installation that is due:**
  1. Without access, it is `skipped`.
  2. **Collect the accounts:** the stored identities, using their `updatedAt`, plus the config overrides, using `installations.updatedAt`. Deduplicate by account id, keeping the latest date.
  3. **Send** them in batches of `REPORT_BATCH_MAX`.
  4. **Closed accounts:** `deleteJiraIdentitiesByAccount`, then `removeJiraOverrides`, and log the count without the ids.
  5. **Updated accounts** that belong to email-sourced identities: `enqueueLinkTrackerIdentity` for each.
  6. **When done:** `setReportDueAt` to now plus the largest `cyclePeriodDays` seen, or `DEFAULT_CYCLE_DAYS`, in days.
- **Errors:**
  - A `JiraRateLimitError` stops this installation with `rate_limited`. Its due date stays, so the next daily run tries again, and the other installations still report.
  - A `JiraAuthError` invalidates the connection.
- **`pruneData`** adds two counts to its result:
  - `jiraLinks: await deleteIdentitiesOfInvalidConnections(deps.db, 'jira', daysAgo(JIRA_LINK_GRACE_DAYS))`
  - `pendingConnections: await pruneExpiredPendingConnections(deps.db, now)`

- [ ] **Step 1: Write the failing tests**
  - `report-jira-accounts.test.ts`:
    - `accounts are reported in batches of 90 with their update time` (95 accounts → calls of 90 and 5)
    - `config overrides are reported with the config's update time`
    - `a closed account loses its link and its config override`
    - `an updated account is linked again by email`
    - `the next report waits for the cycle Atlassian asks for` (`Cycle-Period: 14` → due in 14 days)
    - `a rate-limited report is tried again on the next run and other installations still report`
    - `nothing is reported without a valid connection`
  - `prune-data.test.ts`:
    - `Jira links are deleted 14 days after the connection broke`
    - `expired site choices are pruned`
- [ ] **Step 2: Run** `bun test packages/orchestrator/test/use-cases/report-jira-accounts.test.ts packages/orchestrator/test/use-cases/prune-data.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Also add the worker job wrapper and its schedule.
- [ ] **Step 4: Run** the same command, plus `bun test apps/worker`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/worker
git commit -m "feat: report stored Atlassian accounts and erase stale Jira links"
```

### Task 15: Jira in the web app

**Files:**
- Modify:
  - in `apps/web/src/pages/configuracao/`: `Connections.tsx`, `setup-steps.ts`, `PeopleTab.tsx`, `labels.ts`;
  - `apps/web/src/pages/account/AccountPage.tsx`;
  - `apps/web/src/api/`, adding the mutations `chooseJiraSite` and `disconnectJira` and a query for the person's links if the account page has none;
  - `apps/web/src/i18n/en.ts` and `apps/web/src/i18n/pt-BR.ts`.
- Test: `apps/web/src/pages/configuracao/setup-steps.test.ts`, `configuracao.test.tsx`, `people.test.tsx` and `apps/web/src/pages/account/account.test.tsx`.

**Interfaces:**
- Consumes: `SetupStatus['jira']` and `TrackerNotice` (Task 13); the routes `GET /connect/jira`, `GET /connect/jira/me?org=`, `POST ${ORG}/jira/site` and `DELETE ${ORG}/jira` (Tasks 9 and 10); `MyLinks` with `jira` (Task 13).
- Produces:
  - `SetupStepId` gains `'jira'`, with `usesJira(status)` and `jiraState(status)`.
  - `connectUrl` accepts `'jira'`.
- **The Jira card on the Connections page has four states:**
  1. **Unavailable:** a note that Jira is not available on this server.
  2. **Not connected:** admins get a connect button, with the advice to connect with an account that can browse the teams' projects and has the *Browse users and groups* permission (needed to match people by email), such as an admin or a service account.
  3. **Choosing a site:** whenever `choices` is not empty, on a first connection or a reconnect, one button per site, which POSTs that site's choice.
  4. **Connected:** the site name and host, a reconnect button, and a disconnect button behind the `Dialog` component, never a browser `confirm()`.

  When the connection is broken, an alert shows the reconnect link and the date Standcast deletes the Jira links (`invalidSince` plus 14 days).
- **Setup steps:** the `jira` step comes after `linear` when a team uses Jira. Its state is `done`, `todo` or `error`, like Linear's. When Jira is unavailable, the step is `error` and `counted: false`.
- **The People tab** labels the provider `Jira` and the source `self` ("linked by the person").
- **The account page:**
  - When one of the person's teams uses Jira, it shows a Jira section. It reads "linked" or "not linked", with a button to `${apiUrl}/connect/jira/me?org=<login>` ("Link my Jira account", or "Link a different account" when already linked).
  - `?linked=jira` shows a success alert.
  - The new error codes render through the existing error page in the API.

- [ ] **Step 1: Write the failing tests**
  - `setup-steps.test.ts`:
    - `a Jira team adds a Jira step`
    - `an unavailable Jira step does not count toward progress`
  - `configuracao.test.tsx`:
    - `the Jira card shows each state` (unavailable, not connected, choose site, connected, broken with the deletion date)
    - `disconnecting Jira asks first`
  - `people.test.tsx`: `Jira links show who linked them`
  - `account.test.tsx`:
    - `a person on a Jira team can link their Jira account`
    - `coming back from Atlassian shows that Jira is linked`
- [ ] **Step 2: Run** `bun test apps/web/src/pages/configuracao apps/web/src/pages/account`. Expected: FAIL.
- [ ] **Step 3: Implement.** Write UI copy in both languages, following the existing Linear strings.
- [ ] **Step 4: Run** the same command, plus `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/web
git commit -m "feat(web): connect Jira, pick a site and link a Jira account"
```

### Task 16: `standcast link jira` and the `/daily` skill

**Files:**
- Create: `apps/cli/src/commands/link.ts`
- Modify:
  - `apps/cli/src/cli.ts`: add `link` to `COMMANDS`;
  - `packages/core/src/i18n.ts`: `cli.usage` and the new `cli.link.*` strings, in en and pt-BR;
  - `apps/cli/src/mcp/tools.ts`: the descriptions that say "Linear" now say "Linear or Jira";
  - `packages/plugin/skills/daily/SKILL.md`.
- Test: `apps/cli/test/link.test.ts` (new), `apps/cli/test/mcp.test.ts` and `packages/plugin/test`.

**Interfaces:**
- Consumes: `GET /connect/jira/me?org=<login>` (Task 10); `requireBoundCredentials`, `resolveOrg` and `io.openBrowser`.
- Produces: `export async function link(ctx: Ctx): Promise<number>`.
- **Command behavior:**
  - `standcast link jira [--org <login>]` prints `t(lang, 'cli.link.open', { url })` to stdout, where `url` is `${apiUrl}/connect/jira/me?org=<encoded login>`.
  - It opens the browser when `apiUrl` is `https:`, or when it is `http:` on a local host. It returns `EXIT.ok`.
  - Any other argument prints `cli.link.unknown` to stderr and returns `EXIT.error`.
- **Skill changes:**
  - "Yesterday" can include Jira issues next to Linear cards.
  - A card ref can be a Jira URL, always taken from the draft.
  - Warnings name Jira as a source.
  - A link line for `jira` that is `missing`, in the person's language: `Standcast could not find you in Jira. Run standcast link jira to link your Atlassian account (it opens your browser), or ask an admin to add your account id under members in standcast.yml.` Claude may offer to run the command.

- [ ] **Step 1: Write the failing tests**
  - `link.test.ts`:
    - `link jira prints and opens the self-link page for the org`
    - `link needs a known provider`
  - `mcp.test.ts`: `the draft tool mentions Jira`
  - The plugin tests: `the skill has a Jira link line` (assert the sentence)
- [ ] **Step 2: Run** `bun test apps/cli packages/plugin`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**

```bash
git add apps/cli packages/core/src/i18n.ts packages/plugin
git commit -m "feat(cli): add standcast link jira and teach the daily skill about Jira"
```

### Task 17: Docs, runbook, landing pages and brand

**Files:**
- Modify, in English and in `docs/site/pt-BR/` together:
  - `docs/site/integrations.md`
  - `privacy.md`
  - `admin/configuration.md`
  - `admin/install.md`
  - `admin/production-report.md`
  - `admin/web-app.md`
  - `members/cli.md`
  - `members/claude-code.md`
  - `members/getting-started.md`
  - `concepts.md`
  - `how-it-works.md`
  - `index.md`
  - `faq.md`
  - `troubleshooting.md`
  - `changelog.md`, under "Unreleased" / "Não lançado"
  - the pt-BR-only page `docs/site/pt-BR/members/mcp.md`
- Create: `docs/jira-app.md`
- Modify:
  - `docs/deploy.md`, `docs/api/CHANGELOG.md`, `README.md`;
  - the landing pages under `apps/landing/public/`: `index.md`, `index.html`, `faq/index.md`, `faq/index.html`, `privacy/index.md`, `privacy/index.html`, `beta/index.html` and `llms.txt`;
  - `apps/landing/test/landing.test.ts`;
  - `docs/marketplace/brand/og.svg` and `og.png`, regenerated with `rsvg-convert`.
- Test: `apps/landing/test/landing.test.ts`, `apps/api/test/docs-site.test.ts` and `bun run docs:build`.

**Interfaces:**
- Consumes: every behavior above.
- **What privacy must say:**
  - **What Standcast reads from Jira:**
    - issue key, summary, status category and the time it changed, priority and status name;
    - the account ids of the assignee and reporter;
    - blocking links;
    - the author and date of the person's own comments, never their text;
    - descriptions and labels, only for the production report.
  - Emails are usually hidden, which is why people may need to link their own account. Atlassian's consent screen for the self-link lists the same Jira permissions as the admin connection, because Atlassian keeps one grant per app per account; Standcast reads only the account id and discards the tokens at once.
  - The connecting account needs the *Browse users and groups* permission for email matching.
  - Use a different Atlassian account for each Standcast organization: connecting one account to two organizations may make each disconnect the other.
  - Standcast reports account ids to Atlassian every cycle.
  - It deletes Jira links 14 days after a connection breaks.
  - It never writes to Jira.
  - Also fix the Linear section: today it says descriptions are never read, but the production report reads them.
- **`docs/jira-app.md`** follows `docs/linear-app.md`:
  - a 3LO app in the developer console, with the callback `<PUBLIC_URL>/oauth/jira/callback`;
  - the Jira API scopes `read:jira-work` and `read:jira-user`, plus the User identity API with `read:me`;
  - sharing turned on under Distribution;
  - `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` on the api and the worker, which are optional;
  - what an admin sees when connecting, and the unreviewed-app warning.
- **Configuration docs:** a Jira `tracker` with a project key, and `members.<login>.jira` as an account id. You find it at the end of the person's Jira profile URL.
- **The changelogs** list the new feature. `docs/api/CHANGELOG.md` lists the additive API changes: provider `jira`, source `self`, the Jira warning sources and the code `query_failed`.
- **Brand:** the og footer becomes `GitHub · Slack · Google Chat · Linear · Jira · MCP`.

- [ ] **Step 1: Update the landing test first** (Jira is available, no longer "coming"), then run `bun test apps/landing`. Expected: FAIL.
- [ ] **Step 2: Write the docs, the runbook, the landing pages and the brand asset.**
- [ ] **Step 3: Run** `bun test apps/landing apps/api/test/docs-site.test.ts && bun run docs:build`. Expected: PASS, and the docs build has no dead links.
- [ ] **Step 4: Commit**

```bash
git add docs README.md apps/landing
git commit -m "docs: present the Jira Cloud integration"
```

### Task 18: Whole-branch check

**Files:** none new.

- [ ] **Step 1:** Run `bun test`, `bun run lint`, `bun run typecheck` and `bun run docs:build`. Expected: all pass.
- [ ] **Step 2:** Run these checks. Expected: every one prints nothing.
  - `git grep -n "jira_coming_soon"`
  - `git grep -n "parseLinearIssueUrl" -- ':!packages/adapters/linear' ':!packages/orchestrator/src/modules/linear' ':!packages/core/src/linear-ref.ts' ':!packages/core/src/index.ts' ':!packages/core/test'`
  - `git diff origin/dev... -- '*.ts' '*.tsx' | grep -E '^\+\s*(//|/\*)'`, which finds added comments.
- [ ] **Step 3:** Read `git diff origin/dev... --stat`. Check that no real customer name and no token, secret or email of a real person appears.
- [ ] **Step 4:** If anything was fixed, commit it: `chore: tidy the Jira integration`.
