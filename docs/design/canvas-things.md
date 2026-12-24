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
  one that comes marked private is dropped. In a personal workspace that is every event, so when Schedule has some and none can be
  listed, the picker says "Your own events are private to Schedule, so they are not listed here."
* **Shapes pasted onto a shared board** say once, for the whole paste, that only tasks can stay live there (`wentPlain`).
* **The Agent gets the stored title and nothing more.** Its picture of the board (`boardPicture`), its text of the board and the words
  sent with "Ask the Agent about this" are made from the board alone. Pass `ThingsNow` only to what the person sees or saves
  themselves: the board on screen and their own export.
* **Off, no other app is asked anything.** Cards already on a board still show their title and still open.

## How it is read

`readThings` (`thingReads.ts`) gives every thing one state: `waiting`, `known`, `gone` or `unread`.

* `gone` only when its app answered and it is certainly not there: a whole list of tasks, a folder without the file, Notes saying that
  there is no such note or that it is in Trash. Schedule answers for 31 days at a time, so an event is looked for on its day and then
  15 days each way, and its card says "Not in Schedule near that day". Any other failure is `unread`, with why. The last title
  known stays in both.
* An app that offers no actions is "off or not installed": Mini does not say which. Its card has no button, and a double-click says so.
* A thing of another workspace is not asked about, since the same id there may be something else. One of another project is, but is
  never called gone.
* When: the board opens, a card is added, the person comes back to the view (not twice in 3 seconds), and once a minute while it is
  in sight. Nothing while it is hidden or there is no card. One look asks the Board once, Schedule once for days near each other,
  Files once a folder and Notes once a note, four at a time.

## How it looks

* Three lines of words: a long title takes two and the muted words one, or the other way round. At the foot is the app it opens in,
  with its icon (for a file one by its ending) and, on the right, a pill for a state ("Doing", "In 4 days") or plain words for when
  it was edited. A late task starts with "Overdue 3 days", as Board says it, in the danger ink.
* What is installed says where a table or a PDF opens. Until that is known the button is "Open" and the foot says "File".
* Zoomed out (`levelAt`): the title alone from 0.55 down, in letters that stay about 11 pixels on the screen, and a bar in its place
  below 0.22. Each level is one kept drawing.
* The colour bar does not come up for these cards alone, since it would cover their button. Their colour is in Inspect.

## Where new ones go

The picker puts them left to right and then down (`cardGrid`, `nextPlace`), in one to three columns by the width of the view, passing
over any place where a shape is already. The space between two is room for the button. The board moves when one would land out of
sight. When nothing was typed, Files lists the files opened last, else the newest of the workspace folder and of eight folders in it.

## Adding a kind

1. A type in the `Thing` union and a row in `THINGS` (`things.ts`): its words, app, icon, whether it may be on a shared board, a
   strict reader of its own fields, what tells it from others of its kind, and the view that opens it.
2. A reader in `READERS` and its action in `READS` (`thingReads.ts`). It sets a state only for what it knows; `readThings` says the rest.
3. For the picker, a finder in `FINDERS`.
4. A row in [cross-app-flow.md](cross-app-flow.md), the reason in the manifest, and a case in `things.test.ts` and `thingReads.test.ts`.

To put things on a board from elsewhere in Canvas, make the shapes with `thingCards(things)` and put them down as a paste does
(`pasteOps`), so they are one step of Undo.
