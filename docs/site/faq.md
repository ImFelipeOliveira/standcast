# FAQ

## Does my manager see my draft?

No. The draft is only for you. Your manager sees only what you confirmed and sent.

## Can Standcast send a daily for me?

No. Every daily needs your explicit confirmation. The skill and the MCP server ask you before sending, and the public API has no way to send a daily.

## Can I edit my daily after sending it?

Yes, send it again the same day. The new version replaces the old one. On a team that posts each daily (the default), your daily is posted to the team channel once a day, on the first send; later versions are stored, sent to webhooks and counted in the digest, but not posted again. On a team with `chat.post_each_daily: false`, nothing is posted when you send before the digest, and the digest shows your latest version.

## I sent my daily on Saturday. Where did it go?

It counts for the next workday of your first team, so it shows up in Monday's digest.

## I am in two teams. Do I write two dailies?

No. One daily per day per organization. It appears in the digest of every team you are in.

## I work for two organizations that use Standcast.

You write one daily for each. The CLI asks for `--org` and the MCP tools for `org` when you belong to more than one.

## Which agents can I use?

Claude Code through the [skill](/members/claude-code). Claude Desktop, Cursor, Codex, VS Code and any other MCP client through the [MCP server](/members/mcp). Without an agent, use the [CLI](/members/cli).

## Does Standcast use AI on my data?

No. No LLM processes your data on the Standcast servers. Your agent runs on your machine, with your own account. See [Privacy](/privacy).

## Does Standcast measure productivity?

No. There are no rankings, scores, commit counts per person or per-person aggregates anywhere.

## Which integrations work today?

GitHub, Linear, Slack and Google Chat work today. Jira, ClickUp, Asana, GitHub Projects, Microsoft Teams and Discord are coming and are not connected yet, so Standcast reads nothing from them. See [Integrations](/integrations).

## Are there reminders for people who did not send the daily?

Yes. At `remind_at`, people who have not sent the daily get one direct message in Slack or Google Chat, at most once per day. See [How it works](/how-it-works).

## Does my manager see the blockers Standcast suggests?

No. Suggested blockers show only to you, in your draft. Your manager sees a blocker only after you add it to your daily.

## Who receives my blocker?

Each new blocker goes once by direct message to the people you picked for it or, without a pick, to the reviewers of the linked pull request, or its CODEOWNERS, or the team managers. See [Blocker routing](/how-it-works#blocker-routing).

## Can I configure Standcast without a `.github-private` or `.github` repository?

No. The configuration lives only in `standcast.yml` at the root of the `.github-private` repository or, when that one has no file, of the `.github` repository. Prefer `.github-private`, or make `.github` private: the file names the people of your teams. See [Where the file lives](/admin/configuration#where-the-file-lives).

## Can I run Standcast on my own servers?

Yes. Standcast is open source under the MIT license, and the [self-hosting section of the README](https://github.com/ImFelipeOliveira/standcast#self-hosting) covers the API, the worker and Postgres. The hosted service at `api.standcast.app` is the one we support during the beta.

## How do I contact support?

Email <SupportEmail />.
