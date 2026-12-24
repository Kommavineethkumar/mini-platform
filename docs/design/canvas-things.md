# Cards from your other apps, on a Canvas board

A task from Board, a note, an event from Schedule or a file, placed on a board as a live card (Labs, `labsThings`, off by default).
The card shows how the thing is now, opens the real thing, and says in words when it is gone or cannot be read.

## What is stored

One optional field, `thing`, on an ordinary rectangle (`apps/canvas/src/things.ts`):

| Kind | Fields | Opens |
|---|---|---|
| `task` | `id` | Board, `{ task }` |
| `note` | `id` | Notes, `{ noteId }` |
| `event` | `id`, `day` (`YYYY-MM-DD`) | Schedule, `{ eventId, day }`, on the day it is on now |
| `file` | `path` (in the workspace) | Files, `{ path }`; Tables for .csv, .tsv and .xlsx, and Reader for .pdf, where that app is installed |

Every kind has `title`, the title as it was when it was put there (one line, 200 characters), and may have
`place: { workspace, project? }`, where it is from. The shape's `text` holds the same title, so an older build draws a plain box with it.

* **Read it with `thingOf(shape, shared)`, always.** A kind this build does not know, or a field that does not read, is no thing, and
  the rest of the shape stands.
* **How a thing is now is never written to the board.** It is read, held in memory (`useThings.tsx`) and drawn (`thingDraw.ts`).

## Who sees what

* **On a board other people can open** only a task is kept, and only one of that board's own Board. `splitThings` takes everything
  else off each edit before it is written, and leaves a plain box with its words. `thingOf` reads by the same rule.
* **An event marked private, or a busy time, is never offered or shown.** Schedule gives other apps a busy time without a name, and
  one that comes marked private is dropped.
* **The Agent gets the stored title and nothing more.** Its picture of the board (`boardPicture`), its text of the board and the words
  sent with "Ask the Agent about this" are made from the board alone. Pass `ThingsNow` only to what the person sees or saves
  themselves: the board on screen and their own export.
* **Off, no other app is asked anything.** Cards already on a board still show their title and still open.

## How it is read

`readThings` (`thingReads.ts`) gives every thing one state: `waiting`, `known`, `gone` or `unread`.

* `gone` only when its app answered and it is certainly not there: a whole list of tasks, a folder without the file, Notes saying that
  there is no such note or that it is in Trash. Schedule answers for 31 days at a time, so an event is looked for on its day and then
  15 days each way, and its card says "Not in Schedule around this day". Any other failure is `unread`, with why, and the last title
  known stays.
* A thing of another workspace is not asked about, since the same id there may be something else. One of another project is, but is
  never called gone.
* When: the board opens, a card is added, the person comes back to the view (not twice in 3 seconds), and once a minute while it is
  in sight. Nothing while it is hidden or there is no card. One look asks the Board once, Schedule once for days near each other,
  Files once a folder and Notes once a note, four at a time.

## Adding a kind

1. A type in the `Thing` union and a row in `THINGS` (`things.ts`): its words, app, icon, whether it may be on a shared board, a
   strict reader of its own fields, what tells it from others of its kind, and the view that opens it.
2. A reader in `READERS` and its action in `READS` (`thingReads.ts`). It sets a state only for what it knows; `readThings` says the rest.
3. For the picker, a finder in `FINDERS`.
4. A row in [cross-app-flow.md](cross-app-flow.md), the reason in the manifest, and a case in `things.test.ts` and `thingReads.test.ts`.

To put things on a board from elsewhere in Canvas, make the shapes with `thingCards(things)` and put them down as a paste does
(`pasteOps`), so they are one step of Undo.
