# Builder: what the Agent does with an app's records

An app with tables (`builder-app-records.md`) could already be read and changed by Mini's Agent, a record at a time. This page is
about what a person asks after that: a question about all of them, a change to many, and taking one back. The code is
`apps/builder/src/core/app/asked.ts` and `records.ts`; the question before a change is written by the host (`card.rs`, `item_names.rs`).

## Questions

The list action of a table answers them itself. An Agent that pages through 4,000 deals to add them up is slow and gets it wrong.

| Asked | Input |
| --- | --- |
| "How much is won per month?" | the filter `stage`, `totalOf: "value"`, `groupBy: "closed"`, `per: "month"` |
| "Which stage has the most?" | `groupBy: "stage"` |
| "Which leads have no owner?" | `missing: "owner"` |
| "What did we add this week?" | `createdFrom`, `createdTo`; `changedFrom`, `changedTo` for the last change |
| "Who added the most?" | `groupBy: "addedBy"`, for shared records |

- `groups` has the value, how many records, and the sum, average, smallest and largest of `totalOf`. `numbers` has the same over all of them.
- With `groupBy` or `totalOf` and no `limit`, no records come along: the answer stays short.
- Amounts in several currencies are never one sum. The answer has `currencies` instead, each with its own count, sum, average, smallest and largest, and so has a group.
- A sum has no more decimal places than what went into it. A link groups by the name of the record it goes to. A week is named by its Monday.
- A field of the app's own that is called `missing` or `groupBy` keeps its name, and the question of that name is not there.
- At most 60 groups; `moreGroups` says how many were left out.

## Changes

Every change by the Agent asks as before: the person's own records are `local`, shared ones are `external` and ask every time.

- **Many at once.** For the person's own records, the bring-in action takes an `id` in a record to change that one.
  Shared ones have `<app>.<table>.change-many-shared.v1`, up to 50 with one question. The page checks each record with the same
  level as a press in the app, and the Portal checks each again. What could not be changed comes back with its reason; the rest is done.
- **What the person may do.** The `note` of a list says it before anything is tried: "This person can only look at these", or that only the
  ones they added are theirs to change. The Agent then says so and asks nobody. The Portal's answer about the room carries `made: {can}`.

## Taking a change back

`<app>.records.undo.v1` is one action for the whole app. Add, change, remove and bring in answer with its input as `undo`, so the Agent's
answer has an **Undo**, a notice has one, and "put that back" works a day later.

- It holds the person's own records only. The last 30 changes are kept in the app's storage under `tb-undo:`, for a day, and not at all over 1.5 MB.
- A record that was changed since is left as it is, and the answer says how many were.
- A pin, a place in the list, a number or a step set since is no change of the record: the way back leaves it.
- Shared records have no such button: their history is with the Portal. Their actions answer `before`, the fields as they were, so the
  Agent can offer to set them back, which asks like any other change.
- The question before a change says "Can be undone, for a day" (`card.undo` in the manifest), and for shared records that the old values can be set again.
- It took the place of `<app>.launcher.undo.v1`, which only took back an add from the launcher.

## The question Mini asks

A record has a name of its own, whichever field that is (`title` of the table), and the question says it: "Change a deal in Pipeline: 'Acme'".
Under it is each field with the new value, and the one it takes the place of when the Agent read the record in the last ten minutes:
"Stage: Won, was New". A list of records has a line each: "Acme: stage Won, was New; value 9, was 7". A new one starts with "New:".
A record the Agent has not read reads "One Mini can't name from here".

What is shown comes from the app's own answers to that same agent run, is kept in memory only, and never goes on a request that an
organization's admins answer.

## Limits

- An app made before this gets it the next time it is changed and added again.
- Without the app open, the workspace is asked for shared records, and the copy on the device answers while it can't be reached (`builder-team-data.md`).
- The Agent can't make a table, or change what a table keeps: that is Builder's.
