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
* **What is inside a thing** (below) is read for the person's own screen, with their own access to the app, and kept nowhere else.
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

## What a large card shows

From 180 by 156 (`largeEnough`) a card shows what is inside between its title and its foot (`thingInside.ts` reads it, `thingBody.ts`
draws it). At the usual size nothing is different, and nothing more is read.

| Thing | Shown | Read with | Not shown |
|---|---|---|---|
| Note | its lines, headings a little stronger, to-dos as boxes | `notes.get.v1` | the boxes cannot be ticked on the board |
| Task | labels, then its notes | `teamboard.task.get.v1` | |
| Event | who is invited, then its notes | `schedule.event.get.v1` | one marked private |
| .csv, .tsv | header, first rows, the columns that fit, how many more there are | `files.read.v1`, at most 256 KB | .xlsx: no app reads one for another |
| PNG, JPEG, WebP, GIF | the whole picture, its name under it | `files.picture.read.v1`, at most 5 MB | SVG, AVIF, BMP, which that action refuses |
| Text, Markdown, code | its first lines | `files.read.v1`, at most 256 KB, `trackRecent: false` | |

* **When** (`useInsides.ts`): the thing is known, its card is in sight and large, the zoom shows words (a picture: 48 pixels or more on
  the screen), and the board has rested for a quarter of a second, so never during a pan or a zoom. Four at once.
* **Again** only when its `mark` is another one: when the app says it changed, and for an event, for which Schedule has no such time,
  a short hash of who is invited and what its notes say. An app that did not answer is asked again after a minute.
* **Kept** in memory while a large card of it is on the board: at most 80 lines or 60 rows of it, and of a picture a copy of 1024 pixels
  on its longer side, 24 at once. `ThingsNow.inside` has it, with the same rule as the states: never to the Agent.
* **Its size.** "Show more" reads what is inside and gives the card a size that holds it (`goodSize`), growing where nothing is in the
  way, else in front. "Show less" is the usual size. Both are one update of the shape. A picture starts two rows of cards high.
* **Painting.** Each card's drawing is made once for as long as nothing in it changes, and from the second frame at one zoom the board
  lays down a picture of it (`thingStamp.ts`), its shadow with it, so a pan paints no words.

## Moving a task from its card

`taskMove.ts` has the columns, from the list that is read anyway, and the call; `useTaskMoves.tsx` shows the new column at once and puts it
back when it is refused. `teamboard.task.update.v1` is an `external` action. Canvas calls it as itself, for the person, under its
`actions.invoke` grant, as it does to make a task: the host lets an app's call through unless a rule of the person's asks or refuses, and
`mini.call` waits for their answer. The Board has the last word on who may move what, so a board that is view-only here does not matter.
It is no part of the board's Undo, since nothing on the board changed: the notice has its own.

* Nothing is offered where the list says `readOnly`. Where it says `finishOnBoard`, the last column opens the task on the Board.
* The row under a card is where the task stands, "Open in Board" and "Show more". It is never wider than its card; "Show more" goes first
  and the state next, and the right-click menu has them all.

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
5. If a large card should show more of it: its action in `insideAction` and its answer in `readInside` (`thingInside.ts`), and `more` and `mark`
   on its state.

To put things on a board from elsewhere in Canvas, make the shapes with `thingCards(things)` and put them down as a paste does
(`pasteOps`), so they are one step of Undo.
