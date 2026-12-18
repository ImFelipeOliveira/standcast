# Jira Cloud integration

Status: design, approach chosen on 2026-12-11 (admin connection, like Linear).

## Intent

Teams that track work in Jira get what Linear teams already get from Standcast. Jira has been promised since the first design (phase 1b) and `tracker.provider: jira` is already accepted in `standcast.yml`, but today it does nothing: the setup page says "coming soon" and Standcast reads nothing from Jira.

Success: an admin connects Jira once, people are linked to their Jira accounts without anyone editing `standcast.yml`, and every place where a Linear card shows up today works the same way with a Jira issue.

## Goals

Parity with Linear in the six places cards appear today:

1. **Draft of yesterday**: issues assigned to the person that started or finished since the last workday (`card_started`, `card_done`).
2. **Pending panel**: the person's issues in progress, and their high-priority issues not started.
3. **Suggestions**: an issue in progress for more than `signals.card_stale_days` days (`card_stale`).
4. **Blocker routing**: a blocker that links a Jira issue goes to the assignees of the issues that block it ("is blocked by"), else to the issue's assignee, else to its reporter, else to the managers. Picked people (`mentions`) still win, as today.
5. **Short labels**: `KEY-123` in the digest, the web history and the CLI work items.
6. **Production report**: the issue text used by the report.

Plus the plan check (did yesterday's planned issues move?), which uses the same lookups.

## Non-goals

- Jira Data Center or Server. It runs inside the customer's network; reaching it from a hosted service needs VPNs or tunnels. Cloud only.
- Writing to Jira (comments, transitions, worklogs). Standcast stays read-only.
- Webhooks or a local copy of issues (approach 3 below). Reads stay on demand, as with Linear.
- Several Jira sites per installation. One site per installation, as one Linear workspace per installation today.
- Several Jira projects per team. `tracker.team` holds one project key, as one Linear team key today. A list can be added later without breaking configs.
- Coordinating the Atlassian rate limit across processes (see Rate limits).

## Anti-goals

- Requiring every person to be mapped by hand in `standcast.yml`. The manual mapping is a last resort.
- Storing issue content. Standcast keeps only what the person confirms in their daily.
- Using Jira data to compare, rank or evaluate people.

## Constraints from Atlassian

Researched on 2026-12-11 in Atlassian's developer documentation. Points marked *to verify* were not confirmed in an official page and are checked in the first task of the plan.

- **App type.** An OAuth 2.0 (3LO) app registered in the Atlassian developer console. Connect is ending (no new Marketplace Connect apps since September 2025) and Forge runs inside Atlassian, so neither fits a hosted service. A 3LO app needs no Marketplace listing: turning on sharing under Distribution lets any site authorize it. Until Atlassian reviews the app, the consent screen shows a warning.
- **Permissions.** The app acts with the permissions of the person who authorized it: it sees only the projects and issues that person can browse.
- **Site.** After consent, `GET https://api.atlassian.com/oauth/token/accessible-resources` lists the sites the grant covers (`id` is the cloud id, plus `name` and `url`). API calls go to `https://api.atlassian.com/ex/jira/{cloudid}/rest/api/3/...`.
- **Tokens.** Access tokens are short-lived. The `offline_access` scope returns a refresh token. Refresh tokens rotate: each refresh returns a new one and disables the old one, with a 90-day inactivity expiry. A dead refresh token answers `403` `invalid_grant`.
- **Scopes.** `read:jira-work` (issues, search, links), `read:jira-user` (users), `read:me` (User identity API) and `offline_access`. The admin connection and a person linking their own account ask for the same set, because Atlassian keeps one grant per app per account and a narrower consent overrides a wider one (see Verified facts).
- **Emails are hidden.** A 3LO app sees another user's `emailAddress` only when that user's profile shows the email to anyone; otherwise it is null. The Email API is reserved for Connect and Forge apps. Matching people by email, as Standcast does with Linear, works only on sites where emails are visible.
- **Personal data reporting.** An app that stores Atlassian account ids must report them to `POST https://api.atlassian.com/app/report-accounts/` (up to 90 per request) about every 7 days (the `Cycle-Period` response header rules), and erase the data of accounts reported as `closed`.
- **Search.** The old `/rest/api/3/search` is removed. Use `/rest/api/3/search/jql` (GET or POST, `nextPageToken` pagination, no total, explicit `fields`).
- **Site-specific names.** Priorities and issue link types can be renamed, reordered or removed per site. Read them from the API, never hard-code them. The default blocking link type is named `Blocks`, with inward text `is blocked by`.
- **Rate limits.** Since March 2026, 3LO apps have an hourly points quota: 1 point per request plus the objects returned. The default tier is one pool for the whole app (65,000 points per hour, all customers together). A per-site tier is granted after review. Burst limits apply per second. A `429` carries `Retry-After` and `RateLimit-Reason`.
- **JQL times.** Date literals in JQL use the time zone of the user behind the token. Relative times (`updated >= -1500m`) avoid that.

## Approaches considered

1. **One admin connection, like Linear (chosen).** The admin connects Jira once on the setup page and Standcast reads with that connection. People are linked in layers: by email when visible, by linking their own account, or by `standcast.yml`. Trade-off: Standcast sees only what the connecting account can browse, and reads must be frugal with the shared quota.
2. **Each person connects their own account.** No admin step and no identity problem, but nothing works for people who have not connected. Blocker routing depends on the author having connected. The admin cannot turn Jira on for the team. Every person adds a rotating refresh token.
3. **A local copy of issues fed by Jira webhooks.** Fast drafts and almost no quota, but much more to build and run: initial load, dynamic webhooks that expire every 30 days, and more personal data stored. Kept for later, if the quota becomes a problem.

Approach 1 was chosen on 2026-12-11.

## Design

### Configuration

- `tracker: { provider: jira, team: ENG }`. For Jira, `team` is the **project key**. Validated as a Jira project key (`^[A-Z][A-Z0-9_]{1,9}$`) when the provider is `jira`; the Linear rule stays as it is.
- `members.<login>.jira` is an **Atlassian account id**, the last-resort mapping. It exists in the schema today as an unchecked string; it gets an account id format check and documentation on how to find the id (the person's profile URL in Jira ends with it).
- Teams in one installation can mix providers: one team on Linear, another on Jira. Each provider has its own connection. A person's draft keeps using the tracker of their first team, as today.

### Connection

- The operator registers one 3LO app (runbook `docs/jira-app.md`, like `docs/linear-app.md`): callback URL `<PUBLIC_URL>/oauth/jira/callback`, Jira API scopes above, User identity API, sharing turned on.
- Environment variables `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET` on the api and the worker. **Optional**, unlike the Linear ones: without them, Jira is shown as not available on this server and `tracker.provider: jira` behaves as it does today.
- `GET /connect/jira` (admin only) signs a state with `kind: 'jira'` and redirects to `https://auth.atlassian.com/authorize` with `audience=api.atlassian.com`, the admin scopes, `prompt=consent`.
- `GET /oauth/jira/callback` handles both flows of this app (admin connection and self-link below), told apart by the signed state's `kind`. For the admin connection it exchanges the code at `https://auth.atlassian.com/oauth/token` and calls `accessible-resources`.
  - One Jira site: it is connected.
  - Several sites: the admin picks one in the web app; the tokens wait in the signed state flow, never in a URL.
  - Errors mirror Linear: `access_denied`, `invalid_state`, and a new `jira_oauth_failed` (502).
- Stored in `connections` with provider `jira`: `externalId` = cloud id, `externalName` = site name, `externalKey` = site host (`acme.atlassian.net`), `secretCiphertext` = encrypted `{ accessToken, refreshToken, expiresAt }`.
- Refresh before expiry under the existing advisory lock (`rotateConnectionSecret`), storing the new refresh token every time, since the old one stops working. `invalid_grant` or an unreadable secret marks the connection invalid and the setup page asks to reconnect, as with Linear.
- Reconnecting to a different site keeps the Jira identities: Atlassian account ids are the same on every site, so a trial on a sandbox site does not force everyone to link again. Disconnecting deletes the connection and the Jira identities. *(Builder-check call.)*
- Recommendation in the setup page and docs: connect with an account that can browse the teams' projects, for example an admin or a service account.

### Linking people

Layers, each tried only when the previous one gave nothing:

1. **Email, when visible.** For each member, take their GitHub email and search Jira users (`GET /rest/api/3/user/search?query=<email>`). Accept only a returned user whose `emailAddress` equals that email, case-insensitive, so a hidden email never produces a wrong match. Runs when Jira connects, when the config changes and when a person signs in, as the Linear link jobs do today.
2. **The person links their own account.** A signed-in member asks for a link: `POST /v1/me/links/jira?org=` returns a short-lived URL. The person opens it, Atlassian asks them to approve the app's scopes (the same set as the admin connection; see Verified facts), and the callback (state `kind: 'jira_identity'`, carrying installation and member) calls `GET https://api.atlassian.com/me` to read their account id. Standcast stores the account id and discards the person's tokens at once, refresh token included. (The plan replaces the `POST /v1/me/links/jira` URL with a flow tied to the person's web session; see the plan's Rulings on the spec.) The callback redirects to a web-app page that confirms it.
   - Entry points:
     - a new CLI command `standcast link jira`, which opens the browser like `standcast login`;
     - `standcast_whoami` and `GET /v1/me/links`, which report the Jira link as `missing`;
     - the `/daily` skill, which tells the person how to link when the draft warns that Jira is not linked.
3. **`members.<login>.jira`** in `standcast.yml`, which wins over the other two, as `members.<login>.linear` does today.

Rules for the stored links *(builder-check calls)*:

- `member_identities` gets a `source` column: `email` or `self`. The email layer never deletes or overwrites a `self` link. Today, `writeIdentityIfConnected` with no match deletes the row, which would erase self-links. The People tab shows this source; a config override shows as `config`.
- A self-link URL is single-use and expires in 10 minutes.
- An Atlassian account already linked to another member of the installation is refused. The person sees why, and the admin can settle it with `members.<login>.jira`.

Reverse lookup (account id to login, for routing) checks the config overrides first, then the stored identities, as `loginForLinearUser` does.

Not linked means: no Jira issues in that person's draft (with a `not_linked` warning), and a blocker that would go to them goes to the managers. The People tab shows each person's Jira link and where it came from.

### Reads

A `JiraTracker` implements the existing `ProjectTracker` port. `createTrackerFor` returns it when the team's provider is `jira` and a valid Jira connection exists; otherwise `nullTracker`, as today. Blocker routing picks the tracker from the provider of the blocker's link, not from the author's first team, so a Jira link routes through Jira even when the author's first team uses Linear *(builder-check call)*. It reads only issues of the connected site and of the team's project key, mirroring `inWorkspace` and `ownsCard`. Each method is one search with explicit fields and at most 50 results:

| Port method | Jira read |
| --- | --- |
| `listActivity(login, since)` | `project = KEY AND assignee = "<accountId>" AND updated >= -<minutes>m`, fields `summary, status, statuscategorychangedate`. `card_done` when the status category is Done and changed since `since`; else `card_started` when it is In Progress and changed since `since`. No changelog calls. |
| `listStaleInProgress(login)` | `project = KEY AND assignee = "<accountId>" AND statusCategory = "In Progress"`; `startedAt` is `statuscategorychangedate`. `truncated` when the page is full. |
| `listAssignedOpen(login)` | In Progress, or To Do with one of the site's two highest priorities (from the priority list, cached per connection for 24 hours). |
| `cardOwners(ref)` | Read the issue's `assignee`, `reporter` and `issuelinks`. Blockers are the `inwardIssue` entries of the blocking link type (named `Blocks`, else inward text `is blocked by`; link types cached for 24 hours). A second search, `key in (...)`, reads the blockers' assignees. Account ids become logins through the reverse lookup. |
| `cardText(identifier)` | `summary`, `description` and `labels`. The description is Atlassian Document Format, reduced to plain text. Used only by the production report, as with Linear. |
| `lookupCards(login, targets, since)` | `key in (...)` with `status, statuscategorychangedate, comment`. Evidence: `state_changed` when the status category changed since `since`; `comment` for the person's own comments since `since` (author and date only, never the text). |

Errors mirror the Linear adapter: `JiraAuthError` (401, or `invalid_grant` on refresh) invalidates the connection; `JiraRateLimitError` carries `Retry-After`; timeouts at 10 seconds. The draft turns them into warnings with new sources `jira_activity`, `jira_pending` and `jira_plan`, plus the code `not_linked`. These are additive: the Linear sources keep their names.

### Card references

`linear-ref.ts` is the only card URL parser today, called directly from the digest, the daily plan, the production report, the web history and the CLI. It becomes a generic `parseCardRef(url)` returning `{ provider, host, identifier }`, with the Linear parser unchanged and a Jira parser for:

- `https://<site>.atlassian.net/browse/KEY-123`
- `https://<site>.atlassian.net/jira/.../issues/KEY-123` (software, core and service desk paths)
- any page on the site with `?selectedIssue=KEY-123`

Every form normalizes to `https://<site>.atlassian.net/browse/KEY-123`. The normalized URL is also what the blocker route id uses, so the same issue pasted in two forms is routed once. The duplicated regex in the web app (`refLabel.ts`) uses the same parser.

### Personal data reporting

A weekly worker job, for each installation with a valid Jira connection:

- It reports every account id Standcast stores: the Jira identities and the account ids copied from `standcast.yml`. It sends them in batches of 90, each with the date Standcast last updated it.
- It honors `Cycle-Period`, and `Retry-After` on `429`.
- `closed`: delete that identity. A config override for a closed account is ignored and shown on the setup page.
- `updated`: re-run the email layer for that member.

A connection that stays invalid cannot report. Approach (b), chosen on 2026-12-11:

- When an installation's Jira connection has been invalid for more than 14 days (two reporting cycles), Standcast deletes that installation's Jira identities.
- The connection row stays, so the setup page still asks to reconnect.
- After a reconnect, people matched by email are linked again on their own. People who linked their own account link again.
- The setup page warns about this deletion while the connection is invalid.
- Account ids written in `standcast.yml` are reported while a valid connection exists. Without one, Standcast reads nothing from Jira and leaves them as the admin wrote them.

Rejected options:

- Keeping the identities unreported until someone reconnects.
- Reporting every installation's ids with an operator grant.

### Rate limits

- Frugal by construction: one search per port method, explicit fields, at most 50 results, no changelog calls, and priorities and link types cached for 24 hours.
- The per-person scan already runs once a day per person, an hour before the reminder.
- On `429` the client fails fast with `JiraRateLimitError(retryAfter)`. The draft shows a `rate_limited` warning, and jobs retry after `Retry-After`. `X-RateLimit-NearLimit` is logged so the operator knows when to ask Atlassian for the per-site tier.
- Out of scope for now: a shared cooldown across the api and worker processes when the global quota runs out. If it is needed, it goes on the connection row.

### Setup and web app

- Connections: a Jira card beside the Linear one, with connect, reconnect and disconnect, the site name, and the invalid state. When the server has no Jira credentials, the card says Jira is not available on this server.
- Setup status: `jira_not_connected` (a team uses Jira, nothing connected) and `jira_unavailable` (no credentials on the server) replace `jira_coming_soon`. The setup steps get a "Connect Jira" step when a team uses Jira.
- The site picker page used when a consent covers several sites.
- The People tab shows Jira links. `PersonTrackerLink.provider` becomes `'linear' | 'jira'`, an additive change to the OpenAPI schema.

### API and CLI

All changes are additive to the public API:

- `POST /v1/me/links/jira?org=` returns `{ url, expiresIn }`.
- `GET /v1/me/links` can return a `jira` tracker link.
- The draft warnings gain the new sources and the `not_linked` code.
- The CLI gets `standcast link jira`. The MCP server gets the same through `standcast_whoami` output and the skill's wording. The `/daily` skill learns the `not_linked` warning.

### Docs (en and pt-BR)

- `integrations`: Jira moves from "coming" to available.
- `privacy`: what is read from Jira; that emails usually stay hidden; the self-link scope; personal data reporting; the deletion of Jira links after 14 days of a broken connection; nothing is written. Also fix the Linear section, which says Standcast never reads descriptions, but the production report reads them.
- `admin/configuration`: `tracker` with Jira and the project key; `members.<login>.jira` as an account id and how to find it.
- `admin/install`: connecting Jira and which account to use.
- Members' pages: `standcast link jira`.
- `troubleshooting`: issues missing from the draft (not linked, project key, the connecting account cannot browse the project), reconnecting, rate limits.
- `admin/production-report`, `faq`, README, the changelogs, `docs/jira-app.md`, `deploy.md` and `.env.example`.
- Brand assets: the social preview and the integration lists name Jira, as was done for Google Chat.

## Testing

- **Adapter**: fake fetch, as the GitHub adapter tests do. Cover:
  - each JQL and the fields it asks for;
  - pagination stopping at 50;
  - the status category mapping;
  - ADF to text;
  - link-type and priority resolution, including renamed types;
  - 401, 403 `invalid_grant`, 429 with `Retry-After`, and timeouts.
- **OAuth**: a single site, several sites, denied consent, a bad state, a refresh that rotates the token, a revoked grant.
- **Linking**: the visible-email match, a hidden email with no match, a self-link storing the account id with no token kept, the config override winning, the reverse lookup.
- **Use cases with a fake tracker**:
  - the draft with Jira issues and the `not_linked` warning;
  - the pending panel;
  - `card_stale`;
  - blocker routing through blocked-by, assignee, reporter and managers;
  - a team on Linear and a team on Jira in one installation.
- **Card refs**: every URL form, normalization, labels, and route ids that match across forms.
- **Personal data job**: batching, `closed` deleting the identity, `updated` relinking, `Cycle-Period`, 429.

## Rollout

1. The operator registers the 3LO app and sets the two variables on Railway. Until then nothing changes for anyone.
2. One beta organization with Jira connects. The operator watches the rate-limit headers and link coverage: how many people were linked by email, by themselves, or by config.
3. Docs and brand assets ship with the release.

## What's left to the builder

- The exact JQL strings and field lists.
- ADF reduction details.
- Module layout: `packages/adapters/jira`, and either an orchestrator module beside `linear` or a renamed `tracker` module.
- UI copy.
- Cache placement.
- Whether `jira_coming_soon` stays as an alias for old web builds.

## Verified facts (2026-12-11)

Checked against Atlassian's documentation on 2026-12-11. "Unconfirmed" means no official page settles the point; the closest evidence follows it.

1. **OAuth 2.0 (3LO)**, from https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/
   - Subset of scopes: likely, inferred and not stated outright. `scope` takes "the desired scopes", chosen from those already added to the app in the developer console, so `read:me` alone is allowed once the User Identity API is added. But "only one grant exists per app for a given Atlassian account", and "the scopes in the new grant override the scopes in the existing grant".
   - Dead refresh token: `403` with `{"error": "invalid_grant", "error_description": "Unknown or invalid refresh token."}` when the token expired, the password changed, or the app reused a replaced token. Reuse within the 10-minute reuse interval is allowed. Revocation is unconfirmed: the guide does not list it. Atlassian staff said `invalid_grant` can mean the user revoked access (https://community.developer.atlassian.com/t/28294). Developers report `403` `{"error": "unauthorized_client", "error_description": "refresh_token is invalid"}` for invalidated tokens (https://community.developer.atlassian.com/t/93546).
   - `accessible-resources` entries have `id` (the cloud id), `name`, `url`, `scopes` and `avatarUrl`. The `id` "is not unique across containers", so the type of site is told from `scopes`.
2. **`GET /rest/api/3/search/jql`**
   - Parameters: `jql`, which must be a bounded query; `fields`, comma-separated, default `id`; `maxResults`, default 50, and Jira may return fewer when many fields are asked; `nextPageToken`. Response: `issues`; `nextPageToken`, left out on the last page and valid for 7 days; `isLast`; plus `names`, `schema` and `warnings`. Scope `read:jira-work`. https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/
   - `statuscategorychangedate` is returned when named in `fields`. The value looks like `2025-01-27T13:06:33.944+0530`, which Bun's `Date` parses. It is not in the REST reference; the source is an Atlassian KB for Cloud: https://support.atlassian.com/jira/kb/when-search-using-the-new-search-endpoint-we-found-that-the-versionedrepresentations-expand-field-returns-null/
   - `status.statusCategory.key` is `new`, `indeterminate` or `done` (https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/JiraWorkItemStatus/). A fourth key, `undefined` (id 1), also exists (https://developer.atlassian.com/server/jira/platform/jira-issue-statuses-as-lozenges/). Category names differ between APIs ("To Do" or "New", "Done" or "Complete"), so match on the key.
3. **JQL**
   - Relative dates: the units are `w`, `d`, `h` and `m`, and minutes is the default. The reference writes them in quotes (`updated < "-2w"`) and warns that an unquoted number is read as milliseconds since 1970. https://support.atlassian.com/jira-software-cloud/docs/jql-fields/ (Updated)
   - Status category ids: unconfirmed in JQL. The ids themselves are 2 `new` (To Do), 4 `indeterminate` (In Progress) and 3 `done` (lozenges page above). No Cloud page shows `statusCategory = 4`; Atlassian's Cloud KB uses names: `StatusCategory in ("To Do","In Progress")`. https://support.atlassian.com/jira/kb/how-to-search-using-statuscategory-statuscategorychangeddate-function-with-jql/
   - Priority ids: yes. "You can search by priority name or priority ID" (`priority = 10000`), and `IN` is supported. JQL fields page above (Priority).
4. **Priorities.** `GET /rest/api/3/priority` is deprecated ("Use Search priorities instead"), with no removal date, and needs `read:jira-work`. Its replacement, `GET /rest/api/3/priority/search`, needs `manage:jira-configuration`. Order is unconfirmed: no page says highest first. The closest evidence is that the defaults are "Highest, High, Medium, Low, and Lowest" and that `PUT /priority/move` "changes the order of issue priorities". https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-priorities/ and https://support.atlassian.com/jira-cloud-administration/docs/configure-priorities-for-projects/
5. **`POST /rest/api/3/issue/bulkfetch`**, from https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
   - Scope `read:jira-work`. Up to 100 issues per call. The limit rises to 1000 when `fields` names at least one field explicitly, every named field is single-value (so not `comment`), and `expand` holds no heavy option; `*all`, `*navigable` and exclusion-only requests stay at 100.
   - Missing keys: issues "which aren't found or that the user doesn't have permission to view" are not listed in `issueErrors`; they are simply absent from `issues`. `issueErrors` holds `{ id, errorMessage }` for retriable errors only. An unknown key gets a case-insensitive lookup, and a moved issue comes back under its new key. Issues come in ascending id order.
   - `key in (...)` with a missing key: unconfirmed for `search/jql`. In 2021 Atlassian staff announced that `issuekey in (...)` answers `200` with the issues found plus a warning, and `400` only when none is found or with `=` (https://community.developer.atlassian.com/t/48242). The plan's bulkfetch choice stands: its behavior is documented, and a missing key never fails the call.
6. **`GET /rest/api/3/user/search?query=<email>`**: scope `read:jira-user`. The connecting account needs the *Browse users and groups* global permission, or the result is empty. `query` matches the start of `displayName` or `emailAddress`. Jira leaves hidden fields out of the user object, and the schema says `emailAddress` "may be returned as null". A 3LO app gets another user's email only when that user's email visibility is "Anyone", which is not the default; it always gets the consenting user's own email. `accountType` is `atlassian`, `app`, `customer` or `unknown`. https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-user-search/, https://developer.atlassian.com/cloud/jira/platform/profile-visibility/ and Atlassian staff: https://community.developer.atlassian.com/t/57266
7. **`GET https://api.atlassian.com/me`** with `read:me` returns `account_id`, along with `account_type`, `email`, `name`, `account_status` and other profile fields. OAuth guide above, "How do I retrieve the public profile of the authenticated user?"
8. **Personal data reporting for 3LO apps**, from https://developer.atlassian.com/cloud/jira/platform/user-privacy-developer-guide/
   - Token: "OAuth 2.0 authorization code grants", that is, any 3LO access token of the app. Atlassian recommends "the bearer token from the account that owns the app". Atlassian staff added that any user with a valid grant may report, and one request may list other users' accounts (https://community.developer.atlassian.com/t/68901). The installation's admin token therefore works.
   - Request: `{ "accounts": [{ "accountId", "updatedAt" }] }`, at most 90 per request. `updatedAt` is RFC 3339, the time the data was retrieved. Response: `200` with `{ "accounts": [{ "accountId", "status": "closed" | "updated" }] }` when something must be done, `204` when nothing must. A `429` carries `Retry-After` in seconds.
   - `Cycle-Period`: the required time between reports for one account id. The default is 7 days; the header overrides it, and reports must not come more often. Unit: unconfirmed in the guide. Atlassian staff wrote "the value will be a number where the units are interpreted as days" (2020, https://community.developer.atlassian.com/t/26940).
   - Closed accounts: unconfirmed. The guide requires erasing the personal data, and Atlassian detects apps "repeatedly checking the status of a closed account". It does not say whether the bare account id may stay. Atlassian staff confirmed this API is the only way a 3LO app learns of a closed account (https://community.developer.atlassian.com/t/102049).

- Plan impact: Task 5: `JIRA_SELF_SCOPES` becomes `JIRA_ADMIN_SCOPES` plus `read:me`. A `read:me`-only consent from the account behind the admin connection would replace that grant's Jira scopes and could break the connection. Task 10 still keeps no self-link token.
- Plan impact: Task 5: a token-endpoint answer with `error: 'unauthorized_client'` is a `JiraAuthError`, like `invalid_grant`, with its own test.
- Plan impact: Task 6: quote the relative date (`updated >= "-2880m"`), and name status categories in JQL (`statusCategory = "In Progress"`, `statusCategory = "To Do"`) instead of the ids 4 and 2.
- Plan impact: Task 6: `listPriorities` reads the deprecated `GET /priority`, because `/priority/search` needs `manage:jira-configuration`. Confirm the highest-first order on a real site. If `GET /priority` is removed, the plan's no-priorities JQL applies.
- Plan impact: Task 6: count every key absent from bulkfetch `issues` as missing. The missing-issue fixture leaves the issue out of `issues` instead of listing it in `issueErrors`.
- Plan impact: Task 7: the "blocker that cannot be read" fixture leaves the blocker out of `issues` instead of listing it in `issueErrors`.
- Plan impact: Task 7: read `Cycle-Period` as a number of days (`cyclePeriodDays`; the test sends `Cycle-Period: 7`).
- Plan impact: Task 14: the next report is due `cyclePeriodDays` days later (the test sends `Cycle-Period: 14`). Because the guide does not state the unit, a value that is missing or outside 1 to 30 falls back to the 7-day default. The 1 to 30 bound is Standcast's own safety rule, not an Atlassian one.
