# Admin setup guide — design

Date: 2026-12-03. Project 2 of 3 in the onboarding review. Project 1 (a member's first daily without help) is PR #258. Project 3 is Google Chat linking.

## Why

The admin who installs Standcast is not guided after the install. On the orange team, the product owner had to walk the admin through every step by hand. Today:

- The setup page header shows a badge, "2 of 3 steps done". It does not say which step is next or how to do it.
- The page has no ordered checklist. The steps live in four cards (GitHub App, Slack, Google Chat, Linear), then the `standcast.yml` card, and the person has to work out the order.
- `docs/site/admin/install.md` describes a checklist with status icons, per-step badges and a side column. The screen has none of that. The doc also says "four steps" but lists five, and names a step order the UI does not follow.
- The `standcast.yml` template has two example teams, one Slack and one Google Chat, with placeholder channels (`#daily`, `spaces/AAAAAAAAAAA`) and a hard-coded São Paulo timezone. The instruction to delete one team is a small hint. Committed as is, it produces `space_not_linked` notices and failed deliveries.
- Right after installing, `/setup` can show "This installation is still being processed". The webhook has not arrived yet, and the only way out is a Refresh button.

Success: an admin who has never used Standcast installs the GitHub App and reaches a working digest by following the setup page alone, without opening the docs or asking anyone.

## Goals

1. An ordered **Get started** checklist on the setup page. It shows every step with its state, marks the next step, and puts that step's action on the step itself.
2. A `standcast.yml` template that works when committed unchanged, apart from the Slack channel name:
   - one team;
   - the chat provider the organization actually connected;
   - the linked Google Chat space filled in;
   - the browser's timezone.
3. Docs that describe the screen as it is.
4. No dead end on the "still being processed" page.

## Non-goals

- Welcome emails or Slack welcome messages (call made, see below).
- Any change to how Google Chat links spaces or people (project 3).
- Writing the daily without a terminal.
- Marketplace listings.

## Approaches considered

- **A. A checklist card on the General tab, computed from the setup status the page already loads (chosen).** No new API and no new data. The existing cards stay as the detailed view. The checklist is the guide on top of them.
- **B. A separate onboarding wizard route, step by step.** Clearer for a first run, but it duplicates every card's actions, and an admin coming back later lands in two places. Rejected: twice the UI for the same state.
- **C. Push guidance (email or Slack DM) after install.** It reaches people who never open the setup page. But the GitHub App's Setup URL already sends the installer straight to the setup page. An email needs the admin's address and an email channel that is not set up for onboarding. Rejected for now. Revisit if admins drop off between install and setup.

The product owner opted out of further questions for projects 2 and 3. Every call below is mine, and each one is marked.

## Design

### Steps

A pure function `setupSteps(status: SetupStatus): SetupStep[]` in `apps/web/src/pages/configuracao/setup-steps.ts` computes the steps:

```ts
type SetupStepId = 'github' | 'chat' | 'config' | 'linear' | 'team';
type SetupStepState = 'done' | 'todo' | 'error';
type SetupStep = { id: SetupStepId; state: SetupStepState; counted: boolean };
```

Steps run in this order. Each step lists its state, then its action:

1. **`github`: Install the GitHub App.**
   - State: always `done`.
2. **`chat`: Connect Slack or Google Chat.**
   - Before any team is configured: `done` when Slack is connected or at least one Google Chat space is linked.
   - Once teams exist: `done` when every team's chat is ready.
     - A Slack team needs Slack connected.
     - A Google Chat team needs its `chat.channel` among the linked spaces.
   - Action: for an admin, a **Connect Slack** button, plus a line saying that for Google Chat you add the app to the team's space and paste the code it posts in the Google Chat card (with an anchor link to that card). Non-admins see "An admin of your organization does this."
3. **`config`: Create `standcast.yml`.**
   - State: `done` when configured, `error` when invalid, `todo` otherwise.
   - Action: when unconfigured, the same action the config card shows today (create the `.github-private` repository, create the file from the template, or choose repositories on GitHub). When invalid, a link to the config card's error table.
   - The step text says in plain words where the file lives, in the organization's private `.github-private` repository, and why it is private.
4. **`linear`: Connect Linear.**
   - Listed only when a team uses `tracker.provider: linear`.
   - State: `done`, `todo`, or `error` when the connection stopped working.
   - Action: **Connect Linear** or **Reconnect Linear**, admin only.
5. **`team`: Bring your team.**
   - `counted: false`: it is not part of the progress and is always shown as information.
   - Text: share the member guide, `docs.standcast.app/members/getting-started` (pt-BR: `/pt-BR/members/getting-started`), with a copy button.
   - For admins, a link to the **People and links** tab to see who is linked.

The header badge keeps its place. `setupProgress` is computed from the counted steps (`github`, `chat`, `config`, `linear` when used), so the badge and the checklist always agree. Today's `chatConnected` rule becomes the `chat` step's rule.

**`SetupTeam` gains `chat: ChatProvider`.** The orchestrator already has it from the config. The `chat` step needs it, and so does the template in "Template that works". This is an internal type: the web app imports it from `@standcast/orchestrator`. It is not in the public OpenAPI.

### Get started card

The card is `GetStarted` in `apps/web/src/pages/configuracao/GetStarted.tsx`. It renders above the Connections section on the General tab:

- An ordered list, one row per step. Each row shows the step number, the title, a state badge (Done / Next / To do / Needs attention), a one-line description and, for the next step only, its action. Other steps that are not done show their description and no buttons, so there is one obvious thing to do.
- The **next step** is the first counted step that is not `done`. When every counted step is done, the card title becomes "Setup complete" and only the `team` step stays expanded.
- When setup is complete the card has a **Hide** button. It hides the card for that browser and installation, using `localStorage` key `standcast.getStarted.hidden.<installationId>` (wrapped in try/catch). When hidden, the header badge is the only trace. My call: hiding is a per-viewer convenience, and the badge still shows the state.
- Accessibility: an ordered list (`<ol>`) with `aria-current="step"` on the next step. Each badge has text, not only a color.
- All copy is in en and pt-BR (`apps/web/src/i18n/en.ts`, `pt-BR.ts`).

The existing cards (Connections, `standcast.yml`, Failed deliveries) stay as they are. The checklist links into them with anchors (`#setup-chat`, `#setup-google-chat`, `#setup-config`, `#setup-linear`). Each card gets an `id` for this.

### Template that works

`standcastYmlTemplate` (web, in `ConfigFile.tsx`) changes to:

```ts
standcastYmlTemplate(input: {
  login: string;
  teamName: string;
  lang: Lang;
  timezone: string;
  chat: { provider: 'slack'; channel: string } | { provider: 'google-chat'; channel: string };
}): string
```

- **One team**, named after the template team name ("Team").
- **Timezone:** the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`. If that is not a valid IANA name, it falls back to `UTC`.
- **Chat, my call:**
  - if Slack is not connected and Google Chat has a linked space, `google-chat` with the first linked space's name (`spaces/…`);
  - otherwise `slack` with channel `#daily`. The page already warns before the digest when that channel does not exist.
- **Times:** `remind_at: "09:00"`, `digest_at: "10:00"`. `managers` and `members` are `[login]`.
- The hint under the template now says: "Change the channel to your team's channel, and add your team's GitHub logins to `members`."
- The server copy of the template, `apps/api/src/web/config-template.ts`, is dead code: only its own test uses it. It is deleted with its test.

### Setup pending page

`SetupPending` reloads itself every 3 seconds, at most 20 times, by navigating to the same `/setup?installation_id=N&resynced=1` URL. It shows "Checking again…" while waiting. After the last try, it keeps the current text and the Refresh button. My call: navigation reuses the route's existing logic, and nothing new is added.

### Docs

- `docs/site/admin/install.md` and the pt-BR version are rewritten around the checklist:
  - the five steps with the same names and order as the card;
  - no side column and no per-step icons the screen does not have;
  - "five steps" in the heading;
  - Linear described as listed only when a team uses it.
- `docs/site/admin/web-app.md` and the pt-BR version list the Settings tabs as they are: General, People and links, standcast.yml, API and webhooks, Reports.
- Changelog bullets under Unreleased (en) and Não lançado (pt-BR).

## Constraints

- No comments in code (CONTRIBUTING.md).
- en and pt-BR for all copy and docs.
- No new dependencies.
- The checklist reads only `SetupStatus`. No new endpoints.

## Left to the builder

- Exact copy wording within the meaning above.
- The visual details of the step rows, within the existing UI kit: Card, Badge, Button.
