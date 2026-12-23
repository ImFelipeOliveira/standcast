# Short daily production report — design

## Why

Support reads this report between tickets. The first one written by DeepSeek covered six days and came out as more than a hundred items over almost twenty messages. Nobody on a support team reads that.

Two causes:

1. A report covers the time since the last one that was sent. Two days failed for lack of a DeepSeek key, so the next report carried every day since.
2. Each change takes a title, one or two sentences and its links, and several changes about the same subject are listed apart.

Decided on 2026-12-22: the report covers only the previous day, includes every change of that day, and says it in a simplified way, with production and staging apart.

## Goals

- A report covers the day before it, and never more because an earlier report failed.
- Every change of that day appears.
- The text is short lines a support person reads at a glance. Changes about the same subject share a line.
- Production and staging are separate blocks.

## Non-goals

- A cap on the number of lines, or a count such as "+ 10 other changes". The first proposal had both, and it was turned down: the report must include everything.
- Catching up a day whose report failed.
- Resending reports, a page with the details, or another model provider.

## Approaches

- **One line per change, with only its title.** No extra model call, but a busy day is still 30 to 40 lines, several about the same subject. Kept as the fallback.
- **Merge related changes into short lines with one more DeepSeek call per environment, and check in code that no change was lost.** Chosen: it is the shortest text that still includes everything.
- **The six most important lines per environment and a count of the rest.** Rejected, see Non-goals.

## Design

### Window

A report for day D covers whole days in the team's time zone, up to the end of the day before D:

- **Daily:** from the start of the previous workday. On a Monday, with the default workdays, that is Friday to Sunday, so weekend changes are not lost.
- **Weekly:** the seven days before D.

`cutoffAt` stays as a lower bound, so turning the report on never reports what came before, and switching from daily to weekly repeats nothing. It never moves backwards: a report turned on today has an empty window today. A failed day is not carried over.

The window still needs its settle time, since a push recorded just before midnight may commit after it. A report is not enqueued in the first `WINDOW_SETTLE_MS` of the day, which only matters for a report set to 00:00.

The title names the days covered: one date, or the first and the last.

A revert recorded after the window and before the report is written still counts: the change it undoes is left out, because support would tell customers it is available. That revert is listed under **Removed** only by the next report, and only when the change was already reported. A revert that was itself reverted undoes nothing.

### Merging

After the items of one environment are written, one more call sends DeepSeek the numbered titles and summaries. A single item is sent too, so that a limit in its summary, such as "still turned off", reaches the text. It answers `{"lines":[{"items":[1,4],"text":"Printing: warning on screen when it fails, reprint of a single item"}]}`, with the changes customers notice most first.

The code does not trust the answer to be complete:

- A line is used only when its text has 1 to 200 characters after links and contacts are removed, it covers at most 4 changes, and no earlier line has the same text. Otherwise the titles of its changes take its place. The limit of 4 stops one vague line from standing in for the whole day.
- A change that no line covers appears at the end with its own title.
- If the call fails for good, for any model error, every change appears with its own title and the failure is logged. The report is sent, because a lost day does not come back.

The prompt asks for at most 12 words per line and for what support needs to answer a customer: the names of features and partners as they are written, and the limits that decide whether a customer has the change. Without a Fixed heading, a fix titled by its symptom would read as a new problem, so both prompts ask for what works now.

Each covered `ReportItem` stores its text in a new optional `line`. Items keep their own title and links, because a later revert is matched by link and named by title. The items are already a JSON column, so there is no migration.

### Message

```
Production and staging · Payments · 2026-12-21

Live in production
• Printing: warning on screen when it fails, reprint of a single item
• Receipts: each store can print its own tax ID
• Checkout: no longer freezes on a slow connection

Removed
• Export to CSV

In staging
• Stock: see and move products between stores
```

Production comes first. Within an environment there is one list, without the New and Fixed sections, because a line can hold both. Lines have no summary and no links. **Removed** stays, in production only. With one environment there is no block heading, as today. A report over the message budget still continues in another message, so nothing is cut.

### Failures

Every failed report is logged with the team and the reason. Until now only the missing key was, so a report that failed for another reason left no trace in the logs.

A failed day no longer comes back in the next report, so the three attempts are spread out: at the report time, 5 minutes and 90 minutes after it. Before, the queue used them up in about ten minutes, less than a common outage. The tick now makes the later attempts, and the queue makes none by itself. Like the digest, it also looks at the day before, so an attempt that falls after midnight is not lost. A report that waits for a DeepSeek key still goes out as soon as the key is saved.

When a report goes out and there are days between the last report and its first day, it logs them (`production report days left out`). That covers what leaves no failed delivery, such as a worker that was down or a change of settings.

### Docs

The English and pt-BR production report pages and both changelogs.

## Risks

- **A revert of a change whose report was written but never posted** is still listed under **Removed**. The change was live and is gone, so the line is true. Hiding it would take knowing which message carried the item, and getting that wrong would hide a removal support needs to know.
- **A report posted only in part by the previous version** and tried again after the deploy can miss text, because messages are now split in another way. It can only happen on the day of the deploy.
- **A failed day is not reported anywhere.** Accepted with the previous-day rule. The delivery and the log show the reason.
- **A change of frequency, weekday, time or workdays** can leave out the days between the last report and the first one after the change. They are logged.
- **DeepSeek can list a change in a line and not mention it in the text.** The limit of 4 changes per line keeps that small. Code cannot check it.
- **A very long list**, such as a weekly report with well over a hundred changes, can pass the 60 second limit of a model call and come out as titles.
