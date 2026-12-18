# API changelog

Versions match the GitHub releases. During the public beta (0.x), incompatible changes are listed here before they ship; from 1.0 they are announced at least 90 days in advance. See the versioning guide.

## Unreleased

- Jira Cloud. All changes are additive; the Linear names stay as they are.
- `GET /v1/draft`: `links.tracker[].provider` can be `jira`, next to `linear`, and `links.tracker[].source` can be `self`, when the person linked their own Atlassian account, next to `identity` and `config`. Clients that switch on these values should ignore ones they do not know.
- `GET /v1/draft`: `warnings` can have the sources `jira_activity`, `jira_pending` and `jira_plan`, with the same codes as the other sources and the new code `query_failed`, for a Jira request that Jira rejected. Jira issues appear in `activity`, `pending` and `plan` with the kinds `card_started` and `card_done`; there is no `card_moved` for Jira.
- `GET /v1/draft`, `activity` and `pending`: for Jira, `repo` is the Jira project key and `url` is the issue URL on `https://<site>.atlassian.net`.

## 0.25.1 — 2026-12-17

- No public API changes.


## 0.25.0 — 2026-12-16

- CLI and MCP: in `standcast draft --sessions` and `standcast_get_draft`, each `work` item has `commits` (the person's local commits per repository and branch, with `count`, `unpushed` (`null` when unknown), `subjects` and `at`), and each session has `actions`, `lastReply` and `recap`. `standcast submit` exits with code `4`, and `standcast_submit_daily` fails with `invalid_input`, when an item's text or link title looks like it carries a token or password, an email address, a Brazilian phone number, a CPF or a CNPJ; the message names the field, such as `yesterday.0.text` or `yesterday.0.ref.title`.
- `GET /v1/draft`: `activity` items can have the kinds `pr_deployed` (with `branch` and `environment`, `staging` or `production`) and `card_moved` (with `state` and, when Linear has it, `previousState`). Clients that switch on `kind` should ignore kinds they do not know.

## 0.24.1 — 2026-12-14

- MCP: `standcast_submit_daily` accepts an optional `language` (a BCP 47 tag such as `pt-BR`), the language the confirmation form asks in. Without it, the form follows `STANDCAST_LANG`, then `LC_ALL`, then `LANG`, then English, as before.

## 0.24.0 — 2026-12-11

- MCP: when the client supports elicitation, the confirmation form of `standcast_submit_daily` has one multi-select list of people per blocker and support request, and the picks there replace the `mentions` the agent sent. `standcast_list_people` returns `pickInForm`, `true` when that form asks for the mentions.

## 0.23.0 — 2026-12-11

- New route `GET /v1/people?org=`: the login, name and teams of the members and managers of the teams configured for the organization, for any signed-in member.
- `POST /v1/dailies`: items of `blockers` and `support` accept `mentions`, up to 5 different GitHub logins picked to resolve the item (repeated logins count once; an empty list means nobody was picked, and a blocker is still routed automatically). A mention of a person outside the teams of the organization, or of the author, is rejected with `422 invalid_daily`: each issue has the mention's path, such as `blockers.0.mentions.1`, and the message `<login> is not in a team of this organization`, `you cannot mention yourself`, or, while GitHub cannot list every team, `<login> could not be checked because GitHub did not list every team; try again later`. Standcast mentions them in chat posts, and the blocker direct message goes to those with a chat identity, or to the managers when none has one.
- The `daily.submitted` webhook includes `mentions` in the items of `blockers` and `support`, only when the person picked someone.
- CLI and MCP: new command `standcast people` and tool `standcast_list_people`. `standcast submit` exits with code `4` when the API rejects the daily as `invalid_daily`, and its error lists the issues.

## 0.22.1 — 2026-12-11

- No public API changes.


## 0.22.0 — 2026-12-10

- Internal: new session route `GET /v1/me/links?org=` (used by the CLI and the MCP tools): the signed-in person's own links in that organization, each chat and tracker provider marked `linked` or `missing`. `GET /v1/draft` now includes the same object as `links`, or `null` when the links could not be read; the draft is returned either way.
- MCP tools: new tools `standcast_login_start` and `standcast_login_finish`. A session the API no longer accepts (401) now fails with `not_logged_in` instead of the API's error code, an account with no organization fails with the new code `no_organization`, and a sign-in that fails fails with the new code `sign_in_failed`. MCP clients that matched the old codes should match these.

## 0.21.0 — 2026-12-03

- Internal: `POST /v1/app/orgs/{installationId}/teams/{team}/report` (used by the web app) accepts optional `frequency` (`daily` or `weekly`, default `weekly`), `environments` (`production`, `staging` or `both`, default `production`) and `stagingBranch` (string or `null`, default `null`). Bodies that omit them still work; unsupported values return `422 invalid_request`.

## 0.20.0 — 2026-12-01

- No public API changes.


## 0.19.0 — 2026-11-17

- No public API changes.


## 0.18.0 — 2026-11-17

- No public API changes.


## 0.17.0 — 2026-11-16

- Away periods. New session routes `GET /v1/away`, `POST /v1/away` and `POST /v1/away/{periodId}/cancel` (used by the CLI and the MCP tools), and two new error codes, `invalid_away_period` (422) and `away_overlap` (422). `missing` in the `digest.sent` webhook no longer lists people who are away on that date. `missing` in `/v1/org/digests` is now the list stored when the digest was posted, which also leaves out away people and keeps a person listed if they send the daily after the digest; digests posted before this change still compute `missing` when read.

## 0.16.0 — 2026-11-16

- No public API changes.


## 0.15.0 — 2026-11-16

- No public API changes.


## 0.14.1 — 2026-11-15

- No public API changes.


## 0.14.0 — 2026-11-15

- No public API changes.


## 0.13.1 — 2026-11-15

- No public API changes.


## 0.13.0 — 2026-11-15

- No public API changes.


## 0.12.0 — 2026-11-15

- No public API changes.


## 0.11.0 — 2026-11-14

- No public API changes.


## 0.10.0 — 2026-11-13

- `standcast.yml` accepts `signals.blocker_alert_days` on a team: an optional positive whole number of days. When it is absent, the stale blocker alert is off. Zero, negative, fractional and quoted values fail validation with `blocker_alert_days must be a whole number of days greater than 0`.
- The errors guide lists `blocker_not_current` (409), returned only by the web app route that reopens a blocker when the author sent a later daily without it.
- New web app routes for a team's history, readable by the team's members and managers and by admins: `GET /v1/app/orgs/:id/teams/:team/history/digests` (days with digest status, team counts and chat link; `from`, `to`, last 28 days by default), `GET .../history/digests/:date` (one day's digest), `GET .../history/search` (`q` of 2 to 100 characters, `from`, `to`, last 28 days by default, at most 100 results) and `GET .../history/shipped` (pull requests and cards, `from`, `to`, last 7 days by default). Ranges cover at most 92 days. They return `422 invalid_request` for a malformed date, `from` after `to`, a range over 92 days or a `q` outside 2 to 100 characters, `403 forbidden` for a team the person cannot read and `404 not_found` for an unknown team.
- `GET /v1/app/orgs/:id/teams/:team/today` returns `chat: { provider, url }`. `url` is `null` until the day's digest is sent or when no link can be built.

## 0.9.4 — 2026-11-12

- No public API changes.


## 0.9.3 — 2026-11-11

- No public API changes. The Google Chat webhook receiver (`POST /webhooks/google-chat`) also accepts events from a Chat app built as a Google Workspace add-on: a Google ID token for `service-<project number>@gcp-sa-gsuiteaddons.iam.gserviceaccount.com` with the endpoint URL as the audience, and the event under `chat.addedToSpacePayload`, `chat.removedFromSpacePayload` or `chat.messagePayload`. It answers those events with `hostAppDataAction.chatDataAction.createMessageAction`. Events in the legacy format are handled as before.

## 0.9.2 — 2026-11-08

- No public API changes.


## 0.9.1 — 2026-11-08

- `GET /install.sh` responds `301` to `{LANDING_URL}/install.sh` instead of `200` with the script. On the hosted service that destination is `https://standcast.app/install.sh`.

## 0.9.0 — 2026-11-08

- `managers` in `standcast.yml` accepts GitHub teams written `"@org/team-slug"`, alone or mixed with logins. Until now an entry had to be a GitHub login and `@org/team` was a validation error.
- A value in `members` that starts with `@` must be a GitHub team written `"@org/team-slug"`. Any other, such as `@alice`, is a validation error instead of matching nobody.

## 0.8.2 — 2026-11-07

- No public API changes.


## 0.8.1 — 2026-11-07

- No public API changes.

## 0.8.0 — 2026-11-07

- The hosted base URL is `https://api.standcast.app`. `https://api-standcast.usefachada.dev` still serves the same API, with no redirect, so an existing client keeps its base URL and its credential. A URL base hospedada é `https://api.standcast.app`. `https://api-standcast.usefachada.dev` continua servindo a mesma API, sem redirecionamento, então um cliente existente mantém a URL base e a credencial.

## 0.7.0 — 2026-11-06

- No public API changes.

## 0.6.0 — 2026-11-06

- No public API changes.

## 0.5.0 — 2026-11-06

- No public API changes. The errors guide lists three codes returned only by the web app routes that link Google Chat spaces: `invalid_code` (422), `space_already_linked` (409) and `too_many_spaces` (409). `payload_too_large` also applies to the Google Chat webhook receiver.

## 0.4.1 — 2026-11-02

- No API changes.

## 0.4.0 — 2026-11-02

- Additive: dailies have a `support` field, a list of items like `blockers` (what the person needs from someone else without being blocked). `POST /v1/dailies` accepts it as optional, up to 10 items, defaulting to an empty list. It is always present, possibly empty, in `GET /v1/org/dailies`, `GET /v1/org/dailies/{id}`, the manager dailies and the `daily.submitted` webhook payload. Dailies stored before this change return an empty list. `blocker.opened` and `digest.sent` are unchanged, and there is no new scope or event. The MCP tool `standcast_submit_daily` accepts an optional `support`.
- Additive: draft activity items for pull requests (`pr_opened`, `pr_merged`) may include `branch`, the pull request head branch.

## 0.3.1 — 2026-11-01

- No API changes.

## 0.3.0 — 2026-11-01

### Breaking: the rename to Standcast

- Base URL: `https://api-standcast.usefachada.dev`.
- API keys start with `sck_` and session tokens with `sc_`. Keys and sessions created before 0.3.0 stop working; create new keys on the setup page.
- Webhook headers are `Standcast-Signature`, `Standcast-Event` and `Standcast-Delivery`, with `User-Agent: Standcast-Webhooks/1`. Update your signature verification to read `Standcast-Signature`.
- The internal confirmation header is `X-Standcast-Confirmation`, and the MCP tools are named `standcast_*`.
- The configuration file is `standcast.yml`, and the check run is named "Standcast config".

### New

- `GET /llms.txt`: a plain-text index for AI agents, linking the OpenAPI document, the interactive reference and the documentation's `llms.txt`.
- `POST /beta` receives the landing page's beta form. It is not part of the public API and is not in the OpenAPI document.
- **Deploy requirement:** the api accepts `LANDING_URL` (https, no trailing slash, default `https://standcast.usefachada.dev`). The worker accepts `RESEND_API_KEY`, and needs `BETA_EMAIL_FROM` and `SUPPORT_EMAIL` when the key is set.

## 0.2.1 — 2026-10-31

- No API changes.

## 0.2.0 — 2026-10-31

First public beta.

### Agents, CLI and configuration

- The interactive API reference moved from `/docs/api` to `/reference`. `/docs/api` answers with a permanent redirect. The documentation site moved to its own domain (`DOCS_URL`); `/docs` and `/docs/*` on the api redirect there. Deploy requirement: the api accepts `DOCS_URL` (https, no trailing slash, default `https://docs.standwise.dev`).
- Linear integration. The draft `activity` can include `card_started` and `card_done` items for your own Linear cards (`repo` is the Linear team key, `url` the card link), and `suggestions` can have `kind: "card_stale"`. Both are additive: clients must ignore kinds they do not know. Blocker `ref` accepts a Linear card URL.
- `standwise.yml`: `tracker: { provider: linear, team: <KEY> }`, `members.<login>.linear` (an email) and `signals.card_stale_days` (default 5) now take effect.
- Deploy requirement: the api and the worker need `LINEAR_CLIENT_ID` and `LINEAR_CLIENT_SECRET` and fail to start without them.
- Setup page: **Connect Linear** and **Reconnect Linear** for admins. A failed connection returns `linear_oauth_failed` (HTTP 502).
- Default language is now English when none is specified.
- `standwise mcp`: local MCP server over stdio with the tools `standwise_whoami`, `standwise_get_draft` and `standwise_submit_daily` (confirmed by the person through elicitation, or `confirmed: true` as a fallback), plus the manager tools `standwise_list_teams`, `standwise_get_digest`, `standwise_list_dailies` and `standwise_list_blockers`. See the MCP guide.
- Suggested blockers: `standwise.yml` accepts `signals.direct_message` (default `false`). Suggestions are visible only to the person, in their draft, and never in the organization API, the manager tools, the webhooks or the setup page.
- `standwise suggestion confirm|ignore <id>` and the MCP tool `standwise_decide_suggestion`. The `suggestions` field of the draft is now a list of `{ id, kind, ref, since }`. A repeated decision is accepted; the opposite decision returns `suggestion_already_decided` (HTTP 409).
- `managers` entries must be GitHub logins; `@org/team` is rejected as a validation error.
- Internal session routes `GET /v1/manage/teams`, `/v1/manage/digests`, `/v1/manage/dailies` and `/v1/manage/blockers` back the manager tools. They are readable by team managers and organization admins, limited to the last 90 days, and listed only in `/openapi.internal.json`.
- Daily item text and link titles may no longer contain control characters (newlines and tabs included), bidirectional controls or line separators, and link titles are limited to 200 characters. Link URLs follow the same character rules and must use `http` or `https`. Invalid dailies get `invalid_daily`.
- `GET /health` also checks the database and returns `503` with `{ "ok": false }` when it does not answer.
- Internal: `org` is required on `GET /v1/draft` and `GET /v1/today`; the documentation said it was optional.
- Internal: the GitHub webhook receiver answers a signed body that is not JSON with `422 invalid_request` instead of `400`, and rejects bodies over 1 MB with `413 payload_too_large`.
- Internal: `GET /v1/today` returns the standup date for an organization, and `POST /v1/dailies` accepts an optional `X-Standwise-Confirmation: human|agent` header that is stored with the daily. Neither changes the public API.

### Webhooks

- Outbound webhooks: an organization admin registers HTTPS endpoints on the setup page and picks the events `daily.submitted`, `blocker.opened` and `digest.sent`. A `ping` test event can be sent from the setup page.
- Every delivery is a signed `POST` with the headers `Standwise-Signature` (`t=<unix seconds>,v1=<hex HMAC-SHA256>`), `Standwise-Event`, `Standwise-Delivery` and `User-Agent: Standwise-Webhooks/1`. Failed deliveries are retried up to 8 attempts; an endpoint with 20 failed deliveries in a row is disabled.
- The OpenAPI document has a `webhooks` section with the payload of each event. See the webhooks guide.

### Organization API

- API keys (`swk_`) created by an organization admin on the setup page, with the scopes `teams:read`, `dailies:read`, `digests:read` and `blockers:read`.
- Read-only organization operations: `GET /v1/org/teams`, `GET /v1/org/dailies`, `GET /v1/org/dailies/{id}`, `GET /v1/org/digests` and `GET /v1/org/blockers`, paginated by cursor.
- New error codes `insufficient_scope` (HTTP 403, with `required_scope`) and `not_found` (HTTP 404).

### Foundation

- OpenAPI 3.1 document at `/openapi.json` and interactive reference at `/reference`.
- `GET /health`.
- Rate limits with `RateLimit-*` and `Retry-After` headers; new error code `rate_limited` (HTTP 429).
