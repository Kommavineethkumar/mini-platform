# Builder: sample records in a made app

An app that keeps records can be filled with made-up ones, to see how it looks when it is in use. They are marked, they are never
among the person's own, and one press takes them away.

| Part | Where |
| --- | --- |
| Keeping them, making them up, showing which they are | `apps/builder/src/core/app/sampleRecords.ts` |
| `mini.table` listing them beside the person's own | `core/app/records.ts` (`RecordsIo.samples`) |
| The button | `core/app/recordsPanel.ts`, the Records window |
| Builder's own preview, `With sample data` | `SAMPLES_ASKED`, handed to the stage by `ui/App.tsx` |
| "Fill it with sample data" in the chat | `core/sampleAsk.ts` |

## What the person sees

- **Records**, in an app with nothing in it yet, says `See it filled first` and `Fill it with samples`. The same button is there later,
  beside the person's own records.
- A line at the top of the app says how many there are, that they are made up and that only this person sees them. `Clear samples` is
  on it. Each row that shows one has a `Sample` tag beside its name.
- Clearing asks one thing, and only when the person changed some of them: keep those as records of their own, or clear them too.
  Then it can be undone for 15 seconds.

## Kept apart

All of them are one value under a key of their own (`samples/v1`), on this device, also while the records are shared with a
workspace. So what reads the records does not meet them: the Agent, scheduled jobs, other apps, a spreadsheet taken out, a teammate.
In the page they carry `demo: true`, like the examples an app shows on its first launch, and `real(list)` leaves them out.

A record of the person's own can't end up pointing at one that goes: when a record of theirs links to a sample, that sample is kept
as theirs. A sample that is changed or removed in the app stays a sample.

Filling counts as having started. Once the samples are cleared the app is empty, and its own examples do not come back.

## Made up without an AI step

They grow from the examples the app itself gives, so they are about what the app is about. A list is made longer only where a new
name is plain to make: a person, a company, or things that repeat (the same class every week, a purchase in one of a few
categories). Each new record is made after one of the examples, so what belongs together stays together: coffee stays cheap, and an
end is after its start. Dates stay on their side of today. No made-up record takes a name, or a value no two records may have, that
the person already uses. A table with no examples gets `Sample plant 1`, which is dull and plainly not real. Mail addresses end in
`example.com` and phone numbers start with 555 01.

About 14 records in a table, or 6 where other tables link to it. Clearing is one key that goes, so it takes no longer for more.

## What this does not do

- Files and pictures in a record stay empty.
- An app that keeps things without tables (a timer, a drawing) has no samples; Builder's preview shows it as its test run left it.
- The tag goes beside the first words on a row that are the record's name. A chart, a total or a calendar mark that counts samples
  has no tag of its own; the line at the top is what says so.
