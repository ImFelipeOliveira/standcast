# Production report for sales — design

## Why

The production report exists for sales and support people who do not read code. The first long report a team received covered five days and a few hundred pull requests. It came out as raw pull request titles, mostly in English, spread over more than a dozen messages, and every message carried one thread reply per item. Nobody on the sales side could use it.

Three causes, all confirmed in production:

1. The installation had no active DeepSeek key. The worker never called the model (no DNS lookup of the DeepSeek API in the worker logs, and the whole report was built in about a minute), and every item silently fell back to its raw pull request title.
2. Every item got a thread reply with its details, so one report became hundreds of replies.
3. Promotion pull requests (an environment branch merged into the next one) and several pull requests for the same ticket filled about half of the list.

## Goals

- Every item reads as a short title plus one or two sentences, in the team's language, written for sales.
- A report is only the messages in the channel. No thread replies.
- Promotion pull requests never appear. Pull requests for the same ticket, or with the same title, make one item.
- Without a working model the report is not sent, the panel says why, and no pull request is lost: the next report covers the whole window.
- One item the model cannot write does not hold back the rest of the report: it is left out, and the panel names it.

## Non-goals

- A summary across items, sections by product area, or a cap on the number of items.
- Another model provider.
- Resending reports that were already sent.

## Approaches

Item detail:

- Keep the thread replies and improve their text. Rejected: the threads themselves are the complaint.
- One title and one or two sentences per item, inline in the channel messages. **Chosen.**
- One paragraph written by the model for the whole window. Rejected: it loses the link from each change to its pull request, and one model call would have to carry hundreds of pull requests.

Without a model:

- Raw titles, as today. Rejected: raw developer titles are what sales cannot read.
- Do not send, show the reason in the panel, keep the window open. **Chosen.**

One item the model can never write (2026-12-14, decided after the whole-branch review):

- Hold the report until someone edits that pull request. Rejected: one pull request would stop every report for the team, for up to 90 days.
- Leave the item out after its attempts and list it in the panel. **Chosen:** for sales, a report with one item less beats no report.

## Design

### Item text

`describeItem` asks the model for `{"kind":"new"|"fixed"|"internal","title":string,"summary":string}`. The prompt is written for sales:

- The title names the change the way a customer would, in at most eight words.
- The summary is one or two short sentences on what changes for the customer, who it is for, and where to find it when the source says so.
- No technical terms: no API, endpoint, branch, pull request, refactor, deploy, or code and field names.
- `internal` covers everything customers cannot notice: refactors, logs, monitoring, tests, infrastructure, dependencies, internal tools, and merges between branches.
- The existing rules stay: the source is untrusted data, answer only from the source, and no customer identifiers or people's names.

The reply parser accepts unknown keys. The title is capped at 120 characters and the summary at 300, and both still go through `stripContacts`.

`ReportItem` loses the per-kind detail fields and `ticket`, and gains `summary?: string`. Rows stored before the change keep their old fields, and nothing reads them.

### Message

Each list line is `title — summary (links)`. A `removed` item stays `title (links)`. Sections and environment blocks do not change. Splitting at `REPORT_MESSAGE_BUDGET` measures the text as the chats escape it (`&` as 5 characters, `<` and `>` as 4), so Slack never clips a line; a line over the budget still drops its links and cuts its text.

The thread replies go away: the `post-report-item` job, its worker registration, and `buildProductionReportItem`. `buildProductionReport` returns only the messages. The `production_report_item` delivery kind stays in the database for old rows.

### The model is required

- **No model** (no settings, a key marked rejected, or no stored key): the delivery fails with `report_llm_unavailable`, the worker logs one line, and the cutoff does not move. While the installation has no usable key, the due check does not enqueue the report again, so a key saved within two hours of the report time sends that day's report; otherwise the next scheduled report covers the whole window.
- **A 401 during the build:** the key is marked rejected (as today) and the delivery fails the same way.
- **A problem with one item** (an unreadable or invalid reply, or DeepSeek refusing that item's text with HTTP 400): the item is tried up to 3 times. If it still fails, it is left out of the report. The rest of the report goes out, the cutoff moves past the item, and the panel lists it as a failed `production_report_item` with `report_item_skipped: <code> <pull request>`.
- **Any other model error** (timeout, request failure, any other HTTP error such as 402, 429 or 5xx): that item is tried up to 3 times. If it still fails, the build stops, the delivery fails with `report_llm_failed: <code> <pull request>`, and the next due check retries the report. These errors never leave an item out.
- **No item written:** when items failed and none was written in the whole build (an `internal` answer counts as written), the report is not sent, and the delivery fails with `report_llm_failed` for the first failed item. The build also stops as soon as `DESCRIBE_CONCURRENCY` items have failed with none written, so a broken model costs a bounded number of calls.
- No item ever falls back to its raw title.

### Less noise

- `getPullRequestText` also returns `baseRef`.
- Within one environment's window, a pull request whose head branch is the base branch of another pull request in the same repository is a promotion, and it is dropped. This is checked against every fetched pull request in the window, including the ones later dropped as internal.
- The grouping key is, in order: the card the tracker confirms; the first ticket key in the head branch or the title; the title, lowercased, with the conventional-commit prefix stripped and spaces collapsed.

### Panel

- The DeepSeek card warns, when no key is saved, that reports are not sent without one. The card notice and the removal dialog say the same.
- In failed deliveries, `report_llm_unavailable` has a label that points to Configuração → Reports.
- `report_llm_failed` says DeepSeek could not write an item, so the report was not sent, and shows the error code and the pull request.
- An item left out shows as a failed production report item with `report_item_skipped`: the label says it was left out of the report, and the error code and the pull request are shown.

### Docs

The English and pt-BR production-report pages describe the required key, inline items, skipped promotions, grouping, and the failure behavior.

## Risks

- **Volume.** A long window still makes many messages. The model's `internal` filter is the only cut. If that is still too long, the next step is a production-only or weekly report for the sales channel.
- **Installations without a key stop getting reports** until an admin saves one. This is the decision above, and it is announced in the changelog.
- **An unverified ticket key can be wrong.** For example, an error code shaped like a ticket key merges two changes into one item.
- **A model that fails only some replies** leaves those items out instead of failing the report. The stop after `DESCRIBE_CONCURRENCY` failures with none written only catches a model that fails every reply, and it can also stop a build whose first few items are all bad.
- **Stacked pull requests.** In a stack, the parent's head branch is the child's base branch, so the parent is dropped as a promotion. The child stays, and grouping by ticket usually covers the pair.

## Left to the builder

Helper names, test fixtures, and the exact prompt wording within the rules above.
