# Production report

The production report tells sales and support what reached production, staging or both, in plain language. Standcast posts it to a Slack channel or a Google Chat space chosen for each team, usually the sales or support one. It lists new features and fixes, with no person's name.

The text is written by DeepSeek for people who do not read code. The DeepSeek key is required. Without one, or with a rejected key, the report is not sent and the panel shows why. Standcast checks every minute: if the first check after a key is saved comes within two hours of the report time and before midnight in the team's time zone, it sends that day's report. Otherwise the next report covers the window.

## What counts as production

Each team has a production branch, `main` by default. When a push reaches that branch, Standcast records the pull requests behind it and when the push reached Standcast. That time decides which report a pull request goes in and the order of the items. The report does not show it.

- Only pushes that arrive after you turn the report on are recorded. Nothing from before is reported.
- The production branch is always recorded, even when the report covers only staging. When the report covers staging, pushes to the staging branch are recorded the same way, but only after the report covers staging. When another team's report already records that branch, its pushes in this report's window are included.
- A pull request that already reached production, in this report's window or before it, is not listed under staging. This includes merging `main` back into the staging branch.
- A pull request merged into `dev` is not in the report until it reaches a branch the report covers.
- A report covers the time since the previous report, up to 60 seconds before it runs, so a push still being recorded is not missed. Switching frequency loses nothing. Removing an environment drops that environment's pull requests recorded since the last report.
- Only pull requests by members of the team are listed. GitHub teams count. When Standcast cannot read a GitHub team in full (it was not found or is too large), the report uses the members it could read, and Settings shows that team.
- Reverts by people outside the team, such as whoever is on call, are also considered: the team item they revert drops out of the report, or goes under **Removed** when it was already reported. Their other pull requests are not listed.
- When nothing new reached the environments the report covers, nothing is posted.
- A report that fails loses no items: the next one picks them up. When GitHub, Linear or Jira is unavailable, the report fails and is retried.

## 1. Set the DeepSeek key

An organization admin does this once for the organization. In the [web app](/admin/web-app), open **Settings → Reports** (`/orgs/<id>/settings/reports`).

1. Create an API key in your DeepSeek account.
2. Paste it in the key field and choose the model. The default is `deepseek-chat`.
3. Save.

The key is write only. The panel shows its last four characters. If DeepSeek rejects the key with a 401, the panel flags it and the report is not sent until you replace it. The window stays open, so nothing is lost.

When a key is set, Standcast sends DeepSeek the title and description of each pull request, and the title and description of its linked Linear card. For a Jira team, it sends the summary, description and labels of the linked Jira issue. Raw pull request bodies and card or issue descriptions are never stored. The rewritten items are stored for 90 days.

## 2. Set up a team's report

Organization admins and the team's managers set each team's report in the same tab.

| Setting | What it does |
| --- | --- |
| On or off | Turns the report on for the team. |
| Channel | The Slack channel or Google Chat space that gets the report. It uses the team's `chat.provider` from `standcast.yml`. |
| Frequency | Daily or Weekly. Daily is posted on the team's `workdays` from `standcast.yml`, Monday to Friday by default. Weekly is posted on the chosen weekday. |
| Weekday | The day a weekly report is posted. Shown only for weekly. |
| Time | The time of day, in the team's time zone. |
| Environments | Production, Staging, or Staging and production. |
| Production branch | The branch that means "in production". Default `main`. Always shown and required. With only staging chosen, it is still used to leave out pull requests that are already live in production. Only production pushes Standcast recorded count: a pull request that reached production before recording began can still show up in a staging report when production is later merged into staging. |
| Staging branch | The branch that means "in staging". Shown when staging is included. It has no default and is required. With both environments it must differ from the production branch. |

Saving checks the channel and shows a warning when it cannot post there:

- Slack: add the Standcast bot to the channel.
- Google Chat: the space must be linked to your organization. See [Google Chat](/admin/google-chat).

When the check cannot run, the settings are still saved and the page says so.

A team removed from `standcast.yml` keeps its settings, but its report stops.

## What the report looks like

The title says "Live in production", "In staging" or "Staging and production", followed by the date. A one-day window shows the date once. When both environments are chosen but only one has items, the title names that environment.

The main message is a list with one line per item: the title, an em dash and a short summary written by the model (only the title when the model writes no summary), and links to the pull requests and the card. There are no thread replies. The text is in the team's language. Items are grouped under **New** and **Fixed**; **Removed** is production only, shown only when something already reported was reverted, and shows the item's title with a link to the revert pull request.

With both environments, the message has a staging block first ("In staging"), then a divider, then a production block ("Live in production"). Each block has its own New, Fixed and Removed sections. A block with no items is left out.

- Promotion pull requests, where one environment branch is merged into the next (for example `dev` into `main`), are left out. They are detected by structure: a pull request whose head branch is the base of another pull request in the same window and repository. Branch names do not matter, and a pull request from a fork is never treated as a promotion.
- Pull requests are grouped into one item by the Linear card or Jira issue first, then by the ticket key in the branch or title, then by the same title. A year and month in a branch name, as in `deploy-2026-12` or `deploy-2026-12-10`, is not a ticket key.
- A revert of something already reported goes under **Removed**.
- A feature and its revert in the same report both disappear.
- A revert in staging drops the reverted item when both are in the same window. It is never listed under **Removed**.
- A long report continues in more messages.

## What is left out

- Internal changes: titles that start with `chore`, `ci`, `build`, `test`, `docs`, `style` or `refactor`, pull requests by bots, and items the model classifies as internal.
- Customer identifiers. The model is told not to include customer names, people's names, usernames or account IDs. Standcast also removes emails, runs of 8 or more digits with separators (phones, account numbers; ISO dates are kept) and @mentions from the text.
- Any person's name or login, and any count per person.

## If DeepSeek fails

Each item is written on its own, with 3 attempts. No item is ever sent with its raw title.

- If DeepSeek cannot write one item, because its reply is unreadable or DeepSeek refuses that item's text, the report goes out without it. The latest failed deliveries in **Settings → General** list the item, with the error code and the pull request.
- If DeepSeek fails in any other way (it times out, is down, has no balance left, or limits the rate), or no item could be written, the report is not sent and is tried again. The panel shows the error code and the pull request it was writing.

## Tip: a "For the customer" section

Add a section to your pull request template, for example "For the customer", where the author says in one or two sentences what changes for the customer. The model works only from what the pull request and card say, so the report gets better when that text exists.
