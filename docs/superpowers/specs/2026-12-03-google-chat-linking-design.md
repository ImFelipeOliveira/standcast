# Google Chat linking — design

Date: 2026-12-03. Project 3 of 3 in the onboarding review. Project 1 is the member's first daily (PR #258). Project 2 is the admin setup guide.

## Why

Google Chat is the setup flow that breaks most often. Today:

- **Only one way to get a link code.** When the app is added to a space, it posts a code "for an admin of your GitHub organization" that expires in 24 hours. Removing and re-adding the app is the only way to get a new one. A mention in a space that is not linked yet only answers, privately, that the space is not linked.
- **The code points at a place that does not exist.** The message says to paste it in "Settings → Google Chat". The real place is the Google Chat card on the setup page, and nothing links to it. The person who added the app is usually not a GitHub admin, so they forward a code and a vague path to someone else.
- **The space name is copied by hand.** After linking, someone types the `spaces/…` name into `standcast.yml`. The `standcast.yml` editor asks for it as free text: "E.g. spaces/AAAA".
- **A direct message to the app looks like an error.** The reply is "I link accounts from your team's space…". Yet a direct message is exactly what reminders need: without one, they fail with `no_dm_space` and are not retried.
- **Some messages and docs are out of date:**
  - the ambiguous-email message tells people to run `standcast login` again;
  - the public-identity check run says linking happens through "the Google Chat direct message";
  - `docs/site/troubleshooting.md` quotes a bot reply that no longer exists;
  - `docs/site/admin/google-chat.md` still says to remove and re-add the app.

Success: someone adds the app to their team's space and forwards one link to an admin. The admin clicks it, signs in, and links the space in one click. Picking the space in `standcast.yml` is a choice from a list. A member who DMs the app learns that reminders will arrive there and how to link.

## Goals

1. A mention of the app in a space that is not linked posts a new link code.
2. The code message carries a direct link that opens the setup page with the code already filled in.
3. Linked spaces can be picked from a list in the `standcast.yml` editor.
4. A direct message to the app gets a helpful answer: reminders will arrive there, and either the person's link status or how to link.
5. The out-of-date texts and docs are fixed, in en and pt-BR.

## Non-goals

- Replacing link codes with a different mechanism, such as OAuth on the Google side.
- The Google Workspace Marketplace listing.
- Changing how people are linked (email match, the sign-in link, the `google_chat` override).

## Approaches considered

- **A. Keep codes, and make them easy to get and to use (chosen).**
  - A mention re-issues the code.
  - The message carries a link: `/link/google-chat-space?code=…` opens a page that picks the organization and then the setup page, with the code prefilled.
  - It builds on the existing code storage and the existing link endpoint.
- **B. A one-click link without codes.** The bot would post a signed link that links the space directly once an admin confirms. Fewer steps, but it needs a new signed-token flow, a confirmation endpoint and new security review, while the code already is a short-lived secret. Rejected: A gets almost the same experience on existing parts.
- **C. Text fixes only.** Cheap, but it leaves the 24-hour dead end and the copy-paste. Rejected.

The product owner opted out of further questions. The calls below are mine, and each one is marked.

## Design

### 1. A mention re-issues the code

In `handleGoogleChatEvent` (`packages/orchestrator/src/modules/chat/google-chat-events.ts`), a `MESSAGE` in a space that is not linked to any organization (`getLinkedGoogleChatSpaceInstallation` returns null) now calls `issueLinkCode`. The new code replaces the stored one (`issueGoogleChatLinkCode` already keeps one code per space). The reply is public, like the one sent when the app is added.

- `CARD_CLICKED` in a space that is not linked keeps today's private `googleChat.notConnected` answer. The button only exists on digests, so this case is rare.
- A mention in a linked space keeps linking the person, as today.
- Rate: each mention issues a new code and invalidates the previous one. My call: a mention is deliberate, and the newest code is the one in view.

### 2. The code message links to the right place

`googleChat.linkCode` (en and pt-BR, `packages/core/src/i18n.ts`) becomes:

- en: "Standcast is in this space. To get digests here, an admin of your GitHub organization on Standcast opens this link and clicks Link space:\n{url}\nOr they paste this code in the Google Chat card of the setup page: {code}. The code is valid for 24 hours. To get a new one, mention me here."
- pt-BR: "O Standcast está neste espaço. Para receber os consolidados aqui, um admin da sua organização do GitHub no Standcast abre este link e clica em Vincular espaço:\n{url}\nOu cola este código no card do Google Chat da página de setup: {code}. O código vale por 24 horas. Para receber outro, me mencione aqui."

`{url}` is `${appUrl}/link/google-chat-space?code=${code}`. The code is already public in the space, so putting it in a URL exposes nothing new. The link is a plain address on its own line, because Google Chat shows link markup as text (see the 0.19.0 changelog).

**The new web route** is `/link/google-chat-space` in `apps/web/src/router.tsx`. Its `validateSearch` takes `{ code: string }`. Sign-in is required, through the same pattern as the other routes.

- With exactly one installation in the session, it redirects to `/orgs/<id>/settings?link_code=<code>`.
- With several, it shows a page: "Which organization should this Google Chat space join?". One button per installation (owner name) goes to that URL.
- With none, it shows the "Install Standcast" screen, the same component used when there are no installations.
- The page uses the AppShell when there is an installation, like `/link/google-chat`.

**The setup page reads `link_code`.** The settings route's `validateSearch` gains an optional `link_code`. The Google Chat card prefills its Link code input with it and scrolls to the card (`id="setup-google-chat"`, added by project 2). If project 2 has not landed, this task adds the id. The admin still clicks **Link space**. My call: no automatic linking on page load, because linking is an admin action and the button stays the confirmation.

The notice `setup.teams.spaceNotLinked` (web en and pt-BR) changes from "paste the code it posts in Settings → Google Chat" to "paste the code it posts in the Google Chat card on this page, or open the link it posts. Mention the app in the space to get a new code." The Google Chat card's `setup.googleChat.instructions` gains: "If the code expired, mention the app in the space to get a new one."

### 3. Pick a linked space in the editor

In the `standcast.yml` editor (`apps/web/src/pages/configuracao/ConfigEditor.tsx`), a team with `chat.provider: google-chat` gets a select of the linked spaces when the organization has at least one. Each option reads `displayName (spaces/…)`.

- The last option, "Other space name…", reveals today's text input. With no linked spaces, the text input is shown as today.
- The editor gets the linked spaces from the setup status (`status.googleChat.spaces`) it can already reach, or from the same query.
- Switching the provider to `google-chat` presets the channel to the first linked space instead of `spaces/`.
- The hint `editor.spaceHint` becomes "Pick a space linked on the setup page, or type its name (spaces/…)."

### 4. A direct message helps

For a DM (`isDirectMessage(space)`) on `MESSAGE` or `ADDED_TO_SPACE`, the answer depends on the person:

- **Linked in at least one organization** (any `google-chat` identity with `externalId === user.name`): `googleChat.dmLinked`, "Reminders and blocker messages from Standcast will reach you here. You're linked as {logins}." `{logins}` lists the person's linked logins, prefixed with `@` and joined by ", ".
- **Not linked:** `googleChat.dmNotLinked`, "Reminders and blocker messages from Standcast will reach you here once your account is linked. To link it, click Link my account under your team's digest, or mention me in your team's space."
- **Language** (my call): the configured language of the first team of the first organization where the person is linked, otherwise `en`. A DM belongs to no organization.
- A new db helper, `findGoogleChatIdentities(db, chatUserId)`, returns the `{ installationId, login }` rows. Put it next to `findMemberByIdentity`.
- `googleChat.useSpace` is no longer used in this path. Delete the key if nothing else uses it.

### 5. Out-of-date texts and docs (en and pt-BR)

- `googleChat.ambiguous`: "…keep the email only on your own GitHub account and sign in to Standcast again (ask Claude Code to sign in again, or run `standcast login`)."
- `checkRun.publicIdentity.message`: "…use the default linking: the verified GitHub email when people sign in, and Link my account in Google Chat."
- `googleChat.notFound`: "No Standcast account in this organization uses the email {email}. If your GitHub account uses another email, sign in with the link below." `linkIdentity` passes `email`. When the message is shown without a sign-in link (no email in the event), it keeps today's text under a separate key.
- `docs/site/admin/google-chat.md` and the pt-BR version:
  - a mention re-issues the code, so the "remove and re-add" advice goes;
  - the link in the code message and the organization picker;
  - the editor's space picker;
  - the new DM answers;
  - `/daily` alongside `standcast login` where sign-in is mentioned (lines 92 and 117 today).
- `docs/site/troubleshooting.md` and the pt-BR version: replace the quoted reply that no longer exists with the current `googleChat.notConnected` text.
- Changelog bullets under Unreleased / Não lançado.

## Constraints

- No comments in code. All copy in en and pt-BR.
- Bot messages stay plain text, with URLs on their own line.
- No new dependencies. No new API endpoints: linking still goes through `POST /v1/app/orgs/:id/google-chat/spaces`.
- `PUBLIC_URL`/`appUrl` is already required for the sign-in link. When it is empty, the code message leaves out the link line and keeps the code (my call: degrade to today's behavior).

## Left to the builder

- Exact layout of the organization picker, using the existing UI kit and the `NoInstallations` component.
- Exact copy within the meaning above.
