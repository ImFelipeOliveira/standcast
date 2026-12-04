# A Member's First Daily Without Help: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person installs the Claude Code plugin, types `/daily`, signs in inside the conversation, sees their own link status with one action per missing link, and submits their first daily. They do this without installing the CLI by hand, without restarting, and without help.

**Architecture:**
- The plugin starts its MCP server through a Node launcher. The launcher uses an up-to-date `standcast` binary on PATH, or falls back to `npx -y standcast@<plugin version>`.
- Two MCP tools run the GitHub device flow in the conversation.
- A member-scoped "my links" use case backs a new `GET /v1/me/links?org=`, a `links` field in the draft, and `whoami`.
- Connecting Slack enqueues a job that links every existing member by email.

**Tech Stack:** Bun, TypeScript, Hono + zod-openapi (API), the MCP SDK (`apps/cli/src/mcp`), Claude Code plugin (`packages/plugin`), `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-02-member-first-daily-design.md`

## Global Constraints

- No comments in code (CONTRIBUTING.md: "Do not write comments in code. Make names and structure carry the meaning.").
- User-facing text goes through i18n in en and pt-BR.
- A member sees only their own link status. `getPeopleLinks` keeps its admin check and its output unchanged.
- The launcher never installs anything globally and never writes to `PATH` or `~/.local/bin`.
- The npx fallback pins the exact plugin version: `standcast@<version from packages/plugin/.claude-plugin/plugin.json>`.
- A PATH `standcast` is used only when its `standcast --version` is at least the plugin version.
- The sign-in tools pick the API URL with `loginApiUrl` and honor `STANDCAST_GITHUB_URL` exactly as `standcast login` does. They never return or log the token.
- `MyLinks.email` is the stored `members.email`. When it is null, the hints leave the email out.
- `/v1/me/links` answers any member of the org, including members who are in no team (then `teams: []`, `chat: []`, `tracker: []`). It must not use the `not_in_team` check.
- When the caller's Linear link is missing, `getMyLinks` first runs the caller's Linear lookup inline (`linkTrackerIdentity`) with a 5-second timeout. A timeout reports `missing`.
- Link hints never block the daily.
- Copy (en):
  - Slack hint: `Standcast looks for you in Slack by your GitHub email ({email}). If your Slack email is different, ask an admin to link you under Settings → People.`
  - Google Chat hint: `Click Link my account under your team's digest in Google Chat, or mention the Standcast app in your team's space. For reminders, also send the app a direct message once.`
  - Linear hint: `Standcast looks for you in Linear by your GitHub email ({email}). If your Linear email is different, ask an admin to link you under Settings → People.`
  - `reminder.body`: `The team digest goes out at {digestAt}. Send yours with /daily in Claude Code. First time? docs.standcast.app/members/getting-started`
- Copy (pt-BR):
  - `reminder.body`: `O consolidado do time sai às {digestAt}. Envie a sua com /daily no Claude Code. Primeira vez? docs.standcast.app/pt-BR/members/getting-started`

## Review Focus

1. A person who is a member of the org but in no team calls `/v1/me/links`. They get `teams: []` and no missing links, not a 422. Test in Task 1.
2. `standcast_login_finish` is called with no sign-in started, or after the code expired. It returns `none` or `expired` and writes no credentials. `standcast_login_start` called twice replaces the first flow. Test in Task 3.
3. The PATH `standcast` is older than the plugin, or `--version` prints garbage. The launcher picks npx. Test in Task 4.
4. Slack is connected and some members already have a Slack identity or a `standcast.yml` override. The relink job neither touches nor duplicates them. When Slack is not connected, the job does nothing. Test in Task 6.
5. Sign-in succeeds for a person whose orgs list is empty. `standcast_login_finish` returns `signed_in` with `orgs: []` and `links: []`, so the skill can say "no organization yet, ask an admin". Test in Task 3.

---

### Task 1: The person's own link status (orchestrator)

**Files:**
- Create: `packages/orchestrator/src/modules/people/get-my-links.ts`
- Modify: `packages/orchestrator/src/modules/people/get-people-links.ts` (extract the per-person computation)
- Modify: `packages/orchestrator/src/modules/people/index.ts` (export)
- Test: `packages/orchestrator/test/use-cases/get-my-links.test.ts`, existing `get-people-links` tests

**Interfaces:**
- Produces `type MyLinks = { login: string; teams: string[]; email: string | null; chat: PersonChatLink[]; tracker: PersonTrackerLink[] }`. `PersonChatLink` and `PersonTrackerLink` already exist in get-people-links.ts.
- Produces `getMyLinks(deps: Deps, isMember: MembershipCheck, member: MemberRow, org: string): Promise<MyLinks>`. It authorizes the way any org-member read does (`authorizeInstallation` style, not `requireAdmin`, and not `resolveOrgContext`).

- [ ] **Step 1: Write the failing tests**

Use the existing get-people-links test setup.
- `test('a member sees their own chat and Linear links')`: Slack team plus `tracker.provider: linear`, with a Slack identity written and no Linear identity. Expect `chat: [{ provider: 'slack', status: 'linked', source: 'identity' }]`, `tracker: [{ provider: 'linear', status: 'missing', source: null }]`, `email` equal to the member's stored email, and `teams` equal to the team names.
- `test('a member in no team gets empty links, not an error')`: expect `{ teams: [], chat: [], tracker: [] }`.
- `test('a missing Linear link is looked up inline before reporting')`: fake the Linear lookup so that it finds the user. Expect `tracker[0].status === 'linked'`.
- `test('a slow Linear lookup reports missing after 5 seconds')`: the fake never resolves and the test advances the fake timer. Expect `missing`.
- `test('a non-member of the org is forbidden')`.
- `test('an admin override counts as linked from config')`.
- The existing `getPeopleLinks` tests keep passing unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/orchestrator/test/use-cases/get-my-links.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

Extract from `getPeopleLinks` a function that computes `PersonLinks` for one login from the resolved teams, the overrides and the identities. Both use cases call it.

`getMyLinks` works like this:
1. Resolve the installation for `org` for any member.
2. Load the config and the resolved teams.
3. If the computed tracker link is `missing` and Linear is connected, await `linkTrackerIdentity(deps, installationId, member.id)` raced against a 5-second timeout.
4. Recompute and return.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test packages/orchestrator`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator
git commit -m "feat(people): let a member read their own link status"
```

---

### Task 2: My links over the API, in the draft and in whoami

**Files:**
- Modify:
  - `apps/api/src/routes/v1.ts` (new route `GET /v1/me/links`)
  - `apps/api/src/openapi/schemas.ts` (`MyLinksSchema`, and `links` on `DraftSchema`)
- Modify: `packages/orchestrator/src/modules/daily/get-draft.ts` (`Draft.links: MyLinks`)
- Modify:
  - `apps/cli/src/api.ts` (`getMyLinks`)
  - `apps/cli/src/commands/whoami.ts`
  - `apps/cli/src/mcp/tools.ts` (`standcast_whoami` output)
- Test: `apps/api/test` (new or existing v1 test), `packages/orchestrator/test/use-cases/get-draft*.test.ts`, `apps/cli/test` (whoami, mcp tools)

**Interfaces:**
- Consumes `getMyLinks` and `MyLinks` from Task 1.
- Produces:
  - `GET /v1/me/links?org=<login>` with session auth. It returns `MyLinks` (200), or 401 / 403 / 404 like `/v1/draft`, but never `not_in_team`.
  - `Draft.links: MyLinks`.
  - `getMyLinks(apiUrl: string, token: string, org: string): Promise<MyLinks>` in `apps/cli/src/api.ts`.
  - The `standcast_whoami` output gains `links: { org: string; links: MyLinks }[]`. The field is omitted when the API is unreachable.

- [ ] **Step 1: Write the failing tests**

- API:
  - `test('GET /v1/me/links returns the caller\'s own links')`.
  - `test('GET /v1/me/links works for a member in no team')`: 200, with `teams: []`.
  - `test('GET /v1/me/links without org is 422 invalid_request')`.
- Draft: `test('the draft carries the person\'s links')`: `draft.links.login === member.login`.
- CLI:
  - `test('whoami prints link status per org when the API answers')`.
  - `test('whoami still prints login and orgs when the API is unreachable')`.
- MCP: `standcast_whoami` structured output includes `links` (existing MCP tool test style).

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/api apps/cli packages/orchestrator/test/use-cases`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- Register the route like `draft` (`orgQuery`, session security, OpenAPI example).
- `getDraft` calls `getMyLinks` for the resolved org in its `Promise.all`.
- `whoami` (both CLI and MCP) reads the stored credentials as today. Then, for each org, it calls `getMyLinks`, catching network and API errors and omitting `links` when they happen. The CLI prints one line per link: `slack: linked`, `linear: missing`.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test apps/api apps/cli packages/orchestrator && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api apps/cli packages/orchestrator
git commit -m "feat(api): show a member their own links in the draft, whoami and /v1/me/links"
```

---

### Task 3: Sign-in tools inside the conversation

**Files:**
- Create: `apps/cli/src/sign-in.ts` (shared device-flow sign-in)
- Modify:
  - `apps/cli/src/commands/login.ts` (use the shared code, same output and exit codes)
  - `apps/cli/src/mcp/tools.ts` (two new tools)
- Test: `apps/cli/test` (login command tests unchanged, plus new MCP tool tests)

**Interfaces:**
- Consumes:
  - `requestDeviceCode`, `pollAccessToken`, `canOpen`, `DeviceFlowError` (device-flow.ts)
  - `getMeta`, `createSession` (api.ts)
  - `writeCredentials` (credentials.ts)
  - `loginApiUrl` (session.ts)
  - `getMyLinks` (Task 2)
- Produces, in sign-in.ts:
  - `type StartedSignIn = { code: DeviceCode; apiUrl: string; githubUrl: string; clientId: string; override: string | undefined }`
  - `startSignIn(ctx: Ctx): Promise<StartedSignIn>`
  - `finishSignIn(ctx: Ctx, started: StartedSignIn): Promise<Session>`, which polls, creates the session and writes the credentials
  - `githubOverride(ctx)`, moved here from login.ts
- Produces the MCP tool `standcast_login_start`:
  - no input;
  - output `{ verificationUri: string; userCode: string; expiresIn: number }`;
  - opens the browser when `canOpen` allows it;
  - holds one pending flow per server process, and replaces any earlier one.
- Produces the MCP tool `standcast_login_finish`:
  - no input;
  - waits up to 60 seconds for the pending flow;
  - output:

    ```ts
    | { status: 'signed_in'; login: string; orgs: Org[]; links: { org: string; links: MyLinks }[] }
    | { status: 'pending' | 'expired' | 'denied' | 'none' }
    ```

- Neither tool returns or logs the token.

- [ ] **Step 1: Write the failing tests**

Use fake GitHub and API fetch handlers, following the existing login and MCP tests.
- `test('login_start returns the code and opens github.com')`.
- `test('login_finish signs in, writes credentials and returns login, orgs and links')`: the credentials file has the token, and the output has none.
- `test('login_finish returns pending while GitHub says authorization_pending after 60 seconds')`: with a fake sleep and clock.
- `test('login_finish returns expired and denied without writing credentials')`.
- `test('login_finish without login_start returns none')`.
- `test('a second login_start replaces the first')`: finish resolves with the second code's token.
- `test('sign-in with no orgs returns signed_in with empty orgs and links')`.
- `standcast login`: the existing tests pass unchanged.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/cli`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

Move the device-flow and session part of `login()` into `sign-in.ts`. `login()` becomes `startSignIn` plus printing plus `finishSignIn`. The MCP tools keep `{ started, promise }` in a closure inside `registerTools`. `finish` races the promise against a 60-second sleep and maps `DeviceFlowError` reasons:
- `expired_token` → `expired`
- `access_denied` → `denied`
- any other reason → an error response like the other tools

- [ ] **Step 4: Run them to see them pass**

Run: `bun test apps/cli && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cli
git commit -m "feat(cli): sign in from the MCP server with standcast_login_start and standcast_login_finish"
```

---

### Task 4: Plugin launcher

**Files:**
- Create: `packages/plugin/bin/standcast-mcp.js` (plain Node, CommonJS, no dependencies, executable)
- Modify: `packages/plugin/.mcp.json`
- Test: `packages/plugin/test/plugin.test.ts`, plus a new `packages/plugin/test/launcher.test.ts`

**Interfaces:**
- `.mcp.json`: `{"mcpServers":{"standcast":{"command":"node","args":["${CLAUDE_PLUGIN_ROOT}/bin/standcast-mcp.js"]}}}`
- The launcher exports, for tests, `chooseCommand(pathVersion: string | null, pluginVersion: string): { command: string; args: string[] }`:
  - It returns `{ command: 'standcast', args: ['mcp'] }` only when `pathVersion` parses as semver and is at least `pluginVersion`.
  - Otherwise it returns `{ command: 'npx', args: ['-y', `standcast@${pluginVersion}`, 'mcp'] }`.
  - On Windows the npx command is `npx.cmd`.
- When run as main, the launcher:
  - reads `pluginVersion` from `../.claude-plugin/plugin.json`;
  - gets `pathVersion` from `standcast --version`, or null when that is not found or fails;
  - spawns the chosen command with `stdio: 'inherit'`;
  - forwards SIGINT and SIGTERM;
  - exits with the child's code.

- [ ] **Step 1: Write the failing tests**

`launcher.test.ts`:
```ts
expect(chooseCommand('0.21.0', '0.21.0')).toEqual({ command: 'standcast', args: ['mcp'] });
expect(chooseCommand('0.22.1', '0.21.0').command).toBe('standcast');
expect(chooseCommand('0.20.0', '0.21.0')).toEqual({ command: expect.stringMatching(/^npx(\.cmd)?$/), args: ['-y', 'standcast@0.21.0', 'mcp'] });
expect(chooseCommand(null, '0.21.0').args).toEqual(['-y', 'standcast@0.21.0', 'mcp']);
expect(chooseCommand('standcast version unknown', '0.21.0').args[1]).toBe('standcast@0.21.0');
```
In `plugin.test.ts`, replace the `.mcp.json` assertion with the new command. Also assert that the launcher file exists and is executable.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/plugin`
Expected: FAIL.

- [ ] **Step 3: Implement**

- Parse `standcast --version` output for the first `x.y.z`.
- Compare numerically, part by part.
- Treat `standcast` as not found when spawning it fails.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test packages/plugin`
Expected: PASS.

Smoke check:
```bash
echo '{}' | node packages/plugin/bin/standcast-mcp.js
```
With the local CLI built or on PATH, the server starts (no crash) and exits when stdin closes.

- [ ] **Step 5: Commit**

```bash
git add packages/plugin
git commit -m "feat(plugin): start the MCP server with an up-to-date standcast or npx"
```

---

### Task 5: The `/daily` skill flow

**Files:**
- Modify: `packages/plugin/skills/daily/SKILL.md`
- Test: `packages/plugin/test/plugin.test.ts`, which already reads SKILL.md. Add assertions.

**Interfaces:**
- Consumes the tool names `standcast_login_start` and `standcast_login_finish` (Task 3), the `links` field in the draft (Task 2), and the link hint copy (Global Constraints).

- [ ] **Step 1: Write the failing test**

`test('the daily skill signs in inside the conversation and lists missing links')`. The test asserts that SKILL.md contains:
- `standcast_login_start`
- `standcast_login_finish`
- the three hint sentences from Global Constraints
- `to their team's digest`

It also asserts that SKILL.md no longer contains `posted to their team's Slack digest`.

- [ ] **Step 2: Run it to see it fail**

Run: `bun test packages/plugin`
Expected: FAIL.

- [ ] **Step 3: Implement**

**New step 0 in the MCP flow**
- When `standcast_get_draft` fails with an authentication error, or says there is no organization:
  1. Call `standcast_login_start`.
  2. Say one line with the link and the code. The browser should have opened.
  3. Call `standcast_login_finish` again while it returns `pending`.
- If it returns `expired`, offer to start again. If it returns `denied`, stop.
- If it returns `signed_in` with no orgs, say that no organization has Standcast for this account yet and to ask an admin, then stop.
- Otherwise, say the link lines and continue with the draft.

**Link lines**
- When the draft's `links` has a `missing` entry, say one line per missing link, using the hint sentences. Fill in `{email}`, or leave that part out when it is null.
- Say them once, before "Planned against done".
- They never block the daily.

**Fallback (no MCP tools)**
- Tell the person to install with `! curl -fsSL https://standcast.app/install.sh | sh` (macOS/Linux) or `! npm install -g standcast`, restart Claude Code, then run `/daily` again.
- The MCP-error bullet for authentication now points to step 0 instead of telling them to run `standcast login`.

**Wording**
- "The result is posted to their team's Slack digest" becomes "to their team's digest".

- [ ] **Step 4: Run it to see it pass**

Run: `bun test packages/plugin`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/plugin
git commit -m "feat(plugin): /daily signs in and lists missing links"
```

---

### Task 6: Link existing members when Slack is connected

**Files:**
- Create: `packages/orchestrator/src/modules/chat/link-chat-identities-job.ts`, with `LINK_CHAT_IDENTITIES_JOB = 'link-chat-identities'`, `enqueueLinkChatIdentities` and `linkInstallationChatIdentities`
- Modify: `packages/orchestrator/src/modules/chat/complete-slack-connect.ts` (enqueue after saving)
- Modify: `apps/worker/src/main.ts` (register the job, `keyed` policy like the tracker jobs) and `apps/worker/src/jobs/` (job wrapper with a schema)
- Modify (if needed): `packages/db/src/repo/*` (list the installation's members with id and email)
- Test: `packages/orchestrator/test/use-cases/link-chat-identities-job.test.ts`, and the existing complete-slack-connect test

**Interfaces:**
- Consumes `linkChatIdentities(deps, memberId, email, [installationId])` from `packages/orchestrator/src/identity.ts`.
- Produces:
  - `enqueueLinkChatIdentities(deps: Pick<Deps, 'queue'>, installationId: number): Promise<void>`. It logs on failure and never throws, mirroring `enqueueLinkTrackerIdentities`.
  - `linkInstallationChatIdentities(deps: Deps, installationId: number): Promise<void>`. It runs `linkChatIdentities` for every member of the installation who has no Slack identity, using the stored `members.email`.

- [ ] **Step 1: Write the failing tests**

- `test('connecting Slack enqueues the chat identity job')`.
- `test('the job links members without a Slack identity by their stored email')`: two members with no identity, a fake Slack `findUserByEmail`. Both are linked.
- `test('the job leaves linked members and overrides as they are')`: a member with an identity is not looked up again, and an override member is linked to the override id.
- `test('the job does nothing when Slack is not connected')`.

- [ ] **Step 2: Run them to see them fail**

Run: `bun test packages/orchestrator/test/use-cases/link-chat-identities-job.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

Follow the `LINK_TRACKER_IDENTITIES_JOB` pattern in `packages/orchestrator/src/modules/linear/tracker-identity.ts`: the job data is `{ installationId }`, and the singleton key is `link-chat:${installationId}`. Rate limits are handled by the existing queue retry: a Slack rate-limit error propagates out of the job.

- [ ] **Step 4: Run them to see them pass**

Run: `bun test packages/orchestrator apps/worker && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/orchestrator apps/worker packages/db
git commit -m "feat(slack): link existing members when Slack is connected"
```

---

### Task 7: Texts and member docs

**Files:**
- Modify: `packages/core/src/i18n.ts` (`reminder.body` in both languages)
- Modify: `apps/web/src/i18n/en.ts` and `apps/web/src/i18n/pt-BR.ts` (the People tab Google Chat option text, key around `en.ts:470`)
- Modify:
  - `docs/site/members/getting-started.md`, `docs/site/members/claude-code.md`, `docs/site/members/cli.md` and `docs/site/troubleshooting.md`
  - their pt-BR copies
  - `docs/site/admin/slack.md` and its pt-BR copy (people no longer need to sign in again after Slack is connected)
  - the changelog, under Unreleased (en and pt-BR)
- Test: the existing reminder and web i18n tests, plus `bun run check-docs`

- [ ] **Step 1: Update the reminder and the tests that assert its text**

Use the exact `reminder.body` copy from Global Constraints.

- [ ] **Step 2: Replace the People tab Google Chat text**

en: `The person clicks Link my account under the team's digest in Google Chat, or mentions the Standcast app in the team's space.`
pt-BR: `A pessoa clica em Vincular minha conta embaixo do consolidado do time no Google Chat, ou menciona o app do Standcast no espaço do time.`

- [ ] **Step 3: Rewrite `members/getting-started.md` (en and pt-BR) around two steps**

1. In Claude Code, run `/plugin marketplace add ImFelipeOliveira/standcast`, then `/plugin install standcast@standcast`.
2. Run `/daily`, sign in on GitHub when it shows the code, and fix any link it lists.

Then add a section "Without Node.js or in other MCP clients" with the CLI install, moved from the current page. Adjust `claude-code.md`, `cli.md` and `troubleshooting.md` wherever they say the plugin needs the CLI installed first, or that people must run `standcast login` again after Slack is connected.

- [ ] **Step 4: Verify**

Run: `bun test packages/core apps/web && SUPPORT_EMAIL=support@example.com bun run docs:build && bun run check-docs`
Expected: PASS, and `docs: all checks passed`.

- [ ] **Step 5: Commit**

```bash
git add packages/core apps/web docs/site
git commit -m "docs: two-step start for members; reminder points to it"
```

---

### Final check

Run: `bun run lint && bun run check-pins && bun run check-deps && bun run check-layers && bun run typecheck && bun test && bun run web:build`

Expected: all pass. Lint shows only the 5 warnings already on `dev`. Then run:

```bash
git grep -nE '^[[:space:]]*(//|/\*)' -- '*.ts' '*.tsx' '*.js'
```

It must print no comment lines added by this branch.
