# Register the Jira app

Standcast is hosted by one operator, who registers one Atlassian OAuth 2.0 (3LO) app. Each organization that uses Jira then connects its own Jira Cloud site to it from the setup page. Replace `<PUBLIC_URL>` below with the public address of your API. It must be the same value as the `PUBLIC_URL` environment variable. For the hosted service it is `https://api.standcast.app`.

Jira is optional. A server without this app works as before, and the setup page says "Jira is not available on this server." for teams that use Jira.

## Values you need

| Field | Value |
| --- | --- |
| Name | Any name your users will recognize, for example `Standcast` |
| Callback URL | `<PUBLIC_URL>/oauth/jira/callback`, for example `https://api.standcast.app/oauth/jira/callback` |
| Jira API scopes | `read:jira-work` and `read:jira-user` |
| User identity API scope | `read:me` |
| Distribution | Sharing turned on, so that other organizations can install the app |

Standcast also sends `offline_access` in the authorization request, to receive a refresh token. It is not set in the console.

## Register by hand

1. Open the [Atlassian developer console](https://developer.atlassian.com/console/myapps/) and create an **OAuth 2.0 integration**.
2. Under **Permissions**, add the **Jira API** and configure it with the scopes `read:jira-work` and `read:jira-user`. Then add the **User identity API** and configure it with `read:me`.
3. Under **Authorization**, choose **OAuth 2.0 (3LO)** and set the callback URL to `<PUBLIC_URL>/oauth/jira/callback`.
4. Under **Distribution**, edit the app and turn **Sharing** on. Fill in the vendor name and the privacy policy URL that Atlassian asks for, and answer that the app stores personal data. Standcast stores Atlassian account ids and reports them to Atlassian every cycle, as Atlassian requires.
5. Under **Settings**, copy the client id and the secret.

Standcast requests only read scopes: it reads issues and users and never writes to Jira.

## Credentials

Set the two values as environment variables on both the api and the worker:

| Variable | Value |
| --- | --- |
| `JIRA_CLIENT_ID` | The client id of the OAuth 2.0 integration |
| `JIRA_CLIENT_SECRET` | The secret of the OAuth 2.0 integration |

Both are optional, but set them together: the services fail to start with only one of them. For local development, put them in `.env` (see `.env.example`). On Railway, see [deploy.md](deploy.md).

## What happens when an admin connects

1. An admin of the installation clicks **Connect Jira** in the Jira card of the setup page.
2. Atlassian asks them to approve the app, listing the Jira permissions above and the site or sites the app can reach. While the app has not been reviewed by Atlassian, Atlassian may also warn that it is an unreviewed app. The admin can continue after reading the warning.
3. Atlassian sends them back to `/oauth/jira/callback`. When the consent covers several sites, Standcast asks which one to use. It then stores the site id, name and host and the tokens, encrypted with AES-256-GCM, and refreshes the tokens automatically.
4. If access is revoked, the card shows **Reconnect Jira** and the date Standcast will delete the Jira links, and Jira features pause silently until an admin reconnects. Standcast deletes the installation's Jira links 14 days after the connection broke.

One Jira site per installation. Atlassian account ids do not depend on the site, so connecting a different site keeps the Jira links of the installation.

The account that connects needs the **Browse users and groups** permission to match people by email, so use an admin or a service account. Use a different Atlassian account for each Standcast organization: Atlassian keeps one grant per app per account, so connecting the same account to two organizations may make each disconnect the other.

## People who link their own account

When Atlassian hides a person's email, they link their own account with `standcast link jira` or **Link my Jira account** on their account page. Both open `<PUBLIC_URL>/connect/jira/me?org=<login>` while signed in to the web app. The Atlassian consent screen lists the same Jira permissions as the admin connection, because Atlassian keeps one grant per app per account and a narrower consent would override a wider one. Standcast reads only the account id and discards the tokens at once.

The account that connected Jira is linked automatically when its Atlassian email is the GitHub email of the person who uses it; otherwise an admin sets `members.<login>.jira` for that person. It should not link itself. If it does and Jira then shows as disconnected, reconnect.

## Reports to Atlassian

Atlassian requires apps that store personal data to report it. Every cycle (7 days by default, following the `Cycle-Period` header Atlassian sends), the worker reports every stored Atlassian account id in batches of 90 to `https://api.atlassian.com/app/report-accounts/`.

## What Standcast reads

The issue key, summary, status name and category, the time the category changed, priority, the account ids of the assignee and the reporter, the blocking links, and the author and date of a person's own comments, never their text. Descriptions and labels are read only for the production report. Every request has a 10-second timeout, explicit fields and at most 50 results. It never writes to Jira. See the [Privacy](site/privacy.md) page.
