# Apps made in Builder and Mini's own apps

A team makes an app in Builder, shares its records, and works on them from Mini's own apps too. Nobody writes code for it: it comes with
`mini.table`. An app added before this has it after it is changed and published again.

## What is there

| Mini's app | What a team does | Who keeps both sides the same |
| --- | --- | --- |
| Board | A record becomes a task. Its status and the task's column say the same | Mini, for whoever changed one of them |
| Schedule | A record's dates stand on the calendar, and are moved there | Schedule asks Mini to set the record |
| Canvas, Notes | A card that shows the record as it is now, and sets its status | Nothing to keep the same: the card is read each time, and its status is set through Mini |
| Inbox | A comment that names someone, a record handed over and an ask for approval are answered there | Mini writes the answer beside the record |
| Team rules, Agent | A rule starts with a record or changes one; the Agent reads what everyone reads | The person whose work set the rule off |

## Where it is kept

The app's own rooms in the workspace (`sdk/js/src/teamRecords.ts`): `<key>.t-<table>` for records, `<key>.comments`, and `<key>.links` for
what Mini's apps know of a record (`sdk/types/recordLinks.ts`): `task:<table>:<id>` and `approval:<table>:<id>`. The Board keeps its side in
`board.work`, as for anything else a task was made of. Everyone who may change the records may write these, so each reader checks an entry
as someone else's word.

`<key>` and what a table keeps come from the app's own list action (`x-record`, read by `sdk/js/src/madeRecords.ts`).

## The rules

- **As the person.** A record is only ever changed as somebody who may change it, through `ui/shell/src/state/madeRecords.ts`: the table has
  to have the field, the value has to be of its kind, and a teammate's change in between is kept. A frame asks for it with `shared.set`,
  which is for Mini's own apps only.
- **Once.** The Mini of whoever did something does the rest of it. Others only hear of the result.
- **Never in a circle.** A side is changed only while the two do not `agree`. A team with more options than columns keeps its finer word.
- **The record is the workspace's, a project is not.** A task on a project's board is told of by the record's own name and its column,
  never by the task's title or who has it.
- **A no stays a no.** When the Board asks for a review first, the record keeps what the person said, and Mini says why the task did not move.
- **Looking changes nothing.** A record on show catches up with a task that no Mini moved (an agent, a phone); its own status stays.

## Cards on a board and in a note

Mini's window reads the records for Canvas and Notes, as the person who looks (`ui/shell/src/state/recordCards.ts`, `sdk/types/recordCard.ts`):
`shared.look` for the ones on show, `shared.find` for a search by words, and `shared.onRecords` when one changed. No app was given a new
permission for it, and a teammate who may not read a record is told only that.

- **What is kept.** The link, and the name the person chose it by. Dates, status and people are never written on the board or in the note. On
  a project's board, or in a project's note, the picker writes "A record in Sales": not everyone in a project is in the workspace.
- **When it can't be read.** Out of reach keeps what this window last knew and says so ("Was New. Can't be read now"). No longer shared
  drops it. A record or an app that is gone says that, with the name from the link.
- **Its status** is changed by whoever may change the record, with Undo. The card sends the status it showed, so what a teammate set in
  between stays, and the card then shows theirs.
- **Canvas** keeps it as one more kind of live card ([canvas-things](canvas-things.md)), so it is in Labs with them (`labsThings`).
- **Notes** (`apps/notes/src/teamrecords/`) draws a line that is only a link to a record as its card, in Preview. The text stays a link, so an
  export, a print and an older Notes have an ordinary one. This needs no switch, since looking writes nothing. "Record from a team app" in
  the "/" menu comes with that menu (`labsQuickInsert`), in a team's workspace.

## What the app answers

`apps/builder/src/core/app/madeLinks.ts` adds two actions that only read: `<ns>.dates.list.v1` (developer/dates-items.md) when a table has
dates, with the way to move each, and `<ns>.linked.items.v1` (developer/linked-items.md) when the records can be shared.
