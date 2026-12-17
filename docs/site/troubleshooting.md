# Troubleshooting

The most common problems and how to fix them. If none of these helps, email <SupportEmail />.

## I did not get a reminder

Reminders go only to people who have not sent the daily, at most once per day, at `remind_at` and before `digest_at`. If the worker was down, a reminder can be up to 60 minutes late, but it is never sent at or after `digest_at`. Check that you did not send the daily already, that today is a workday in the team's `workdays`, and that the setup page has no `no_chat_identity` delivery for you.

## `no_chat_identity`

Standcast has no Slack user for you, so it cannot send you a reminder or a routed blocker. The failed delivery shows on the setup page. Standcast links everyone who already signed in when Slack is connected, by their GitHub email, so check that your Slack email matches it, or ask your admin to add `members.<your-login>.slack` to `standcast.yml`. See [My name shows as @login](#my-name-shows-as-login).

On Google Chat, Standcast has no Google Chat user for you. Click **Link my account** under your team digest, or ask your admin to add `members.<your-login>.google_chat`. Linking does not open a direct message, so send the Standcast app a direct message to receive reminders. See [Google Chat does not link me](#google-chat-does-not-link-me).

## `no_route_target`

A blocker was reported but there was nobody to send it to at all. This happens, for example, when the author is the team's only manager: the author never receives their own blocker, so the list of recipients is empty. Ask your admin to add another manager to the team, then tell the right people by hand. A manager who exists but has no Slack identity shows as `no_chat_identity` with their login instead.

## Nobody received my blocker

1. **Blockers are routed once.** A blocker with a link is identified by the link: rewording it, or sending the daily again, does not send it again. A blocker without a link is identified by its text. At most 10 different blockers per daily are routed.
2. **The people you picked decide, then the link.** If you picked people for the blocker, it goes to them. Otherwise, a pull request in your own organization goes to its requested reviewers, then its CODEOWNERS. A link to another organization, a malformed link or a missing pull request goes to the managers. Without a link, it goes to the managers.
3. **You are never a recipient** of your own blocker.
4. **People need a chat identity** in Slack or Google Chat, depending on the team. If none of the people found has one, the blocker goes to the managers. A manager without one shows on the setup page as `no_chat_identity` with their login. If there is no manager to send it to at all, the setup page shows `no_route_target`.

## My name shows as @login

The digest shows `@` and your GitHub login, as plain text, when Standcast does not know your Slack user. Your Slack user is linked when you sign in, and for everyone who already signed in when an admin connects Slack. Check:

1. **You signed in to Standcast.** People who signed in before Slack was connected are linked when it is connected, and you do not need to sign in again. If you never signed in, run `/daily` in Claude Code or `standcast login`.
2. **`standcast.yml` had a valid version.** If it was missing or had never been valid, ask your admin to fix it. Connecting Slack again, or a valid `standcast.yml`, links everyone who already signed in.
3. **Your emails match.** Standcast looks up your Slack user by the primary verified email of your GitHub account. If your Slack account uses another email, ask your admin to add `members.<your-login>.slack` with your Slack member id to `standcast.yml` (see [Identity mapping](/admin/configuration#identity-mapping)). The mapping is used from the next digest on.

## The setup page shows a notice about a GitHub team

The notice says that a GitHub team named in `standcast.yml` was not found, or is too large. For a team that was not found, check the name in `members` and that the GitHub App has the **Members** organization permission, which an owner of the organization must approve. For a team that is too large, only the first 5,000 members are used; list the rest by login. The notice goes away once the next configuration load no longer finds the problem.

## Google Chat does not link me

You link yourself in Google Chat from your team's space, by clicking **Link my account** under the team digest or mentioning the Standcast app there. A direct message to the app does not link. Check the app's answer, which only you see:

1. **"No Standcast account in this organization uses the email you@company.com"**: open the sign-in link in the answer, sign in with GitHub and confirm. It works even when your Google email is not on your GitHub account. If the link expired, click again. If you cannot sign in, ask your admin to add `members.<your-login>.google_chat` with your user id, such as `users/123456789`.
2. **"This space is not linked to an organization on Standcast yet. Ask an admin to link it, then click Link my account again."**: an admin must first link the space. See [Google Chat](/admin/google-chat#_2-link-the-space).
3. **No answer at all**: the app may not be available in your Google Workspace yet. See [Availability](/admin/google-chat#availability).

## `no_dm_space`

You are linked to Google Chat, but you never opened a direct message with the Standcast app, so Google Chat does not let it message you. Send the app a direct message once. These deliveries are not retried.

## `space_not_linked`

The team's `chat.channel` names a Google Chat space that is not linked to your organization. Nothing is posted. Add the Standcast app to the space and ask an admin to open the link it posts, or paste its code in the Google Chat card. Mention the app in the space to get a new code. If the code says the space is linked to another organization, an admin there must unlink it first.

## How do I sign out of the setup page?

Use **Sign out** at the top of the setup page. It ends the web session on the server. The CLI session is separate: run `standcast logout`.

To end the web app in every browser at once (for example on a shared or lost computer), open **Account** from the menu under your name and choose **Sign out of every panel session**. The CLI and plugin stay connected. If your session in this browser has already expired, the web app asks you to sign in again first, and nothing is signed out until you try again.

## Slack stopped finding me

When Slack answers `user_not_found` or `user_disabled` for a person, Standcast removes the stored Slack identity automatically, so it does not keep sending messages to the wrong place. To link your current Slack user, ask Claude Code to sign in again (or run `/daily` and ask to sign in again), or run `standcast login` in the CLI.

## The setup page says the Linear connection stopped working

The setup page says that the connection to your Linear workspace "stopped working". Linear stopped accepting the connection, usually because access was revoked in the Linear workspace. Ask an admin to click **Reconnect Linear** on the setup page. Until then Linear features pause silently: drafts have no cards, card blockers go to the managers, and card suggestions are kept as they are. If the admin reconnects a different workspace, the Linear links are cleared and made again when people sign in.

## My cards do not show in the draft

1. **Linear is connected.** Check the setup page. If it says the connection to the workspace "stopped working", ask an admin to reconnect. The **Reconnect Linear** button is always there for admins, so its presence alone does not mean anything is wrong.
2. **Your first team uses Linear.** Cards come from the tracker of your first team in `standcast.yml`, the first one that lists you. Check `tracker: { provider: linear, team: <KEY> }` on that team. The team key limits the cards to that Linear team.
3. **You are linked to your Linear user.** Standcast uses `members.<your-login>.linear` (an email) or, without it, your primary verified GitHub email. If your Linear email is different, ask your admin to set `members.<your-login>.linear`. Links are made when you sign in after Linear is connected, and `/daily` looks again on every draft, so the next `/daily` picks it up once your emails match.
4. **The card moved in the window.** Only cards you own that moved to in progress, or were completed, since your last daily show up. Cards from another Linear workspace are never read.

## The setup page says the Jira connection stopped working

The Jira card says "Jira stopped working" and shows the date Standcast will delete the Jira links. Atlassian stopped accepting the connection, usually because access was revoked or the account that connected Jira lost its permissions. Ask an admin to click **Reconnect Jira**. Until then Jira features pause silently: drafts have no Jira issues and issue blockers go to the managers. If Jira is not reconnected, Standcast deletes the Jira links 14 days after the connection broke, and people have to be matched or link their accounts again. The same can happen to the other organization when one Atlassian account was connected to two Standcast organizations: use a different account for each. It can also happen after the account that connected Jira used **Link my Jira account** or `standcast link jira`: that account is already linked, so reconnect Jira and do not link it again.

## My Jira issues do not show in the draft

1. **Jira is connected.** Check the setup page. "Jira is not available on this server." means the server has no Jira app; ask whoever runs it. If it says Jira stopped working, ask an admin to reconnect.
2. **Your first team uses Jira.** Issues come from the tracker of your first team in `standcast.yml`, the first one that lists you. Check `tracker: { provider: jira, team: ENG }` on that team, where `team` is the Jira project key. It limits the issues to that project.
3. **You are linked to your Atlassian account.** Standcast matches you by email, which needs the account that connected Jira to have the **Browse users and groups** permission and your email to be visible to it. Otherwise run `standcast link jira` or click **Link my Jira account** on your account page. The **People and links** tab shows your link and where it came from. An admin can also set `members.<your-login>.jira` to your Atlassian account id, which then wins over email matching and over your own link.
4. **The issue changed status category in the window.** Only issues assigned to you that moved to in progress, or to done, since your last daily show up. A move between two statuses of the same category does not show.

## The digest did not arrive

Open the setup page and check, in order:

1. **The configuration state.** If it is not configured, or invalid with no valid version in use, Standcast does not run. If it is invalid after a valid version, Standcast keeps using the last valid version, so a change you just pushed is not applied yet. See [Configuration states](/admin/install#configuration-states).
2. **The chat is connected.** Slack is connected, or for Google Chat, the team's space is linked. Otherwise the delivery fails with `no_chat_connection` or `space_not_linked`. Only an admin can connect Slack or link a space.
3. **"Latest failed deliveries"** for the team and date. The error code tells what happened; see the delivery errors for [Slack](/admin/slack#delivery-errors) or [Google Chat](/admin/google-chat#delivery-errors). A private Slack channel needs the bot invited, or the error is `channel_not_found`.
4. **Today is a workday** in the team's `workdays`, and `digest_at` is in the team's `timezone`. A digest is not sent more than 120 minutes after `digest_at`.
5. **`chat.provider` matches the channel.** `slack` with a Slack channel, or `google-chat` with a `spaces/...` name.

## "More than one organization" or exit code 3

You belong to more than one organization with Standcast. Pass `--org` to the CLI (for example `standcast draft --org acme`) or tell your agent which organization to use. If the message says no organization has Standcast installed, see the next problem.

## My organization is missing, or `org_not_found`

Your saved session lists the organizations from when you signed in. If the app was installed in your organization after that, or you just joined it, ask Claude Code to sign in again (or run `/daily` and ask to sign in again); with the CLI, run `standcast login` again. If it still fails, check that you are a member of the organization on GitHub.

## `org_not_configured`

The organization has no valid `standcast.yml` in use: the file is missing, or it has been invalid since it was created or since it was deleted. An invalid push right after a valid version does not cause this error, because Standcast keeps using the last valid version. Ask your admin to check the setup page.

## `not_in_team`

You are not in any team of `standcast.yml`. Ask your admin to add your GitHub login, or a GitHub team you belong to, to `members`.

## My token expired, or exit code 2

The session expired (after 90 days without use) or was revoked. In Claude Code with the plugin, run `/daily` again: it signs you in inside the conversation. In the terminal, run:

```bash
standcast login
```

If the message says the stored credentials belong to another API, you are using a different API URL than the one you signed in with. Sign in again with that URL: `standcast login --api-url <url>`.

## The daily is invalid, or exit code 4

Each item must be one line of 1 to 500 characters, with no tabs or control characters, and `today` needs at least one item. Link URLs must use `http` or `https`. The message lists each issue by field, such as `today: Too small: expected array to have >=1 items`.

## `rate_limited`

You sent too many requests in a minute. Wait the number of seconds in the message and try again.

## My API key gets 401 or 403

- `401 unauthorized`: the key is missing, mistyped or revoked. API keys work only under `/v1/org`.
- `403 insufficient_scope`: the key lacks the scope named in `required_scope`. Create a key with that scope.

## My webhook endpoint was disabled

It failed 20 deliveries in a row. Fix the receiver, add the endpoint again on the setup page and use the new secret. Use **Send test event** to check it. See [Webhooks](/admin/webhooks).

## The `Standcast config` check failed

A push or pull request in the `.github-private` or `.github` repository changed `standcast.yml` and it has errors. Open the check: each error is an annotation on its line, and the summary lists all of them. Fix them and push again. The last valid version stays in effect meanwhile. If the file does not exist, there is no check.

When the title is "standcast.yml exposes personal data", the file is valid but sits in a public repository with identity overrides under `members`. Move the file to `.github-private` (or make the repository private), or remove the overrides and let people link through the verified email of their GitHub account at `standcast login` and, in Google Chat, a click or a mention in their team's space. See [Identity mapping](/admin/configuration#identity-mapping).
