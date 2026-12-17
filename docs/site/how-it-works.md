# How it works

A day in the life of a team, with this configuration:

```text
team backend · timezone America/Sao_Paulo · workdays mon–fri
remind_at 09:30 · digest_at 10:00 · channel #daily-backend
```

## 08:50 · Alice drafts her daily

Alice runs `/daily` in Claude Code. The skill asks Standcast for a draft. Standcast looks at Alice's GitHub activity in the organization since her last daily:

- pull requests she opened;
- pull requests she merged;
- pull requests she reviewed (not her own), when she submitted the review in that time;
- commits she authored, grouped by repository;
- her pull requests that reached the staging or production branch of her team's [production report](/admin/production-report), when the report is on: `pr_deployed`, with the `branch` and the `environment`;
- her own Linear cards, when the organization connected Linear: `card_started` when a card moved to in progress, `card_done` when it was completed and `card_moved` when it changed state in another way, such as from in progress to in review, with the new `state` and the `previousState`.
- her own Jira issues, when the organization connected Jira: `card_started` when the status category of an issue changed to in progress and `card_done` when it changed to done. Standcast reads the status category and the time it changed, not the history, so a move between two statuses of the same category, such as In Progress to In Review, is not shown.

The window starts when she sent her last daily, if that was on or after the previous workday. Otherwise it starts at midnight of the previous workday. On Monday, the previous workday is Friday, so the weekend is covered. The cards use the same window. The draft has up to 50 items in total, newest first. If Linear or Jira fails, the draft still comes back with the GitHub activity.

Alice edits yesterday, writes today and one blocker, asks for a review on her migration as a support request, and confirms. Standcast stores the daily for today's date and posts it right away to `#daily-backend` as its own message, in this order: what she did yesterday, with the dates it covers (on Monday, Friday to Sunday), her focus for today with the date, blockers and support requests. An empty section says so, such as "No blockers.", and each link goes on its own line under its item, after 🔗. In Google Chat a blank line separates the sections. She can send it again: the last version is stored, goes to the webhooks and counts in the digest, but nothing new is posted in the channel that day.

## 09:30 · Reminder

At `remind_at`, in the team's time zone and only on workdays, people who have not sent the daily get a direct message in Slack or Google Chat, depending on the team. The message says when their digest goes out. It is the earliest pending digest if the person is in several teams.

- At most one reminder per person per day, even across several teams.
- It is sent only while `remind_at` has passed and `digest_at` has not. If the worker was down, it can still go out up to 60 minutes after `remind_at`, but never at or after `digest_at`, and never once the team's digest has been posted.
- People without a chat identity get the failed delivery `no_chat_identity` on the setup page. See the delivery errors for [Slack](/admin/slack#delivery-errors) and [Google Chat](/admin/google-chat#delivery-errors).
- `remind_at` must be before `digest_at`, otherwise the file is invalid.

## 10:00 · The digest

At `digest_at`, in the team's time zone and only on workdays, Standcast posts one message to `#daily-backend`:

1. the title, with the team and the date;
2. **Blockers**, with who reported each one;
3. **Support requests**, with who asked for each one, when anyone did;
4. the people who did not send the daily.

The dailies themselves are not repeated: they were posted when sent. When nobody is blocked, nobody asked for support and everyone sent, the digest says so in one line.

With `chat.post_each_daily: false`, dailies are not posted when sent. The digest then carries, after the title, each person's daily in the same layout as the posted daily, in the order of `members` in `standcast.yml`, followed by the people who did not send. Blockers and support requests appear in each person's section instead of at the top.

People are mentioned in Slack or Google Chat when Standcast knows their user there. Otherwise they appear as `@` followed by their GitHub login, as plain text. See [Slack](/admin/slack#how-people-are-mentioned) and [Google Chat](/admin/google-chat#how-people-are-linked).

There is exactly one digest per team per day. If the worker is down at 10:00, the digest goes out when it comes back, as long as that is within 120 minutes. After 12:00 the worker no longer sends it on its own: the first daily sent that day after 12:00 sends the digest: the summary of blockers, support requests and who did not send, or, with `chat.post_each_daily: false`, every daily sent so far. A failed post is retried up to 3 attempts in total, and the error shows up on the setup page.

## 10:40 · Bob sends a late daily

Bob sends his daily after the digest. Standcast posts it as its own message, opening with "Daily sent after the digest". With `chat.post_each_daily: false`, it goes as a reply in the digest thread instead. The CLI and the MCP tools tell him `late: true`.

Each person's daily is posted once a day. If Bob sends again, Standcast stores the new version and sends the webhook, but does not post it again.

## Blocker routing

Each new blocker in a submitted daily is sent once by direct message to whoever can help, in this order:

1. The people picked in the blocker's `mentions`, when there are any. The rest of this list is skipped.
2. A pull request link in your own organization goes to the requested reviewers and the members of requested teams. With none of those, it goes to the CODEOWNERS of the files changed in the pull request, at its base branch, with teams expanded to their members.
3. A card link in the connected Linear workspace, or an issue link on the connected Jira site, goes to the people it depends on, in this order:
   1. the assignees of the cards that block it ("blocked by"; in Jira, the issues linked as blocking it);
   2. otherwise, the card's own assignee;
   3. otherwise, its creator (its reporter, in Jira);
   4. otherwise, the managers of the author's first team.
4. Anything else goes to the managers of the author's first team.

Rules:

- The author never receives their own blocker, and at most 5 people get it.
- For cards, only people linked to Standcast are considered, and cards from another Linear workspace or Jira site are never read: they go to the managers. If Linear or Jira is not connected or its access was revoked, a card blocker goes to the managers.
- If none of the people picked or found has a chat identity, the blocker goes to the managers; if only some of them have one, only those get it, and the managers do not. Without people picked, a pull request GitHub could not read also sends it to the managers.
- Pull requests from other organizations are not read, and go to the managers.
- A blocker with a link is identified by the link, so rewording it, changing the people picked or sending the daily again does not send it again. Without a link, the text identifies it. At most 10 different blockers per daily are routed.
- The message says why the person got it: picked by the author, requested reviewer, code owner, owner of the blocking card, assignee, creator or team manager.
- The message has only who reported it, the blocker text, the link and the date. It never includes the rest of the daily.
- If there is no recipient at all, for example when the author is the team's only manager, the failed delivery `no_route_target` shows on the setup page. A manager without a chat identity shows as `no_chat_identity`.

Blockers also appear at the top of the digest, in the `blocker.opened` webhook and in the manager tools.

## Stale blocker alert

A team can ask Standcast to speak up when a blocker stays open too long. Set [`signals.blocker_alert_days`](/admin/configuration#signals) on the team, for example `5`. Without it, nothing is sent.

On each workday, once that day's digest is posted, Standcast looks at the team's open blockers. A blocker counts when it is still in its author's latest daily, nobody marked it as resolved, and at least that many days passed since the day it was first reported. For each one, Standcast posts one message in the team's channel or space, the same place as the digest, with:

- a mention of the team's managers (at most 20, in login order), using their Slack or Google Chat identity when Standcast knows it;
- the blocker text and its link;
- how many days it has been open and who reported it;
- who it was routed to, when it was [routed](#blocker-routing) to someone.

Rules:

- Each blocker is alerted once per team. It is not alerted again on the next days, after it leaves the daily and comes back, or after it is marked as resolved and comes back. A blocker with a different link, or with a different text when it has no link, is a different blocker and can be alerted.
- When the person who reported the blocker is in more than one team with the alert on, each of those teams gets its own message, once.
- At most 10 blockers per team per day, oldest first. The others go out on the next workday.
- Nothing is sent when the team has no managers Standcast can find, for example when its managers are a GitHub team with no members.
- If the digest of the day is not posted, the alert waits for the next workday.

The alert is about the blocker, to get it unstuck. It never counts blockers per person or compares people.

## Support requests

A support request is something you need from someone else without being blocked: a review, a decision, a pairing session. It is an optional section of the daily, asked for right after the blockers, and it goes exactly as you wrote it.

- It appears in the digest right after the blockers, with who asked, and in a late daily after its blockers.
- It is not routed by direct message, and Standcast does not track whether anyone answered it.
- It is in the `support` field of the dailies in the organization API, the `daily.submitted` webhook and the manager tools. There is no separate event.
- A suggested blocker never becomes a support request.
- Like blockers, support requests are content you chose to share. Standcast never counts them or turns them into a metric about anyone.

## Suggested blockers

Standcast can notice blockers you may have missed. There are three signals:

- your own open pull request, not a draft, with no review for `pr_review_hours` (default 48) since it was ready for review;
- failing CI on the head commit of your pull request for 24 hours;
- one of your Linear cards or Jira issues (`card_stale`) in progress for `signals.card_stale_days` (default 5) days or more, counting from when it was started.

They are checked about an hour before `remind_at`, and, for pull request suggestions, also in real time when a pull request, review or check suite changes. Card suggestions are only checked by the daily scan. Only people who have signed in at least once get them. If your Linear or Jira link goes away, your pending card suggestions are resolved.

A suggestion shows only to you, in your draft. It never appears in the digest, the organization or manager tools, webhooks or the setup page. Your manager sees a blocker only after you put it in your daily. With `signals.direct_message: true` (default `false`) you also get a direct message, once per suggestion.

To answer:

- **Confirm:** add it to your blockers with its link. Submitting the daily confirms it. From a terminal, `standcast suggestion confirm <id>`.
- **Ignore:** `standcast suggestion ignore <id>`, the MCP tool `standcast_decide_suggestion`, or answer when the `/daily` skill asks you.

An ignored suggestion comes back only if the signal changes: a new head commit that is still failing, or a new period without review, after a review is dismissed or the pull request is marked ready for review again. A stale card comes back only if the card is restarted. The agent never adds a suggestion without your answer. See [CLI](/members/cli#standcast-suggestion).

## Away periods

A person can mark a period when they are away, such as vacation or leave. They do it with `standcast away` or the MCP tools, and managers and admins can do it for them in the [web app](/admin/web-app#away). The period is per organization and has at most 90 days. On each day inside it:

- the person gets no reminder, and **Remind now** answers that they are away;
- the digest does not list them under "Not sent". The digest says nothing about who is away;
- Today shows **Away until** the date instead of **Remind now**, for those who have not sent;
- the scan for suggested blockers does not run for them.

A daily sent during a period counts as usual. The `digest.sent` webhook and `/v1/org/digests` list in `missing` only who did not send and was not away. `/v1/org/digests` returns the list saved when the digest was posted. For a digest posted before this change there is no saved list, so `missing` is computed when read, from the current team members and who has sent the daily for that date. Away periods are managed only through the session routes that the CLI, the MCP server and the web app use. Nothing about them reaches the org API (`/v1/org/*`), the manage API (`/v1/manage/*`), the webhooks or the setup page.

## Time zones, workdays and several teams

- **All times are in the team's time zone.** `remind_at` and `digest_at` are local times, `HH:MM`, 24 hours.
- **Digests run only on workdays.** With `workdays: [mon, tue, wed, thu, fri]`, there is no digest on Saturday or Sunday.
- **The standup date follows your first team.** "Today" and "previous workday" use the time zone and workdays of the first team in `standcast.yml` that lists you. A daily sent on a day off counts for the next workday.
- **One daily, every team.** If you are in two teams, your daily appears in both digests. You write it once.
- **One daily per organization.** If you belong to two organizations that use Standcast, you write one daily for each. The CLI and the MCP tools ask which one, or take `--org` / `org`.
- **Changing the file.** Standcast reloads `standcast.yml` on every push to the default branch of the `.github-private` or `.github` repository, force pushes included. `.github-private` wins when it has the file. If a push makes the file invalid, Standcast keeps using the last valid version until you fix it: digests still go out, and drafts and submissions still work. Deleting the file switches Standcast off for the organization. Without a valid version in use, drafts and submissions get `org_not_configured`. See [Install](/admin/install#configuration-states).
- **Checking the file before it lands.** When a push to any branch of `.github-private` or `.github` touches `standcast.yml`, or a pull request in one of them changes it, Standcast creates a check run named `Standcast config` in that repository. In a public repository, identity overrides under `members` fail the check. See [Install](/admin/install#configuration-states).
