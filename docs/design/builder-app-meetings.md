# Going through an app's records together

A team that shares an app's records can hold a meeting in it. One person leads. They go from one record to the next, everyone who joined
sees the same one, and what is decided is written on the record it is about. Nobody writes minutes, and nobody asks a week later where
the decision is.

It works in every app Builder makes that shares its records. The app does nothing for it, so apps made before this have it too, once Mini
is updated. The meetings of Mini's own apps (Schedule, Decisions) are another thing: those have a time and guests. This one is about
working through a list.

## What people see

- **Start.** The line that says who shares the app has **Start a meeting**. A window asks what to go through: the list on screen now, what
  was left the last time, or all of one kind of record. **Start** opens the first record.
- **Join.** Everyone else with the app open sees "Asha is going through 12 requests" at the bottom, with **Join** and **Not now**. After
  "Not now" the same choice stays in the line that says who shares the app.
- **The bar.** It shows the record, how far the meeting is, and who is there. The person who leads has **Back** and **Next**. All who may
  add to the records have the box **What was decided?**. Enter saves it, and so does Next, so nothing that was written is lost.
- **Next time** keeps a record for the next meeting. So does ending before the last one.
- **Following.** The others are moved along. Someone who is writing is not: they read "Asha moved on to Projector" and go when they want
  to. Someone who opened something else on purpose stays there, and **Show it** brings them back.
- **Lead from here.** Anyone who may write can take over. There is no asking, as in a room. Whoever stayed at a record to write there brings the
  others back to it.
- Somebody who was still writing when it ended keeps their words, to save or to leave out. Somebody who was writing when the connection went
  keeps them too, on the record they are about, and saves them when they are connected.
- **End meeting** shows what was decided, what is for next time, and what was talked about with no decision. **Copy** takes it as text.

A decision stands in the discussion of its record as "Decided in a meeting", with who wrote it and when. The next meeting that comes to
the record shows the last one.

## How it works

| Part | What it does |
| --- | --- |
| `sdk/js/src/teamMeet.ts` | The rules: what a meeting keeps, where it is, what is left, what came of it. No page |
| `sdk/js/src/teamMeetView.ts` | The bar and the two windows, in a closed shadow root, so the app's styles and code do not reach them |
| `sdk/js/src/teamRecords.ts` | `meets`, the room they are kept in, and `decide()` |
| `apps/builder/src/core/app/openRecord.ts` | Mini's own window of a record leaves the bar in reach during a meeting |

- **A meeting is one small entry** in `<key>.meets`, kept with `teamKept` like the team's views. It holds a name, the ids to go through, the
  place, who leads, and which were seen or put off. It holds nothing of what is in the records.
- **A decision is a comment** with the meeting's id beside it. It counts, shows and goes away like every comment, and a Mini from before
  this shows it as one.
- **Who is there** goes with the presence of the first table's room, which is open anyway.
- **The list on screen** comes from the `finder` block and the ready-made lists: `mini.listing(table, records, element)`. An app that does
  not say it still offers all of its records.
- **Moving everyone** opens the record the way a link to it does, so an app with a page of its own shows that page.

The Portal holds the room to the levels of the shared records, as it does for views:

| Level | Meetings |
| --- | --- |
| Can view, guests who may only look | Follow, and read what was decided |
| Can add | Also start one, move on the ones they started, and write decisions |
| Can edit, manage | Also lead and end any |

Two people who press at once: the first one stands, and the other sees it and presses again. A meeting that nobody moved for four hours is
over. Without a connection the bar says so and waits: a move that arrives an hour later would pull everyone back.

## Limits

- 200 records in a meeting and 120 meetings kept. The oldest go first. Their decisions stay on the records.
- One table at a time.
- A record that is removed during a meeting is passed over.
- Two records that are made one during a meeting are one there too: gone through once, with what was decided about either. The meeting keeps
  the list it began with, so when the joining is taken back both are there again.
- Shared records only. Nobody else is in an app that keeps its records on one Mini.
- A decision is not in Mini's own Decisions list yet, and a meeting has no link from Schedule.
