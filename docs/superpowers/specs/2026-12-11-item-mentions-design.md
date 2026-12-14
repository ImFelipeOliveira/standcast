# Mentions on blockers and support requests

Date: 2026-12-11
Status: approved 2026-12-11

## Why

A daily often names the people who can unblock it: "the production launch is with two colleagues", "a colleague: review the search PR". Today those names reach the chat space as plain text. Nobody gets notified, so the blocker sits there until someone reads the whole post.

A customer org hit this on 2026-12-11. Their dailies come from their own skill, which ends in `standcast submit`. The author line was a real mention chip; the people named inside the items were not.

Standcast cannot mention someone from free text: an item is only `{ text, ref }`, Standcast does not know who a bare name refers to, and the renderers escape `<` on purpose so typed text can never become a mention (or `@all`).

## What we build

While writing the daily, the person picks, from a list Standcast returns, who should resolve each blocker or support request. Standcast mentions the picked people in the format of the chat the daily is posted to, and the blocker DM goes to them.

1. **List people.** A new endpoint returns the people of the org's teams, members and managers. The skill shows that list after the person answers the blockers and support questions.
2. **Store the pick.** Blocker and support items get an optional `mentions` field with GitHub logins.
3. **Mention in the chat.** Wherever Standcast posts the item (daily post, digest, digest summary), the picked people appear after the item text as native mentions: `<users/123>` in Google Chat, `<@U123>` in Slack. A person without a linked chat account appears as `@login` in plain text, the same fallback the author line uses today.
4. **Route the blocker DM.** A blocker with `mentions` sends the existing "can you help unblock it?" DM to the picked people instead of the automatic choice (PR reviewers, CODEOWNERS, card owner, manager).

Slack and Google Chat are both supported. Slack is less used today, but every rendering and routing change covers it.

## Goals

- The person picks who resolves each blocker or support request, from a list, without typing logins.
- The picked people are mentioned natively in Slack and Google Chat.
- Integrations that only call `standcast submit` (like that customer's own skill) can use it with one extra CLI call: `standcast people`.

## Non-goals

- DMs for support requests. Support mentions only appear in the chat posts.
- Mentions on `yesterday` and `today` items.
- Editing chat messages already posted. A resubmit that changes mentions does not touch a daily post or late-daily reply already sent; neither chat adapter can edit messages.
- `mentions` in the API-key org API (`toOrgItem` in `packages/orchestrator/src/modules/org/list-org-dailies.ts`, `OrgItem` schema) and in the `blocker.opened` webhook. Both keep `{ text, ref }`. The `daily.submitted` webhook carries the stored items, so it does include `mentions`.
- Showing mentions in the web portal (history, blockers page) or in the manager MCP tools' rendering.
- Turning names typed in the text into mentions.
- Telling, in the list, whether each person has a linked chat account.
- Changing that customer's own skill. That is theirs; we hand them the change after this ships.

## Anti-goals

- The list must not become a directory: no emails, no activity, no counts. Login, name and teams only.
- No mention can ever come from text the person typed. Only logins validated against the org's teams become mentions.
- Nothing in the list or the mentions ranks or evaluates people.

## Approaches

- **A. Own endpoint, `GET /v1/people` (picked).** Plus the MCP tool `standcast_list_people` and the CLI command `standcast people`. More surface (endpoint, OpenAPI, MCP tool, CLI command, docs), but cheap to call: that customer's skill builds its own draft and only uses `standcast submit`, so it can fetch the list without running the Standcast draft.
- **B. A `people` field in `GET /v1/draft`.** Less code, since our skill already reads the draft. Rejected: integrations like that customer's would run the whole draft (GitHub activity, Linear, plan) just to get the list.

A was picked on 2026-12-11, and asked for each chat's native mention format, Slack included.

## Design

### API: `GET /v1/people?org=<org>`

- Same auth, rate limit and errors as `GET /v1/draft`: session auth, `org` required, `org_not_found`, `org_not_configured`, `not_in_team`. Add the path to the `sessionAuth` list in `apps/api/src/routes/v1.ts`.
- Response:

  ```json
  {
    "org": "acme",
    "people": [
      { "login": "alice", "name": "Alice Silva", "teams": ["Partner"] },
      { "login": "bruno-dev", "name": null, "teams": ["Marketplace", "Partner"] }
    ]
  }
  ```

- `people` is the union of `memberLogins` and `managerLogins` of every team in the org's config, resolved with `resolveTeamsWithNotices`, without the caller. Managers count because the person who can unblock is often a lead listed only under `managers`.
- Order: people who share at least one team with the caller first, then the rest. Inside each group, by `name` (falling back to `login`), case-insensitive.
- `teams`: names of the configured teams the person is a member or a manager of, in config order.
- "Shares a team with the caller" means one of those teams is among the caller's own teams (`ctx.mine`).
- `name`: the GitHub profile name, fetched in batches with one GraphQL query per 100 logins (aliased `user(login:)` fields, through `queryGraphql` in `packages/adapters/github`). `null` when the profile has no name or the lookup fails; a failed lookup never fails the request.
- Logins are lowercase, as `memberLogins` already are.

### Item schema

- `packages/core/src/daily.ts`: blocker and support items accept `mentions?: string[]`.
  - Up to 5 different people, counted after deduplication (an empty list means nobody and is dropped), each a GitHub login (`^[a-z0-9](?:[a-z0-9-]{0,38})$` after lowercasing).
  - Deduplicated case-insensitively and stored lowercase.
  - `yesterday` and `today` items keep the current schema, so `mentions` there is dropped like any unknown key.
- The OpenAPI `DailySubmission` schema comes from core and follows. Update the webhook `WebhookItem` schema in `apps/api/src/openapi/webhooks.ts` so daily webhooks document `mentions` (the payload already carries the stored items as they are).

### Submit validation

- `POST /v1/dailies` rejects with `invalid_daily` (the code other item errors use), before storing anything, when a mention is not a member or manager of a team of the org, or is the author. Each issue has the path of the mention (`blockers.0.mentions.1`); the "not in a team" message names the login, so the skill can fix it with the person.
- While GitHub cannot fully list a team (a manager team unavailable, or a team listing truncated), a login missing from the partial list is still rejected, fail-closed, but its message says it could not be checked and to try again later, instead of claiming the person is outside the teams.
- Resolving managers can call GitHub, so submit resolves the teams only when the payload has at least one mention.

### Rendering

- `packages/core/src/digest.ts`: `itemInlines` appends ` → ` and the mentions, separated by `, `, after the item text and before the `🔗` line. Each mention is `personInline({ login, chatUserId })`, so it becomes `{ mention }` when the person has a chat id and `@login` text otherwise.
- The builders (`buildDailyPost`, `buildDigest`, `buildDigestSummary`) take the chat ids of the mentioned people. Callers (`post-daily.ts`, `send-digest.ts`) resolve them per provider with `chatUserIdsFor`, the same function they use for the author, so member overrides and linked identities both count.
- The Slack and Google Chat renderers already turn `{ mention }` into `<@U…>` and `<users/…>`. No renderer change, but each gets a test with a mentioned item.
- Example, Google Chat:

  ```
  🚧 Impedimentos:
  • Lançamento do self-onboarding em produção → <users/111>, <users/222>
  ```

### Blocker routing

- `packages/orchestrator/src/modules/delivery/route-blocker.ts`: when the blocker has `mentions`, `resolveRouteTarget` returns `{ reason: 'chosen', logins: mentions }` (without the author) before looking at the ref. The existing fallback stays: when none of the picked people is reachable in chat, the DM goes to the managers.
- New reason `chosen` in `packages/core/src/blocker-routed.ts`, with the i18n key `blockerRouted.reason.chosen` in English and Portuguese ("{author} picked you to help with this blocker." / "{author} escolheu você para ajudar com este impedimento.").
- Resubmitting keeps today's rule: a blocker already routed that day is not routed again, so changing its mentions on a resubmit sends no new DM. A digest not sent yet shows the new mentions; posts already sent stay as they are (see Non-goals). Known limit: on a team that posts each daily, mentions added on a resubmit reach nobody. The main flow picks mentions before the first submit.
- The DM itself does not list the other picked people.

### CLI and MCP

- CLI: `standcast people [--org <org>]` prints the response JSON. Exit codes as `standcast draft`: 2 not authenticated, 3 ambiguous org, 1 other errors.
- MCP: `standcast_list_people` with optional `org`, read-only hints like the other read tools, result marked untrusted (names are third-party text).

### Skill and MCP instructions

Update `packages/plugin/skills/daily/SKILL.md` (MCP and CLI flows), the MCP `INSTRUCTIONS` and the `daily` prompt in `apps/cli/src/mcp/server.ts`:

- After the blockers and support answers, if either list is not empty, call `standcast_list_people` (or `standcast people`) once.
- Show the list numbered, as `Name (login)`, people from the person's teams first, at most 30 lines with the rest as a count, and ask, for each blocker and support request, who should resolve it: numbers, logins, or "nobody".
- Put the picked logins in that item's `mentions`. Never add a mention the person did not pick. Mentions are optional; "nobody" leaves the field out.
- The final review shows the mentions next to each item, and the confirmation covers them.
- If the list call fails, say it in one line and continue without mentions.

### Docs

Update the API reference (generated from OpenAPI), the CLI reference for `standcast people`, the MCP tools list and the daily guide in `docs/`. The builder finds the pages.

## Testing

- Core: item schema (limits, lowercase, dedupe, dropped on yesterday and today), `itemInlines` with and without chat ids.
- Renderers: one Slack and one Google Chat test with a mentioned item.
- API: `GET /v1/people` (order, caller excluded, name lookup failure gives `null`), submit validation errors.
- Routing: `chosen` reason, fallback to managers when no picked person is reachable, author excluded.
- CLI and MCP: the new command and tool.

## Rollout

- A CLI or MCP server older than this change validates with the old core schema, which drops `mentions` silently before the request is sent. Integrations need the new CLI; that customer's skill must require it when we hand them the change.

## Calls made after the builder check

These were decided without asking, and can be overridden:

- Managers can be picked (they are in the list and pass validation).
- Posts already sent are not edited on resubmit; the gap on post-each-daily teams is accepted.
- The API-key org API and the `blocker.opened` webhook do not carry `mentions` yet.

## Left to the builder

- File layout of the new endpoint, orchestrator module, CLI command and MCP tool, following the existing ones.
- Where exactly the people's chat ids are resolved in `send-digest.ts` and `post-daily.ts`.
- Docs pages to touch.
