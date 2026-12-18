# Write your first daily

Send your first daily in a few minutes. Before you start, your admin must have [installed Standcast](/admin/install) and listed you in a team in `standcast.yml`. You need Claude Code and [Node.js](https://nodejs.org) 18 or later.

## 1. Install the plugin

In Claude Code, add the marketplace and install the plugin:

```text
/plugin marketplace add ImFelipeOliveira/standcast
/plugin install standcast@standcast
```

You do not install the CLI and you do not restart. The plugin starts the Standcast MCP server by itself: it uses an installed `standcast` if it is the plugin's version or newer, and otherwise downloads the CLI through `npx`. The first time, the download can take a moment.

## 2. Run `/daily`

Type `/daily`. The first time:

1. If you are not signed in yet, or your account had no organization with Standcast when you last signed in, Claude shows a GitHub link and a code, and your browser opens. Enter the code and authorize Standcast. Claude waits until you authorize. If there is still no organization after that, ask an admin to install Standcast.
2. Claude lists what is still missing from your account, one line each with what to do: Slack, Google Chat, Linear and Jira. This never blocks the daily; you can fix it later.
3. You write and confirm the daily as usual. See [Claude Code skill](/members/claude-code).

Standcast builds a draft of yesterday from your GitHub activity since your last daily, plus your own Linear cards or Jira issues if your organization connected Linear or Jira. You fix yesterday, then write today, any blockers and, if you need something from someone, a support request. You see the final daily and confirm it. Nothing is sent before that.

The links `/daily` can list:

- **Slack:** Standcast looks for you by your GitHub email. If your Slack email is different, ask an admin to link you under Settings → People.
- **Linear:** the same, by your GitHub email.
- **Jira:** Standcast matches you to your Atlassian account by email. Atlassian usually hides emails, so if it cannot find you, run `standcast link jira` (add `--org <login>` for another organization). It prints a URL and opens your browser, where you sign in to the web app and to Atlassian. You can also click **Link my Jira account** on your account page in the web app. Standcast reads only your account id and does not keep the Atlassian tokens. Your admin can also set `members.<your-login>.jira` in `standcast.yml`. If you are the person who connected Jira for the organization, you are already linked: do not link again, because if Jira then shows as disconnected, an admin has to reconnect it.
- **Google Chat:** click **Link my account** under your team's digest, or mention the Standcast app in the team's space. To get reminders, also send the app a direct message once: Google Chat lets the app message you only after that. See [Google Chat](/admin/google-chat#how-people-are-linked).

## Without Node.js or in other MCP clients

The plugin's MCP server needs `node` to start. Without Node.js it cannot start, even with the CLI installed, and `/daily` falls back to the CLI: install the CLI and sign in with `standcast login`. If the `npx` download is blocked (for example by a proxy), the same happens.

In Cursor, Codex, Claude Desktop, VS Code or another MCP client, install the CLI, sign in and add `standcast mcp` to your client. See [MCP server](/members/mcp). In the terminal only, use `standcast draft` and `standcast submit`. See [CLI](/members/cli).

### Install the CLI

The `standcast` CLI is a single binary. It also runs the MCP server.

Download the binary for your system from the [latest release](https://github.com/ImFelipeOliveira/standcast/releases/latest):

| System | File |
| --- | --- |
| macOS, Apple silicon | `standcast-bun-darwin-arm64` |
| macOS, Intel | `standcast-bun-darwin-x64` |
| Linux, x64 | `standcast-bun-linux-x64` |
| Linux, ARM64 | `standcast-bun-linux-arm64` |
| Windows, x64 | `standcast-bun-windows-x64.exe` |

On macOS or Linux, the install script downloads the right binary, checks it against the release's `SHA256SUMS` file and installs it to `~/.local/bin/standcast`. To install by hand, download the binary and `SHA256SUMS`, check the binary's hash and put it on your `PATH` as `standcast`; the manual tab shows it for a Mac with Apple silicon and installs nothing if the hash does not match. On Linux, use `sha256sum -c` instead of `shasum -a 256 -c`. The `export` line puts `~/.local/bin` on your `PATH` for the current terminal only; put it in `~/.zshrc`, `~/.bashrc` or `~/.profile` to keep it.

Without Node.js, use the install script or download the binary. If you do have Node.js 18 or later and want the CLI, you can install it from npm instead, on macOS, Linux or Windows: the [`standcast`](https://www.npmjs.com/package/standcast) package installs the same binary, only the one for your system.

::: code-group

```bash [Install script]
curl -fsSL https://standcast.app/install.sh | sh
```

```bash [npm]
npm install -g standcast
```

```bash [Manual, Mac with Apple silicon]
mkdir -p ~/.local/bin
export PATH="$HOME/.local/bin:$PATH"
cd "$(mktemp -d)"
curl -fsSLO https://github.com/ImFelipeOliveira/standcast/releases/latest/download/standcast-bun-darwin-arm64
curl -fsSLO https://github.com/ImFelipeOliveira/standcast/releases/latest/download/SHA256SUMS
grep ' standcast-bun-darwin-arm64$' SHA256SUMS | shasum -a 256 -c \
  && install -m 755 standcast-bun-darwin-arm64 ~/.local/bin/standcast \
  && standcast --version
```

:::

### Sign in

```bash
standcast login
```

The CLI shows a code and opens GitHub in your browser. Enter the code and authorize Standcast. The CLI then prints "Signed in as" and your login. The credentials are saved in the same place where `/daily` saves them when it signs you in.

Signing in also links your Slack and Linear users by your GitHub email, so that the digest can mention you, and starts the match to your Atlassian account when your organization connected Jira. The Jira match works only when your email is visible to the account that connected Jira; if it is not, link your own account as described above. If your admin connects Slack after you signed in, Standcast tries to link the people who already signed in, by the GitHub email it has stored. If it cannot link you, for example because your Slack email is not your GitHub email, make them match and sign in again, or ask your admin to add `members.<login>.slack` to `standcast.yml`. Google Chat is linked from the team's space, as described above.

Check who you are, which organizations you can write dailies for and your links:

```bash
standcast whoami
```

```json
{"login":"alice","orgs":[{"installationId":12345678,"login":"acme"}]}
```

The output also has `links`, your links per organization.

## After you send it

- Your daily is stored for today's standup date. If you send again the same day, the new version replaces the old one.
- On teams that post each daily (the default), your first send is posted to the team channel right away; a resend replaces the stored daily but is not posted again. Your blockers and support requests appear in the team's digest at `digest_at`. Teams with `chat.post_each_daily: false` post nothing when you send before the digest and show your latest version in the digest instead.
- If the digest already went out, the result says `late: true`, and the post says it was sent after the digest.
- Webhooks registered by your admin receive a `daily.submitted` event, with your support requests in it, and a `blocker.opened` event for each new blocker.

Something went wrong? See [Troubleshooting](/troubleshooting).
