# Install

Set up Standcast for your organization in five steps, the same ones as the **Get started** checklist on the setup page. You need to be an owner of the GitHub organization (or of the personal account) to install the app.

## 1. Install the GitHub App

On the [Standcast GitHub App page](https://github.com/apps/standcast/installations/new), click **Install** and pick your organization or personal account.

Choose **All repositories**, or **Only select repositories** and include the `.github-private` repository (recommended) and the `.github` repository. Standcast reads its configuration from `.github-private` when it has `standcast.yml`, and from `.github` otherwise. If neither exists yet, you can create `.github-private` in step 3 and add it to the app afterwards.

Keep the file in a **private** repository: `.github-private`, or a `.github` you made private. In most organizations `.github` is public, and `standcast.yml` names the people of your teams. See [Where the file lives](/admin/configuration#where-the-file-lives).

The app asks for these permissions:

| Permission | Access | Why |
| --- | --- | --- |
| Metadata | read | Required by GitHub for every app |
| Contents | read | Read `standcast.yml` |
| Pull requests | read | Build the draft from pull requests and reviews |
| Checks | write | Create the `Standcast config` check run on `standcast.yml` |
| Commit statuses | read | Read the check results of pull requests, for suggested blockers |
| Members | read | Resolve GitHub teams (`@org/team`) and check membership and roles |
| Email addresses (account) | read | Match people to their Slack or Google Chat user by email |

## Open the setup page

After the install, GitHub sends you to `https://app.standcast.app/setup?installation_id=<id>`. Sign in with GitHub when asked. An install that still opens `https://api.standcast.app/setup` is redirected there, and the `installation_id` is kept. If the page says "This installation is still being processed", leave it open: it checks again by itself every 3 seconds, up to 20 times, and goes to the setup page as soon as the installation is ready. After that, **Refresh the page** checks again.

Any member of the organization who signs in can open the setup page. Only admins can connect or reconnect Slack, Linear and Jira and link Google Chat spaces, and only admins see the **API keys** and **Webhooks** sections. An admin is a GitHub organization admin, or the account owner for a personal account.

At the top is the **Get started** card, a list of up to six steps in this order:

1. **Install the GitHub App**
2. **Connect Slack or Google Chat**
3. **Create standcast.yml**
4. **Connect Linear**, listed only when a team uses `tracker.provider: linear`
5. **Connect Jira**, listed only when a team uses `tracker.provider: jira`
6. **Bring your team**

A badge in the header counts the steps, for example **2 of 3 steps done**. It counts every step except **Bring your team**. The screen numbers the steps in order, so without Linear and Jira **Bring your team** is step 4; the Linear and Jira steps only appear when a team uses them. Each step has a badge: **Done**, **To do**, **Needs attention**, or **Next**. The first step that is not done is the next one: it is marked **Next** and carries its action, such as **Connect Slack**, **Create standcast.yml from the template**, **Connect Linear** or **Connect Jira**. When every counted step is done, the title becomes **Setup complete** and a **Hide** button appears. Hiding the card is remembered in that browser only.

Below the card, the page has one section per piece:

- **GitHub App**: installed on your organization, with a warning when Standcast lost access to the configuration repository;
- **Slack**: **Connect Slack**, or **Reconnect Slack** once connected, for admins;
- **Linear**: **Connect Linear**, or **Reconnect Linear** once connected, for admins. It shows **Optional** when no team uses Linear;
- **Jira**: **Connect Jira**, or **Reconnect Jira** and **Disconnect Jira** once connected, for admins. It shows **Optional** when no team uses Jira, and "Jira is not available on this server." when the server has no Jira app;
- **Google Chat**: the linked spaces and, for admins, a **Link code** field with **Link space**. It shows **Optional** until a space is linked, and **Unavailable** when the server has no Google Chat app;
- **standcast.yml file**: the state of the file and the repository it comes from. When it does not exist, a button to create it from a template, and the template itself. When it exists, **Edit on GitHub**, even while the file is invalid. A valid file adds one card per team, with its channel and times, and an invalid one adds a table of its errors. When the file is in a public repository and has identity overrides under `members`, a warning asks you to move it to `.github-private` or remove the overrides.

The page also lists the latest failed deliveries and, for admins, the API keys and webhooks, then the support address.

## 2. Connect Slack or Google Chat

Each team posts to Slack or Google Chat, set per team in `standcast.yml`. Connect the ones your teams use. The step is done when every team in the file has its chat ready: Slack connected for a team on Slack, and a linked space for a team on Google Chat. Before the file exists, either one is enough. Using Google Chat instead of Slack? The step points you to the Google Chat card.

**Slack.** An admin clicks **Connect Slack** and approves the app in the Slack workspace. The Slack card then shows the **Connected** badge and "Connected to" the workspace name, and a **Reconnect Slack** button to connect again. Other members see the connection read-only. While Slack is not connected yet, they see "Only an admin can connect or reconnect Slack." See [Slack](/admin/slack) for the permissions and for private channels.

**Google Chat.** Add the Standcast app to the Google Chat space; it posts a link and a code. An admin opens the link, or pastes the code in the Google Chat card of the [web app](/admin/web-app), and clicks **Link space**. Then each person clicks **Link my account** under the team digest, or mentions the app in the space, to link their Google Chat user. See [Google Chat](/admin/google-chat).

## 3. Create `standcast.yml`

In the **standcast.yml file** step, click **Create standcast.yml from the template**. GitHub opens its editor on the default branch of your `.github-private` repository, or of `.github` when only that one exists, with the file already filled in. The template has one team, in the chat you connected: Google Chat with the first linked space when Slack is not connected, otherwise Slack with `#daily`. The time zone is the one of your browser, and your login is the manager and member:

```text
teams:
  - name: Team
    language: en
    timezone: America/Sao_Paulo
    remind_at: "09:00"
    digest_at: "10:00"
    managers: [your-login]
    members: [your-login]
    chat:
      provider: slack
      channel: "#daily"
```

Change the team name, time zone, times, people and channel, add a team for each other chat if you need one, then commit. For Google Chat, the channel is the space name from the Google Chat card. The file must be at the **root** of the repository, on the default branch. If neither `.github-private` nor `.github` exists, the page shows **Create the .github-private repository** instead, which opens GitHub's new repository form with your organization as the owner, the name filled in and the visibility set to private. If the GitHub App only has access to selected repositories, the page also says so and shows **Choose repositories on GitHub**: after you create the repository, add it to the app there, or Standcast will not find it.

The template lists your login. For a larger team, prefer a GitHub team (`members: ["@org/team-slug"]`), so the file lists no logins, and leave out the top-level `members` map: people are linked by the verified email of their GitHub account when they sign in (through `/daily` in Claude Code or with `standcast login`), and in Google Chat by a click or a mention in the team's space. `members.<login>` overrides are only for exceptions, and they are rejected in a public repository. See [Identity mapping](/admin/configuration#identity-mapping).

Full reference: [standcast.yml](/admin/configuration).

Standcast reloads the file on every push to the default branch of `.github-private` or `.github`, and when the repositories of the installation change. Reload the setup page to see the new state. When the file is valid, the step shows **Done** and the next step comes up. Once the file exists, the step shows **Edit on GitHub**, which opens `standcast.yml` on GitHub, even while the file is invalid.

## 4. Connect Linear (optional)

This step is listed in **Get started** only when a team uses `tracker.provider: linear`. Skip it if your teams do not use Linear. An admin clicks **Connect Linear** in the Linear step of the setup page and approves the app in the Linear workspace. The step then shows `Connected to the <workspace> workspace.` and a **Reconnect Linear** button.

- The connection is read-only (scope `read`) and the app acts as itself, not as the admin. There is one Linear workspace per installation. Tokens are encrypted and refreshed automatically.
- Only an admin can connect or reconnect Linear. While Linear is not connected, or stopped working, other members see "Only an admin can connect or reconnect Linear."
- If Linear access is revoked, the step shows the **Needs attention** badge, "Linear stopped working", `The connection to the <workspace> workspace stopped working. Reconnect Linear.` and **Reconnect Linear**. Until then, Linear features pause silently: drafts have no cards, card blockers go to the managers, and card suggestions are kept as they are.
- Reconnecting a different workspace clears the Linear links of the installation. People are linked again when they sign in and whenever `standcast.yml` changes.
- The page warns "This team uses Linear, but Linear is not connected to this installation yet." when a team has `tracker.provider: linear` and Linear is not connected.

Then set the tracker per team in `standcast.yml`. See [`tracker`](/admin/configuration#tracker) and [Identity mapping](/admin/configuration#identity-mapping). What Standcast reads is in [Privacy](/privacy#linear).

## Connect Jira (optional)

This step is listed in **Get started** only when a team uses `tracker.provider: jira`. It needs a server with a Jira app registered (see [docs/jira-app.md](https://github.com/ImFelipeOliveira/standcast/blob/main/docs/jira-app.md)). Without one, the card says "Jira is not available on this server." and nothing else changes. Skip the step if your teams do not use Jira.

1. An admin clicks **Connect Jira** in the Jira card of the **Connections** section of Settings and approves the app on the Atlassian consent screen. The permissions are read-only: Jira issues, Jira users and the signed-in account's own id.
2. When the consent covers more than one Jira site, Standcast asks which one to use: "Choose the Jira site Standcast should use." Pick a site, for example `acme` (`acme.atlassian.net`). One site per installation.
3. The card then shows `Connected to <site> (<host>).`, with **Reconnect Jira** and **Disconnect Jira**. Disconnecting asks first ("Disconnect Jira?"): Standcast stops reading Jira and deletes the Jira accounts it linked to people, so teams that use Jira lose their issues in the daily until Jira is connected again.

- Connect with an account that can browse the teams' projects and has the **Browse users and groups** permission, such as an admin or a service account. Standcast needs that permission to match people to their Atlassian account by email.
- That account is linked automatically when its Atlassian email is the GitHub email of the person who uses it. Otherwise, an admin sets `members.<login>.jira` for that person. It should not use **Link my Jira account** or `standcast link jira`. If it does and Jira then shows as disconnected, reconnect.
- Use a different Atlassian account for each Standcast organization. One Atlassian account connected to two organizations may make each disconnect the other.
- Only an admin can connect, reconnect or disconnect Jira. Other members see "Only an admin can connect, reconnect or disconnect Jira."
- If Atlassian stops accepting the connection, the card shows **Needs attention**, "Jira stopped working", `The connection to <site> stopped working. Reconnect Jira.` and the date Standcast will delete the Jira links if Jira stays disconnected: 14 days after the connection broke. Until then, Jira features pause silently: drafts have no Jira issues and issue blockers go to the managers.
- The page warns "This team uses Jira, but Jira is not connected to this installation yet." when a team has `tracker.provider: jira` and Jira is not connected, and "This team uses Jira, but Jira is not available on this server." when the server has no Jira app.

Each person's Atlassian account comes from `members.<login>.jira` in `standcast.yml` when it is set, otherwise from the account they linked themselves, otherwise from a match by email. See [Identity mapping](/admin/configuration#identity-mapping) and [Jira](/members/getting-started#jira). What Standcast reads is in [Privacy](/privacy#jira).

## 5. Bring your team

This step is not counted in the badge. It links to the [member guide](/members/getting-started) and has a **Copy link** button, so you can send the guide to everyone. For admins, **Open People and links** also appears and shows who is linked. See [Next steps](#next-steps) for what each member does.

## Configuration states

The **standcast.yml file** step shows one of three states.

### Configured

The **Configured** badge. Standcast is running: people can send dailies and the digests go out.

### Not configured

The **To do** badge and "Not configured yet." Standcast found the file in neither `.github-private` nor `.github`. Deleting the file, or deleting the repository that has it, switches Standcast off for the organization: the previous configuration is dropped, so a later invalid file does not bring it back. If the other repository also has a `standcast.yml`, Standcast reads that one instead. The page shows the reason:

| Reason | Meaning | Fix |
| --- | --- | --- |
| `no_repo` | Neither the `.github-private` nor the `.github` repository exists. | Create `.github-private`, add `standcast.yml`, and make sure the app can access it. |
| `no_file` | `standcast.yml` is not at the root of `.github-private` nor of `.github`, on the default branch. | Create the file there. A file in a subfolder or on another branch is not read. |
| `no_access` | Standcast cannot access the configuration repository, and there was no configuration yet. | In the app installation settings on GitHub, add `.github-private` and `.github` to the selected repositories, or choose all repositories. |

`no_access` is a warning when a configuration is already in use. GitHub can deny access for a moment, for example under a rate limit, or because the repository was removed from the selected repositories. When `.github-private` denies access, Standcast does not fall back to `.github`, so it never switches to another file by accident. Standcast then keeps the current configuration and state, and the setup page shows "Standcast has no access to the configuration repository. Standcast keeps using the current configuration." next to any state. The warning goes away on the next successful read of `standcast.yml`, valid or invalid. Give the app access to the repository again to clear it.

### Invalid

The **Needs attention** badge and "standcast.yml is invalid. Fix the errors below and commit." The page lists the errors in a table with a **Path** and an **Error** column, for example the path `teams.0.digest_at` with the error `must be HH:MM (24h)`. Use **Edit on GitHub** to open the file and fix it. See the [common errors](/admin/configuration#common-validation-errors).

If the file was valid right before the invalid push, the page also says "Standcast keeps using the last valid version until you fix it." Digests still go out and drafts and submissions still work, with the last valid version. Fix the file and commit to apply your changes. If there is no valid version in use (the file was never valid, or it was deleted before the invalid push), Standcast does not run for the organization: no digests are posted, and drafts and submissions fail with `org_not_configured`.

When a push to any branch of the `.github-private` or `.github` repository touches `standcast.yml`, and on pull requests in those repositories that change it, Standcast creates the check run `Standcast config` in that repository, with success or failure. On failure there is one annotation per error, on its line, and the summary lists every error. A valid file in a public repository also fails when the top-level `members` map has identity overrides: the check is titled "standcast.yml exposes personal data", with one annotation on the `members` key. The same file in a private repository passes, and the configuration in use is never changed by this check. If the file does not exist, there is no check. Any push to the default branch reloads the configuration, force pushes included.

## Next steps

- Ask each member to follow [Write your first daily](/members/getting-started). People are matched to their Slack user when they sign in, so they should sign in after Slack is connected.
- On Google Chat, ask each member to click **Link my account** under the team digest or mention the app in the space. Signing in first is optional.
- If you use Linear, ask each member to sign in after Linear is connected, so their Linear user is linked.
- If you use Jira, people are matched by email after Jira is connected. Anyone Standcast cannot match runs `standcast link jira` or clicks **Link my Jira account** on their account page. The **People and links** tab shows who is linked.
- Create [API keys](/admin/api-keys) or [webhooks](/admin/webhooks) if other systems need the data.
