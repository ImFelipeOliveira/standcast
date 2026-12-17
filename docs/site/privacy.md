# Privacy

What Standcast reads, what it stores, what it never does and who sees what. This page describes the service as it runs today.

## No AI on our side

No LLM processes your data on the Standcast servers. The draft is built with plain GitHub searches, and the digest is assembled from what people confirmed. When you write your daily with an AI agent, that agent runs on your machine, under your own account with its provider. Standcast does not see that conversation.

## What Standcast reads

### GitHub

Standcast uses the permissions of its GitHub App: Metadata (read), Contents (read), Pull requests (read), Checks (write), Commit statuses (read), Members (read) and the account permission Email addresses (read). With them it reads:

- `standcast.yml` from the `.github-private` repository of the installation owner or, when that one has no file, from the `.github` repository, and whether that repository is private;
- the members of the GitHub teams you reference in `standcast.yml` (`@org/team`), and the GitHub profile name of those members and of the managers, to offer them in the list of people a daily can mention;
- organization membership and role, to check who belongs to the organization and who is an admin;
- for the person asking for a draft: titles, links, repositories and dates of the pull requests they opened, merged and reviewed, and of the commits they authored, in the organization;
- for the person asking for a draft, to plan against done and list what is pending: the pull requests they opened and the ones where their review is requested directly, with title, link, repository, draft state, review decision and the state of the checks on the head commit; and, for the pull requests in the "today" items of their previous daily, the dates of the commits they authored, their reviews and whether it was merged or closed;
- for suggested blockers and blocker routing, on pull requests of the organization: title, url, draft state, the time it was ready for review, review states (only counted), the conclusions of check runs on the head commit, the paths of changed files (only to find code owners) and the `CODEOWNERS` file;
- when you sign in: your GitHub user id, your login, your primary verified email, your other verified emails (only to link you in Google Chat) and the installations you can access.

It does not read the contents of your code or your files other than `standcast.yml` and `CODEOWNERS`. Checks (write) is used only to create the `Standcast config` check run on `standcast.yml`. Standcast does not write to your repositories.

### Slack

The bot token of the Slack app lets Standcast:

- look up a Slack user by email, to mention people in the digest;
- list channels, to turn `#channel` into a channel id;
- post each daily, the digest and the replies in its thread;
- send direct messages: reminders, routed blockers and, if the team enables `signals.direct_message`, suggested blockers.

It does not read messages in any channel or conversation.

### Google Chat

The Standcast app for Google Chat calls the Google Chat API as itself, with the `chat.bot` scope. It lets Standcast:

- post each daily, the digest and the replies in its thread, in spaces that have the app and are linked to your organization;
- check that a team's space exists and has the app;
- check whether a user set in `members.<login>.google_chat` is a member of one of your linked spaces, before sending them a direct message;
- find the direct message space with a person, and send direct messages: reminders, routed blockers and, if the team enables `signals.direct_message`, suggested blockers.

Google sends Standcast an event only when the app is added to a space, removed from a space, sent a direct message, mentioned in a space, or when someone clicks **Link my account** under a digest. From these events Standcast uses:

- the space name (`spaces/...`) and its display name, to link the space to your organization;
- from a mention or a click, the Google Chat user id and email of that person, only to link them to their Standcast account in the organization of that space. A direct message is only answered, with no link. The answer to a mention or a click is visible only to that person.

Standcast keeps nothing from the text of the messages people send the app. It does not read messages in spaces, and it does not look people up by email in Google Chat. A click links only the person who clicked; nobody learns anything about another person from it.

### Linear

If an admin connects Linear, Standcast uses an OAuth app that acts as itself (`actor=app`) with the read-only scope `read`, for one Linear workspace per installation. It reads:

- for the person asking for the draft and for the card signals: the issue identifier, title, url, state type, started and completed dates, assignee, creator, the "blocks" relations and the team key;
- to route a card blocker: the assignee and the creator of the referenced card, and the assignees of the cards blocking it, only to find who to notify;
- for the person asking for the draft, their assigned cards that are in progress, or not started with urgent or high priority, with the state name and priority; and, for the cards in the "today" items of their previous daily, the dates of the card's state changes and of the person's own comments on it, never the comment text;
- the email of Linear users, only to link people to their Linear user.

It reads the title and description of a linked card only to write the [production report](/admin/production-report), and never the text of comments. It never writes to Linear. Cards from another workspace are never read. A person's own cards show only in their own draft and are never used to measure people.

### Jira

If an admin connects Jira, Standcast uses an Atlassian OAuth app (3LO) with the read-only scopes `read:jira-work` and `read:jira-user`, for one Jira Cloud site per installation. It also asks for `read:me` and `offline_access`, to read the account id of the person who signs in and to keep the connection working. It reads:

- for the person asking for the draft and for the issue signals: the issue key, summary, status name and status category, the time the status category changed, and priority;
- the account ids of the assignee and the reporter, only to find who an issue belongs to and who to notify;
- the blocking links of an issue, to route a blocker;
- the author and date of the person's own comments on the issues in the "today" items of their previous daily, never the text;
- the description and labels of an issue, only to write the [production report](/admin/production-report).

Atlassian usually hides emails, which is why some people link their own account (`standcast link jira` or **Link my Jira account**). The Atlassian consent screen for that link lists the same Jira permissions as the admin connection, because Atlassian keeps one grant per app per account. Standcast reads only the account id and discards the tokens at once.

- The account that connects Jira needs the **Browse users and groups** permission, so that Standcast can match people to their Atlassian account by email.
- Use a different Atlassian account for each Standcast organization. Connecting one account to two organizations may make each disconnect the other.
- Standcast reports the Atlassian account ids it stores to Atlassian every cycle (7 days by default), as Atlassian requires.
- When a connection breaks and is not reconnected, Standcast deletes the installation's Jira links 14 days later.
- It never writes to Jira. A person's issues show only in their own draft and are never used to measure people.

### Your AI sessions, on your machine

When you write your daily with the Claude Code skill, the MCP server or `standcast draft --sessions`, the `standcast` CLI on your machine reads your Claude Code session files (`~/.claude/projects`, or `STANDCAST_CLAUDE_DIR`) from the draft window. It reads:

- the session title, the working directory, the branch and the start and end times;
- your first 5 and last 7 prompts per session, cut to 300 characters, without tool output or system text;
- the commands and tools that changed something outside the session (`git push` and `git merge`, `gh pr` commands, write calls with `gh api` or `curl`, skills, and write tools of other MCP servers), cut to 120 characters, with whether each one succeeded;
- the last reply of the assistant in the window, cut to 500 characters;
- the paths of the files edited in the session, never their contents;
- the `origin` remote of the working directory, to match the session to a repository.

It also reads your own commits in the window from the repositories of those sessions and of the folder the agent runs in: the branch, the subject, the time and whether the commit was pushed, when git can tell. It matches them by the `user.email` of each repository and never reads their diffs.

Tokens that look like secrets (API keys, GitHub, Slack, Standcast and AWS tokens, long random strings) are replaced by `[redacted]` in the titles, prompts, commands, replies, commit subjects, working directory, branch and file paths. Standcast reads this data on your machine: it does not send it to the Standcast API, logs or webhooks, and it stores none of it. The AI client you write the daily with (Claude Code or another MCP client) receives it and may send it to its model provider, under your account and that provider's terms. Only the daily text you confirm is submitted to Standcast.

To turn it off, sessions and commits alike, set `STANDCAST_SESSIONS=off` in your environment, or ask the agent not to use your sessions.

Before sending a daily, the CLI and the MCP server refuse one whose text or link titles look like a token or password, an email address, a Brazilian phone number, a CPF or a CNPJ, and name the item, so it can be rewritten without that data. Nothing is sent until it is. The check knows common formats only: phone numbers from other countries and unusual formats can pass, so review the daily before you confirm it.

### Not connected yet <Badge type="info" text="coming" />

Standcast does not connect to ClickUp, Asana, GitHub Projects, Microsoft Teams or Discord yet, so it reads nothing from them. See [Integrations](/integrations).

## What Standcast stores

| Data | What is kept | Protection |
| --- | --- | --- |
| Installation | GitHub installation id, account login, type and id, configuration status, the parsed `standcast.yml` and its validation errors | |
| Person | GitHub user id, login and verified emails, with the primary one marked | |
| Organization membership | Which installations each person belongs to | |
| Slack identity | The Slack user id of each person, per installation | |
| Slack connection | Workspace id and name, and the bot token | Bot token encrypted with AES-256-GCM |
| Google Chat spaces | For each space that has the app: its name and display name, when the app was added, and, once linked, the organization and when it was linked. While a link code is pending, a SHA-256 hash of the code and when it expires. An expired code is cleared, and a space that was never linked is deleted, by a cleanup that runs once a day, at the latest the day after the code expires | Only the hash of the link code |
| Google Chat identity | The Google Chat user id of each person, per installation. The email is never stored | |
| Google Chat sign-in token | Created when someone clicks **Link my account** or mentions the app and no member of the space's organization has their email: a SHA-256 hash of the token, the Google Chat user id, the Google email, the organization, the space name and when it was created, expires and was used. The token expires after 15 minutes and works once. A cleanup that runs once a day deletes it at its first run at least 1 day after it expires, so it can stay stored for up to about 2 days after it expires | Only the hash of the token |
| Google Chat connection | Marks Google Chat as connected for the installation, with the name of the first linked space | |
| Linear connection | Workspace id, name and URL key, and the access and refresh tokens | Tokens encrypted with AES-256-GCM |
| Linear identity | The Linear user id of each person, per installation. The email is never stored | |
| Jira connection | Site id, name and host, and the access and refresh tokens | Tokens encrypted with AES-256-GCM |
| Jira site choice | Kept while an admin picks the site after a consent that covers several sites: the access and refresh tokens and the id, name and host of each site. It expires after 10 minutes and is deleted when a site is picked or Jira is disconnected, or by the cleanup that runs once a day after it expires | Tokens encrypted with AES-256-GCM |
| Jira identity | The Atlassian account id of each person, per installation, and whether it came from email matching or the person linking their own account. The email is never stored | |
| Sessions | A SHA-256 hash of each CLI and web session token, its kind and when it was created and last used | Only the hash; the token itself is never stored |
| Dailies | Date, first and latest submission time, the yesterday, today, blocker and support request items with their links, and the GitHub logins picked to resolve each blocker or support request (mentions), and whether the person (`human`) or the agent (`agent`) confirmed it | |
| Blocker states | For each blocker someone listed: its text and link, the first and last day it was seen, and when it was resolved and who resolved it. Kept until the app is uninstalled | |
| Away periods | For each period: the organization, the person's GitHub login, the first and last day, who marked it and when, and who cancelled it and when | Visible to the person, the managers of their teams and organization admins. Teammates see only that the person is away today, on Today in the web app |
| Digest missing list | For each digest, the people who had not sent their daily when it was posted, without those who were away | |
| Suggestions | For each suggested blocker: the pull request link and title (or the card link and title), the kind, when it was noticed and your decision | Visible only to you |
| Deliveries | For each digest, daily, late daily, reminder and routed blocker: team, date, status, attempts, the Slack channel and message id or the Google Chat space and thread, and the error if it failed | |
| API keys | Name, the first 8 characters after `sck_`, scopes, who created it, creation, last use and revocation times | Only a SHA-256 hash of the secret |
| Webhook endpoints | URL, events, status and failure count | Signing secret encrypted with AES-256-GCM |
| Webhook deliveries | The event payload sent (which can contain daily text), status, attempts, last response code or error | |
| Rate limits | A counter per credential or IP address per minute | Rows are deleted after about 10 minutes |

The GitHub token from your login is used once to identify you and is not stored. Encryption keys live in the server environment, not in the database.

## Beta requests

When someone asks for beta access on the Standcast landing page, the form collects a name, a work email, the team size, the chat and the tracker the team uses, and the language of the page. This is separate from installing the app and from the data above.

- **Why:** to contact the team after they install, and to check it is going well.
- **Where it goes:** it is stored by Standcast and emailed to the Standcast support inbox through Resend, an email provider. It is never shared otherwise.
- **How long:** it is deleted 12 months after the request.
- **Earlier deletion:** email <SupportEmail /> and the request is deleted sooner.

## What Standcast never does

- Sends a daily without the person's explicit confirmation.
- Shows anyone a draft or a suggestion that the person did not confirm.
- Stores or shows anyone but the person their planned against done or their pending work: both are computed when the person opens the draft, shown only to them, and are not in the digest, the manager tools, the organization API or webhooks.
- Shows a suggested blocker to anyone but the person, in the digest, the organization or manager tools, webhooks or the setup page.
- Computes rankings, scores, productivity metrics or per-person aggregates.
- Reads your code, your Slack or Google Chat messages, or your direct messages.
- Writes to your repositories.
- Standcast itself never sends your data to an AI model; the agent you choose to write your daily with receives the draft.
- Receives your AI sessions: they are read on your machine and never sent to Standcast.
- Sells your data, or shares it with anyone other than the providers that run the service (such as Resend, for beta request emails).

## Who sees what

| Who | Sees |
| --- | --- |
| Any member of the organization | The login, name and teams of the members and managers of the teams configured in `standcast.yml`, through `standcast people` and `standcast_list_people`, to pick who resolves a blocker or support request |
| You | Your draft, your planned against done, your pending work, your suggested blockers, your own dailies and your own away periods, through your agent |
| Members of the team's Slack channel or Google Chat space | Each daily as its own message and the digest; with `chat.post_each_daily: false`, the digest with every daily and the late dailies in its thread |
| Team managers | The team's digests, dailies and confirmed blockers for the last 90 days, through the MCP manager tools; in the web app, the away periods of the people in their teams |
| Organization admins | Everything managers see, for every team; on the setup page, the Slack connect and reconnect controls, the Google Chat link and unlink controls, API keys and webhooks |
| Organization members who sign in to the setup page | Configuration status, the Slack workspace name and the linked Google Chat spaces, read-only, and the last failed deliveries: team messages one by one, and direct messages grouped by kind and error, with the recipient's login only when they have no chat identity. Never blocker text or suggestions. They cannot connect or replace the Slack workspace |
| Systems with an API key | Teams, confirmed dailies, digests and blockers, limited by the key's scopes |
| Webhook endpoints | The events they subscribed to |

## Retention

Standcast does not delete dailies on a schedule today. Dailies and digest deliveries stay while the app is installed. Away periods, including past and cancelled ones, are kept until the GitHub App is uninstalled. Some data is removed automatically:

- outgoing webhook delivery logs: after 30 days;
- expired sessions: removed;
- resolved suggestions, those whose signal went away: after 90 days;
- delivery records about one person (reminders, routed blockers, suggestion DMs, scan markers and posted dailies): after 90 days;
- Google Chat spaces that were never linked: the day after their link code expires;
- Google Chat sign-in tokens: at the first daily cleanup at least 1 day after their 15-minute expiry, so up to about 2 days after it;
- Jira links: 14 days after the Jira connection broke and was not restored;
- ignored and confirmed suggestions are kept, so they do not come back;
- rate limit counters: after about 10 minutes.

CLI sessions stop working after 90 days without use, and web sessions after 7 days.

## Removing your data

- **Uninstall the GitHub App.** Standcast deletes the installation and everything that belongs to it: configuration, dailies, blocker states, deliveries, Slack connection and identities, linked Google Chat spaces, the Google Chat connection and identities, the Linear connection and identities, the Jira connection, its pending site choice and the Jira identities, API keys, webhook endpoints and their deliveries, and away periods.
- **Remove the app from a Google Chat space, or unlink it.** Standcast deletes that space. When the organization has no linked space left, it also deletes the Google Chat connection; the Google Chat identities are kept until you uninstall the GitHub App. A space that has the app but was never linked is deleted after its link code expires, or when the app is removed from it.
- **Disconnect Jira.** When an admin disconnects Jira in Settings, Standcast deletes the Jira connection and its tokens, a site choice still pending and the Jira links of every person in the installation. Account ids set in `members.<login>.jira` stay in `standcast.yml`, and in the copy Standcast keeps of it, until you remove them.
- **Sign out.** `standcast logout` revokes your CLI session on the server and deletes the local credentials file.
- **Your person record.** Your GitHub user id, login and verified emails are not tied to one installation, so uninstalling does not remove them. To delete them, email support.

## Contact

Questions or deletion requests: <SupportEmail />.
