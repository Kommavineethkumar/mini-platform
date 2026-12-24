# Creative

A per-app guide for Creative, in the style of [`canvas.md`](canvas.md). It describes what Creative on this branch does, how to reach each feature, every keyboard shortcut, and the rules a contributor must keep. Controls are named as the app shows them, in `code` style.

Creative runs live sessions for a workspace or project. One screen lists the sessions; the other is one session, a board of cards that people sort into lanes and vote on while they are together.

A few words used throughout. A **session** is one board with its own room. Its **kind** (`Meeting`, `Brainstorm`, `Build session` or `Review`) decides its three lanes. A **card** is one short piece of text in a lane. The **live session** is what starting a session adds: a host, a timer, raised hands, reactions and one card put on screen for everyone. A **view-only** member can read the board and the recap, and copy, but cannot write.

## The list of sessions

The first screen is headed `Creative`, with `Live sessions in <project or workspace>` under it (`Live sessions on this device` in a personal workspace).

- **Sections.** `On now` (sessions from the Schedule whose time is now), `Coming up` (soonest first) and `Earlier` (most recent first). A session started here has no times and counts from when it was made.
- **Rows.** Each row shows the title, the kind with its icon, and when: a planned session says `In 12 min` with its times once it starts within the hour, before that `Today`, `Tomorrow` or its date (the exact date is in the tooltip). A session on now also says `Live`, how long it has left (`12 min left`) and `Join`. A session where you left a card half written, new or being edited, says `Unfinished card` (kept on this device, see Adding). At the end of a row, `More for <title>` opens its menu. `Rename` changes the title in place (F2 on the row does too; Enter or `Save` keeps the title, Escape or `Cancel` does not); if someone else renames it meanwhile, your words stay and Save waits. `Duplicate without cards` adds `Copy of <title>`: the same kind, so the same lanes, the same voting rules and, on this device, the same order of the cards, but no cards and no times. `Remove from this list` takes it off. View-only members have no menu.
- **What waits.** Under that, a row may say one thing in one muted line, the most personal first: `Ben mentioned you` (Comment pins), `Your question was answered`, `2 questions open` (asked by others and not answered yet), or `4 new cards since you looked`. When nothing waits, the line says what the session came to: `3 decided, 5 actions` (a brainstorm), `4 actions` (a meeting), `2 done, 3 to build` (a build session), `4 to change, 2 questions` (a review), or `12 cards` when it has come to nothing yet. What you wrote yourself never counts. Opening the session from such a row goes to that comment or question. The newest 8 sessions are read, without showing you in them, when the list shows and not while it is out of sight. When you last looked is kept on this device.
- **In Mini's sidebar.** Each session is a row under Creative, with its kind. A planned one also says when, and stays true while Creative is closed: `In 5 min`, then `On now · 12 min left`, and nothing about time once it is over. A press on a row opens the session, also when Creative has to start first.
- **On Mini's home page.** A session from the Schedule that is on now or starts within 15 minutes is also a row under `Right now` on Mini's home page, with `Join` while it is on, also while Creative is closed (`docs/design/home.md`).
- **Long lists.** A section shows 8 rows, then `Show N more`. Once the list holds more than 8 sessions a `Search sessions` field appears. It matches every word of the query in a title, in any order, ignoring case and accents; a search that leaves 16 rows or fewer shows them all. Under the search, chips narrow the list to one kind (when it holds more than one), and `Unfinished` to the sessions where you left a card half written (when there are any). Escape clears the words, then the chips.
- **From Mini's search.** The launcher (⌘K) finds this workspace's sessions by title and by kind, also while Creative is closed, under `Creative sessions` with when they are (`On now · 12 min left · Brainstorm`). `in sessions` or `in creative` before the words looks only there. It reads the rows Creative shows in Mini's sidebar (`ui/shell/src/state/liveSessions.ts`), so Creative needs no action for it, and it finds the same 40 sessions the sidebar has.
- **Starting a session.** Type a title in `New session` and press `Open session` (`Starting…` while it works). The field's placeholder suggests a title such as `Brainstorm · Dec 16`; pressing `Open session` with the field empty uses it. The kind stands under the title and follows its words as they are typed: `Retro` or `Design review` is a review, `Decide on a venue` or `Offsite ideas` a brainstorm, `Hack day` a build session, `Weekly sync` a meeting (`kindFromWords.ts`, English words). A kind you choose yourself stays until the title is empty again, and only a kind you chose is remembered on this device. N outside a field goes to the title, which shows a small `N` while it is empty.
- **Keyboard shortcuts.** The keyboard button in the header, or `?` outside a field, opens a sheet listing this screen's keys.
- **An empty list.** `No sessions yet` offers four start cards, one per kind (`Open Brainstorm` and so on), in the form's own column, each with what it is for and names such a session might have. One press starts a session of that kind, with the title typed above, or with the suggested title. The keyboard starts in the title field.
- **When a start fails.** `Could not start. Try again.` shows beside the form, with a second sentence when the cause is known (offline, no access, or a list that takes no more sessions). What was typed stays.
- **Undo.** `Session renamed` and `Session duplicated, without its cards` can be taken back the same way. Removing a row shows `Session removed from the list` with `Undo` for 6 seconds. The time stands still while the notice has the keyboard. Undo puts the row back where it was and gives it the keyboard.
- **View-only.** The form is replaced by `You can join the sessions here. Your role cannot start one.`
- **Sent from another app.** Schedule's `Join in Mini` opens a session directly and adds it to the list. A link Creative cannot read shows a banner asking for a new link.

Coming back from a session, the keyboard returns to that session's row, or to the title field if the session was started from the form.

## A session

### The header

`All sessions` (the back arrow), the title, the kind and a tally (`12 cards · 5 votes`). A view-only member also reads `View only` there. People who can write rename the session by pressing the title, or F2 on it; if someone else renames it meanwhile, the draft stays and Save waits until they look. `Session renamed` then shows with `Undo` for 6 seconds, here and on the list; if someone has renamed it again meanwhile, their title stays. Beside the title, a quiet word says `Saving…`, `Saved` or `Not saved`, only when a save is slow or fails.

On the right: who is here (up to four faces, then `+N`, which opens People), the connection pill, and `More`. `More` holds, when they apply: `Copy summary`, `Put on a board`, `Make an app from this`, `Add to a task…` (see Hand-offs below), `Show votes` (while votes are hidden, for whoever runs the session), `Show people` or `Hide people`, `Voting` (for whoever runs the session), `Keyboard shortcuts`, and, once a card has a vote and votes are not hidden, the order `Oldest first` or `Most votes first`, which this device remembers for each session.

### Lanes and cards

Each kind has three lanes, and a card always starts in the first:

| Kind | Lanes |
| --- | --- |
| Meeting | Agenda, Notes, Actions |
| Brainstorm | Ideas, Shortlist, Decided |
| Build session | To build, Building, Done |
| Review | Works well, Questions, To change |

- **Adding.** Each lane has an add field at its foot (`Add an idea` and so on). Enter adds the card and keeps the keyboard in the field; Shift+Enter starts a new line. The field grows to about six lines. A lane whose field holds unsent words and is out of use stands level with the ones beside it. A card holds up to 500 characters, and the field counts down from 20 left. Pasting a list offers `Add N cards`, one card per line, in the order of the list, without its bullets, numbers or tick boxes (a line with only a mark is left out). A long list goes in groups of 25 (`Add the first 25 of 40 cards`, then `Add the last 15 cards`), and what is left stays in the field. `3 cards added` then shows with `Undo` for 6 seconds, which takes that group off again as one step and puts the list back in the field; a card someone has changed or voted on meanwhile stays, and the notice says so. Enter adds what is in the field as one card, unless the list is too long for one card: then it adds the cards. Words typed and not added yet are still in the field when you go to the list, or to another session, and come back; so is an edit of a card that you have not saved or cancelled, open on its card. They are kept when Creative is closed too, on this device only and for you alone: another account that signs in here does not see them. They are forgotten once added or cancelled, when the session has left the list, and after 30 days without a change. If the card was deleted meanwhile, your words show in a notice to copy.
- **First cards.** While the board has no cards, some lanes offer suggested first cards (for a brainstorm, `What if we…?`). One press adds it as an ordinary card. Once the board has a card, an empty lane shows one quiet line saying what belongs in it.
- **Carry on from last time.** In a workspace or project, a session that opens empty offers what the last ended session of its kind (one with the same title first) left to do: the cards of a meeting's Actions lane, and cards labelled `Action` that are not in Done. One line says `Last time, on 17 December: 3 actions`, with `Bring them in` and a way to put it away, for you on this device. Actions whose task is done on the Board stay behind, and the line says so: `3 actions still open, 2 done on the Board`, or `Everything from last time is done on the Board` with nothing to bring. The line waits a short moment for the Board and changes if the answer comes later; without the Board, or without an answer, every action is offered. Each card comes into the lane it was in, with its label, its writer's name, the day (`From 17 December`) and its task, so the new card shows where the same task stands and nobody makes a second one. The task's own link on the Board still opens the earlier session's card. However many people press, the cards come once, at most 40 (fewer when most of them have a task: 50 writes in all). `3 actions added` shows with `Undo` for 6 seconds, which takes the cards and their links off again; a card someone has changed, answered or made a new task from stays. The earlier session's recap says which session took an action up.
- **On a card.** Its label, if it has one, the author, the vote button with its count, and the card's `⋯` menu. Marks may show: `On screen`, `New` (someone else just added it, for 3 seconds), `Moved here`, `Top` (the clear leader by votes in a lane of 3 cards or more) and `Saved`. A long card folds behind `Show more`.
- **The card menu.** Who voted (`Voted by Asha, Ben and 4 others`), then `Put on screen` or `Take off screen` (the host, while the session runs), `Edit`, `Copy` (its words) and `Select` (both left out while `Card stacks` is on, when the keys still do it), `Label`, `Move to <lane>` for each other lane, `Make a task` or `Open its task` (where the Board app is installed), `Make an app from this`, `Send to…`, and `Delete`.
- **Labels.** A card can carry one label: `Idea`, `Question`, `Risk` or `Action`. It shows at the top of the card as a small chip with its icon and word (colour is never the only signal). `Label` in the card menu opens the four labels and `No label` in place, with `Back`; L on a card steps to the next label and, after `Action`, back to none. `Labelled as Risk` then shows with `Undo` for 6 seconds in the same place as other undos; Undo gives the card the label it had before, also when L was pressed several times. The summary and the recap name each card's label. Cards written before labels existed have none.
- **Answering a question.** A card in a review's Questions lane, or labelled `Question` in any session, has an `Answer` button for people who can write (A does the same). The answer stays on the card with its writer's name and time (`Ben: Yes, both sizes`), for everyone, as it is sent. Each person has one answer a card, which only they can change or remove (`Answer removed`, with `Undo`). A card shows three answers and yours, then `Show 2 more answers`. An answered card says `Answered`, and its lane says `2 still open` while some wait. If a send fails, the card says why and keeps the words; if someone deletes the card meanwhile, they come back as a draft to copy. An answer to a question Builder asked goes back to Builder, without a name.
- **Where a card came from.** A card made from something in another app (see Into a session below) has a small button on its foot with that app's icon and a few words: the site of a page (`example.com`), `Board` for a task, `Notes`, the page of a PDF (`p. 3`), else the app's name. Pressing it, or O on the card, opens the thing again, at the passage where it can (`Open where this came from: Fix login, Board`); people who can only look have it too. When the app is not installed or is turned off, the session says so in its message line. It stays with the card when it is edited, moved, deleted and put back, or carried on from last time. In a shared session only a page's address and a task of the team's Board are on the card for everyone; where the other cards came from is kept on this device, for the person who added them.
- **A task from a card.** `Make a task` in the card menu (T on the card) opens a small dialog: `What needs doing` holds the card's first line, `Who` and `When` are optional, and `Notes` hold the rest of the card and the session it came from. `Create task` puts it on the Board of the session's workspace or project. The card then says where the task stands, for everyone: `Priya · In progress`, `To do` when nobody has it, `Done` with a tick, or `Task` when the Board does not say. Pressing it, `Open its task` or T opens the task. A card has one task, however many people press at once: while someone is making it, the dialog says who. Creative asks the Board when the session opens, when a card gets a task and when the person comes back, never on a timer. A task deleted on the Board leaves no mark, and the card can become a task again. Deleting the card leaves the task on the Board, and Undo brings the link back. Someone who can only look can open a task and make none. In a personal workspace the task goes on this device's own Board, without `Who`. Without the Board app nothing of this shows.
- **Done on the Board.** In a build session, when cards in `To build` or `Building` have a task that is done on the Board, one line at the top says `2 cards are done on the Board`, with `Move them to Done`. Pressing it moves those cards alone (also out of a stack), as one step with `Undo`. Nothing moves by itself, and moving a card in Creative changes nothing on the Board. The X puts the line away until you open the session again. Someone who can only look sees the line without the button. The other kinds have no lane for what is finished, so nothing shows there.
- **Keys.** With the keyboard on a card, 1, 2 or 3 moves it to that lane, Delete deletes it, and Ctrl+C (Command+C on a Mac) copies its words, for people who can only look too; the card says `Copied` (see [Keyboard](#keyboard)).
- **Editing and Undo.** A saved edit shows `Card changed` with `Undo` for 6 seconds, which puts the earlier words back; if someone else has changed or deleted the card meanwhile, their change stays and the notice says so.
- **Several cards at once.** Ctrl (Command on a Mac) and a press on a card, X on it, a finger resting on it, or `Select` in its menu selects it; Shift and a press selects every card between it and the last one pressed in its lane. Ctrl+A (Command+A) on a card selects its whole lane. While any card is selected, a plain press on another selects it too. A selected card says `Selected`, and a bar under the board says `3 cards selected`, with `Move to`, `Label`, `Make tasks` (the sheet of [What next](#what-next), with only these cards, all ticked), `Copy` (a list, one line a card), `Delete` and an X that clears the selection, as Escape does. `Move to` also holds `Copy to another session`: the six other sessions nearest to now, and one press copies the cards there with their labels and who wrote them, in the same lane where that session has it and in its first lane otherwise. Votes and answers stay behind, and `Undo` takes the copies off again. Dragging one of them, and the keys 1 to 3, L, Delete and Ctrl+C on one of them, act on all of them. Each step is one step with one `Undo`; a card someone has changed since stays as it is, and the notice says how many. Cards that a search hides are left alone. Someone who can only look can select and copy.
- **Delete and Undo.** `Card deleted` with `Undo` for 6 seconds. Undo brings the card back with its votes and gives it the keyboard. A deleted card, whoever deleted it, folds away where it stood (it fades and shrinks a little) while the cards under it close the gap; a card moved to another lane does not. A picture of the card does this, so nothing in it can be pressed or is read out, and when more than 3 cards go at once they simply go.
- **Moving and Undo.** A card moved to another lane, from its menu, with a key or dragged, shows `Card moved to <lane>` with `Undo` in the same place for 6 seconds. Undo moves it back, with the keyboard; a stack goes back whole (`Card stacks`, Labs). If someone else has moved or deleted the card meanwhile, their change stays and the notice says so. Only the latest step (a move, a delete, a label, an edit, a rename or a pasted list) can be undone.
- **Finding a card.** Once the board holds more than 12 cards, a `Find a card` search shows over the lanes (S goes to it), with a chip for each label in use and its count. It matches every word in a card's text or its writer's name, in any order, ignoring case and accents. The lanes then show only the cards that match, on your screen alone (`2 of 9` beside the lane, `3 of 24 cards match` under the search; `No matches in this lane` where there are none), and stacks lie flat. Enter goes to the first card found; Escape clears the words, then the label. A card you add meanwhile always shows. The recap and the summary stay whole.
- **Drag.** With a mouse or a pen, a card can be dragged onto another lane. Lanes that take it are marked, the one under the pointer says `Drop here`, and a line shows where the card will stand: in the gap under the pointer while the lanes go by when cards were written, or where the votes put it under `Most votes first`. With several cards selected, the picture under the pointer says how many go (`3 cards`), and they land together. A lane's list scrolls when the card is held near its top or bottom. Escape calls the drag off. A drop is one step with one `Undo`, which gives back both the lane and the place, and the status line says `Moved to <lane>.`
- **Order.** A lane shows its cards in the order they were written. While it does (not under `Most votes first`, and not while a card is being looked for), a card can be dragged up or down its own lane, with a line where it will land, or moved one place with Alt+↑ and Alt+↓ (Option on a Mac). `Card moved in <lane>` shows with `Undo` for 6 seconds, also for several presses in a row on one card. Everyone sees the new order, a card written later still goes to the foot, and the recap and what is copied follow it among cards with as many votes. The place is kept in the room's arrangement (`place:<card>`, `src/places.ts`), not on the card, so an older copy of Creative reads the board as before and shows it as written.

### Voting

By default anyone who can write votes once on as many cards as they like. Whoever runs the session (the host while it runs, else anyone who can write) can change that in `More`, `Voting`:

- **A vote limit.** `No vote limit`, `3 votes each` or `5 votes each`. With a limit, a line above the board shows a dot for each vote (filled once given) and `2 votes left` in words. With none left, a vote not given is drawn dashed and stays pressable: pressing it says `You have used all 3 of your votes. Take one back to vote for another card.` in that line and to a screen reader, and votes nothing. A vote can always be taken back. A vote for a deleted card is free again; a limit lowered below the votes given leaves them where they are.
- **Hidden votes.** `Hide votes until I show them` hides every count: each person's vote button says `Voted` on their own votes and nothing on the others, the header tally and `Top` marks leave votes out, the cards keep the order they were written in (`Most votes first` is not offered), and the recap and summary leave counts out. The line above the board says `Votes are hidden until they are shown.`, with `Show votes` for whoever runs the session (also in `More`). When they are shown, the counts roll in one card after another (not under reduced motion), and everyone hears `Votes are shown.`

The rules are one entry of the session's room (`rules`, validated in `model.ts`), so they reach everyone like a card does; the last person to set them wins. The room itself does not check who set them: the controls are offered only to whoever runs the session.

### One lane at a time

At 760 px wide or less, the board shows one lane at a time, with a row of lane tabs above it (each with its card count). Swipe the board sideways with one finger to go to the next or previous lane. A card you move to another lane is followed there.
With `Life on the lane tabs` (Labs) on, the hidden lanes' tabs also show who is there and what is new.
With `Within thumb reach` (Labs) on, a small dock at the foot of the screen holds the lane before and after, `Add a card` and, once live, Raise hand.

### Touch

- A finger that rests on a card for about half a second selects it, and a tap then selects others; moving first scrolls or swipes. On a phone the bar takes the width of the screen, with how many are selected on one line and the steps under it. With `Move cards by holding them` (Labs) on, holding carries the card instead, and `Select` is in its menu.
- When a finger is the only pointer (no mouse, trackpad or pen), cards are not draggable; the card menu's `Move to` moves them. With `Move cards by holding them` (Labs) on, holding a card carries it.
- On a touch screen, every Creative control, the live bar's controls, the filter chips and the rows of the card, session and reactions menus are at least 44 by 44 px. The card menu button is always visible. In a narrow lane the vote and the menu move to their own line.
- When the on-screen keyboard opens, the add field or the card being edited is scrolled back into sight.

### The live session

The board works without starting anything. Above it, a section says `This session has not started.` For someone who can start it, `Start session` adds a timer, raised hands and reactions. Others read `The host starts it. You can add cards while you wait.` (or `The host starts it.` when view-only). If starting fails: `Could not start the session. Try again.`

Before it starts, the section reads `Starting adds a timer, raised hands and reactions.`

While it runs, the live bar shows `Live`, the title, the kind and the running clock, and who hosts. Everyone has `Raise hand` and `React` (five reactions behind one button). The host also has `Timer` and `End`, which asks `End for everyone?` with `End session` and `Keep going`. When the host has left, someone can `Take over as host`. The raised-hands count opens People.

- **Time left.** A session from the Schedule shows how long is left (`12 min left`) with a thin line that shrinks, then `Almost out of time` under 2 minutes (its clock icon breathes softly, never flashing) and `Time is up` at the end.
- **On screen.** The card the host puts on screen shows above the board under `On screen for everyone`, with `Full view` and, for the host, `Take off screen`. Another card put there fades in over the old one.
- **Full view.** Shows that card big over the whole window, with its vote. It follows the host. If the host takes the card off screen, Full view closes and says `The host took this card off screen.`
- **People.** A column beside the board (below it on a phone) lists everyone here, with `Hand up` beside raised hands. It shows while the session runs or someone else is here, unless the person chose otherwise in `More`.
- **Reactions.** A reaction from someone else rises near the board and fades, at most three at once.
- **The end.** The start section comes back as `This session has ended.`, with `What next` as its main button (see [What next](#what-next)); the host can also `Start again`.

### Recap

Once the board has cards, a folded `Recap` sits under it. Open, it shows `Most votes` (the three cards with the most votes, with their labels, lanes and counts), then `By lane`: each lane with its card count and its cards, most votes first, with labels and counts (five a lane, then `Show N more`, which opens the rest in place, and `Show fewer`), and the total. The small copy button beside a lane's count (`Copy Actions`) copies that lane alone, as it reads in the summary, and says `Copied Actions`. `Copy summary` copies a Markdown outline (title, kind and day, then each lane with its cards, most votes first, each with its label as `Risk: …`; a card in a meeting's Actions, or labelled `Action`, is a task with an empty box, `- [ ] …`, which Notes can tick; a card made from a web page has the page after its words, as a link named for the site; what people answered stands on a line each under its card; a lane without cards is left out) and reads `Copied`. If the clipboard is refused, it says `Could not copy. Select the text instead.` and selects the recap. `What next`, beside it until the session ends, opens one menu with what usually follows a session (see [What next](#what-next)). Its `Save as file` hands the same outline to the downloads as `<title>.md` (`Sent to your downloads`), or says `Could not save a file here. Copy the summary instead.` `Copy summary` in `More` copies the same outline. While votes are hidden, the recap and both outputs leave the counts out. When a session ends, the recap opens by itself once per session in each tab.

Once cards have become tasks, the open recap starts with what came of them, `On the Board: 2 of 5 tasks done` (`all 5 done` in the end), and each of those cards says where its task stands, `Ben · Doing` or `Done`, as its chip on the board does. `Copy summary`, `Save as file`, a lane's copy and `Make a note` carry it: a card with a task has a box in any lane, ticked once it is done (`- [x] …`), and ends with who has it until then (`(Ben, Doing)`). The Board shows everyone there who has a task, so that name may go; who voted still never does, and `Send to…` leaves the names out. Without the Board, or while it has not said anything about a task, all of this reads as before.

Under it, quiet lines say what you sent on from the session yourself, each with `Open` for the app it went to: `Follow-up sent to Schedule, for Thu, Dec 31, 10:00 AM`, `Put on a board in Canvas`, `Recap sent to Notes`, and `5 tasks sent to Notes` where the Board is not used. They are for you alone, kept on this device by session (at most 6; the same thing sent to the same app again replaces its line), and hold which app, when and that line, never what was sent. What you then made of it there is that app's to say.

### What next

`What next` holds the jobs that usually follow a session, in one menu. It is at the recap's foot, which stays in sight while the recap
scrolls; once the session has ended it is beside `Start again` at the top instead, for whoever could start it again. Apart from
`Make tasks…`, nothing is made from here: each row hands words to another app, and what it carries follows the recap's own rules (nobody's name; no count and no order
made from votes while they are hidden). What is sent leads back to the session, by its id alone.

- `Start the next one`, once the session has ended: a new session of the same name, kind and voting rules (a session named by its day
  gets today's), whose empty board offers the actions still to do from this one. Once a later session of that name and kind is listed,
  started by a teammate or planned on the Schedule, the row says `Open the next one` and opens it.
- `Make tasks…` opens a sheet with the cards. The cards of `Actions` (meeting), `Decided` (brainstorm), `To build` (build session) or
  `To change` (review) come ticked, then cards labelled `Action` elsewhere; every other card of a lane that is not finished follows,
  most votes first, for the person to tick. With the Board installed, the main button, `Make 3 tasks`, makes the ticked ones on the
  Board of the session's workspace or project, one after another, each linked to its card like
  [a task from one card](#lanes-and-cards) and with the words that dialog starts with. In a shared session a ticked card can say who
  does it (`Nobody yet` until then). The sheet counts along (`Making 2 of 3 tasks…`, `Added` on a card's row). A card the Board refused
  stays with the reason and the button says `Try again`; one that someone else was quicker with says who. Closing the sheet stops
  nothing: what fails after that is said in the session's message line, and is still there when the sheet is opened again. Cards that
  have a task are not offered again: they stand under `Already on the Board`, and pressing one opens its task. When every card has one,
  the sheet says so and has no main button. `Send to…` sends the ticked ones to any app instead, and is the only button without the
  Board or for someone who can only look. There one card goes as one task; several go together as a list of tasks, so the chooser asks
  once.
- `Plan a follow-up` sends a new event, `Follow-up: <title>`, for the same weekday and time in the coming week, with what was decided or
  is still to do as its notes, each lane under its name. Schedule opens it filled in, and the person changes the time there.
- `Make a note`, `Put on a board`, `Make an app from this` and `Add to a task…`, as below.
- `Send to…` sends the recap as Markdown (kind, day and tally, then each lane that has cards) to an app picked in Mini's chooser:
  keep it as a note, ask the Agent, put it in a document.
- `Save as file` is here too.

**One card** goes on from its own menu: `Send to…` sends its words, with its label (`Risk: …`), titled with the session and its lane, and the
way back opens the session at that card. Who wrote or voted for it stays. With `Card stacks` (Labs) on, where the menu is full already,
it waits with `Make a task` and `Make an app from this` behind `Use this card`.

### Hand-offs to Canvas and Builder, and from them

One press hands a session's work to another app, with the same words and icons Canvas and Builder use
([cross-app flow](../design/cross-app-flow.md#canvas-creative-and-builder)). Nothing of who wrote or voted leaves Creative.

- `Put on a board` (`More`, and `What next`, once the board has cards) opens Canvas and puts the session there: the title,
  a frame per lane named for it, and a sticky note per card with its label word first (`Risk: …`), most votes first and
  `3 votes` on the note. While votes are hidden, no count goes and the cards keep the order they were written in.
- `Make an app from this` (`More`, `What next`, and each card's own `More`) opens Builder's Start screen with the prompt
  box filled in: for the session, a sentence and the cards as an outline, the lanes that say what to build first (Decided, To
  build, To change, Actions); for a card, its words. Builder makes nothing until the person presses `Make it` there.
- `Make a note` (`What next`) opens Notes' `Save to Notes` sheet with the session as a note: the title; the kind, day and
  tally; what the session came to (`Decided`, `To build` or `To change`); `Actions` as a checklist, each saying the lane it was
  written in (a meeting's Actions lane, and any card labelled `Action` that is not in `Done`); then the other lanes, with votes.
  Each card is in it once, lanes with no cards are left out, and `Reactions` and `Themes` follow when there are any. Notes
  saves nothing until the person presses Save there, and a new note keeps a link back to the session. Hidden votes stay out.
- `Add to a task…` (`More`, and `What next`) opens Board and asks which task keeps a link to this session. Only the
  session's title, its kind and the way back to it go, so it is there for a session with no cards yet, for one whose votes are
  hidden and for someone who can only look. Opened from the task weeks later, the session shows under the title and times the
  list has now: a link never puts an old title back. A link to one card (a task made
  from it) opens the session at that card, lit for a moment, also when the session is open already; one that is gone is said
  in one line.
- `Make a task` (a card's own `More`, or T) makes a task on the Board from one card, in a dialog here (see
  [Lanes and cards](#lanes-and-cards)). Its title, notes, who has it and its day go, as shown in the dialog, with the way back to
  the card, which the task keeps as a link; who wrote the card, its votes, its label and its answers do not.
- A session that is on a task says so beside its kind and in the recap's foot: `On the Board: Fix login · In progress · Priya`,
  or `On 3 tasks`, which opens the list. Pressing a task opens it on Board. Board is asked when the session opens and when the
  person comes back to it, never on a timer; with no task, no Board, or no answer, nothing shows.
- A session in a shared workspace or project is one of the team's shared items: Mini's own discussion of it, which stays after
  the session is over, and `Hand to a teammate` open it by its place in the list, as an invite link does. A session on this
  device only is never named, and one that is no longer in the list says so.
- When Canvas, Builder, Notes or Board is not installed or is turned off, the session says so in its message line, with what to do. Where
  Creative may not read the list of installed apps, it opens the other app anyway and its own line says nothing: the shell
  says so if the open is refused.
- `Start a session about this` (Canvas, with a frame or shapes selected) and `Get feedback in a session` (Builder) open the
  `Start a session about this` sheet here, over the list of sessions (a session that was open stays as it is, listed there, and
  comes back on `Cancel`): `From Canvas: <name>` with `Open in Canvas`, the title, the kind (Brainstorm unless
  the other app chose, Review from Builder) and the starting cards, each ticked so any can be left out. Nothing is added until
  `Start session`; `Cancel` changes nothing. Started, the kept cards go into the first lane as the person's own (`3 cards from
  Canvas added to Ideas.`), and the header says `From Canvas: <name>` with the way back for as long as Creative stays open.
  A send Creative cannot read, or one sent more than 10 minutes ago, is said on the list and offered nowhere; the same send is
  offered once.

### Into a session, from any app

Anything in Mini can put cards into a session, a new one or one already going. The apps that know Creative send them (Browser, Reader,
Articles, Notes, Agent, Board and Files, with `sendToSession` in the SDK), and `Send to…` anywhere, also in Mini's search bar, offers
`Add to a Creative session` for words and for a page. Creative then shows one sheet, `Add to a session`, over whatever is open:

- **What came.** `From Board: In review`, with `Open` when the thing it came from can be opened again. Under it, the cards as small
  paper cards, each ticked so any can be left out (`Leave all out` and `Take all` once there are more than four). Words sent with
  `Send to…` become cards: one for each list item and each paragraph, without the marks of Markdown, an item that was ticked as
  `Done: …`. A heading over them is the title, not a card; a `Source:` line that names a page says where the words came from. A page
  is one card: its title, else its site, and the start of its own words; its address is the button on the card's foot, not words on
  it. Anything but a web page's address is refused in words. At most 40 cards come at a time, and the sheet says how many more did
  not fit and how many are cut short.
- **Where.** One list: the session open now (`Open now`), those on now, then the ones nearest in time, four in all, with the rest
  behind `Show more`, and `New session`. The open session is chosen first, else one that is on, else a new one. For a session, choose
  the lane (the first one unless you change it); for a new one, the title and the kind. A session that has ended still takes cards,
  and the sheet says so; one you can only look at cannot be chosen to add to.
- **The one button** says what happens: `Add 3 cards` or `Start session`. Nothing is added before it is pressed; `Cancel` changes
  nothing. The cards land in the lane one after another as your own, with the notice `3 cards from Board added to Agenda.` and `Undo`
  for the whole step. A card whose words and source are on the board already is not added again, and the notice says how many were.

A send is offered once, so a layout put back does not ask again; pressing `Send to…` again does. A hand-off older than 10 minutes, or
a send Creative cannot use, is said on the list. While the list is view-only the
sheet says so and adds nothing.

### Labs: Cards light up with votes

Off by default. Turn it on in Settings › Labs (`Cards light up with votes`) or in Creative's own settings. Cards then glow in the session's colour as they gather votes, in four steps against the most-voted card on the board, which is always the brightest; the count stays in words on the vote button. A vote that lands flicks the card once. The first three people who voted show as small faces on the card's top edge, in the colour they have in the header (a steady colour of their own if they are not here), with `+N` for the rest; the faces are pictures only, since the vote button and the card's menu already say the names. While any card has a vote, `More` adds `Dim cards without votes`: on your screen only, the cards nobody voted for fade back so the lit ones stand out; a dim card comes back under the pointer or the keyboard, and the card on screen is never dimmed. While a session's votes are hidden the lights stay off and the faces are not shown, since either would tell what the counts hide; they come on when the votes are shown. Under reduced motion there is no flick and the faces simply appear; under forced colours a lit card keeps an edge that thickens with its light.

### Labs: Catch up on a session

Off by default. Turn it on in Settings › Labs (`Catch up on a session`) or in Creative's own settings. Opening a session you have been in before shows one quiet line over the board: the faces of who added things, then `Since you were here: 3 new cards and 5 votes, from Asha and Ben.` The new cards are marked `New`, and cards with new votes say how many (`2 new votes`). `Show me` walks through them one at a time in board order: each press brings the next card into sight (its lane first on a narrow window), lights a ring round it for a moment and says it in the status line, while the keyboard stays on the button; the button then reads `Next (2 of 3)`, and `Done` closes the line. The `X` dismisses it at once. Only other people's cards and votes count, cards that have since left the board are skipped, and while the votes are hidden they are left out of the line and the marks. A first visit says nothing. When you were last here is kept on this device only (`src/kept.ts`), set when the board loads and again as you leave or hide the window; nothing is sent to anyone.

### Labs: Comment pins

Off by default. Turn it on in Settings › Labs (`Comment pins`) or in Creative's own settings. A `Comment` pill sits at the foot of a session's board, with the number of open comments beside it. Press it (or `C`), then choose a card or a spot in a lane, and write: a small pin in your colour drops there for everyone in the session, with a ripple where it lands. `C` on a card that has the keyboard comments on that card at once; `Escape` stops placing.

Open a pin to read its short thread and reply (`Enter` sends, `Shift+Enter` is a new line). Type `@` to mention someone: the names of people in the session and in the thread come up, and the person you mention sees the pin glow and gets a note. While someone is writing a reply, three dots show on the pin and `Ana is replying` in the thread. A new reply gives the pin a little wiggle and a dot until you read it. `Resolve` lets the pin go in a burst of its colour and takes it off the board; it stays in the list, where `Open again` brings it back. A thread only you wrote in can be deleted.

A pin on a card sits on the card's corner and follows it when it moves lane; a pin on a spot keeps its place in its lane. Pins closer than a fingertip gather into one round bubble with their count, which fans them out when pressed, and pins a lane has scrolled away wait at its edge (`2 comments below`). The number beside `Comment` opens the list of every comment, ones that mention you or have news first, with the resolved ones behind `Show resolved`. Comments are kept in a room of their own beside the session (`p.<session>`); which ones you have read is kept on this device only.

### Labs: Card reactions

Off by default. Turn it on in Settings › Labs (`Card reactions`) or in Creative's own settings. Each card gets a `React` button beside its vote (it shows with the card's menu: under the pointer, with the keyboard in the card, and always on touch). It opens one row of the same five marks a live session's reactions use, Agree, Applause, Love, Laugh and Not sure, so a session has one set of reactions; Left and Right move along the row as well as Up and Down. A reaction shows as a small pill under the card's text with its count; yours is pressed and on the session's colour. Pointing at a pill says who reacted (`Agree: Asha, Ben and you`), and a screen reader hears the same with what pressing does (`Press to add yours.`, `Press to take yours back.`). Pressing a pill adds yours or takes it back, and the status line says so. Reactions are kept apart from the votes: they never count toward a vote limit or the order by votes. While the votes are hidden, each person sees only their own reactions, because a heart can give a favourite away as surely as a count; everyone's come back when the votes are shown. A deleted card takes its reactions with it, and its Undo brings them back. People who can only read the board see the pills but cannot press them.

The recap then gives a few small awards under `Most votes`, headed `Reactions`: for each mark, the card with clearly the most of it (`Most loved`, `Most laughs`, `Most agreed with`, `Most applause`, `Most doubts`), with how many people gave it. A tie names nobody, and a card can win more than one. `Copy summary` and `Save as file` add the same as a `Reactions` section after the lanes. While the votes are hidden there are no awards, in the recap or the summary.

### Labs: Card stacks

Off by default. Turn it on in Settings › Labs (`Card stacks`) or in Creative's own settings. After a busy session a lane often holds several cards that say much the same thing; a stack puts them in one pile under one card, so the lane reads as a few themes, the way sticky notes are grouped on a wall afterwards. To make one, drag a card onto the middle of another (the card under the pointer shows a dashed ring and `Stack here`; over its top or bottom edge the lane takes the card as before), or open the card's menu and pick `Stack onto`, which lists the other cards in the lane, nearest first. A card stacked onto a card that is already in a stack joins that stack, and a stack dropped on another card goes in whole, so a stack is always one card on top and a pile under it. A stack stays in its lane; stacking onto a card in another lane moves the cards there.

The top card shows the edges of the cards under it and a small `2 more like this` button; a screen reader also hears the votes of the whole stack (`3 votes in this stack`, left out while the votes are hidden). Pressing it opens the stack in place: the cards under it follow the top card, set in a little, and pressing it again closes it. Open stacks are yours alone. Each card keeps its own votes, reactions and label. The menu of a card in a stack has `Take out of the stack`, and the top card's menu has `Spread out the stack`; the status line says what happened. A card going into a closed stack slides up under the top card, so you see where it went. Deleting the top card leaves the cards under it on their own, and its Undo puts the stack back; deleting a card in a stack takes it out, and Undo puts it back in. People who can only read the board see stacks and can open them, but not change them. On touch, cards are stacked from the menu.

A stack can carry a name, the theme its cards share. The top card's menu has `Name the stack` (`Rename the stack` once it has one); a short field opens on the card, Enter or `Save` keeps the name, Escape leaves it as it was, and saving it empty takes the name off. The name sits above the top card's words with the stack mark, so it reads as the pile's theme rather than the card's. The recap lists every stack under `Themes`, the ones with the most votes first, then the biggest: its name (or its top card's words while it has none), its lane, how many cards it holds and their votes, which are left out while the votes are hidden. `Copy summary` adds the same list as a `## Themes` section. A name belongs to its top card: deleting that card takes the name with it, and Undo brings both back.

### Labs: Session marks

Off by default. Turn it on in Settings › Labs (`Session marks`) or in Creative's own settings. Each session gets a small mark of its own: a mirrored field of glyphs drawn from the session, in the colour of its kind, with the kind's own glyphs (a brainstorm sparks, a meeting is rings, a build is blocks, a review is lines). Two sessions seldom look alike, and a session looks the same on every device. The mark leads each row on the list and sits beside the title inside the session.

The mark fills in as the board does: one glyph lights for each card, so an empty session is an unlit outline and a session with fifteen cards or more is a full, glowing face. Inside a session the glyph lights the moment a card lands. The list shows each session as full as it was when you last looked at it on this device (kept for the 80 sessions you looked at most recently); a session you have not opened here shows its whole face. The mark also says where the session is in time: a live session's glyphs twinkle, one still to come is faint, and a finished one is still, with no glow. The words beside it (`Live`, the kind, the time) stay as they were, so the mark is never the only signal, and screen readers skip it. Reduced motion stops the twinkle and the coming-up motion.

The idea comes from vibrant.design's [ASCII Glow Focus Cards](https://vibrant.design/feed/kratz70-ascii-glow-focus-cards) by Sean Galt, whose cards carry a glowing generated glyph picture; nothing is copied.

### Labs: Writing round

Off by default. Turn it on in Settings › Labs (`Writing round`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can start a few quiet minutes of writing from More › `Writing round`: `Write for 3 minutes`, `5 minutes` or `10 minutes`. The round is kept in the session, so everyone with the lab on sees it.

While the round is on, the cards other people write in it wait face down at the foot of their lane, in a small pile of card backs that says how many and from whom (`3 cards face down, from Ben and Asha`), never what they say. Your own cards show as usual, and so do cards written before the round. The lane you are writing in is lit warm, like the one desk lamp left on, and the rest of the board dims a little. A line above the board says `Writing round`, how full it is (`7 cards from 3 people so far`) and the time left as a clock; a thin lamp line drains as the time goes and warms in the last half minute. Screen readers hear the time left in words. Whoever runs the session can press `Finish now`, or `Finish the writing round` in More.

When the time is up, the face-down cards turn over into their lanes one after another, in the order they were written, and the session hears it once: `The round is over. 7 cards from 3 people turned over.` Reduced motion shows them at once. Face down is a courtesy, not a lock: the cards are in the session as always, and anyone with the lab off sees them while the round is on.

The idea comes from vibrant.design's [Letterfield Lamp-Lit Writing](https://vibrant.design/feed/sfggeag-letterfield-lamp-lit-writing) by Anirudh Pareek, a warm writing surface where only the words being written are lit; nothing is copied. Mini takes it from one writer to a group: everyone writes on their own before anyone reads, so the first idea in the room does not pull the others towards it.

### Labs: Playful sessions

Off by default. Turn it on in Settings › Labs (`Playful sessions`) or in Creative's own settings. It changes how a live session's reactions and greetings look; nothing new is saved to the board.

A reaction rises from the card its sender is looking at, or from the foot of the board when they are on no card, with their initials on a small chip in their colour. Each kind moves its own way: Agree nods, Applause claps, Love floats up slowly, Laugh wobbles and Not sure tilts and hesitates. The same person sending the same reaction again within a moment and a half does not stack another mark: the one mark pops and counts up (`×2`, `×3`, up to `×9`). At most six marks are in the air at once.

When several people send the same reaction within a couple of seconds (three, or everyone when fewer are here), the separate marks give way to a chorus: one larger mark in the middle of the board, ringed with a dot in each person's colour, with a line under it (`Chorus: 3 people, Applause`). The same reaction cannot start another chorus for a few seconds after.

More › `Wave at everyone` (shown while someone else is here) waves at the room. A small stack of notes at the foot of the screen, at most three, says who waved (`Ben waved at you · Wave back`, `Ben waved at everyone · Wave back`) and who just arrived (`Asha is here · Wave hello`), and says `You waved at everyone` when you wave. A wave that answers yours within twenty seconds is a high five: `You and Ben high-fived`, with two hands meeting, and no button, so two people cannot wave at each other for ever. Each note goes by itself after a few seconds, and stays while the pointer or the keyboard is on it.

More › `Say something` (shown while someone else is here) opens one small field at the foot of the screen: `Say something at your card`. While you write, three dots in your colour sit on the card you are on for everyone; `Say it` or Enter puts your words (one line, at most 80 characters) in a small bubble on that card, or at the foot of the board when you are on no card, for seven seconds. Escape closes the field and takes the dots down, and the keyboard goes back where it was. Nothing said is kept; a screen reader hears each person's note once (`Ben says: Ship it`).

The board celebrates a few group moments: everyone here has added a card (`Everyone's in: all 4 of you have added a card`), everyone here has voted (not while the votes are hidden), and 10, 25, 50 and 100 cards. One line appears at the top with a small spark, and a handful of tiny cards in the colours of the people here pop out of it and tumble away. Each moment shows once per visit, only when a card or a vote makes it true, never for what the board already had when it opened or because someone left. A wave is shared for six seconds and then taken down; people already waving when you open the session are not announced.

More › `Play sounds` (a checked row, off until you turn it on, kept on this device only) adds soft sounds. Each person has a note of their own, taken from their colour in a five-note scale, so a room of reactions plays as a small tune: Agree is a soft pluck, Applause two quick taps, Love a warm rising pair, Laugh three bouncing notes and Not sure a falling bend, and a combo climbs one step with each press. A chorus is everyone's notes at once, a group moment everyone's notes rising one after another, a wave a small hello, a high five two bright taps and a note at a card one soft tick. Turning sounds on plays one hello so you hear what you chose. The sounds are quiet and short, at most one every 90 ms, never while the window is hidden, and silent where there is no audio. Sounds are made on the device; there is no audio file.

Under reduced motion nothing moves: the board's still line says who reacted, a chorus is one still line, the notes, bubbles and writing dots appear and go without moving, and a moment is its line alone. A screen reader hears each note and each chorus once. The marks and the chorus take no pointer, so they never get in the way of the cards.

The idea comes from Vinny's live-building prototype, "Apps made together", where people wave, react and see each other at work; Creative takes it further by putting each reaction where its sender is and letting the room answer together.

### Labs: Move cards by holding them

Off by default. Turn it on in Settings › Labs (`Move cards by holding them`) or in Creative's own settings. It is for touch screens, where a card cannot be dragged.

Rest a finger on a card for about a third of a second. A soft ring gathers round the card while you hold, then it lifts: a copy of it follows your finger a little larger, with a deeper shadow, leaning into the way you move, and the card left in the lane dims. The phone gives one short tap where it can. Lanes the card can go to light up as they do for a mouse drag, and the one under your finger shows `Drop here`.

- Let go over another lane to move the card there, at the end of the lane. Let go in its own lane, or anywhere else, to put it back; the copy springs home.
- With one lane at a time (760 px wide or less), hold the card over another lane's tab for a moment, or at the left or right side of the screen, and that lane opens under your finger. Letting go on a tab moves the card into that lane, and the copy shrinks into the tab.
- Near the top or bottom of the board it scrolls, faster nearer the edge.
- With Card stacks on, the middle of another card puts it into that card's stack (dashed outline), as dropping one card on another does with a mouse.
- A finger that moves before the hold is a scroll or a lane swipe, as before, and picks nothing up. Holding a button, a field or a card being edited does nothing new, and a second finger lets the press go.

A screen reader hears what was picked up and where it went (`Picked up “Try a shorter standup”…`, `Moved to Shortlist.`, `Shortlist is open.`, `Put back.`). Under reduced motion the copy follows without leaning, the board does not scroll by itself, and it goes when you let go, without flying. In forced colours the target tab and card are outlined in the system highlight.

### Labs: Live sessions from the Schedule

Off by default. Turn it on in Settings › Labs (`Live sessions from the Schedule`) or in Creative's own settings. It reads Schedule's planned live events and nothing else. Without Schedule the row says so in a line (`Planned live sessions show here once Schedule is installed and turned on.`), and if Creative has not yet been allowed to read them, the line points to Requests. The rest of Creative is unchanged.

Live events planned in Schedule for the next two weeks show at the top of the list of sessions, under `Coming up live`, as a row of tickets. Each ticket has a stub with the day, the title, the kind of session, the host, `Repeats` for a repeating event and `You're invited` when you are on its list. The tickets arrive one after another along the row. A ticket warms up as its start nears: a thin fuse along its foot burns down over the last hour, the ticket breathes gently in the last ten minutes, and it lights up in the session's kind colour once it starts, with `Go in` (or `Hop in` once it is under way). The ticket's own session drops out of `Coming up` below, so nothing is listed twice.

Under a ticket, `I'm in`, `Maybe` and `Can't make it` answer for you (the host is not asked), and the faces of who is going sit beside a line such as `Ana, Kenji and 3 more are in · 1 maybe`. A face that joins while you look drops in. Your answer punches a hole in the ticket and turns into a pill with `Change`; in the last ten minutes, `Go in early` appears. Each person writes only their own answer; the others in the same place see it, and it is not sent anywhere else.

`Plan a live session` opens Schedule's new event, already marked live and set to the kind you last started; you choose the title, the time and who to invite there. People who can only read the Schedule see a line saying so instead.

Five minutes before a session you host, are invited to, or said `I'm in` or `Maybe` to, a quiet bar slides down (`Design review starts in 5 min`, with `Asha hosts · 2 others are in` under it) and `Go in early`. When it starts, the same bar turns in place: the bell gives way to the live dot, and it says `Design review is starting`, with `Go in` taking you straight into the session. Each nudge comes once, even after a reload, slides back up when closed with its own button, and never shows while you are already in that session. `Can't make it` means no nudge. Under reduced motion the tickets and the bar do not move, and the fuse is a still line.

The idea comes from the build-alongs in Vinny's "Apps made together" prototype, a host, a time and an RSVP; Creative takes it further by letting a planned session warm up on its ticket as the start nears, and by giving the moment it starts its own place.

### Labs: Sessions in your other projects

Off by default. Turn it on in Settings › Labs (`Sessions in your other projects`) or in Creative's own settings. When you have other projects or workspaces, a quiet button sits under the list of sessions: `Look in your other projects`, with `Reads the lists of sessions there, once, when you press` beside it. A search that matches nothing here offers the same button beside `Clear search`, and keeps the words you typed. Nothing is read before the press, and nothing is read again until you press `Look again`.

The press opens a section, `In your other projects`, with one group for each place that has sessions: the project's name with its organisation and workspace beside it (`Launch plan`, `Acme · Design`), a workspace with its organisation, or a workspace on this device with `On this device`. A session on now comes first, with `Live` and `Join`, then the ones coming up, then the newest; a place shows four, then `Show N more`. The end of each heading says what is happening there: `1 live now`, else `Next: tomorrow 10:00`, else `Last: 2 days ago`. With a mouse those words come out, and the place's name turns to full ink, when you point at the place or move the keyboard into it; on touch and for screen readers they are always there. The places come in one after another, a beat apart; under reduced motion they are simply there.

The list's search and its kind chips go over these rows too, and the search field shows once there are more than 8 sessions here and there together. `Unfinished` leaves them out, because a half-written card is known only for the sessions here. Pressing a session takes you to its project and opens it there, by the title and kind the list there has now (`Opening one takes you to its project.`). View-only members can look and open too.

What could not be read is said at the foot (`2 places could not be read.` with `Try again`), and so is a look that stopped at the first places. While you are presenting, or someone is beside you, the section says so and shows nothing. `Put away` closes it and gives the keyboard back to the button. Putting it away, moving to another project or workspace, opening a session or turning the lab off forgets everything it read: nothing is kept on this device or in Creative's storage, and nothing is written in the other places. What comes back is read as strictly as the list here, so a malformed entry never shows.

The idea comes from vibrant.design's [Scrolling World Clock List](https://vibrant.design/feed/tjt6iz3-scrolling-world-clock-list) by Swami, a quiet list of places where pointing at one brings out what the time is there; nothing is copied.

### Labs: Invite people to a session

Off by default. Turn it on in Settings › Labs (`Invite people to a session`) or in Creative's own settings. A session in a shared workspace or project shows `Invite` beside the people at the top. It opens a sheet with a QR code, one line on who can join (`Anyone in Studio can join with this link.`), the link with `Copy link`, `Copy invite message` (the session's name, how to open it and the link, ready for a chat) and `Show to the room`, which fills the window with a large code, the session's name in its kind's colour and how many people are already here, for a shared screen or a projector; Escape or `Done` goes back to the sheet. The code draws itself as round dots that ripple out from the middle, the three corner eyes landing last; under reduced motion it is simply there. The code is dark on light paper in both themes, so cameras can read it. A session on this device only has no `Invite`, because nobody else could open it.

The link is Mini's own deep link, `mini://open?app=dev.mini.creative&view=main&session=…&ws=…` (`prj=…` for a project's session). It names the session and where it lives, never its title or cards. Pasted into Mini's search, it opens that session for someone already in that workspace or project, with the title the list there has; for anyone else the shell says `That link is for a workspace you are not in.` A session that is no longer in the list says so on the list, and nothing opens. Opening a session by its link never adds it to the list or changes it. Links clicked outside Mini do not open Creative yet, so the hint under the link says to paste it into Mini's search.

**Knock first.** At the foot of the invite sheet, `Knock first` closes the door: everyone already in the session stays in, and anyone who arrives later meets a door instead of the board. The door has a little round window with the faces of who is inside, the host's name (`Hana asks people to knock`) and `Knock`. A knock shakes the door three times, with a ring going out at each, and the host sees a chip under the header, `Lou is at the door`, whose face nods in the same rhythm, with `Not now` and `Let in`; two or more knocking show as a count with `Let everyone in`. Let in swings the door open on its hinge onto the board (`You're in`). Not now tells them `Not just yet` and holds the Knock button for 20 seconds. A person who joined as a guest is marked `Guest` on the chip and, at the door, told that they can look and react while the workspace decides whether they can add cards. Escape or `Back to sessions` leaves the door.

The door travels in presence (`creative.door` from the host, `creative.knock` from whoever knocks), so nothing is written to the board or the list, and it opens again when the host leaves or unticks it. It is a courtesy, not a lock, and the sheet says so: anyone who can open the session can still read its cards. A door someone closed is honoured even by people who have not turned the lab on, so the ask reaches everyone; only a host with the lab on can close one. Under reduced motion nothing shakes or swings.

**Hop in.** This one is on for everyone, with or without the Labs switch. A session opened from a row on Home, a ticket from the Schedule (`Go in`, `Hop in`, `Go in early`) or the starting-now bar grows out of what was pressed: the screen opens from that row's box to the whole window, and a soft ring spreads from where it was, so the eye follows the row into the room (`hop.ts`). Under reduced motion, or with motion off, nothing is kept and the session slides in or simply appears as before. A press older than a second and a half is not used, so a slow open lands without a hop.

### Labs: Life on the lane tabs

Off by default. Turn it on in Settings › Labs (`Life on the lane tabs`) or in Creative's own settings. It changes only the lane tabs of a narrow window (one lane at a time); a wide window shows every lane and is unchanged.

- **Who is there:** in a live session, a hidden lane's tab shows a small face in each person's colour, with their shape and initials, for everyone on a card in that lane (two, then `+N`). Faces overlap like a stack of chips and move from tab to tab as people move.
- **What is new:** when someone else adds cards to a lane you cannot see, its tab shows how many (`+2`, up to `9+`) in the session's colour, popping each time it grows. Opening the lane clears it. Your own cards, and cards added to the lane you have open, never count. A card that is deleted or moved on stops counting.

A screen reader hears each tab's name, its cards, what is new and who is there (`Shortlist, 5 cards, 2 new, Amy Park here`), and one line when cards arrive out of sight (`2 new cards in Shortlist.`). Under reduced motion nothing pops. In forced colours the faces and the count are outlined.


### Labs: Within thumb reach

Off by default. Turn it on in Settings › Labs (`Within thumb reach`) or in Creative's own settings. It shows only in a narrow window (one lane at a time); a wide window is unchanged.

On a phone held in one hand the top of the screen is the hardest to reach, and that is where the lane tabs and the live bar sit. A small dock rests at the foot of the screen instead, clear of the home indicator:

- **The lanes either side:** one press goes back or on (`Back to Ideas`, `On to Shortlist`). At the first or last lane that button is dimmed. The tabs stay at the top for reading.
- **Add a card:** the lane's own wording and its name (`Add an idea · Ideas`); a press takes you to that lane's add field, wherever it is in a long lane. Someone who can only look sees the lane's name instead.
- **A dot per lane:** the shown lane's dot stretches long, and with `Life on the lane tabs` on, a hidden lane with cards new to you glows in the session's colour.
- **Raise hand:** once the live session has started.

The dock rises in once, the lane's name slides in from the side the lane came from, and the dock steps down out of the way while you write or edit a card or carry one, coming back when you are done. Every target is at least 44 px. Under reduced motion nothing moves; in forced colours the dock and its dots are outlined. In a right-to-left language the arrows turn round.

### Messages

The session shows one message at a time at the top, the most pressing first: a room that could not open, then `Undo`, then a failed change, then being offline (`You are offline. Changes are kept on this device and sent when you are back online.`), then a quiet confirmation, then cards that are done on the Board. That last one also waits for a card draft, `Catch up on a session` and the line from last time. While the link is down, a `Reconnecting` pill shows over the board, then `Back online` for 2 seconds. A board that takes more than 250 ms to load shows three placeholder lanes.

### What happens to your writing

Nothing typed is lost silently.

- **A failed add** shows the text in a `Card draft` banner to copy, with why (`Could not confirm this card was added. Check the board before adding it again.`), and `N more to review` when there are several.
- **A failed edit** opens the card's edit again with what was written, so Save can be pressed again.
- **A failed vote, move or delete** says so in one line; doing the same thing again to the same card puts the line away. A failed delete also takes its Undo away.
- **A card someone else changes while you edit it** shows `This card changed.` with the new text, and Save waits.
- **A card someone else moves while you edit it** (in another tab or by another person) opens in its new lane with your draft. On a phone it stays in the lane you are looking at, with `This card moved to <lane>.`, until you close the edit.
- **A card someone else deletes while you edit it** leaves your draft to copy: `This card was deleted while you were editing it. Copy your draft if you still need it.`

### For screen readers

The session has one hidden status line. It says what a key press did (`Voted for …`, `Moved to Agenda.`, `Saved …`), `The session has started.` and `The session has ended.` to everyone, and `The host put a card on screen.` with the card's text to everyone but the host. Reactions are said once per burst (`Amy reacted`). Time left is said only when it becomes `Almost out of time` and `Time is up`.

### Reduced motion and high contrast

Under reduced motion (the system setting or Mini's own), nothing slides, eases or floats: cards, notices, the stage and the recap simply appear, a deleted card simply goes, lists do not scroll on their own while dragging, and a reaction shows as one still line (`Amy reacted`) for 2 seconds. Under forced colours, each mark, chip, dot, pressed vote, pressed `Raise hand`, drop line and the card on screen keeps an edge or fill in a system colour.

## Keyboard

### The list of sessions

| Key | What it does |
| --- | --- |
| N | Go to the title in `New session`, to name one |
| `/` | Go to `Search sessions` (only when the search shows) |
| `?` | Show the keyboard shortcuts |
| Escape | In the search, clear it |
| Arrow keys | In the kind choice, choose another kind |
| Enter | In `New session`, start the session |

### A session

| Key | Where | What it does |
| --- | --- | --- |
| `/` | Anywhere outside a field | Go to the add field of the first lane shown |
| S | Anywhere outside a field | Go to `Find a card` (only when it shows) |
| Enter | `Find a card` | Go to the first card found |
| Escape | `Find a card` | Clear the words, then the label |
| `?` | Anywhere outside a field | Show the keyboard shortcuts (also in `More`) |
| Enter | Add field or card edit | Add the card, or save the edit |
| Shift+Enter | Add field or card edit | New line |
| Escape | Add field | Clear what is typed; again on an empty field, leave it |
| Escape | Card edit | Cancel the edit; the keyboard goes back to the card |
| Up, Down | On a card | Previous or next card in the lane |
| Left, Right | On a card | Nearest card in the next lane that has cards (mirrored right to left) |
| Ctrl+C (Command+C on a Mac) | On a card, with no words selected | Copy its words |
| Ctrl+A (Command+A on a Mac) | On a card | Select every card in its lane |
| Ctrl+Z (Command+Z on a Mac) | Outside a field, while a notice offers `Undo`, here and on the list | Undo the latest step |
| X | On a card | Select it, or let it go; with Shift, every card from the last one pressed in its lane |
| O | On a card that says where it came from | Open the page, PDF, note or task it came from |
| V | On a card | Vote, or take your vote back |
| E | On a card | Edit |
| L | On a card | Next label: Idea, Question, Risk, Action, none |
| A | On a card that asks something | Answer it, or change your answer |
| Enter | Answer | Send it |
| Escape | Answer | Cancel; the keyboard goes back to the card |
| T | On a card, with the Board app installed | Make a task from it, or open its task |
| `1`, `2`, `3` | On a card | Move it to the first, second or third lane, with `Undo` for 6 seconds; the keyboard goes with it |
| Alt+↑, Alt+↓ (Option on a Mac) | On a card, while the lanes go by when cards were written | Put it one place up or down in its lane, with `Undo` for 6 seconds |
| Delete or Backspace | On a card | Delete it, with `Undo` for 6 seconds |
| F | Anywhere outside a field, while a card is on screen | Open or close Full view |
| Escape | While cards are selected | Clear the selection |
| Escape | Full view | Close it |
| C | On a card, or anywhere outside a field (Comment pins, Labs) | Comment on the card, or start placing a comment pin |
| F2 | On the title, or on a session's row in the list | Rename |
| Escape | Renaming | Cancel |
| Left, Right, Home, End | Lane tabs | Show another lane |
| Escape | While dragging a card | Put it back |
| Escape | People | Return to what opened it |

A lane is one Tab stop: Tab lands on the last card focused there, or its first card. Apart from Ctrl+A, Ctrl+C, Shift+X and Alt with Up or Down, the card keys never act with a modifier held; none acts in a field or while a menu or dialog is open. These keys are read from one list (`src/shortcuts.ts`), which the `Keyboard shortcuts` sheet shows; `test/session-voting.test.tsx` checks that every key there is in this table. Once someone reaches a card from the keyboard, a line under the board says `Arrow keys move between cards. V votes, E edits, L labels, X selects, 1 to 3 pick the lane` (view-only: `Arrow keys move between cards`); using the pointer puts it away.

## Rules for contributors

Creative's tests hold most of these; keep them when changing it.

- **Draft protection.** Never drop text a person typed. Card edits and renames are written with `room.patch(id, change, base)` against the value the edit started from, so a newer change by someone else is not overwritten. Open edits live in the session (`CardActions.kept` and `keep`), not in the card, so they outlive a move or a delete. Failed adds and orphaned edits go to the `Card draft` banner. Words in an add field outlive the session's screen: `App.tsx` keeps them (`unsent`, by session and lane, in memory only) until they are added, cleared, or the person or workspace changes. Drafts are retired when the room is replaced, turns read-only, closes or loses access.
- **Focus never falls off the page.** Each screen calls `useKeepFocus(screen, recover)` (`src/keepFocus.ts`). When what had the keyboard leaves and nothing else took it, `recover` picks a sensible place nearby. A new thing that can take focus and then disappear needs a case there.
- **Lists that reorder use `useFlipSettled`** (`src/flipSettled.ts`), not the kit's `useFlip` directly, so a card or row still playing its entrance is measured where it will rest.
- **Notices at the top of a screen go in a `NoticeSlot`** (`src/undo.tsx`), so the screen eases down to make room and back up when the notice goes. One message at a time.
- **Keep views.** The board is built with `keepViews(previous, boardOf(...))` (`src/model.ts`), and `CardItem` and `LaneColumn` are memoised, so a vote or a new card redraws one or two cards. Keep card props and the `act` object stable.
- **Reduced motion, twice.** Every animation or transition that moves something is turned off both in `@media (prefers-reduced-motion: reduce)` and under `:root[data-motion="reduced"]` (Mini's own setting). In script, motion runs only when `motionLevel() === "full"`.
- **Forced colours.** A custom mark drawn by a wash, shadow or fill keeps an edge or fill in a system colour under `@media (forced-colors: active)`.
- **Tokens only.** Spacing uses the kit's `--sp-*` tokens (a 1px hairline aside); font sizes, weights, line heights, radii, shadows and colours use kit tokens too. `test/a11y-tokens.test.tsx` and `pnpm lint:style` check this.
- **Touch.** Dragging starts only from a mouse or pen (`grabbable`), and no card is draggable when touch is the only pointer (`useTouchOnly`). Targets on a coarse pointer are at least 44 px.
- **Kept on this device.** Creative's frame has no storage of its own: `localStorage` and `sessionStorage` throw there. Small choices (the kind last chosen, a session's card order, sounds, when you were last in a session, what you have read) go through `onDevice` in `src/kept.ts`, which keeps them in `mini.kv` for each person in each workspace.
- **Where a card came from.** `Card.source` is read with `sourceOn` and nothing else, and a new card's source goes through `CardSources.keep`: in a shared session only what `teamSource` lets through is written on the card or shown from it. A PDF's path, a note's id and a chat's id never reach the room.
- **Words.** Plain words, no codenames or ids as labels, no exclamation marks. Lines that tests read are exported constants in `src/Session.tsx` (for example `CARD_KEYS`, `EDIT_GONE`, `STAGE_LABEL`); change them there.

## Where this lives in the code

| Feature | Files |
| --- | --- |
| Opening a session, handover from other apps | `apps/creative/src/App.tsx`, `model.ts` (`parseParams`) |
| The list of sessions, search, start cards | `apps/creative/src/Home.tsx`, `model.ts` |
| Board, cards, drag, stage, Full view, recap | `apps/creative/src/Session.tsx`, `model.ts` |
| Find a card | `apps/creative/src/FindCards.tsx`, `model.ts` (`findCards`), `Session.tsx` (`lanesFound`) |
| Voting rules, labels | `apps/creative/src/model.ts` (`rulesOf`, `votesLeft`, `veil`, `LABELS`), `Session.tsx` (`VoteMeter`) |
| Keyboard shortcuts sheet | `apps/creative/src/shortcuts.ts`, `KeyboardSheet.tsx` |
| Into a session from any app | `apps/creative/src/arrivals.ts` (what a send puts on the sheet, which cards are new, words) over the kit's `ui/kit/src/sentIn.ts` (reading words and pages from any app), `sessionChoices.ts` (which sessions, a look into one), `AddToSession.tsx`, `addToSession.css`, `cardsSent.ts` (onto the board), `App.tsx`; the senders' side in `sdk/js/src/sessionCards.ts` |
| Where a card came from | `apps/creative/src/cardSource.ts` (reading one, what a team may have, words, opening it, what is kept on this device), `SourceChip.tsx`, `sourceChip.css` |
| Save as file | `apps/creative/src/saveFile.ts` |
| Add and edit field | `apps/creative/src/CardField.tsx` |
| Answers on a card | `apps/creative/src/answers.ts` (which cards ask, what is open, words), `answerItems.ts` (what the room holds), `CardAnswers.tsx`, `answers.css` |
| A task from a card, and where it stands | `apps/creative/src/cardTaskItems.ts` (what the room holds), `cardTasks.ts` (making it once, reading the Board, words), `CardTask.tsx` (the chip, the dialog), `cardTask.css` |
| Cards that are done on the Board | `apps/creative/src/doneOnBoard.ts` (which cards, words), `Session.tsx` (the line, `moveMany`) |
| Carry on from last time | `apps/creative/src/lastTime.ts` (which session, which cards, once for everyone), `lastTimeTasks.ts` (what the Board says of them, the writes), `LastTimeLine.tsx`, `Session.tsx` (`bringLast`) |
| Several cards into tasks, and what came of them | `apps/creative/src/MakeTasks.tsx` (the sheet, and the making that goes on without it), `taskRun.ts` (one after another, its words), `taskOutcome.ts` (the recap and its copies) |
| What waits in a session, on the list | `apps/creative/src/waitingFor.ts` (the line, reading the rooms), `WaitingLine.tsx`, `landing.ts` (opening on it) |
| Lane tabs, swipe, touch-only | `apps/creative/src/LaneSwitch.tsx` |
| Title and save word | `apps/creative/src/SessionTitle.tsx` |
| Who is here, reactions, Reconnecting | `apps/creative/src/PeopleHere.tsx`, `liveSignals.tsx`, `Reconnecting.tsx` |
| Several cards at once | `apps/creative/src/picked.ts`, `PickedBar.tsx`, `Session.tsx` (`changeMany`, `moveMany`, `labelMany`, `removeMany`) |
| Order of a lane's cards by hand | `apps/creative/src/places.ts`, `Session.tsx` (`putAfter`) |
| Duplicate a session | `apps/creative/src/duplicate.ts`, `Home.tsx` |
| Small choices kept on this device | `apps/creative/src/kept.ts`, `App.tsx` (`openKept`), `main.tsx` |
| What a person sent on, in the recap | `apps/creative/src/cameOf.ts` (what is kept, its words), `RecapSent.tsx` |
| Unfinished cards kept on this device | `apps/creative/src/unfinished.ts`, `App.tsx`, `Session.tsx` |
| Undo and notices | `apps/creative/src/undo.tsx`, `slide.ts` |
| Focus and list motion helpers | `apps/creative/src/keepFocus.ts`, `flipSettled.ts`, `cardLeave.ts` |
| Live bar and People list | `ui/kit/src/live.tsx` |
| Cards light up with votes (Labs) | `apps/creative/src/lightUp.ts`, `Session.tsx`, `styles.css` |
| Catch up on a session (Labs) | `apps/creative/src/catchUp.ts`, `Session.tsx`, `styles.css` |
| Card reactions (Labs) | `apps/creative/src/reactions.ts`, `model.ts` (`reactionsOf`), `Session.tsx`, `styles.css` |
| Card stacks (Labs) | `apps/creative/src/stacks.ts` (stacks, names, `themesOf`), `model.ts` (`Stack`, `StackName`, `removalOf`), `cardLeave.ts`, `Session.tsx`, `styles.css` |
| Session marks (Labs) | `apps/creative/src/marks.ts` (the glyph field, `litCount`, `markWhen`, what is kept per session), `SessionMark.tsx`, `Home.tsx`, `Session.tsx`, `styles.css` |
| Comment pins (Labs) | `apps/creative/src/pins.ts` (pins and replies, threads, mentions, gathering close pins, what you have read), `PinBoard.tsx` (the layer over the lanes, the `Comment` pill, a thread, the list), `pins.css`, `Session.tsx` (one mount, `data-lane`) |
| Writing round (Labs) | `apps/creative/src/round.ts` (the round entry, which cards are face down, piles, counts and words), `RoundBar.tsx`, `model.ts` (`Item`, validation), `Session.tsx`, `styles.css` |
| Sessions in your other projects (Labs) | `apps/creative/src/elsewhere.ts` (reading the answer, place names, `momentWords`, what is said), `ElsewhereList.tsx` (`useElsewhere`, the button, the section), `elsewhere.css`, `Home.tsx`; the reading is the shell's, through `mini.places` (`sdk/js/src/places.ts`) |
| Invite people to a session (Labs) | `apps/creative/src/invite.ts` (the link, what it may carry, who can join), `InviteSheet.tsx`, `door.ts` and `KnockDoor.tsx` (Knock first), `door.css`, `invite.css`, `hop.ts` (Hop in, on for everyone), `App.tsx` (opening by link), `Session.tsx`; the shell's copy of the link rules in `ui/shell/src/state/openLink.ts`; the QR encoder in `ui/kit/src/qr.ts` |
| Playful sessions (Labs) | `apps/creative/src/play.ts` (combos, chorus, waves, notes, moments and their words), `PlayLayer.tsx`, `PlayMore.tsx` (Say and moments), `playSound.ts` (the notes and cues, on or off on this device), `play.css`, `liveExtra.ts` (shares several live extras at once), `liveSignals.tsx`, `Session.tsx` |
| Move cards by holding them (Labs) | `apps/creative/src/holdMove.ts` (targets, paging, scrolling, lean and words), `HoldCarry.tsx` (the touch path and the copy that follows the finger), `holdMove.css`, `LaneSwitch.tsx` (no swipe while a card is carried), `Session.tsx` |
| Live sessions from the Schedule (Labs) | `apps/creative/src/liveAhead.ts` (reading Schedule's answer, warmth, answers, nudges), `LiveTickets.tsx`, `liveAhead.css`, `App.tsx`, `Home.tsx`; Schedule's side: `apps/schedule/src/liveAhead.ts` (action `schedule.live.upcoming.v1`), `planLive.ts` |
| Life on the lane tabs (Labs) | `apps/creative/src/laneLife.ts` (who is in each lane, what is new, words), `LaneLifeWatch.tsx` (follows the board and the live session), `laneLife.css`, `LaneSwitch.tsx` (draws it in each tab), `Session.tsx` |
| Within thumb reach (Labs) | `apps/creative/src/thumbReach.ts` (what the dock offers, dots, slide side), `ThumbDock.tsx` (draws it, Raise hand), `thumbDock.css`, `Session.tsx` |
| Styles | `apps/creative/src/styles.css` |
| Tests | `apps/creative/test/` |
