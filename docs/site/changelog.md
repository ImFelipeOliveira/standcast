---
outline: [2, 3]
---

# Changelog

What changed in Standcast. Versions match the [GitHub releases](https://github.com/ImFelipeOliveira/standcast/releases). The API section follows the [versioning policy](/api/overview#versioning).

## Product

### Unreleased

- Jira Cloud integration. An admin connects one Jira site from Settings, read-only, through Atlassian sign-in, and picks the site when the consent covers several. Teams set `tracker: { provider: jira, team: <PROJECT KEY> }`. Your own Jira issues that started or finished reach the draft, the suggestions (an issue in progress for `card_stale_days`), the blockers (issue links, routed to the assignees of the blocking issues) and the production report. Standcast never writes to Jira. Jira is optional on a server: without `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET`, the card says it is not available and nothing else changes. See [Integrations](/integrations) and [Connect Jira](/admin/install#connect-jira-optional).
- Each person's Atlassian account comes from `members.<login>.jira` in `standcast.yml` when it is set, otherwise from the account they linked themselves with `standcast link jira` or **Link my Jira account**, otherwise from a match by email (the account that connected Jira needs **Browse users and groups**). The People tab shows the source of each link. The `/daily` skill tells a person who is not found in Jira to run `standcast link jira`.
- Standcast reports the stored Atlassian account ids to Atlassian every cycle (7 days by default) and deletes an installation's Jira links 14 days after its connection broke. See [Privacy](/privacy#jira).
- The production report sends the summary, description and labels of a linked Jira issue to DeepSeek, as it already does for Linear cards. The privacy page now says so for Linear too.
- The landing page, the documentation and the link preview image list Jira as available.

### 0.25.1 — 2026-12-17

- In clients that say they support forms but never show them, such as the Claude desktop app, sending a daily no longer always fails with `not_confirmed`. When the confirmation form comes back unconfirmed faster than a person could answer, nothing is sent, and your agent confirms the daily with you in the chat for the rest of the session.

### 0.25.0 — 2026-12-16

- Production report: each item is now one line written for sales (a short title and, when DeepSeek writes one, an em dash and one or two sentences; removed items show only the title), with no thread replies. A DeepSeek key is now required: without one, or with a rejected key, the report is not sent and **Settings → Reports** says why. An item whose DeepSeek reply is unreadable or refused after 3 attempts is left out and listed under failed deliveries in **Settings → General**, as long as other items could be written; other DeepSeek errors, such as timeouts, stop the report, which is tried again. A promotion pull request (for example `dev` into `main`) is left out when its head branch is the base of another pull request in the same window and repository and it does not come from a fork, and pull requests for the same card, ticket or title become one item. See [Production report](/admin/production-report).
- The draft no longer lists as yesterday's review a pull request you reviewed earlier and someone updated since your last daily. A review counts only when you submitted it in that time, at the time you submitted it.
- Yesterday is built from more of your local work: the first 5 and last 7 prompts of each session instead of the first 5, the commands that changed something (push, merge, pull request commands, write API calls) with whether they succeeded, the last reply, and your commits per branch, including branches without a pull request and commits not pushed yet. The skill says something was pushed, merged or deployed only when the draft shows it, and leaves out the prompts you write while preparing a daily.
- The CLI and the MCP server refuse to send a daily whose text or link titles look like a token or password, an email address, a Brazilian phone number, a CPF or a CNPJ, and name the item to rewrite.
- The draft shows your pull requests that reached the staging or production branch of your team's production report since your last daily (`pr_deployed`), and your Linear cards that changed state in another way than starting or finishing, such as from in progress to in review (`card_moved`).

### 0.24.1 — 2026-12-14

- The confirmation form of your daily now asks in the language you use with your agent, instead of following your system's language (`LC_ALL` or `LANG`).

### 0.24.0 — 2026-12-11

- When your agent supports forms (MCP elicitation), as Claude Code does, you pick who should resolve each blocker or support request from a list in the confirmation form, instead of answering with numbers or logins in the chat.
- The installer's wget fallback now downloads only over HTTPS when wget supports `--https-only`. On wget builds without that option, such as BusyBox wget, the download is unchanged.

### 0.23.0 — 2026-12-11

- The daily reminder now shows each sentence on its own line, in Slack and Google Chat.
- In your daily you can pick who should resolve each blocker or support request. Standcast mentions them next to the item in the chat post, the digest and its summary, and sends the blocker by direct message to the picked people instead of choosing recipients automatically; when none of them has a linked chat account, the team managers get it (support requests get no direct message). Ask your agent for the list of people, or run `standcast people`. See [Blocker routing](/how-it-works#blocker-routing).

### 0.22.1 — 2026-12-11

### 0.22.0 — 2026-12-10

- Members start in two steps: install the plugin, then run `/daily`. With Node.js installed, the Claude Code plugin starts the MCP server with an installed `standcast` of at least the plugin's version, or with `npx`, so there is no CLI to install and no restart. Without Node.js, `/daily` falls back to the CLI.
- With the plugin's MCP server running, `/daily` signs you in inside the conversation (GitHub link and code); with the CLI fallback, run `standcast login` first. `/daily` also lists the links you are missing (Slack, Google Chat, Linear), one line each, without blocking the daily. If Standcast cannot check your links, the daily goes on without that list. `standcast whoami` shows your links for each organization it could check.
- Connecting Slack, or a valid `standcast.yml` while Slack is connected, now queues a background job that tries to link the existing members by their stored GitHub email, so people who signed in before usually no longer need to sign in again.
- The reminder points to the first-time guide, and the People tab now says that Google Chat is linked by clicking **Link my account** under the digest or by mentioning the app in the team's space.
- Google Chat: mentioning the Standcast app in a space not linked to an organization posts a new link code, so there is no need to remove and add the app again. The message now has a link as well as the code.
- Google Chat: the link in that message opens the setup page, asking which organization the space should join when you belong to several. For an admin of that organization, the page shows the link form with the code filled in and warns you to link only a space of your own. Anyone else sees no form, only a note that only an admin can link or unlink a Google Chat space.
- standcast.yml editor: the chat space of a team is a select of your linked spaces, with **Other space name…** to type another name.
- Google Chat: a direct message to the app now says whether your account is linked, and with which logins. The answer for an email Standcast does not know now shows that email, and the ambiguous-email answer says to ask Claude Code to sign in again, or run `standcast login`.
- Setup page: a **Get started** checklist with five steps (install the GitHub App, connect Slack or Google Chat, create `standcast.yml`, connect Linear when a team uses it, bring your team). It marks the next step and shows its action, shows **Setup complete** when every step except **Bring your team** is done, and can be hidden in that browser. See [Install](/admin/install).
- The `standcast.yml` template now has one team, in the chat you connected (Google Chat with your first linked space when Slack is not connected, otherwise Slack with `#daily`), with the time zone of your browser.
- The "still being processed" page after an install checks again by itself every 3 seconds, up to 20 times, and goes to the setup page when the installation is ready.
- A blocker link on `www.github.com` or `www.linear.app` now matches the same link on `github.com` or `linear.app` when Standcast decides whether that blocker was already routed. A blocker already saved from a `www.` link starts its age over on the next daily, and it can receive the stale alert again.

### 0.21.0 — 2026-12-03

- Team reports can be daily or weekly and can cover staging, production or both. See [Production report](/admin/production-report).

### 0.20.0 — 2026-12-01

- Production report for sales and support. Each team can turn on, in **Settings → Reports**, a weekly report of the pull requests that reached its production branch (default `main`), posted to a Slack channel or Google Chat space. The main message lists **New**, **Fixed** and, when something already reported was reverted, **Removed**; each item gets a thread reply with details. With a DeepSeek key set by an admin, items are rewritten for people who do not read code, without customer data or people's names; without one, the report uses the pull request titles. See [Production report](/admin/production-report).

### 0.19.0 — 2026-11-17

- Web app: the Google Chat link page opens inside the panel, with the sidebar, like the other pages. Without an organization yet, it shows the logo and the theme switch.
- Google Chat: the sign-in link in the private answer to **Link my account** is now a plain address on its own line. Before, Google Chat showed the link markup as text and opened an address with extra characters, so the page said the link had expired.

### 0.18.0 — 2026-11-17

- Google Chat: when no member of the space's organization has your Google email, **Link my account** and a mention now answer with a private sign-in link. It opens a confirmation page in the web app, after GitHub sign-in when needed, and confirming links your Google Chat user without the emails having to match. Signing in first is no longer needed.
- Google Chat links, by email or by sign-in link, now apply only to the organization of the space where you click or mention the app. A direct message to the app no longer links: it tells you to use your team's space. When a link replaces another Google Chat account of yours, that account gets a direct message.

### 0.17.0 — 2026-11-16

- Each daily posted to the chat follows one layout: what was done yesterday, with the dates it covers (on Monday, Friday to Sunday), the focus for today with its date, blockers and support requests. An empty section says so, such as "No blockers.", and each link goes on its own line under its item, after 🔗. In Google Chat a blank line separates the sections, and in Slack consecutive text goes in one section so a long digest stays within Slack's block limit.
- With `chat.post_each_daily: false`, the digest carries each person's daily in that same layout, so blockers and support requests appear in each person's section instead of at the top.
- Away periods. A person marks vacation or leave with `standcast away --until YYYY-MM-DD` or the MCP tools, and managers and admins mark it in the web app. On those days there is no reminder, the person is not listed as missing in the digest, and Today shows them as away. Nothing about who is away appears in the digest. See [Away periods](/how-it-works#away-periods) and [`standcast away`](/members/cli#standcast-away).

### 0.16.0 — 2026-11-16

- Delivery records of posted dailies (`daily` and `late_daily`) are removed after 90 days, like the other delivery records about one person. See [Privacy](/privacy#retention).
- Each daily is posted to the team channel or space as soon as it is sent, once per person per day, and the digest at `digest_at` becomes a summary: blockers, support requests and who did not send. Set `chat.post_each_daily: false` in `standcast.yml` to keep the full digest at `digest_at` with late dailies in its thread. See [Configuration](/admin/configuration#chat). `chat.late_daily` from 0.15.0 no longer has an effect; it is still accepted, so files that set it stay valid.

### 0.15.0 — 2026-11-16

- On Google Chat, a daily sent after the digest is posted as a new message in the space instead of a reply in the digest thread. `chat.late_daily` in `standcast.yml` picks it per team: `channel` (the default on Google Chat) or `thread` (the default on Slack). See [Configuration](/admin/configuration#chat).
- The landing at standcast.app shows `npm install -g standcast` under the install script, and its MCP example runs `npx -y standcast mcp`, so an MCP client works without installing the CLI first.

### 0.14.1 — 2026-11-15

### 0.14.0 — 2026-11-15

- The CLI is on npm as `standcast`. An MCP client with Node.js can run `npx -y standcast mcp` without installing the CLI first, and Standcast is listed in the MCP Registry as `io.github.ImFelipeOliveira/standcast`. Every release publishes both.

### 0.13.1 — 2026-11-15

- Google Chat messages come in one language only. The link code, the notice that a space was linked and the app's answers use the `language` of the teams on that space or of your teams in `standcast.yml`, and English when Standcast cannot tell or the teams have different languages. Before, they came in English with Portuguese below.

### 0.13.0 — 2026-11-15

- `/daily` opens with what you planned in your previous daily and whether each item moved, then lists what is waiting on you and recommends up to 5 focus items to build "today". It is shown only to you, computed when you open the draft and not stored. If GitHub or Linear does not answer, you still get the draft and the agent says which source was unavailable. See [Claude Code skill](/members/claude-code).

### 0.12.0 — 2026-11-15

### 0.11.0 — 2026-11-14

- Google Chat links you when your Google email is any verified email of your GitHub account, not only the primary one. Emails other than the primary one count for 30 days after you run `standcast login` or sign in to the web app, so sign in again, then message the app. See [Google Chat](/admin/google-chat).

### 0.10.0 — 2026-11-13

- Reopening a blocker that is already open no longer undoes a resolve someone else makes at the same moment.
- When a stale blocker alert is posted but Standcast fails to record it, the retry that same day records it, so the blocker is not alerted again the next day. Each blocker is still alerted once in each team.
- A resolved blocker can be reopened on **Today** or **Blockers** only while it is still in the latest daily of the person who wrote it. Once they send a daily without it, it stays resolved and **Reopen** no longer shows for it; if it still blocks them, they list it again in their next daily. Before, it could be reopened at any time. See [Web app](/admin/web-app).
- On phones, closing **Search** opened with ⌘K or Ctrl K while the side menu is closed puts focus back on what you were on before, or on the menu button, instead of losing it inside the hidden menu.
- When the browser refuses **Copy as Markdown** in **History**, the page says the copy failed and points to **Export Markdown**, which downloads the same text, instead of doing nothing.
- **History** keeps daily text that starts with `1.`, `2)`, `#`, `-`, `+` or `~` as written in copy as Markdown and the Markdown export, instead of turning it into a list, a heading or a code block.
- **Today** shows **First steps** until a team gets its first digest: install, standcast.yml, chat connection, first daily and first digest, each with its state in words and what to do next.
- **Search** (⌘K or Ctrl K, or the Search button in the sidebar) jumps to any screen or team and searches the dailies of your teams by text, pull request or card.
- Screen readers announce the account menu button with the name and role shown on it, the support email link in Settings is underlined, and wide tables in Settings can be scrolled with the keyboard. The sign-in, Today, Blockers, History and Settings pages of the web app are now checked with axe in light and dark themes and on phones on every change.
- The web app has an **Account** page, opened from the menu under your name: your GitHub photo and login with your role in each organization, language (Português, English or follow the browser) and theme (light, dark or follow the system) for this browser, and **Sign out of every panel session**, which ends the web app in every browser while the CLI and plugin stay connected. The language switch left the menu, which now has Account, Documentation and Sign out.
- **Settings** has a **standcast.yml** tab for admins: a form per team (times, managers and members, chat, tracker and signals, including the stale blocker alert days) builds the file, shows notes on what each chat and tracker needs, and checks it live with the same rules Standcast uses. The editor saves nothing: copy the YAML or open the file on GitHub and commit it.
- **Settings** in the web app has tabs: General, People and links, and API and webhooks. **People and links** (admins) shows, for each person in standcast.yml, whether Standcast can find them in the team's chat and tracker, where the link comes from, and whether they have an active CLI session (used by the CLI and the plugin), with what to do when a link is missing. A failed webhook delivery can be sent again with **Redeliver**.
- The web app has a **History** page for each team: past digests by day with the full digest, search over confirmed dailies (text, pull request or card), and the week's shipped pull requests and cards with copy as Markdown and Markdown/CSV export. It never shows who did not send on past days.
- **Today** and **History** open the digest in the team's chat, with a button named after it (Open in Slack or Open in Google Chat) once the digest is sent.
- The web app has a **Blockers** page: every open blocker of the teams you follow, oldest first, with its age, the teams it belongs to and who it was routed to, plus the ones resolved in the last 14 days. Filter by team, and resolve or reopen where you can.
- The documentation meets WCAG 2.2 AA in the light and dark themes: links in the text are underlined, focus shows a 2px ring, and text and code reach 4.5:1 contrast. The sidebar is grouped into Getting started, Members, Admin, API and Reference, install and setup examples show each option in its own tab, and every page has its own link preview image, a link to edit it on GitHub and the date it was last updated. The members page *Getting started* is now *Write your first daily*, at the same address.
- The landing at standcast.app has a new look in English and Portuguese: new colors that meet WCAG 2.2 AA in light and dark themes, a skip link, and a home page with a day with Standcast, what it does, three ways to write, integrations, privacy, configuration, pricing and FAQ. The wave in the background is now a calm pixel grid. It has a **Pause animation** button, stops when it is off screen or the tab is hidden, and shows a still frame when your system asks for reduced motion.
- The web app has its own sign-in page. Opening the app without a session shows it instead of jumping straight to GitHub, and **Continue with GitHub** brings you back to the page you asked for.
- When signing in fails (you cancel on GitHub, the link expires, GitHub does not confirm the account or the browser drops the session cookie), you return to the sign-in page with a message saying what happened and a **Try again** button, instead of an error page on the API.
- Web app addresses are in English: `/orgs/<id>/today`, `/history` and `/settings`. Old links to `/hoje`, `/historico` and `/configuracao` still work and keep their query string.
- The web app shows the Standcast icon in the browser tab.
- Stale blocker alert: with `signals.blocker_alert_days` set on a team, a blocker still open that many days after it was first reported gets one message in the team's channel or space after the digest, mentioning the team's managers, with the blocker, its link, its age, who reported it and who it was routed to. Each blocker is alerted once in each team. Without the key, nothing changes. See [Stale blocker alert](/how-it-works#stale-blocker-alert).
- The web app has a new look: higher contrast colors that meet WCAG 2.2 AA in light and dark themes, cards without borders, status shown as a colored dot with text, a page header that stays at the top and shrinks a little as you scroll, and on phones the side menu opens from a menu button.
- Google Chat: while someone in a team's digest is not linked to Google Chat and shows as `@login`, the digest ends with a **Link my account** button. A click links the person who clicked, by the same email match as a direct message to the app, and the answer is visible only to them. Mentioning the app in a space links the person the same way. The worker needs `PUBLIC_URL` for the button. See [Google Chat](/admin/google-chat#how-people-are-linked).
- New images from the Standcast brand kit: app icons, the Google Chat avatar and card banner, a light and dark README banner, social and link preview images, and five marketplace screenshots.

### 0.9.4 — 2026-11-12

- The `/daily` skill and the MCP server summarize yesterday in at most 5 lines, grouped by project or theme, instead of one line per pull request.
- On a workday, when the digest window closes before the digest is sent, the first daily submitted that day after the window queues the digest, with every daily sent so far. It is not queued again once the digest has used all its attempts, and a queued digest can still fail like any other. Before, that daily was stored but never posted.
- **Create the .github-private repository** in the web app opens GitHub's form with the organization as the owner, instead of your personal account. When the GitHub App only has access to selected repositories, the page also reminds you to add the new repository to the app.

### 0.9.3 — 2026-11-11

- The English messages of the Google Chat app and the web app point to Settings → Google Chat, the name of the page in English, instead of Configuration.
- The Google Chat app answers in spaces and direct messages when it is set up as a Google Workspace add-on, the mode Google now uses for new Chat apps.
- A personal account that installed the GitHub App no longer shows up in the organization list of the web app and the CLI for people who only collaborate on one of its repositories. Only the owner of the personal account sees it. They never had access to its data.

### 0.9.2 — 2026-11-08

### 0.9.1 — 2026-11-08

- The install guide sends you to `https://app.standcast.app/setup` after you install the GitHub App. `https://api.standcast.app/setup` only redirects there.
- The install command is `curl -fsSL https://standcast.app/install.sh | sh`. The same path on the API redirects there.
- The install script shows a progress bar while it downloads the CLI.

### 0.9.0 — 2026-11-08

- `managers` in `standcast.yml` accepts GitHub teams written `"@org/team-slug"`, alone or mixed with logins, so a public configuration repository does not need to list who manages each team. Manager access follows the team on GitHub within 5 minutes. A manager team that is missing, of another organization or too large gives manager access to nobody and shows a notice on the Settings page. When GitHub fails, the team gives manager access to nobody for a minute and the Settings page shows a notice. A blocker routed to the managers goes to up to five managers who can get it in chat, and when a manager team cannot be read and no listed manager can get it, it is sent again a few minutes later. Operators of their own GitHub App can subscribe it to the `Membership`, `Team` and `Organization` events so the API process that receives them applies changes sooner. A value in `members` that starts with `@` must now be a GitHub team written `"@org/team-slug"`, as in `managers`; anything else, such as `@alice`, is rejected instead of matching nobody. See [Configuration](/admin/configuration#managers).

### 0.8.2 — 2026-11-07

- The landing and the README no longer name beta testers.

### 0.8.1 — 2026-11-07

- Standcast reads `standcast.yml` from the private `.github-private` repository when it exists and has the file, and from `.github` otherwise, so organizations whose `.github` is public can keep the file private. Nothing changes when only `.github` has the file. The setup page links the file in the repository in use and offers to create `.github-private`. See [Where the file lives](/admin/configuration#where-the-file-lives).
- The `Standcast config` check fails when `standcast.yml` is in a public repository and has identity overrides under `members` (`linear`, `slack`, `google_chat`, `jira`), because they publish work emails and the login to email mapping. The setup page shows the same warning. The configuration in use does not change. Move the file to `.github-private`, make the repository private, or remove the overrides and use the default linking by the GitHub verified email and the Google Chat direct message. See [Identity mapping](/admin/configuration#identity-mapping).
- The landing and the README named Pigz and Usebill as the first beta testers.

### 0.8.0 — 2026-11-07

- The landing page and the docs list what is connected today (GitHub, Linear, Slack, Google Chat) and what is still to come (Jira, ClickUp, Asana, GitHub Projects, Microsoft Teams, Discord). See [Integrations](/integrations).
- The hosted service is at [standcast.app](https://standcast.app), with the app at [app.standcast.app](https://app.standcast.app), the docs at [docs.standcast.app](https://docs.standcast.app) and the API at [api.standcast.app](https://api.standcast.app). Support is support@standcast.app. The old API hostname `https://api-standcast.usefachada.dev` still serves the API, with no redirect, so an existing integration keeps its base URL.
- Setup lives in the web app. The API `/setup` redirects there.

### 0.7.0 — 2026-11-06

- The home page draws an animated field behind the hero.

### 0.6.0 — 2026-11-06

- The landing banner shows Google Chat, the agents and the public beta.

### 0.5.0 — 2026-11-06

- Google Chat: a team with `chat.provider: google-chat` gets the digest in a Google Chat space, late dailies in its thread, and reminders, routed blockers and suggested blockers by direct message, through the Standcast app for Google Chat. Add the app to a space, and an admin pastes the link code it posts in the web app (Settings → Google Chat) or on the setup page. People link themselves by sending the app a direct message once, or with `members.<login>.google_chat: users/<digits>` in `standcast.yml`. One organization can use Slack for one team and Google Chat for another. The app works in Google Workspace domains where it is available; a Google Workspace Marketplace listing is coming. See [Google Chat](/admin/google-chat).
- The `standcast.yml` template on the setup page has one team on Slack and one on Google Chat. Delete the one you do not use.
- In the web app, failed deliveries that any chat can cause no longer name Slack.
- A team with `chat.provider: google-chat` needs a space name (`spaces/...`) in `chat.channel`. Before, any text passed the `standcast.yml` check and the digest failed later with `space_not_linked`. When the value is the space link, the error tells you the name to use.
- When the Google Chat app finds no account for your email, or more than one, it also answers with your Google Chat id (`users/<digits>`), ready for an admin to put under `members.<login>.google_chat` in `standcast.yml`.

### 0.4.1 — 2026-11-02

- Documentation only: the 0.4.0 changelog entries. No product changes.

### 0.4.0 — 2026-11-02

- The daily draft can use your local AI sessions: `standcast draft --sessions`, the MCP `standcast_get_draft` tool (`includeSessions`, on by default) and the `/daily` skill read your Claude Code sessions on your machine and group them with your pull requests, cards and commits into `work`, so yesterday becomes one line per piece of work. Standcast never sends session data to its API; your AI client receives it and may send it to its model provider. Turn it off with `STANDCAST_SESSIONS=off`. See [Privacy](/privacy#your-ai-sessions-on-your-machine).
- The setup page warns when a team's Slack channel is missing or the bot is not in it; digest links no longer unfold into previews and show a short label (repo#123, FEL-12); a pull request opened and merged in the same window appears once in the draft.
- The web app is live at [app-standcast.usefachada.dev](https://app-standcast.usefachada.dev), starting with the setup screen. The server-rendered setup page still works.
- Today in the web app: one team on the current day, with open blockers and how long they have been open, support requests, today's dailies, what shipped yesterday and who sent today. Managers, admins and the author can resolve and reopen a blocker, and managers and admins can remind someone who has not sent yet. It shows no per-person metric and no history of who did not send. See [Web app](/admin/web-app).
- Support requests: an optional section of the daily for what you need from someone else without being blocked, such as a review, a decision or a pairing session. The `/daily` skill, the MCP server and the CLI ask for it after the blockers, and the digest shows it right after the blockers, with who asked. It is not routed by direct message.
- The digest and the late daily label their sections with emoji so they read faster in Slack: 📅 title, 🗓️ Yesterday, 🎯 Today, 🚧 Blockers, 🤝 Support requests and ⏳ for who did not send. The confirmation shown before sending a daily uses the same labels.

### 0.3.1 — 2026-11-01

- The documentation site publishes `robots.txt` and a `sitemap.xml`, and the landing page serves its own fonts.

### 0.3.0 — 2026-11-01

- Standwise is now **Standcast**: new name, CLI binary `standcast`, config file `standcast.yml`, `STANDCAST_*` environment variables, `Standcast-*` webhook headers, `sc_`/`sck_` token prefixes and new URLs (`api-standcast.usefachada.dev`, `docs-standcast.usefachada.dev`). Existing sessions and API keys stop working: sign in again and create new keys.
- Landing page at [standcast.usefachada.dev](https://standcast.usefachada.dev), in English and Portuguese, with a form to join the public beta. After sending it you land on the install guide.
- Documentation for AI agents: `llms.txt`, `llms-full.txt` and a Markdown copy of every page, in English and Portuguese. The api serves its own `llms.txt` with links to the OpenAPI document and the API guides.
- The privacy page explains what the beta form stores and for how long.
- CODEOWNERS files are parsed in linear time.

### 0.2.1 — 2026-10-31

- Release tooling only: versions match the GitHub releases everywhere. No product changes.

### 0.2.0 — 2026-10-31

First public beta.

- Hardening:
  - The setup page shows a notice when a GitHub team in `standwise.yml` cannot be found or is too large (only the first 5,000 members are used).
  - **Sign out** on the setup page ends the web session.
  - Pull request links are matched without regard to letter case, so a blocker is not routed twice for the same pull request.
  - Reviews, timeline events and check runs are read page by page from GitHub, so large pull requests are no longer cut short.
  - The health check is bounded and does not pile up queries when the database is slow.
  - The installer works with BusyBox shells.
  - A stale Slack identity is removed automatically when Slack answers `user_not_found` or `user_disabled`. The person signs in again to relink.

- Documentation site in English and Portuguese, with the product overview, guides for admins and members, the `standwise.yml` reference and the API guides.
- Claude Code plugin with the `/daily` skill and the bundled MCP server.
- `standwise mcp`: local MCP server with draft and confirmed submit tools, plus read tools for managers and admins.
- `standwise` CLI: `login`, `logout`, `whoami`, `draft`, `submit` and `suggestion`.
- Team digest in Slack at `digest_at`, with late dailies in the thread.
- Setup page: configuration state, Slack connection, failed deliveries, API keys and webhooks.
- Reminders by direct message at `remind_at`, once per person per day. `remind_at` must be before `digest_at`.
- Blocker routing by direct message: reviewers, then CODEOWNERS, then managers.
- Suggested blockers for pull requests without review and failing CI, visible only to the person, with `signals.direct_message` to also get them by direct message.
- `Standwise config` check run on changes to `standwise.yml`.
- Retention: webhook delivery logs after 30 days, resolved suggestions after 90 days, expired sessions removed.
- English is the default language when none is set.
- Linear integration: an admin connects one Linear workspace per installation on the setup page (OAuth app acting as itself, read-only scope `read`, encrypted tokens refreshed automatically). **Deploy requirement:** the api and the worker now need `LINEAR_CLIENT_ID` and `LINEAR_CLIENT_SECRET`, and fail to start without them.
- `tracker: { provider: linear, team: <KEY> }` per team and `members.<login>.linear` (email); people are also linked by their GitHub email. `tracker.provider: jira` is accepted with a setup notice.
- Your own Linear cards (`card_started`, `card_done`) in the draft, and card blockers routed to the assignees of the blocking cards, then the card's assignee, its creator or the managers.
- Suggested blocker `card_stale` for cards in progress for `signals.card_stale_days` (default 5), visible only to the person.

## API

<!--@include: ../api/CHANGELOG.md{3,}-->
