# Builder: finished work out of the way

A list that keeps everything ends up being mostly about the past: 200 orders, of which 12 are open. Deleting the rest loses what was
done for whom, so people don't. **Archive** takes a record out of the app's lists and changes nothing else about it. A search still
finds it, everything that points at it still does, and **Bring back** puts it where it was.

It is the same in every app that keeps records, also in one that was made without a thought of it. Nobody has to ask Builder for it,
and the model is told nothing of it.

| Part | Where |
| --- | --- |
| The mark, and who reads it outside an app | `sdk/types/archivedRecords.ts` |
| Putting it on and taking it off, what the page and the Agent get | `recordTools` and the table in `apps/builder/src/core/app/records.ts` |
| Many at once, the archived ones apart, the offer | `bulk.ts`, `bulkPanel.ts`, `recordsPanel.ts` |
| One record | `openRecord.ts` |
| In an app's own form | `editor` in `everyday.ts`; for the ready-made apps `mini.archiver` in `openRecord.ts`, since their pages are near the usual size |
| Beside a search | the finder in `everyday.ts` |

## What it is

A mark on the record itself, `"~:old": { at, by }`: when, and by whom where the app is shared. It is kept beside the fields like the
other things that begin with `~`, so no field can have its name, the app's own code never sees it, and it is saved, sent, copied and
taken back as any change of the record is. There is no second list, and nothing to move between two.

Archiving is a change of the record. Who may change it may archive it and bring it back, and nobody else. Only whoever has the
record's history sees more than when and by whom.

An older version of the app keeps the mark and goes on showing the record.

## On the screen

- **A record** opened in Mini's window has **Archive** at the bottom. An archived one says "Archived by Asha on 3 January" on top, with
  **Bring back**. It opens there also from a search in an app with a page of its own for a record. The form that a record is changed in, in the app itself, has **Archive** beside Remove. Under "what belongs to it" the archived ones come last and say so.
- **A search** in an app's list says "Archived: 3" where archived ones match too. One opens at once, several are listed by name.
- **The Records window**: the table has **Archive** while rows are ticked, and **Archived (12)** goes to those, with the day and the
  name, the last one first, to search, bring back or delete. Each act is one step with one Undo. Undo leaves one alone that somebody
  else has archived or brought back since.
- **A total says what it leaves out.** The line under a search with a total has the archived ones beside it, as many as fit the search:
  "Total value: 1,240 · Archived: 300". A summary in a ready-made app says "12 archived orders not counted here" under its figures, with **Count
  them**, which stays that way for this person until they press **Leave them out**. Only the summary counts them; the lists stay as they are.
  Reports have the same choice the other way round (`builder-app-reports.md`).
- **Finished work**, in the same window: "Archive 40 finished orders" where at least one says of itself that it is over
  (`yours.ts` knows the words) and nobody touched it for 90 days. It is an offer, pressed by a person. Nothing is archived by itself.

## Where an archived record is, and is not

| Still there | Not there |
| --- | --- |
| `get(id)`, links to it and their names | `all()`, `onChange`, totals, a choice of records for a new link |
| A search, the launcher's and the Agent's (`find`), marked as archived | The Agent's plain list, which says how many there are |
| "Only one may have it", and what must have it keeps it from being removed | Reminders, repeats and dates on the Schedule |
| Copies, exports, and reports, which can leave them out | Your own work, what waits on you, what a week had late, a project's page |
| Its comments, history and what was handed over | The offers to comment or to look at together, unless it was searched for |

## Two people at once

Both archive it: it is archived, and the first to say so is named. One archives what the other changes: both stay. One archives what
the other brings back: the last one has it, and nobody is asked. One archives what the other has removed: it stays removed. Offline it
is a change that waits, as any other.
