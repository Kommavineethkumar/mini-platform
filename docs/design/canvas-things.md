# Cards from your other apps, on a Canvas board

A task from Board, a note, an event from Schedule or a file, placed on a board as a live card (Labs, `labsThings`, off by default).
The card shows how the thing is now, opens the real thing, and says in words when it is gone or cannot be read. Anything else an app
lists in Mini's sidebar (a chat, a board, a folder, a session) can stand there too, as a card that only opens it: an `item`.

## What is stored

One optional field, `thing`, on an ordinary rectangle (`apps/canvas/src/things.ts`):

| Kind | Fields | Opens |
|---|---|---|
| `task` | `id` | Board, `{ task }` |
| `note` | `id` | Notes, `{ noteId }` |
| `event` | `id`, `day` (`YYYY-MM-DD`) | Schedule, `{ eventId, day }`, on the day it is on now |
| `file` | `path` (in the workspace) | Files, `{ path }`; Tables for .csv, .tsv and .xlsx, and Reader for .pdf, where that app is installed |
| `work` | `id` (a chat of the Agent's), maybe `part` | the Agent, `{ conversationId }` |
| `setup` | `id`, maybe `part: "learned"` | the Agent |
| `record` | `app`, `key` (`record:<table>:<id>`), maybe `from` (what the app was called) | the app of the team's it is in, by `mini.shared.openItem` |
| `item` | `app` (its id), `id` (its row's id there), maybe `shared: true` | that app, by what is in the table under "From a row to a card"; with `shared`, `id` is the key of a team's shared item and `mini.shared.openItem` opens it |

Every kind has `title`, the title as it was when it was put there (one line, 200 characters), and may have
`place: { workspace, project? }`, where it is from. The shape's `text` holds the same title, so an older build draws a plain box with it.

* **Read it with `thingOf(shape, shared)`, always.** A kind this build does not know, or a field that does not read, is no thing, and
  the rest of the shape stands.
* **How a thing is now is never written to the board.** It is read, held in memory (`useThings.tsx`) and drawn (`thingDraw.ts`).

## Who sees what

* **On a board other people can open** only a task of that board's own Board is kept, and a record of an app the team made, which is
  the whole workspace's. `splitThings` takes everything
  else off each edit before it is written, and leaves a plain box with its words. `thingOf` reads by the same rule.
* **An event marked private, or a busy time, is never offered or shown.** Schedule gives other apps a busy time without a name, and
  one that comes marked private is dropped. In a personal workspace that is every event, so when Schedule has some and none can be
  listed, the picker says "Your own events are private to Schedule, so they are not listed here."
* **Shapes pasted onto a shared board** say once, for the whole paste, that only tasks and records can stay live there (`wentPlain`).
* **The Agent gets the stored title and nothing more.** Its picture of the board (`boardPicture`), its text of the board and the words
  sent with "Ask the Agent about this" are made from the board alone. Pass `ThingsNow` only to what the person sees or saves
  themselves: the board on screen and their own export.
* **An item goes by the rule for a note**: never on a board other people can open, whatever app it is from.
* **The Agent's work and its setups** (`work`, `setup`) go by the same rule. A chat put on a board before these kinds came is an `item`, and is
  read as `work`; one that belongs to a team stays an item. What a private task found is not in the Agent's answer at all.
* **What is inside a thing** (below) is read for the person's own screen, with their own access to the app, and kept nowhere else.
* **Off, no other app is asked anything.** Cards already on a board still show their title and still open.

* **A record** is read by Mini as the person who looks (below), so each sees only what is theirs to read, and one that is no longer theirs loses
  what was known of it. On a project's board it is kept as "A record in Sales" (`keptOn`): somebody may be in the project and not in the
  workspace. On the workspace's own board, and on the person's, its name is kept as every other thing's is.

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
  Files once a folder and Notes once a note, four at a time. All cards of the Agent's work take one call together, and while one of them is
  working or waits for the person that call is made again every 4 seconds, for those cards alone.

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

## A record of an app the team made

`recordMove.ts`. Mini's window reads it (`mini.shared.look`, [made-app-links.md](made-app-links.md)), so Canvas asks nothing of the app and no
app has to let Canvas in. An older Mini cannot, and then none is offered.

* The card has its name, "Lead · Call 30 Dec", and its status as the pill. `mini.shared.onRecords` says when anyone changed one, and it is read
  again a third of a second later, and otherwise when the rest are.
* Its status is the first button under it, as a task's column is, with the same notice and Undo (`useTaskMoves.tsx`). The value it had goes
  with the new one, so what a teammate set in between stays. Someone who may only look gets no such button.
* Gone, not shared with the person now, its app off, or the team out of reach: the card says which. Out of reach it says what the
  status was.
* It is found by its name in "Add from your apps", on shared boards too, and a pasted link to one is its card, whatever project it was copied in.

## The Agent's work on its cards

`workCards.ts` says what stands on a card and what an arrow brings, with no DOM; `useWorkCards.tsx` has the buttons, and `useWorkBoard.tsx` the
board "Agent work". The design is in [agent-harnesses.md](agent-harnesses.md), "On a board".

* **An answer goes through Mini's window** (`askShell`), which has the question and refuses an answer that does not fit it. It takes one from
  Canvas while the Agent's `labsLiveBoard` or Canvas's `labsThings` is on.
* Pause, stop, telling it something and the time for questions are the Agent's own actions, called as the person.
* `Needs you` is in the warning colour, on the task's card and on the card of its question, and on no other part.
* These cards say their state from afar too (`far`): the word while it fits, else a bar in its colour.
* What was sent by an arrow is remembered by a hash of the words, so a note that is changed can be sent again.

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

## Ways in

Besides the picker (`thingsIn.ts`, `useThings.tsx`). Each is one step of Undo, and what lands is selected.

* **A row of Mini's sidebar**, dragged onto the board or put there from its menu ("Add to the open board"). App frames see no drag, so
  the shell draws "Add to this board" and hands over the row's app, id, kind and title on the drop alone (CONTRACT § 5, "Pages dropped
  on a view"). The board says what it takes (`rowsWanted`): any app's rows on the person's own board, only Board's on a shared one,
  none with the switch off. The board on screen is not offered to itself. It lands where it was let go; from the menu, in a free place
  in sight. A Browser tab stays what it was: a link card.
* **A link to an item** (`mini://open?app=…&item=…&ws=…`, sdk/types/itemLink.ts), which Mini copies from a pane's menu for a team's
  task, note, board and the like. Pasted alone, or several one to a line, each becomes its card (`linkedThings`); a link of another
  workspace, or among other words, stays text. A link says no title, so a task's is asked of the Board, a team board's is known here,
  and the rest start as "A note in Notes". A team's note is an item, since `notes.get.v1` reads only the person's own. A link to a
  frame or to a chat is not read here yet.
* **"Put on a board" in another app**: a hand-off with `thing` (sdk `boardHandoff`) lands as that one card, with "Use sticky notes" in
  the notice to have its words in its place. With the switch off, on a shared board and in an older Canvas the words land as ever.

**Tasks are asked about first** (`settleThings`). A team's sidebar lists the tasks of every project here. One that is not on this
place's Board is, on the person's own board, an item that Board opens in its own project; a shared board does not take it and says so.

## From a row to a card

`thingOfRow({ appId, id, kind, title, url? })` (`things.ts`) is the one function for a row of any app, and for a thing of a project,
which is kept in the same words (`ProjectItem`, `ui/shell/src/state/projects.ts`). It answers a `Thing` without a `place`: whoever puts it down adds
where it is from. **Null** is no thing: a Browser tab or anything with `url` (make a link card, `linkCards`), a run, and rows that only
repeat something (`found:`, `pty:`, `closed:`). For several, `thingCards(things)` lays them out.

| App | Its row's id | Becomes | Opens |
|---|---|---|---|
| Board | `<task>`, `open:<task>` | `task` | the task |
| Notes | `<note>` | `note` | the note |
| Files | `open:<path>`; a folder `open:<path>/` | `file`; a folder is an `item` | the file; `{ folder }` |
| Tables | `open:<path>` | `file` | the file, in Tables |
| Reader | `open:<path>`, a pinned PDF `<path>` | `file` | the PDF, in Reader |
| Editor | `<path>` | `file` | the file, in Files (or Tables, Reader), not in the Editor |
| Agent | `<chat>` | `item` | `{ conversationId }` |
| Canvas | `canvas.copy.…`, `canvas.team.…`; the place's own board: its scope's key | `item` | `{ board }`; `{}` |
| Creative | `<session>` | `item` | `{ session }`: by its own list, so the card never renames one |
| Builder | `app:<project>` | `item` | `{ project }` |
| Recipes | `recipe:<id>`, `draft:<key>` | `item` | `{ recipeId }`, `{ draft }` |
| Terminal | `<session>` | `item` | `{ sessionId }`, while it runs |
| Moldable | `page:<id>`, `file:<path>`, `play` | `item` | `{ page }`, `{ file }`, `{ play: true }` |
| Any other, and Notes' "All notes" | anything | `item` | the app alone: Mini knows no way to the thing |

Schedule lists no rows. `apps/canvas/test/thingRows.test.ts` holds the table to each app's own code: change a row's id or a view param
there and it fails here. To let another app's rows open, add it to `APP_ROWS` with the params its first view reads.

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
