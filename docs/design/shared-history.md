# History and undo for what a team edits together

Added 2026-12-24. Shared things in Mini are entries in a `mini.collab` room. A room keeps only the newest value of an entry, and a deletion leaves nothing behind, so one wrong paste or one Delete lost a teammate's work for good. `@mini/past` (`ui/past`) is the one small piece that apps use to keep what a write takes away. Shared notes in Notes were the first to have it; a shared group in Shared costs and a shared trip in Trips have it for what was deleted, and a team's table in Tables for its rows. A team's Board shows the same list, but there the Portal itself keeps the tasks. It is on for everybody and has no Labs switch: it only ever adds a way back.

## What people get in Notes

- **History** in a team's note lists the versions that were kept, each with who wrote it and when: "Before Priya changed it", "Ben · 40 words". Everybody in the team sees the same list. A viewer can look and has nothing to press.
- **Changes since** shows, passage by passage, what differs between that version and the note as it is now. **Bring back** (or **Put back**, or **Take out**) changes that one passage in the note of today, so what a teammate wrote since stays. **Whole version** has the text as it was, and **Restore** puts all of it back. The text it replaces is kept as a version first.
- **A deleted note** is kept for 30 days. The toast after deleting has **Undo**, and **Recently deleted** in the foot of the list brings a note back for the whole team, or deletes it for good after a second press. The question before deleting says which of these is true at that moment.
- **Clear versions** removes a note's versions for everyone, after asking. It is for something that should not have been written down.
- **Your copy** of a team note has no History: the versions belong to the team's own note.

## What people get in Shared costs

- **Recently deleted…** in a shared group's More menu lists the costs and payments that anybody in the team deleted, with who deleted each one, its amount and its day. **Bring back** puts one into the group again for everyone, as it was: who paid, how it was split, its note and what was said about it. Somebody who was taken out of the group since is in it again, because the sums would not add up without them.
- The **Undo** of a deletion stays as it was. It is for the person who pressed Delete, for a few seconds; the list is for the others, and for later.
- Only what was deleted is kept, not every change of an amount. Taking back a cost that was just added is no loss and is not kept.
- A deletion never waits here. Without a connection a cost can still be deleted, as before, and a copy that could not be kept is not in the list.
- When the sharing stops, what was kept goes with it.

## What people get in Trips

- **Recently deleted…** in a shared trip's More menu lists what anybody in the team took off the plan, the bookings, the things to do, the things to bring and the suggested dates, with who deleted each one and the day it was on. **Bring back** puts it into the trip again for everyone, with who does it and who wanted it.
- A booking code or phone number that somebody keeps to themselves was never in the trip's room, so it is not in the list either. It is with that person again when the booking comes back.
- Somebody's own packing list is theirs alone and stays out of this. A trip that is not shared keeps its Undo as before.
- An Undo from before something was brought back does not take away what a teammate changed since. Suggested dates that go because the dates were set are not kept.
- As in Shared costs, a deletion never waits for the copy, and what was kept goes when the sharing stops.

## What people get in Board

- **Recently deleted…** in a team board's More menu lists the tasks that anybody deleted in the last 30 days, with who deleted each one, the column it was in and how many comments it has. **Bring back** puts it on the board again for everyone, in its old place, with its comments, steps and links.
- **Undo** now follows a deletion on a team's board too. Before, only a personal board had it, because a team's task was gone for good.
- The person who made a task, or an admin of the workspace, can delete it for good from the list, after a second press. Somebody who may only look sees no list.
- A bot that was at work on the task does not start again when the task comes back.
- Tasks are rows in the Portal and not entries in a room, so the Portal keeps them itself (docs/PORTAL_API.md § Deleted tasks). A board on an older Portal has no list, and there the question before deleting is as before.

## What people get in Tables

- **Recently deleted…** in the More menu of a team's table lists the rows that anybody removed in the last 30 days: what the first one says, how many went with it, and who removed them. **Bring back** puts all of them where they were, for everyone. Rows removed together come back together; a very large removal is listed in a few parts.
- The **Undo** of a removal stays as it was, for the person who pressed it while the table is open.
- What somebody typed over in a cell is not kept, and neither is a row that said nothing.
- As in Shared costs, a removal never waits for the copy. When the table is taken off, what was kept goes with it. Somebody who may only look has no list.

## How it is kept

The versions are in a second room beside the first, named `<room>-past`, as Canvas already does with a board's moments. The Portal decides who may read and write it by the same workspace or project, so it can be read by the people who could already read the note, and by nobody else. Agents, the Notes worker and other apps do not read it.

| Entry | Holds | Written |
| --- | --- | --- |
| `v.<id>`, kind `was` | The value before this person's first change in a sitting | With that first change, unless the newest version already says the same |
| `v.<id>`, kind `edit` | The value this person left | When they pause for 10 minutes, after 60 minutes of steady writing, or when they leave |
| `g.<id>`, kind `gone` | The value that was deleted | **Before** the deletion goes out. If it cannot be kept, nothing is deleted and the person is told |

- **A write is never held up.** Keeping a version waits for no answer, and a version that cannot be kept (offline too long, no room left) is dropped silently. Only a deletion waits, because it cannot be repaired afterwards.
- **Two people in one item** each have their own sitting. A version whose author is not the account that the Portal stamped on it is left out.
- **Going back is an ordinary write.** It goes through the app's own way of saving, so a teammate who is typing meets it as any other edit, and two changes at once are merged or asked about as before.
- **Bringing back a deleted item** writes only while the item is still gone (`ifSeq: 0`). If a teammate brought it back first, theirs stays.

## Limits

The room allows 2,000 entries and 4 MB. This piece stays well inside: 20 versions of an item, 600 entries, 2 MB, 64 KB each, deleted items for 30 days. Past a limit the oldest versions go first, and deleted items last. An item larger than one entry allows has no versions, and the question before deleting it says that it cannot be brought back.

## Apps made in Builder

Their shared records have a history that the Portal keeps, with who changed what: [builder-team-data.md](builder-team-data.md), "What a record was before".

## Using it in another app

```ts
const past = usePast(room, { valid: isTrip, same: sameTrip, name: "trips-past" }); // null for one person's own things
past?.edited(id, before, after);          // after a write that changed something
if (await past?.keep(id, value)) remove(); // before a deletion
<DeletedShared … />                      // the "Recently deleted" list, from past.deleted(…)
```

`DeletedShared` takes anything with `deleted`, `back` and `forget`, so an app whose things live elsewhere can show the same list, as Board does.

Give it whole records that make sense on their own. Leave out what is written many times a minute (a position while dragging) and what must not outlive its deletion (a secret, somebody's address).

## Known limits

- An older Mini keeps no versions, so what somebody on it overwrites or deletes is not there.
- Text added to a team note by quick capture, or a draft that Brief sends, is not a version by itself. Neither takes anything away; the next change made in the editor keeps it.
- Versions hold text, not comments. Comments on a deleted note stay where they are and are there again when it is back. They go when the note is deleted for good.
- "Changes since" compares line by line. A line that was changed twice shows as one change.
