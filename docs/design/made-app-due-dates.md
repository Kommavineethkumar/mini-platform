# When a record of a made app is due

A team's app keeps records with dates: a task is due, a contract expires, a customer is called next week. Mini tells whoever the record is for, and tells
each of them once: not once for each app, window or computer.

## Who hears, and when

| A record | Who hears without asking | When |
| --- | --- | --- |
| has a date that says something is due ("due", "deadline", "expires", "renewal", "follow up", "next contact") and names somebody | whoever it names | 9:00 on the day; an hour before, when the date has a time |
| the same, and names nobody in the workspace | whoever added it | the same |
| has another date ("visit", "date") | nobody | |
| has only dates of what was ("bought on", "started") | nobody, and there is nothing to choose | |

"Reminders…" on a record gives a person their own choice: on the day, the day before, a week before, or not at all. It changes nobody else's. Someone the
record does not name can ask to be reminded too, and so can someone who may only look.

Whoever chose "Nothing" for the app ("What it sends you…", [made-app-links](made-app-links.md)) hears of no date without asking. A record they asked to be reminded of
is still told.

Nothing is told of a record whose work is finished (its status, a tick called done, or a date such as "returned on"), of an example, of one that is more than
three days late, or of what the same person wrote after its time had passed. A date that moves is a new date and is told of again. Four or more of one app come as one notice.

An app may be in another language. Its fields then say it as a whole name ("vencimiento", "Fällig am", "締切"), and so do whose record it is and what was called off
(`sdk/types/recordLinks.ts`, where the words of a finished status are too). An option that somebody gave a word of their own ("Done" became "Wrapped up") means what it did:
the app's description says what it was called before.

Which dates count, whose record it is and at what time are pure functions in `sdk/js/src/recordDue.ts`, read from what the app says of its table (`x-record`).
The weekly recap (`ui/shell/src/state/madeWeek.ts`) calls a record late by one of the same dates, unless it says only when something ends or expires.

## Once for each person

The Mini of the person who should hear tells them; nobody's Mini tells somebody else. Two of a person's computers are one person, so before it says anything
a Mini writes that it did:

- **Where.** The workspace's core room `told`, entry `due-<userId>`: a short mark for each date told of, and this person's own choices. A mark is made of the app, the
  record, the date and the field by its first name (an update may call it something else), and says nothing readable. Only that person may write their entry (`crates/mini-portal/src/service/collab_own.rs`). Anybody in the
  workspace can read it, as with a read mark.
- **How.** The write carries the revision it read (`ifSeq`). When another device wrote first, this one reads again, finds the mark and stays silent.
- **Someone who may only look** can't write in the workspace. Theirs is kept on the computer, so two computers of theirs each tell.
- **Portals from before this** keep the entry too, but do not hold others off it.

The reminder itself is one of Mini's own ("Remind me"), so it waits until it is answered, can be put off, and opens the record. While that part can't take
it, the person gets an ordinary notice with "Open".

## Together with the app's own reminders

An app can keep its own list (`app:reminders`, [builder-app-surfaces](builder-app-surfaces.md)). Its page asks `mini.reminded()` which shared records Mini reminds this person of. A reminder
of the app's own on the same day that names the record is marked as shown, also for the worker that runs while the app is closed. Reminders for other days or
of other things stay the app's.

An app can be newer than the Mini it runs in. `init.remindsDue` says that this Mini reminds of due records; where it is missing, `mini.reminded()` is empty, the app keeps its
own reminders, and `mini.reminder()` neither says that Mini reminds nor offers `remind`.

## In the app

- `mini.reminder("leads", id)` → `{ line, remind?() }` or `null`: "Due tomorrow. Mini reminds Ben on the day." Only for shared records, and without `remind` while offline.
- Mini's own window for a record and the comments of a record have the same line and button, in the app's own colors and type.

## Where it runs

`ui/shell/src/state/recordDue.ts`, in Mini's main window: at the start, when a shared record changes, and when the next one is due. It reads only apps this person has,
in the workspaces they are in. Nothing is told while Mini is closed; what came due meanwhile is told at the next start, up to three days late.

A person named through a link to another table is not recognised, nor is a name that two people in the workspace share. Whoever added the record hears of it then.

Tests: `sdk/js/src/recordDue.test.ts`, `ui/shell/src/state/recordDue.test.ts` (several people, several devices), `ui/shell/src/frame/RemindRecordDialog.ui.test.ts`,
`crates/mini-portal/tests/integration/collab.rs`, `apps/builder/test/app-surfaces.test.ts`.
