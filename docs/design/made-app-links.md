# Apps made in Builder and Mini's own apps

A team makes an app in Builder, shares its records, and works on them from Mini's own apps too. Nobody writes code for it: it comes with
`mini.table`. An app added before this has it after it is changed and published again.

## What is there

| Mini's app | What a team does | Who keeps both sides the same |
| --- | --- | --- |
| Board | A record becomes a task. Its status and the task's column say the same | Mini, for whoever changed one of them |
| Schedule | A record's dates stand on the calendar, and are moved there | Schedule asks Mini to set the record |
| Canvas, Notes | A card that shows the record as it is now | The card only shows; its status is set through Mini |
| Inbox | A comment that names someone, a record handed over and an ask for approval are answered there | Mini writes the answer beside the record |
| Team rules, Agent | A rule starts with a record or changes one; the Agent reads what everyone reads | The person whose work set the rule off |

## Where it is kept

The app's own rooms in the workspace (`sdk/js/src/teamRecords.ts`): `<key>.t-<table>` for records, `<key>.comments`, and `<key>.links` for
what Mini's apps know of a record (`sdk/types/recordLinks.ts`): `task:<table>:<id>` and `approval:<table>:<id>`. The Board keeps its side in
`board.work`, as for anything else a task was made of. Everyone who may change the records may write these, so each reader checks an entry
as someone else's word.

`<key>` and what a table keeps come from the app's own list action (`x-record`, read by `sdk/js/src/madeRecords.ts`).

## Dates on the team's Schedule

"Dates from your apps" is a person's own pick, in Labs. For the team there is one more way, in the same dialog and without the switch.

- **Who puts them there.** Schedule's own room `schedule-dates` has one entry for each app, `{ v: 1, by, at }`. Whoever may write in the
  schedule puts it there or takes it away. The room is opened only where the workspace has an app with shared records that have dates,
  and until there is an entry nobody sees anything new. Each person can hide an app for themselves (`schedule:dates-hidden`, on the device).
- **How they are read.** `<ns>.dates.list.v1` with `{ from, to, shared: true }`, so a teammate who never opened the app sees them. An
  app that both the person and the team picked shows each date once, the team's.
- **How they stay fresh.** The bridge tells Mini's own frames `records.changed` with `{ app, table }` when a `<key>.t-<table>` room
  changed, nothing more. Schedule reads that app again, and also when it comes back into view and every five minutes while open.
- **How one is moved.** Drag it in the week or the day, Alt and an arrow, or "Move to…" in its menu (the only way in the month, where nothing
  is dragged). Schedule shows it there at once and asks `shared.set` with what the fields said before (`standsAt`). A refusal puts it
  back and says why. Undo sets back what was there. Someone who may not write is offered none of it.

`apps/schedule/src/useAppDates.ts` reads and moves, `appDates.ts` checks what an app answers. Tests: `apps/schedule/test/team-dates.ui.test.tsx`,
`app-dates.test.ts`.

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

## A record on a Board task

- "Add to the Board" opens the Board with the record, and the person picks a task or makes one. "Link something…" on a task finds a record
  by its name. A record that is on a task of that board already leads to that task.
- The task shows the record's name and status as the app says them now, and opens it. A record that is gone says so, and the task stays.
  From a copy on this device, or with no answer, it shows as it was added.
- **One task goes with a record.** A record can be on more tasks, and those only show it. When the first is deleted, or the record is taken
  off it, the next one goes with it.
- A task that was there before works the same: the record is linked, and from then on the two follow each other.
- Someone who may only look sees and opens the record. A link they make is only theirs, and moves nothing.
- A Mini that does not know `from: "made"` does not show the link, and leaves it as it is.

## What the app answers

`apps/builder/src/core/app/madeLinks.ts` adds two actions that only read: `<ns>.dates.list.v1` (developer/dates-items.md) when a table has
dates, with the way to move each, and `<ns>.linked.items.v1` (developer/linked-items.md) when the records can be shared. The
Board may read the second too, for the records on its tasks. `live` in that answer says that the workspace itself was read: only then is a
key that is left out a record that is gone.
