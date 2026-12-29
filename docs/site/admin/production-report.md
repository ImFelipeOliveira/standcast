# Production report

The production report tells sales and support what reached production, staging or both on the previous day, in plain language and short lines. Standcast posts it to a Slack channel or a Google Chat space chosen for each team, usually the sales or support one. It lists new features and fixes, with no person's name.

The text is written by DeepSeek for people who do not read code. The DeepSeek key is required. Without one, or with a rejected key, the report is not sent and the panel shows why. Standcast checks every minute: if the first check after a key is saved comes within two hours of the report time, it sends that day's report. Otherwise there is no report that day, and the next one does not make up for it.

## What counts as production

Each team has one or more production branches, `main` by default. When a push reaches one of them, Standcast records the pull requests behind it, normally within seconds. The time of that record decides which report a pull request goes in. The report does not show it.

- Only pushes that arrive after you turn the report on are recorded. Nothing from before is reported.
- List every branch your repositories go live from, for example `main, master`. Each name counts as production in every repository.
- A pull request that reaches more than one production branch is listed only the first time. Standcast keeps the record of it for 90 days.
- The production branches are always recorded, even when the report covers only staging. When the report covers staging, pushes to the staging branch are recorded the same way.
- A branch is recorded only from the moment you save a report that uses it. When another team's report already records that branch, its pushes on the days this report covers are included.
- A pull request that already reached production, on the days this report covers or before them, is not listed under staging. This includes merging `main` back into the staging branch.
- A pull request merged into `dev` is not in the report until it reaches a branch the report covers.
- A daily report covers the day before it, in the team's time zone. After days off it starts at the last workday: on Monday it covers Friday to Sunday. A weekly report covers the seven days before it. What reaches a branch on the day of the report goes in the next one.
- A change of frequency, weekday, time or `workdays` can leave days between the last report and the first one after the change. Those days are not reported. For example, when you switch from weekly to daily, they are the days between the last weekly report and the previous workday. When you remove an environment, what reached it since the last report is not reported.
- Only pull requests by members of the team are listed. GitHub teams count. When Standcast cannot read a GitHub team in full (it was not found or is too large), the report uses the members it could read, and Settings shows that team.
- Reverts by people outside the team, such as whoever is on call, are also considered: the team item they revert drops out of the report, or goes under **Removed** when it was already reported. Their other pull requests are not listed.
- When nothing new reached the environments the report covers, nothing is posted.
- A report that fails, for example because GitHub or Linear is unavailable, is tried again 5 minutes and 90 minutes after the report time. If it still fails, those days are not reported: the next report does not go back to them. The report is listed under the latest failed deliveries in **Settings → General**.

## 1. Set the DeepSeek key

An organization admin does this once for the organization. In the [web app](/admin/web-app), open **Settings → Reports** (`/orgs/<id>/settings/reports`).

1. Create an API key in your DeepSeek account.
2. Paste it in the key field and choose the model. The default is `deepseek-chat`.
3. Save.

The key is write only. The panel shows its last four characters. If DeepSeek rejects the key with a 401, the panel flags it and the report is not sent until you replace it. The days without a report are not reported later.

When a key is set, Standcast sends DeepSeek the title and description of each pull request, and the title and description of its linked Linear card. It then sends the rewritten items once more, to join the ones about the same subject. Raw pull request bodies and card descriptions are never stored. The rewritten items are stored for 90 days.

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
| Production branches | The branches that mean "in production", separated by commas. Default `main`. Always shown, and at least one is required. With only staging chosen, they are still used to leave out pull requests that are already live in production. Only production pushes Standcast recorded count: a pull request that reached production before recording began can still show up in a staging report when production is later merged into staging. |
| Staging branch | The branch that means "in staging". Shown when staging is included. It has no default and is required. With both environments it must differ from every production branch. |

Saving checks the channel and shows a warning when it cannot post there:

- Slack: add the Standcast bot to the channel.
- Google Chat: the space must be linked to your organization. See [Google Chat](/admin/google-chat).

When the check cannot run, the settings are still saved and the page says so.

A team removed from `standcast.yml` keeps its settings, but its report stops.

## What the report looks like

The report is one short list per environment, production first. This is an example:

```
Production and staging · Payments · 2026-12-21

Live in production
• Printing: warning on screen when it fails, reprint of a single item
• Receipts: each store can print its own tax ID
• Checkout: no longer freezes on a slow connection

In staging
• Stock: see and move products between stores
```

The title says "Live in production", "In staging" or "Production and staging", followed by the day, or the first and last day, that the report covers. An environment with no items is left out. When both are chosen but only one has items, the title names that one.

Every item is in the report. Items about the same subject share a line, up to four per line, and the lines customers notice most come first. The text is in the team's language. There are no links and no thread replies.

**Removed** is a separate list, in production only. It appears only when something already reported was reverted.

- Promotion pull requests, where one environment branch is merged into the next (for example `dev` into `main`), are left out. They are detected by structure: a pull request whose head branch is the base of another pull request in the same report and repository. Branch names do not matter, and a pull request from a fork is never treated as a promotion.
- Pull requests are grouped into one item by the Linear card first, then by the ticket key in the branch or title, then by the same title. A year and month in a branch name, as in `deploy-2026-12` or `deploy-2026-12-10`, is not a ticket key.
- A revert of something already reported goes under **Removed**.
- A feature and its revert in the same report both disappear, unless the revert was itself reverted. A feature reverted on the day of the report, before the report is written, is left out too.
- A revert in staging drops the reverted item when both are in the same report. It is never listed under **Removed**.
- A long report continues in more messages.

## What is left out

- Internal changes: titles that start with `chore`, `ci`, `build`, `test`, `docs`, `style` or `refactor`, pull requests by bots, and items the model classifies as internal.
- Customer identifiers. The model is told not to include customer names, people's names, usernames or account IDs. Standcast also removes emails, runs of 8 or more digits with separators (phones, account numbers; ISO dates are kept) and @mentions from the text.
- Any person's name or login, and any count per person.

## If DeepSeek fails

Each item is written on its own, with 3 attempts. No item is ever sent with its raw title.

- If DeepSeek cannot write one item, because its reply is unreadable or DeepSeek refuses that item's text, the report goes out without it. The latest failed deliveries in **Settings → General** list the item, with the error code and the pull request.
- If DeepSeek cannot join the items into lines, or leaves one out, those items go in the report with a line of their own.
- If DeepSeek fails in any other way while it writes the items (it times out, is down, has no balance left, or limits the rate), or no item could be written, the report is not sent and is tried again. The panel shows the error code and the pull request it was writing.

## Tip: a "For the customer" section

Add a section to your pull request template, for example "For the customer", where the author says in one or two sentences what changes for the customer. The model works only from what the pull request and card say, so the report gets better when that text exists.
