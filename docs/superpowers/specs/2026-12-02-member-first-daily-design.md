# A member's first daily without help

Date: 2026-12-02. Project 1 of 3 in the onboarding review. The other two are the admin setup guide and Google Chat linking.

## Intent

The Orange team got stuck on the local setup. Felipe had to walk every person who writes a daily through it by hand. The setup has four steps:

1. Install the CLI binary (curl, npm or a manual download, sometimes with a `PATH` fix).
2. Run `standcast login` in a terminal.
3. Add the plugin marketplace and install the plugin in Claude Code. The plugin does not install the CLI.
4. Restart Claude Code.

When a step fails, the person has nothing that tells them why.

On top of that, linking is invisible to the person it affects. A Slack, Google Chat or Linear link that failed shows up only to admins, as `no_chat_identity` or as an empty draft. The person just sees `@login` in the digest, or never gets a reminder.

Goal: a person who writes the daily installs the plugin, types `/daily`, and reaches their first daily on their own. Along the way they see what is linked and what to do about anything that isn't.

The daily stays a Claude Code / MCP activity. Writing the daily on the web is out of scope (Felipe's decision).

## Goals

- For anyone with Node.js, the plugin's MCP server starts after `/plugin install`, with no separate CLI install and no restart.
- Sign-in happens inside the Claude Code conversation. `/daily` shows the GitHub device code and link, opens the browser, and continues once the person authorizes.
- After sign-in and at the start of `/daily`, the person sees their link status for the chat tool of each of their teams and for Linear when a team uses it. For each missing link they see one concrete action.
- Connecting Slack links every existing member right away. People who signed in before Slack was connected no longer have to sign in again.
- The member docs describe the new two-step path: install the plugin, run `/daily`.

## Non-goals

- Writing the daily on the web or in chat.
- Changing how Google Chat linking works, such as link codes, DMs or the sign-in link page. That is project 3. This project only tells the person where to click.
- The admin setup checklist (project 2).
- A Windows install script. Windows users get the npx path.
- Showing members other people's link status.

## Anti-goals

- Installing anything globally without the person asking. npx uses its own cache. The launcher never writes to `PATH` or to `~/.local/bin`.
- Sending local AI sessions to Standcast. Nothing about the draft's privacy changes.
- A sign-in that can be completed for the wrong person. The device flow stays the GitHub device flow, and the person authorizes in their own browser.

## Constraints and facts

- **MCP server.** The plugin's MCP server is `standcast mcp`, declared in `packages/plugin/.mcp.json` as `{"command": "standcast", "args": ["mcp"]}`. If the binary is missing, the server never starts, and the skill falls back to telling the person to install it.
- **Credentials.** The MCP tools read credentials on every call (`requireCredentials` / `requireBoundCredentials` in `apps/cli/src/mcp/tools.ts` and `apps/cli/src/session.ts`). Credentials written by a sign-in tool therefore take effect on the next tool call, without a restart.
- **CLI sign-in.** `standcast login` (`apps/cli/src/commands/login.ts`) does the following:
  - requests a GitHub device code (`requestDeviceCode`);
  - prints the URI and code, opens the browser, and polls (`pollAccessToken`);
  - exchanges the GitHub token for a Standcast session (`createSession`, `POST /v1/sessions`);
  - writes `~/.config/standcast/credentials.json`.
  - The server runs `syncMemberFromGitHub` at session start, which links Slack by email and enqueues the Linear link.
- **npm package.** The `standcast` npm package (`npm/standcast/bin/standcast.js`) ships platform binaries as optional dependencies: darwin arm64/x64, linux arm64/x64 and win32 x64. `npx -y standcast mcp` already works and is documented for other MCP clients.
- **Plugin version.** The plugin version lives in `packages/plugin/.claude-plugin/plugin.json` (0.20.0) and is kept in step with the CLI version by the release process.
- **Link status logic.** It exists for admins only: `getPeopleLinks` in `packages/orchestrator/src/modules/people/get-people-links.ts`, behind `requireAdmin`. It computes, per person, chat links per provider of their teams and the Linear link when a team uses Linear, each as `linked` or `missing` with source `config` or `identity`.
- **Slack lookup.** Slack linking by email is `linkChatIdentities` (`packages/orchestrator/src/modules/session/identity.ts`). It runs only at sign-in. `complete-slack-connect.ts` links nobody.
- **Google Chat.** Google Chat links only from the chat (the digest button or a mention in the team space). Reminders there also need the person to have sent the app a direct message once (`no_dm_space`).
- **Reminder text.** The reminder text is `reminder.body` (`packages/core/src/i18n.ts:214` pt-BR, `:519` en): "Send yours with /daily when you can."

## Approaches

1. **Guide inside Claude Code without changing distribution.** `/daily` detects what is missing and tells the person to type `! curl … | sh`, `! standcast login`, then restart. This is cheap, but it keeps three commands and a restart, and it does not work on Windows.
2. **The plugin takes care of itself. (Picked by Felipe.)**
   - A launcher starts the MCP server from the installed binary, or from npx when there is none.
   - Sign-in runs as MCP tools inside the conversation.
   - This removes the install and the restart for anyone with Node, which is exactly the hand-holding Orange needed.
3. **Ship the binary inside the plugin.** The plugin would be platform-specific and much larger, and Claude Code plugins have no per-platform packaging. Rejected.

## Design

### 1. Plugin launcher

- `packages/plugin/.mcp.json` runs `node ${CLAUDE_PLUGIN_ROOT}/bin/standcast-mcp.js`.
- The launcher (`packages/plugin/bin/standcast-mcp.js`, plain Node, no dependencies) works like this:
  - If a `standcast` binary is on `PATH` and its `standcast --version` is at least the plugin version, it runs `standcast mcp` with stdio passed through. *(Builder-check call: an older installed CLI would lack the sign-in tools, so it is skipped in favor of npx.)*
  - Otherwise it runs `npx -y standcast@<plugin version> mcp`. The version is read from the plugin's own `plugin.json`, so the plugin and the CLI always match. The pinned exact version is also a supply-chain guard.
  - It exits with the child's exit code and forwards signals.
- *Builder-check calls:*
  - **Slow first download.** A slow first npx download, or one blocked by a proxy, can exceed Claude Code's MCP start-up timeout. The launcher cannot show progress there, so this case falls into the same skill fallback as "no Node".
  - **The release window.** Between merging a release and the npm publish finishing (a few minutes), `standcast@<new version>` may not exist yet. The launcher keeps the exact pin (a supply-chain guard) and accepts that window; the skill fallback covers it.
- If Node is missing, the MCP server fails to start, as it does today. The skill's existing fallback then tells the person to install the CLI with the install script (macOS/Linux) and restart. The text gets updated (see 4).

### 2. Sign-in as MCP tools

Two new tools in `apps/cli/src/mcp/tools.ts`, sharing the device-flow code with `commands/login.ts` (extract the common part, do not duplicate it). They pick the API URL with `loginApiUrl` and honor the local-only `STANDCAST_GITHUB_URL` override exactly as `standcast login` does. *(Builder-check call.)*

- **`standcast_login_start`** (no input)
  - Requests a device code, opens the browser when it can (same rule as the CLI), and starts polling in the MCP server process.
  - Returns `{ verificationUri, userCode, expiresIn }`.
  - Calling it while a sign-in is pending replaces the pending one.
- **`standcast_login_finish`** (no input)
  - Waits for the pending sign-in for up to 60 seconds.
  - On success it creates the session, writes the credentials file exactly as `standcast login` does, and returns `{ status: 'signed_in', login, orgs, links }` (links as in 3).
  - Otherwise it returns `{ status: 'pending' }`, `{ status: 'expired' }`, `{ status: 'denied' }` or `{ status: 'none' }` (no sign-in started).
  - The skill calls it again while the status is `pending`.

Both tools are annotated as not read-only and not destructive. They never print the token.

### 3. The person's own link status

- **API endpoint.** New `GET /v1/me/links?org=` with session auth, following `/v1/draft` (the org is the `org` query parameter, `orgQuery` in `apps/api/src/routes/v1.ts`). Any member of the org may call it, and it returns only the caller's own status:

  ```ts
  type MyLinks = {
    login: string;
    teams: string[];          // teams the person is a member or manager of
    email: string | null;     // the primary verified GitHub email used for matching
    chat: { provider: 'slack' | 'google-chat'; status: 'linked' | 'missing'; source: 'config' | 'identity' | null }[];
    tracker: { provider: 'linear'; status: 'linked' | 'missing'; source: 'config' | 'identity' | null }[];
  };
  ```

- **Email used.** `email` is `members.email`, the primary verified GitHub email stored at sign-in. It is the same one `linkChatIdentities` matches with. When it is null, the hints leave the email out. *(Builder-check call.)*
- **A fresh Linear link.** Sign-in only enqueues the Linear lookup. Right after sign-in, Linear would read `missing` only because the job has not run yet. So when the caller's Linear link is missing, `getMyLinks` first runs the caller's Linear lookup inline, with the same code as `enqueueLinkTrackerIdentity`'s job and a short timeout. Then it reports. A timeout reports `missing`. *(Builder-check call.)*
- **Orchestrator use case.** `getMyLinks` lives next to `getPeopleLinks`. The per-person computation is factored out of `getPeopleLinks` so both use it. `getPeopleLinks` keeps its admin check and output.
- **`links` in the draft.** The draft response (`standcast_get_draft` / `standcast draft`) gains `links: MyLinks` for the selected org.
- **`whoami`.** `standcast_whoami` and `standcast whoami` keep their local output and add `links` per org when the API is reachable. They omit it when it is not.
- **What the skill tells the person for each missing link.** The skill (`packages/plugin/skills/daily/SKILL.md`) says one line per missing link, in the person's language, once at the start of `/daily` and after sign-in. It never blocks the daily, because links only affect mentions and reminders:
  - **Slack missing:** "Standcast looks for you in Slack by your GitHub email (`{email}`). If your Slack email is different, ask an admin to link you under Settings → People."
  - **Google Chat missing:** "Click **Link my account** under your team's digest in Google Chat, or mention the Standcast app in your team's space. For reminders, also send the app a direct message once."
  - **Linear missing:** "Standcast looks for you in Linear by your GitHub email (`{email}`). If your Linear email is different, ask an admin to link you under Settings → People."
  - When everything is linked, it says nothing.

### 4. The `/daily` skill flow

The rules section is unchanged. The flow changes are these:

- **Step 0 (new).**
  - If `standcast_get_draft` fails with an authentication error, or with "no organization", call `standcast_login_start`.
  - Show the code and link in one short message ("Open {uri} and enter the code {code}. Your browser should have opened").
  - Then call `standcast_login_finish` until it returns `signed_in`, or stops with `expired` or `denied`. On `expired`, offer to start again. On `denied`, stop.
  - After sign-in, say the link lines (3), then continue with the draft.
- **Link lines in the draft.** When `links` has anything missing, say the link lines once before "Planned against done".
- **Fallback text.** When the MCP tools are missing (no Node), the text is updated to:
  - install with `! curl -fsSL https://standcast.app/install.sh | sh` (macOS/Linux), or `! npm install -g standcast`;
  - then restart Claude Code and run `/daily` again.
  - Sign-in then happens through the tools, so the fallback no longer asks for `standcast login`.
- **Wording fix.** "The result is posted to their team's Slack digest" becomes "to their team's digest". The team may use Google Chat.

### 5. Link existing members when Slack is connected

When `completeSlackConnect` stores a connection, it enqueues a job that runs the Slack email lookup for every member of the installation who has no Slack identity. The lookup is the same logic as `linkChatIdentities`, with overrides first, and uses the stored `members.email`. The job honors Slack rate limits through the existing queue retry behavior. It has no cap, because installations are team-sized. *(Builder-check calls: the stored email is the one from the last sign-in; members outside every team are included too, since `linkChatIdentities` does the same at sign-in.)*

### 6. Text and docs

- **`reminder.body`** stays about `/daily` and adds where to start the first time:
  - en: "The team digest goes out at {digestAt}. Send yours with /daily in Claude Code. First time? docs.standcast.app/members/getting-started"
  - pt-BR: the equivalent, with the pt-BR docs path.
- **`docs/site/members/getting-started.md` and its pt-BR copy** are rewritten around two steps:
  1. Install the plugin: `/plugin marketplace add ImFelipeOliveira/standcast`, then `/plugin install standcast@standcast`.
  2. Run `/daily`, sign in when asked, and fix any link it lists.

  An "Without Node.js / other MCP clients" section keeps the CLI install. The `claude-code.md`, `cli.md` and `troubleshooting.md` pages are adjusted where they say the plugin needs the CLI installed first.
- **The People tab text** (`apps/web/src/i18n/en.ts:470` and pt-BR) currently tells admins that a direct message to the Google Chat app links the person. That is wrong. It is replaced with the button/mention instruction above.

## What success looks like

A new person with Node runs `/plugin install standcast@standcast`, then `/daily`, authorizes on GitHub, sees "Slack: linked; Linear: not found by your email, ask an admin…", and submits their daily, with no terminal, no restart and nobody's help.

## Left to the builder

- How the device-flow code is shared between `commands/login.ts` and the MCP tools.
- How the pending sign-in is held in the MCP server process (one at a time).
- How the Slack relink job is shaped. Reuse the existing identity code; overrides win.
- The exact API route registration and OpenAPI entry, following `/v1/draft`.
- Updating `packages/plugin/test/plugin.test.ts`, which asserts the current `.mcp.json` command.
- Test layout, following each module's existing tests.
