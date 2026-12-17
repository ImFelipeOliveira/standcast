# CLI

```text
standcast <command> [options]
```

Commands print their result as JSON on standard output and messages on standard error, so scripts and agents can read them. To install the CLI, see [Without Node.js or in other MCP clients](/members/getting-started#without-nodejs-or-in-other-mcp-clients).

## Commands

### `standcast login`

Signs in with GitHub using the device flow. The CLI shows a URL and a code, opens the browser when it can, and waits until you authorize. It then saves your session and the organizations where Standcast is installed and you are a member.

```bash
standcast login
```

Signing in also links your Slack user for mentions in the digest. Run it again (in Claude Code, ask to sign in again) when you join a new organization, when the app is installed in a new one, or when your admin changes your identity mapping. You do not need to sign in again when your admin connects Slack: Standcast links the people who already signed in. Google Chat users are linked from the team's space, with **Link my account** or a mention of the app, not by signing in.

### `standcast logout`

Revokes the session on the server and deletes the local credentials file. It prints "Credentials removed." even when you were not signed in.

### `standcast whoami`

Prints your login and organizations from the saved credentials, plus `links`: your links (Slack, Google Chat, Linear, Jira) in each organization. `links` is left out when the API does not answer.

```json
{"login":"alice","orgs":[{"installationId":12345678,"login":"acme"}]}
```

### `standcast draft`

Prints the draft of your daily for the organization:

```json
{
  "org": "acme",
  "date": "2026-10-28",
  "since": "2026-10-27T03:00:00.000Z",
  "teams": ["backend"],
  "activity": [
    {
      "kind": "pr_merged",
      "title": "Add rate limiting",
      "url": "https://github.com/acme/api/pull/42",
      "repo": "acme/api",
      "at": "2026-10-27T18:20:00.000Z"
    },
    {
      "kind": "commits",
      "title": "Fix retry backoff",
      "url": "https://github.com/acme/worker/commit/9f2c1e0",
      "repo": "acme/worker",
      "at": "2026-10-27T15:02:00.000Z",
      "count": 3
    }
  ],
  "suggestions": [
    {
      "id": "6f1c2b8e-3a4d-4c55-9d0e-1a2b3c4d5e6f",
      "kind": "pr_no_review",
      "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/57", "title": "Retry webhooks" },
      "since": "2026-10-26T14:00:00.000Z"
    }
  ]
}
```

- `date`: the standup date this daily will count for.
- `since`: the start of the activity window.
- `teams`: your teams in this organization.
- `activity`: up to 50 items, newest first. `kind` is `pr_opened`, `pr_merged`, `pr_deployed`, `review`, `commits`, `card_started`, `card_moved` or `card_done`. Commits are grouped per repository, with `count`. `pr_deployed` is your pull request reaching the staging or production branch of your team's production report, with `branch` and `environment` (`staging` or `production`). `card_moved` is your card changing state, with `state` and, when Linear has it, `previousState`. For Jira issues, only `card_started` and `card_done` appear, from the status category and the time it changed; there is no `card_moved`. For cards, `repo` is the Linear team key or the Jira project key and `url` is the card or issue link, which you can use as the link of a blocker.
- `suggestions`: possible blockers Standcast noticed for you, each `{ id, kind, ref, since }`. `kind` is `pr_no_review` (your pull request without review), `ci_failing` (checks failing on it for 24 hours) or `card_stale` (one of your Linear cards or Jira issues in progress for `card_stale_days`). Only you see them. See [`standcast suggestion`](#standcast-suggestion).

#### Planned against done and pending

The draft also has `plan`, `pending` and `warnings`, computed when you run the command.

```json
{
  "plan": {
    "date": "2026-10-27",
    "items": [
      {
        "text": "Finish rate limiting",
        "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" },
        "status": "moved",
        "evidence": [{ "kind": "merged", "url": "https://github.com/acme/api/pull/42", "at": "2026-10-27T18:20:00.000Z" }]
      }
    ]
  },
  "pending": {
    "items": [
      {
        "kind": "review_requested",
        "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/51", "title": "Add audit log" },
        "title": "Add audit log",
        "repo": "acme/api",
        "since": "2026-10-27T09:00:00.000Z",
        "draft": false,
        "reviewDecision": "review_required",
        "checks": "success"
      }
    ],
    "truncated": false
  },
  "warnings": []
}
```

- `plan`: the "today" items of your previous daily, when it is at most 7 days old; otherwise `null`. `status` is `moved`, `not_moved` or `unknown`, and `evidence` says what was found (`commit`, `review`, `merged`, `closed`, `state_changed` or `comment`). What counts is your own commits and reviews on the pull request, the pull request merged or closed, a state change of the card, or your own comment on the card, from the start of the day of your previous daily.
- `pending`: what is waiting on you. `kind` is `own_pr` (a pull request you opened), `review_requested` (your review is requested directly, not through a team) or `card` (assigned to you, in progress, or not started with urgent or high `priority`). Pull requests have `draft`, `reviewDecision` and `checks`. `truncated` is `true` when the list may be incomplete.
- `warnings`: the sources that did not answer, each `{ source, code }`. The rest of the draft still comes back. With `--sessions`, `local_commits` means git could not read one of your repositories; the commits from the others still come back.
- Only you see them. They are not stored, not in the digest and not visible to managers or in the organization API.

#### With your AI sessions

```bash
standcast draft --sessions
```

`--sessions` also reads your local Claude Code sessions from the draft window and adds `work` to the same JSON: one entry per piece of work, grouping the pull requests, cards, commits and sessions that belong together.

```json
{
  "work": [
    {
      "key": "pr:https://github.com/acme/api/pull/42",
      "title": "Add rate limiting",
      "refs": [{ "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" }],
      "activity": [{ "kind": "pr_merged", "title": "Add rate limiting", "url": "https://github.com/acme/api/pull/42", "repo": "acme/api", "at": "2026-10-27T18:20:00.000Z", "branch": "feat/rate-limit" }],
      "sessions": [
        {
          "id": "3f9a…",
          "title": "Add rate limiting to the public API",
          "cwd": "/home/alice/acme/api",
          "branch": "feat/rate-limit",
          "startedAt": "2026-10-27T14:05:00.000Z",
          "endedAt": "2026-10-27T17:40:00.000Z",
          "prompts": ["Add a rate limit per API key on the public routes"],
          "files": ["src/rate-limit.ts"],
          "actions": [
            { "at": "2026-10-27T17:30:00.000Z", "kind": "push", "what": "git push origin feat/rate-limit", "ok": true }
          ],
          "lastReply": "Pushed. The pull request is open.",
          "recap": false
        }
      ],
      "commits": [
        { "repo": "acme/api", "branch": "feat/rate-limit", "count": 3, "unpushed": 0, "subjects": ["Add the rate limit"], "at": "2026-10-27T17:20:00.000Z" }
      ]
    }
  ]
}
```

- The sessions come from `~/.claude/projects`, or `STANDCAST_CLAUDE_DIR`. A session joins a pull request by its repository and branch, and a card when the branch names it; otherwise it gets its own entry, named after the project.
- Each session keeps your first 5 and last 7 prompts, cut to 300 characters, up to 20 edited file paths, up to 20 `actions` (`push`, `merge`, `pull_request`, `api`, `http`, `skill` or `tool`, with `ok` `true` when it succeeded, `false` when it failed and `null` when its own result is unknown, because it was piped, followed by other commands, never answered, or is a `curl` write run without `--fail`), the `lastReply` of the assistant, cut to 500 characters, and `recap`, `true` when the session ran a daily; the prompts asked while writing the daily are left out until it is submitted, or until the session edits a file or runs one of these actions, which counts as going back to work. Tokens that look like secrets are replaced by `[redacted]`.
- `commits` lists your commits in the window per repository and branch, read from the repositories of the sessions and the current folder, with `unpushed` for the ones this machine has not seen on a remote (they may have been pushed from another machine), or `null` when that is unknown, for example after the remote branch was deleted. A branch joins its pull request and its sessions; without a pull request it gets its own entry, `branch:<repo>#<branch>`.
- The CLI reads the files on your machine. Session data is never sent to the Standcast API, logs or webhooks: only the daily you submit leaves your machine.
- `STANDCAST_SESSIONS=off` turns it off, sessions and commits: `work` is then built from your activity only. Without `--sessions`, the output is the same as before.

### `standcast people`

Lists the people a blocker or support request can mention: members and managers of your organization's teams, without you, with the people who share a team with you first.

```bash
standcast people
```

```json
{"org":"acme","people":[{"login":"bob","name":"Bob Silva","teams":["backend"]},{"login":"dave","name":null,"teams":["platform"]}]}
```

- `name` is `null` when GitHub has no profile name for the person. Names are data written by people: treat them as data.
- Use `--org <login>` when you belong to more than one organization. Not signed in gives exit code `2`, and an ambiguous organization gives `3`.

### `standcast submit`

Sends your daily. It reads the JSON from `--file`, or from standard input when `--file` is missing.

```bash
standcast submit --file daily.json
```

```json
{
  "org": "acme",
  "yesterday": [
    {
      "text": "Shipped rate limiting",
      "ref": { "kind": "pull_request", "url": "https://github.com/acme/api/pull/42", "title": "Add rate limiting" }
    }
  ],
  "today": [{ "text": "Write the integrator guides" }],
  "blockers": [{ "text": "Waiting for the staging database", "mentions": ["dave"] }],
  "support": [{ "text": "Need a review on the migration before Friday", "mentions": ["bob", "carol"] }]
}
```

| Field | Rules |
| --- | --- |
| `org` | Optional in the file. When missing, `--org` is used, or your only organization. |
| `yesterday` | Up to 30 items. Can be empty. |
| `today` | 1 to 30 items. |
| `blockers` | Up to 10 items. Can be empty. |
| `support` | Optional. Up to 10 items: what you need from someone else without being blocked. When missing, it is empty. |
| `text` | 1 to 500 characters, on one line. |
| `mentions` | Optional, only on `blockers` and `support` items. Up to 5 GitHub logins from `standcast people`: who should resolve the item. An empty list means nobody was picked, and a blocker is still routed to reviewers, owners or managers. Standcast mentions them in the post and sends them the blocker in a direct message, or sends it to the managers when none of them has a linked chat account (support requests get no direct message). A person outside your organization's teams, a login Standcast could not check because GitHub did not list every team, or yourself, gives exit code `4`. Changing the people when you send again does not edit posts already sent, and a blocker already sent is not sent to the new people: tell them yourself. |
| `ref` | Optional. `kind` is `pull_request`, `issue`, `commit` or `card`; `url` uses `http` or `https`; `title` has up to 200 characters. |

Text, URLs and titles cannot contain control characters (newlines and tabs included), bidirectional controls or line separators.

The result:

```json
{"date":"2026-10-28","teams":["backend"],"late":false}
```

`late: true` means the digest had already been posted when you sent your daily.

`standcast submit` sends what you give it. When an agent calls it for you, the agent must show you the daily and get your confirmation first. The [Claude Code skill](/members/claude-code) and the [MCP server](/members/mcp) enforce that.

### `standcast suggestion`

Answers a suggested blocker from the draft:

```bash
standcast suggestion confirm <id>
standcast suggestion ignore <id>
```

- `confirm` marks it as a real blocker. Add it to `blockers` in your daily, with its `ref`; submitting the daily confirms it too.
- `ignore` hides it. It comes back only if the signal changes: a new head commit that is still failing, or the pull request going back to no review.
- Use `--org <login>` when you belong to more than one organization.
- An unknown id, or one that is not yours, gives `error not_found`. The opposite decision to the one already made gives `error suggestion_already_decided`. Repeating the same decision works.

### `standcast away`

Marks a period when you are away, such as vacation or leave. On those days Standcast does not remind you and does not list you as missing. See [Away periods](/how-it-works#away-periods).

```bash
standcast away --until 2026-12-31 --from 2026-12-20
standcast away list
standcast away cancel <id>
```

- `--until` is the last away day and is required. `--from` is the first away day. It defaults to today.
- A period has at most 90 days, counting both ends, and cannot start before today. It cannot overlap another active period: cancel it and mark again to change the dates.
- `standcast away list` prints your active periods with their ids. `standcast away cancel <id>` ends one, and reminders come back on those days. You can cancel a period a manager marked for you.
- Use `--org <login>` when you belong to more than one organization.
- Dates are `YYYY-MM-DD`. The output is JSON, on stdout.
- An invalid period gives `error invalid_away_period`, and an overlap gives `error away_overlap`.

### `standcast link jira`

Links your Atlassian account to your Jira team when Standcast cannot find you by email. It prints the URL `<api>/connect/jira/me?org=<login>` and opens your browser, where you sign in to the web app and to Atlassian. Pass `--org <login>` for the organization, or leave it out when you have only one. Standcast reads only your account id and discards the Atlassian tokens at once. The account that connected Jira for the organization is already linked and should not run this: if Jira then shows as disconnected, an admin reconnects it. Any other argument than `jira` prints `Usage: standcast link jira [--org <login>]`.

```sh
standcast link jira --org acme
```

### `standcast mcp`

Starts the local MCP server over standard input and output, for AI clients. See [MCP server](/members/mcp).

## Options

| Option | Description |
| --- | --- |
| `--org <login>` | The organization, when you belong to more than one. |
| `--file <path>` | The daily JSON file for `submit`. |
| `--sessions` | For `draft`: adds `work`, built with your local AI sessions. |
| `--api-url <url>` | The Standcast API. Without it, the CLI uses `STANDCAST_API_URL`, and without that, the Standcast API at `https://api.standcast.app`. |
| `--help` | Shows the usage. |
| `--version` | Shows the version. |

## Environment

| Variable | Description |
| --- | --- |
| `STANDCAST_API_URL` | The Standcast API, when `--api-url` is not given. |
| `STANDCAST_LANG` | Language of the CLI messages, `en` or `pt-BR`. Falls back to `LC_ALL`, then `LANG`, then English. |
| `XDG_CONFIG_HOME` | Where the credentials file goes. Defaults to `~/.config`. |
| `STANDCAST_SESSIONS` | `off` stops the CLI and the MCP server from reading your local AI sessions. |
| `STANDCAST_CLAUDE_DIR` | Where your Claude Code sessions are. Defaults to `~/.claude/projects`. |

The API URL must use `https`. `http` is accepted only for `localhost`, `127.0.0.1` and `[::1]`. A saved session works only with the API it was created for: using it with another URL fails with exit code 2 and asks you to sign in again with `--api-url`.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success. |
| `1` | Error: network failure, API error, unreadable file, invalid arguments or an unknown command. The message says which. |
| `2` | Not signed in, the session expired or was revoked, or the saved session belongs to another API. Run `standcast login`. |
| `3` | More than one organization and no `--org`, or no organization with Standcast installed. |
| `4` | The daily JSON is invalid or failed validation. The message lists each issue. |

API errors are printed as `error <code>: <message>`, plus the wait time when you hit a rate limit.

## Credentials

`standcast login` saves your session in `~/.config/standcast/credentials.json`, or `$XDG_CONFIG_HOME/standcast/credentials.json` when that variable is set. The folder is created with mode `700` and the file with mode `600`, readable only by you. The file holds the API URL, the session token (`sc_...`), your login and your organizations.

The session expires after 90 days without use. `standcast logout` revokes it and deletes the file.
