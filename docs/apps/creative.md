# Creative

A per-app guide for Creative, in the style of [`canvas.md`](canvas.md). It describes what Creative on this branch does, how to reach each feature, every keyboard shortcut, and the rules a contributor must keep. Controls are named as the app shows them, in `code` style.

Creative runs live sessions for a workspace or project. One screen lists the sessions; the other is one session, a board of cards that people sort into lanes and vote on while they are together.

A few words used throughout. A **session** is one board with its own room. Its **kind** (`Meeting`, `Brainstorm`, `Build session` or `Review`) decides the three lanes it starts with. A **card** is one short piece of text in a lane. The **live session** is what starting a session adds: a host, a timer, raised hands, reactions and one card put on screen for everyone. A **view-only** member can read the board and the recap, and copy, but cannot write.

## The list of sessions

The first screen is headed `Creative`, with `Live sessions in <project or workspace>` under it (`Live sessions on this device` in a personal workspace).

- **Sections.** `On now` (sessions from the Schedule whose time is now), `Coming up` (soonest first) and `Earlier` (most recent first). A session started here has no times and counts from when it was made.
- **Rows.** Each row shows the title, the kind with its icon, and when: a planned session says `In 12 min` with its times once it starts within the hour, before that `Today`, `Tomorrow` or its date (the exact date is in the tooltip). A session on now also says `Live`, how long it has left (`12 min left`) and `Join`. A session where you left a card half written, new or being edited, says `Unfinished card` (kept on this device, see Adding). At the end of a row, `More for <title>` opens its menu. `Rename` changes the title in place (F2 on the row does too; Enter or `Save` keeps the title, Escape or `Cancel` does not); if someone else renames it meanwhile, your words stay and Save waits. `Duplicate without cards` adds `Copy of <title>`: the same kind, the same lanes with their names, colours and order, the same voting rules and, on this device, the same order of the cards, but no cards and no times. `Remove from this list` takes it off. View-only members have no menu.
- **Pins, groups and the archive.** The row's menu puts the list in order. `Pin` (P on the row) keeps a session under `Pinned`, near the top: only you see your pins, on this device, and people who can only look can pin too. `Add to a group…` puts it under a named group with a colour, and `New group` over the list makes one: a sheet with its name, its colour and every session to tick. `Archive` (A on the row) puts a session that is over away, under `Archived` at the foot of the list, closed until you open it, and `Bring back` returns it. Groups and the archive are shared: the sheet and the menu say `everyone in <workspace or project>`, and in a personal workspace they are on this device. Pinning is undone by the same press; every other step here shows a notice with `Undo` for 6 seconds, which takes back only what nobody changed meanwhile. Each session shows in one place: `On now`, `Pinned`, `Coming up`, its group, `Earlier`, then `Archived`. So a session that is on now or still to come is never hidden, also when it was archived and planned again; a group says `1 more is shown above`, and a row that stands outside its group names it. A group folds away by its name, on this device, and its `⋯` changes it, archives its sessions or removes it (its sessions stay). With a mouse a row can be dragged onto a group, `Pinned`, `Earlier` or `Archived`. When three or more sessions of a long `Earlier` ended over a month ago, `Archive 12 older than a month` puts them away in one step.
- **List or gallery.** `List` and `Gallery` over the sessions choose how they show, remembered on this device. In the gallery each session is a tile with a small picture of its real board: its own lanes with their names, colours and order, and its first cards with their words, label colours, pictures and votes. A picture is read when it comes into sight, without showing you in the session, and again while a session is on now. It says less than the board: cards of a writing round or a breakout table show their backs until everyone may read them, also your own; hidden votes leave no trace; a card the host hid or one in the Parking lot is left out; no name is ever drawn. A board that is closed to you, or that cannot be read, says `Open it to see the board`.
- **What waits.** Under that, a row may say one thing in one muted line, the most personal first: `Ben mentioned you` (Comment pins), `Your question was answered`, `2 questions open` (asked by others and not answered yet), or `4 new cards since you looked`. When nothing waits, the line says what the session came to: `3 decided, 5 actions` (a brainstorm), `4 actions` (a meeting), `2 done, 3 to build` (a build session), `4 to change, 2 questions` (a review), or `12 cards` when it has come to nothing yet. What you wrote yourself never counts. Opening the session from such a row goes to that comment or question. The newest 8 sessions are read, without showing you in them, when the list shows and not while it is out of sight. When you last looked is kept on this device.
- **Decisions and actions.** Once there is a session, one row over the list opens `Decisions and actions` (D outside a field does too): what every session of this workspace or project came to, on a screen of its own over the list.
  - **What is in it.** One row for each card that something came of: `Decisions` (a brainstorm's Decided, and what was agreed together), `Actions` (a meeting's Actions, cards labelled `Action`, action items, and a build session's cards, which say `To build`, `Building` or `Done`), `Questions` (with the first answer, once there is one) and `Changes` (a review's To change). A card counts once, as the session's own line counts it. An action that a later session on the list brought in is there and not twice.
  - **The numbers** at the top say how many there are of each, and how many are still open. Pressing one shows only that kind.
  - **Finding something.** The search takes the words of a card, its answers, a person or a session's title (`/` goes to it). Beside it: a person (who wrote it, has it, or is named in it as the one doing it, as in `Priya to call them`), `Still open` or `Done`, the last 7, 30 or 90 days, and the groups: by session, by person or by type, which this device remembers. In a narrow pane these wait behind `Filters`.
  - **Going to a card.** A press on a row opens its session at that card, and `All sessions` there comes back to the row, with the search and filters as they were. A press on a session's title opens the session.
  - **Tasks.** A card that has a task says where it stands on the Board (`Priya · In progress · Fri`, `Done`), and opens it. The others have `Make a task` (T on the row), which opens the sheet of [What next](#what-next) with that card. Pressing the mark at the start of a row selects it (X on the row; Shift takes all between), and `Make tasks` makes one of each selected card, from as many sessions as they are in. Decisions can become tasks too.
  - **Copy** puts what is shown, or what is selected, on the clipboard as a list with a heading for each session, a box for what is to be done, ticked once it is, who has its task, and the answers. As in every copy, who wrote a card and how many voted for it are not in it.
  - **What stays private.** Each row is as that session's board would show it to you: no votes, and no order made from them, while they are hidden; nobody's name on a card written with names off, not even yours; and no card that is face down, hidden by the host, parked, or at another breakout table. A running session that you were asked to leave, or that takes nobody new, gives nothing.
  - **How it reads.** The sessions are read without showing you in them, three at a time, the newest first, 60 to begin with and 60 more with `Read older sessions`. The rows show as they come. It reads again when you come back to it after a minute, or from a session, and never on a timer; what was read is kept in this window only.
- **In Mini's sidebar.** Each session is a row under Creative, with its kind. A planned one also says when, and stays true while Creative is closed: `In 5 min`, then `On now · 12 min left`, and nothing about time once it is over. The row does not say what the session came to, but it carries it: the line of What waits (`3 decided, 5 actions`) and the words of up to 12 cards behind it (what was decided, the actions, what is done and to build, what to change), for Mini's search and home page. It is worked out when a session's cards are read for this list and while the session is open, a few seconds after they change, and kept on this device until the session leaves the list. Cards face down in a writing round are left out, and while votes are hidden the order is the one the cards were written in. A press on a row opens the session, also when Creative has to start first.
  A pinned session stays in sight there, an archived one has no row, and a row's own menu offers `Pin`, `Archive for everyone` (`Archive` in a personal workspace) and `Bring back`.
- **On Mini's home page.** A session from the Schedule that is on now or starts within 15 minutes is also a row under `Right now` on Mini's home page, with `Join` while it is on, also while Creative is closed (`docs/design/home.md`).
- **Long lists.** A section shows 8 rows, then `Show N more`. Once the list holds more than 8 sessions a `Search sessions` field appears. It matches every word of the query in a title or the name of its group, in any order, ignoring case and accents; a search that leaves 16 rows or fewer shows them all, and one that finds archived sessions opens `Archived`. Under the search, chips narrow the list to one kind (when it holds more than one), and `Unfinished` to the sessions where you left a card half written (when there are any). Escape clears the words, then the chips.
- **From Mini's search.** The command bar (⌘K) finds this workspace's sessions by title, by kind and by what they came to, also while Creative is closed, under `Creative sessions` with when they are and what they came to (`On now · 12 min left · Brainstorm`, `Brainstorm · 3 decided, 5 actions · Yesterday`). One found by something it decided says that first (`Go with the blue theme · Brainstorm · Yesterday`), after those found by their title, and the detail beside the list shows the line and its points. `in sessions` or `in creative` before the words looks only there. A phrase about when finds them too: `sessions from yesterday`, `brainstorms last week`, `retro sessions from last month`, `sessions tomorrow` (what is on or planned first, the soonest leading), and `what did I do yesterday` lists the sessions of that day. A session goes by its start, or by when it was made if it has none. `reviews from monday` finds review sessions beside notes and files with that word. It reads the rows Creative shows in Mini's sidebar (`ui/shell/src/state/liveSessions.ts`), so Creative needs no action for it, and it finds the same 60 sessions Creative sends the sidebar. Archived ones are among them (the last 15 at least): they come after the others and say `Archived`.
- **With Mini's Agent.** Off by default. With `Let Mini's Agent work with my sessions` on, in Creative's own settings, you can ask the Agent `which sessions did I have this week?`, `what did we decide about pricing?`, `what is still to do from my meetings?`, `start a retro with these three points`, `put this in Decided`. It finds and reads your sessions, lists what came of them, starts one, adds up to 20 cards at a time, and moves or labels a card; it never changes a card's words. Each change shows at once in a session that is open and can be undone, unless somebody changed the same thing since. What it reads goes to the AI model that answers you.
  - **What it is not told.** Cards that lie face down (it hears only how many), hidden votes, cards the host hid or that are in the Parking lot, and every name.
  - **Where.** Only sessions in a personal workspace, on this device. In a shared one it says that it cannot look, and nothing is read. No other app, agent or command line is let in.
- **Starting a session.** Type a title in `New session` and press `Open session` (`Starting…` while it works). The field's placeholder suggests a title such as `Brainstorm · Dec 16`; pressing `Open session` with the field empty uses it. The kind stands under the title and follows its words as they are typed: `Retro` or `Design review` is a review, `Decide on a venue` or `Offsite ideas` a brainstorm, `Hack day` a build session, `Weekly sync` a meeting (`kindFromWords.ts`, English words). A kind you choose yourself stays until the title is empty again, and only a kind you chose is remembered on this device. N outside a field goes to the title, which shows a small `N` while it is empty.
- **From `new` in Mini's launcher.** `new session Pricing ideas`, `new brainstorm …` (or `new workshop …`), `new review …`, `new retro …` and `new build session …` open this list with the title and the kind filled in and the cursor after the title. Nothing is started, and nobody is told, until you press `Open session`; the kind that came with it is not remembered as your usual one. It comes as the view param `begin: { title?, kind? }` (`handoff.ts` `readBegin`), used once: Mini takes it off the pane once Creative has it, so a layout that comes back does not fill the form again.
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

On the right: who is here (up to four faces, then `+N`, which opens People), the connection pill, and `More`. `More` holds, when they apply: `Copy summary`, `Put on a board`, `Make an app from this`, `Add to a task…` (see Hand-offs below), `Show votes` (while votes are hidden, for whoever runs the session), `Show people` or `Hide people`, `Voting` (for whoever runs the session), `Keyboard shortcuts`, and, once a card has a vote and votes are not hidden, the order `Oldest first` or `Most votes first`, which this device remembers for each session. It shows at most ten rows: with several Labs on, the ones used least wait behind `More for this session`, and when more than ten wait there they stand under a few names (`Do something together`, `Talk and join in`, `Set up the room`, `See the cards another way`, `Keep and share`, `Find and shortcuts`), one open at a time.

### Lanes and cards

Each kind starts with three lanes, which people can make their own (see [Your own lanes](#your-own-lanes)). A card sent from somewhere else goes in the first:

| Kind | Lanes |
| --- | --- |
| Meeting | Agenda, Notes, Actions |
| Brainstorm | Ideas, Shortlist, Decided |
| Build session | To build, Building, Done |
| Review | Works well, Questions, To change |

- **Adding.** Each lane has an add field at its foot (`Add an idea` and so on). Enter adds the card and keeps the keyboard in the field; Shift+Enter starts a new line, which the line under the field says until a first card has been sent from this device with it in sight. The field grows to about six lines. Escape leaves the field and keeps the words in it (`Kept as a draft`). A lane whose field holds unsent words and is out of use stands level with the ones beside it. A card holds up to 500 characters, and the field counts down from 20 left. Pasting a list offers `Add N cards`, one card per line, in the order of the list, without its bullets, numbers or tick boxes (a line with only a mark is left out). A long list goes in groups of 25 (`Add the first 25 of 40 cards`, then `Add the last 15 cards`), and what is left stays in the field. `3 cards added` then shows with `Undo` for 6 seconds, which takes that group off again as one step and puts the list back in the field; a card someone has changed or voted on meanwhile stays, and the notice says so. Enter adds what is in the field as one card, unless the list is too long for one card: then it adds the cards. Words typed and not added yet are still in the field when you go to the list, or to another session, and come back; so is an edit of a card that you have not saved or cancelled, open on its card. Escape closes an edit and keeps what you changed: the card reads as it did, with `Kept your change` under its words for you alone, and that line or `Edit` opens your words again; `Cancel` lets go of them. They are kept when Creative is closed too, on this device only and for you alone: another account that signs in here does not see them. They are forgotten once added or cancelled, when the session has left the list, and after 30 days without a change. If the card was deleted meanwhile, your words show in a notice to copy. A card whose words are on the board already (whatever the capitals, spaces and the mark at the end) is added all the same, and a notice says `“Hack week” is already in Shortlist`, with `Show it` and `Undo`: in a brainstorm for any lane, in the other kinds for the same lane, and never while a round is written face down. Where the page scrolls as one (a narrow window), the field stays at the foot of the pane while its lane is in sight.
- **First cards.** While the board has no cards, some lanes offer suggested first cards (for a brainstorm, `What if we…?`). One press adds it as an ordinary card. Once the board has a card, an empty lane shows one quiet line saying what belongs in it.
- **Carry on from last time.** In a workspace or project, a session that opens empty offers what the last ended session of its kind (one with the same title first) left to do: the cards of a meeting's Actions lane, and cards labelled `Action` that are not in Done. One line says `Last time, on 17 December: 3 actions`, with `Bring them in` and a way to put it away, for you on this device. Actions whose task is done on the Board stay behind, and the line says so: `3 actions still open, 2 done on the Board`, or `Everything from last time is done on the Board` with nothing to bring. The line waits a short moment for the Board and changes if the answer comes later; without the Board, or without an answer, every action is offered. Each card comes into the lane it was in, with its label, its writer's name, the day (`From 17 December`) and its task, so the new card shows where the same task stands and nobody makes a second one. The task's own link on the Board still opens the earlier session's card. However many people press, the cards come once, at most 40 (fewer when most of them have a task: 50 writes in all). `3 actions added` shows with `Undo` for 6 seconds, which takes the cards and their links off again; a card someone has changed, answered or made a new task from stays. The earlier session's recap says which session took an action up.
- **On a card.** Its label, if it has one, the author, the vote button with its count, and the card's `⋯` menu. Marks may show: `On screen`, `New` (someone else just added it, for 3 seconds), `Moved here`, `Top` (the clear leader by votes in a lane of 3 cards or more; under `Most votes first`, `1`, `2` and `3` on the first three instead, never on cards with as many votes as another) and `Saved`. A selected card says `Selected` in their place, and one on screen `On screen`, so only one shows at a time. A long card folds behind `Show more`.
- **Links.** A web address in a card's words reads as its site and page (`github.com › pull 474`) and opens when pressed; the whole address is in the tooltip, in the field when the card is edited, and in every copy. A link pasted with its page's name goes in as the name, then the address.
- **The card menu.** The `⋯` button opens it, and so does a right click on the card (on its links, on marked words and while it is being edited the browser's own menu stays). Who voted (`Voted by Asha, Ben and 4 others`), which opens their names with their pictures, as holding the vote button for a moment does; then `Put on screen` or `Take off screen` (the host, while the session runs), `Edit`, `Details`, `Copy` (its words, and what its details say) and `Select`, `Label`, `Move to <lane>` for each other lane (with more than three of them, one `Move to` that opens the list of lanes), `Make a task` or `Open its task` (where the Board app is installed), `Make an app from this`, `Send to…`, and `Delete`. On a card selected with others, the menu says `3 cards selected` and holds what acts on all of them: `Copy`, `Unselect`, `Label`, `Move to <lane>` and `Delete 3 cards`.
- **Labels.** A card can carry one label: `Idea`, `Question`, `Risk` or `Action`. It shows at the top of the card as a small chip with its icon and word (colour is never the only signal). `Label` in the card menu opens the four labels and `No label` in place, with `Back`; L on a card steps to the next label and, after `Action`, back to none. `Labelled as Risk` then shows with `Undo` for 6 seconds in the same place as other undos; Undo gives the card the label it had before, also when L was pressed several times. The summary and the recap name each card's label. Cards written before labels existed have none.
- **Answering a question.** A card in a review's Questions lane, or labelled `Question` in any session, has an `Answer` button for people who can write (A does the same). The answer stays on the card with its writer's name and time (`Ben: Yes, both sizes`), for everyone, as it is sent. Each person has one answer a card, which only they can change or remove (`Answer removed`, with `Undo`). A card shows three answers and yours, then `Show 2 more answers`. An answered card says `Answered` at its top, beside its label, and its lane says `2 still open` while some wait. If a send fails, the card says why and keeps the words; if someone deletes the card meanwhile, they come back as a draft to copy. An answer to a question Builder asked goes back to Builder, without a name.
- **Details.** `Details` in the card menu, or D on the card, opens the whole card in one window: its words, picture and label, when it was written, its votes, and who else has it in front of them. See [A card's details](#a-cards-details).
- **Where a card came from.** A card made from something in another app (see Into a session below) has a small button on its foot with that app's icon and a few words: the site of a page (`example.com`), `Board` for a task, `Notes`, the page of a PDF (`p. 3`), else the app's name. Pressing it, or O on the card, opens the thing again, at the passage where it can (`Open where this came from: Fix login, Board`); people who can only look have it too. When the app is not installed or is turned off, the session says so in its message line. A card made from a Board task shows where that task stands instead (see A task from a card, next), in one button for both, once the Board has said so. It stays with the card when it is edited, moved, deleted and put back, or carried on from last time. In a shared session only a page's address and a task of the team's Board are on the card for everyone; where the other cards came from is kept on this device, for the person who added them.
- **A task from a card.** `Make a task` in the card menu (T on the card) opens a small dialog: `What needs doing` holds the card's first line, `Who` and `When` are optional, and `Notes` hold the rest of the card and the session it came from. `Who` and `When` start with what the card says: `Priya to send the deck by Friday` or `@Priya` is for Priya, `I'll send the deck` is for whoever wrote the card (never for whoever presses), and `Friday`, `tomorrow`, `Jan 5` and the like count from the day the card was written. Only somebody the Board lists there is filled in, by their id or their exact name, and never a day that is past; where the words leave a doubt, both stay empty. Both can be changed or cleared, and once you have changed anything in the dialog, nothing more is filled in. A card that is an action item (Labs) starts with that item's owner and day instead. The title keeps all the card's words. `Create task` puts it on the Board of the session's workspace or project. The card then says who has the task, where it stands and when it is due, for everyone: `Priya · In progress · Fri`, `To do` when nobody has it, `Done` with a tick, or `Task` when the Board does not say. Pressing it, `Open its task` or T opens the task. A card that came from a Board task has that task already: it says where the task stands, `Open its task` is there in place of `Make a task`, and the recap, `Make tasks…`, `Done on the Board` and Carry on from last time go by it too. While the Board has not said, or when it no longer has the task, the card keeps its plain `Board` button; once the task was deleted, a new one can be made. A card has one task, however many people press at once: while someone is making it, the dialog says who. Creative asks the Board when the session opens, when a card gets a task and when the person comes back, never on a timer. A task deleted on the Board leaves no mark, and the card can become a task again. Deleting the card leaves the task on the Board, and Undo brings the link back. Someone who can only look can open a task and make none. In a personal workspace the task goes on this device's own Board, without `Who`. Without the Board app nothing of this shows.
- **When a card is planned.** Once words sent from a card (`Send to…`) became an event on the Schedule, the card says when it is, beside its task: `Thu, Dec 31, 3:00 PM`. Pressing it opens Schedule at that event. How it stays right, and who sees it, is as for a session's follow-up (see [What next](#what-next)). Deleting the card takes this off and leaves the event on the Schedule; Undo brings it back.
- **Done on the Board.** In a build session, when cards in `To build` or `Building` have a task that is done on the Board, one line at the top says `2 cards are done on the Board`, with `Move them to Done`. Pressing it moves those cards alone (also out of a stack), as one step with `Undo`. Nothing moves by itself, and moving a card in Creative changes nothing on the Board. The X puts the line away until you open the session again. Someone who can only look sees the line without the button. The other kinds have no lane for what is finished, so nothing shows there.
- **Keys.** With the keyboard on a card, 1, 2, 3 and so on moves it to that lane, Delete deletes it, and Ctrl+C (Command+C on a Mac) copies its words, for people who can only look too; the card says `Copied` (see [Keyboard](#keyboard)).
- **Editing and Undo.** A saved edit shows `Card changed` with `Undo` for 6 seconds, which puts the earlier words back; if someone else has changed or deleted the card meanwhile, their change stays and the notice says so. In a session the notice lies over the foot of the board, so nothing moves when it comes and goes; in a narrow pane it stays in sight as the page scrolls.
- **Several cards at once.** Ctrl (Command on a Mac) and a press on a card, X on it, a finger resting on it, or `Select` in its menu selects it; Shift and a press selects every card between it and the last one pressed in its lane. Ctrl+A (Command+A) on a card selects its whole lane, and Shift with Up or Down takes the selection on card by card, or back. While any card is selected, a plain press on another selects it too. A selected card says `Selected`, and a bar under the board says `3 cards selected`, with `Move to`, `Label`, `Make tasks` (the sheet of [What next](#what-next), with only these cards, all ticked), `Vote`, `Send to`, `Copy` (a list, one line a card), `Delete` and an X that clears the selection, as Escape does. What does not fit on its one line waits under `⋯`. `Vote` gives each selected card one vote, if you have enough left (otherwise it gives none and says how many you have); once all of them have your vote it says `Voted`, and pressing it takes the votes back. `Move to` lists the lanes, each with the mark it has on the board, without one that all of them are in already. It also holds `Copy to another session`: the six other sessions nearest to now, and one press copies the cards there with their labels, their details, their days on the timeline and who wrote them, in the same lane where that session has it, a lane people made included, and in its first lane otherwise. A day that a task or an action item keeps stays with it. Votes and answers stay behind, and the notice that says so offers `Open`, which goes to that session, and `Undo`, which takes the copies off again. Dragging one of them, and the keys 1 to 3, V, L, Delete and Ctrl+C on one of them, act on all of them. Each step is one step with one `Undo`; a card someone has changed since stays as it is, and the notice says how many. Cards that a search hides are left alone. Someone who can only look can select and copy.
- **Delete and Undo.** `Card deleted` with `Undo` for 6 seconds. Undo brings the card back with its votes, its details and its days on the timeline and gives it the keyboard. A deleted card, whoever deleted it, folds away where it stood (it fades and shrinks a little) while the cards under it close the gap; a card moved to another lane does not. A picture of the card does this, so nothing in it can be pressed or is read out, and when more than 3 cards go at once they simply go.
- **Moving and Undo.** A card moved to another lane, from its menu, with a key or dragged, shows `Card moved to <lane>` with `Undo` in the same place for 6 seconds. Undo moves it back, with the keyboard; a stack goes back whole (`Card stacks`, Labs). If someone else has moved or deleted the card meanwhile, their change stays and the notice says so. Only the latest step (a move, a delete, a label, an edit, a rename or a pasted list) can be undone.
- **Finding a card.** Once the board holds more than 12 cards, a `Find a card` search shows over the lanes (S goes to it), with one `Filter` button beside it: its menu holds each label in use, `Not answered yet` while a question waits for an answer, and each person who wrote a card, with their counts, and the button then says what is on (`Risk, Ben`), beside `Show all cards`. It matches every word in a card's text, its notes and checklist, or its writer's name, in any order, ignoring case and accents. The lanes then show only the cards that match, on your screen alone (`2 of 9` beside the lane, `3 of 24 cards match` under the search; `No matches in this lane` where there are none), and stacks lie flat. Enter goes to the first card found; Escape clears the words, then the filter. A press on a card's label, or on its writer's name, narrows the board to that at any size (`Show only Risk cards` in the card's menu does the same); with Shift, or once a card is selected, the press selects the card as before. A card you add meanwhile always shows. The recap and the summary stay whole. While something is looked for each lane starts at its top, and afterwards goes back to where it was read. `Filter` shows only when it can narrow the board, so not for the name of the one person who wrote it. Once a vote is cast, `Most votes first` stands beside it, a press on and a press off, and starts each lane at its top.
- **Drag.** With a mouse or a pen, a card can be dragged onto another lane. Lanes that take it are marked, the one under the pointer says `Drop here`, and a line shows where the card will stand: in the gap under the pointer while the lanes go by when cards were written, or where the votes put it under `Most votes first`. With several cards selected, the picture under the pointer says how many go (`3 cards`), and they land together. A lane's list scrolls when the card is held near its top or bottom. Escape calls the drag off. A drop is one step with one `Undo`, which gives back both the lane and the place, and the status line says `Moved to <lane>.`
- **Order.** A lane shows its cards in the order they were written. While it does (not under `Most votes first`, and not while a card is being looked for), a card can be dragged up or down its own lane, with a line where it will land, or moved one place with Alt+↑ and Alt+↓ (Option on a Mac). `Card moved in <lane>` shows with `Undo` for 6 seconds, also for several presses in a row on one card. Everyone sees the new order, a card written later still goes to the foot, and the recap and what is copied follow it among cards with as many votes. The place is kept in the room's arrangement (`place:<card>`, `src/places.ts`), not on the card, so an older copy of Creative reads the board as before and shows it as written.

### Size the work

A session can agree how big its cards are. `Size the work` in the session's `More` menu asks what sizes are measured in (`Points`, `Shirt sizes` or `Days`) and which cards to size: the selected ones when there are any, else the ones without a size. A table then opens above the board, for everyone in the session, and goes card by card.

- **Choose.** Everyone picks a size, or `?` for not sure, and can change it. Each person at the table shows that they have chosen, never what. Choosing the same size again takes the choice back.
- **Show the sizes.** Whoever runs the session turns every choice over at once, whenever they like. The row of sizes says how many chose each. When people differ by more than one step, the smallest and the largest are marked and named, since those two may know something the others do not. With names off, nobody is named.
- **Choose again** starts the same card over. `Keep 5 points and go on` gives the card the size that is picked in the row (at first the one most people chose, the larger of two that are level) and goes on. `Back` and `Skip` move without keeping anything, and `Undo` takes the last kept size back and returns to its card.
- **The end** adds it all up, lane by lane. `Done` closes the table; so do its ✕ and `Stop sizing` in the menu, at any time. Sizes that were kept stay.

One person alone does the same without the waiting: a choice shows at once, and Enter on it keeps it. Someone who can only look follows along, and nobody waits for them. Anyone can fold the table away on their own screen. By keyboard, the arrow keys go along the sizes and Tab goes to the buttons; Ctrl+Z (Command+Z) with the keyboard in the table takes back the last kept size.

A card shows its size in the line under its words. A lane says what its cards come to and how many have no size, and the recap says it for the session. The size goes with the card into the recap, the summary, what is copied or sent, a task, the report (and its spreadsheet, where points and days are numbers), and a copy in another session. A size can also be set, changed or taken off under `Size` in the card's details. A size goes with its card when that is deleted, and comes back with it.

A choice is in the session's room as soon as it is made, like a hidden vote: no screen shows it before the sizes are shown, but it is a courtesy and not a lock. The list of changes leaves the choices out.

### Timeline

P, `Timeline` in the session's `More` menu, or `Plan on a timeline` in `What next` shows the session's cards by when they happen in place of the lanes; `Lanes`, P or Escape goes back. It is a view for each person: nobody else's screen changes.

- **Which cards are on it.** The ones people put there: `Choose cards` lists the cards of the board by lane (the first time, a meeting's Actions and the like, and cards labelled `Action`, come ticked), and once the timeline is in use, `Put on the timeline` in a card's menu adds one. A card starts with the day and the person its words name (`Ben to print the signs by Tuesday`). A card with a Board task or an action item is on it by itself, until someone takes it off.
- **What a row says.** The card's words and lane, a bar from its first to its last day in the colour of whoever has it, their face and name, and `Late` once its last day is over and it is not done. A bar without an end fades out (`From Jan 7`); one nobody has is dashed; a done one has a tick. Cards go by date, by person or by lane, over days, weeks or months. `Today` comes back once today is out of sight.
- **No date yet.** Cards without a date wait under the days. Pressing one opens its panel, dragging one onto a day gives it that day, and a day its words name is one press away (`Jan 5?`).
- **Changing days.** With a mouse or pen, drag a bar to move it, or one of its ends to make it longer or shorter; Escape while dragging lets go. With the keyboard on a bar, the arrows move it a day (Page Up and Page Down a week), Shift with an arrow moves its end, Alt with an arrow its start, Up and Down go to the next card, and Delete takes it off. Several presses in a row are one step. Pressing a bar opens a panel with `Starts`, `Ends`, `Who has it`, `Show in the lanes`, `Open its task` and a way to take it off; that is the way with a finger too. Every change shows `Undo` for 6 seconds; if someone has changed that card's days since, theirs stay.
- **A date is kept once.** A card with a Board task is due when the task is and belongs to whoever has the task: both are shown here and changed on the Board. One with an action item has the item's day and person, and changing them here changes the item. Only the start, and the days of a card with neither, are kept on the timeline. A task or an action item made later from a card starts with its days and person.
- **Several people.** Everyone sees a change as it is made, and a card that someone else moved says `Moved by Asha` for a moment.
- **In a narrow window** it is a list, `Late`, `On now`, `Coming up`, `No date yet` and `Done`, each card with a small bar on the same days.
- **Who sees what.** It shows only cards this person's board shows, so what is face down, hidden, parked or at another table stays away. People who can only look see it and change nothing. A card written without a name never says who moved it.
- **Elsewhere.** On the board a card says its days under its words, and pressing them opens the timeline at it. Once somebody has put a card on the timeline, the recap has a small one with a way to open it, `Copy summary` and `Save as file` end with `## Timeline` (names and days, then what has no date), a report has a `Timeline` part with a bar for each card, its table has `Starts` and `Ends`, and Decisions and actions uses the day and the person. While names are off, the timeline does not say who just moved a card.

An older copy of Creative leaves these days out and shows everything else as before.

### A card's details

A card holds a line or two; what is behind it goes in its details. They open from `Details` in the card menu, with D on the card, or by pressing the marks a card with details carries: `2/5` with a small bar for its checklist, and `Notes`. A card without any looks as it always did.

- **Notes.** Up to 4,000 characters, stored as they are typed; the line at the foot says `Saving…`, then `Saved for everyone`. Several people can write in the same notes at once. Other people's words come in beside yours while the caret stays where you were, and where two people change the very same words both versions stay, so nobody's words are lost. Beside the heading stand who wrote last and when.
- **Checklist.** Up to 40 steps. Enter adds a step and keeps the keyboard in the field; pasting a list adds each line as a step. Press a step's words to change them, and clear them to take the step out. The handle at a step's start moves it: drag it with a mouse, a pen or a finger, or press Up and Down with the keyboard on it. Who ticked a step shows beside it. Once two steps are done, `Clear 2 done` takes them out.
- **Cover.** One of eight colours along the top of the card, or none, for everyone. A colour never says anything on its own.
- **Undo.** A step taken out, steps cleared and a changed cover show with `Undo` at the foot of the window for a few seconds, and Ctrl+Z (Command+Z on a Mac) outside a field does the same. If someone has changed it since, their change stays and the line says so.
- **The rest of the card is there too.** What people answered, with `Answer`; `Edit the words`, which goes to the card's own field on the board; `Make a task` or `Open its task`; and `Make a note`, which opens Notes with the card's words as the title and its notes and checklist in it.
- **People who can only look** open the same window with the marks or D, and read it. In a lane the host has locked (Keep the room calm, Labs) everyone does.
- **Where they go.** With the card, everywhere: Delete and its `Undo`, the removed cards of Undo together (Labs), a copy in another session, `Copy`, the recap and every copy of it, `Make a report…` and its table, the notes of a task made from the card, `Send to…`, and `Make an app from this`. `Find a card` looks in them. The recap on screen shows the notes short and up to six steps; the copies have all of it.
- **What stays private.** While names are off, and on a card without a name, who wrote notes or ticked a step is neither stored with them nor shown. A copy in another session says what was written and not by whom.
- **Offline, and when something fails.** Notes written offline wait on this device and are joined with what others wrote meanwhile. If they cannot be stored, the foot says `Your notes are not saved yet.` with `Try again`, and they are still there when the session is opened again. If someone deletes the card first, the words come back as a draft to copy.

Notes, the cover and each step are entries of their own in the session's room (`detailItems.ts`), not part of the card, so an older copy of Creative skips them and reads the board as before.

### Your own lanes

Whoever runs the session (the host while it runs, else anyone who can write) can change its lanes. Everyone sees the same lanes at once, each step is one step with `Undo` for 6 seconds, and an older copy of Creative reads the session as before.

- **The lane menu.** The `⋯` at the head of a lane holds `Rename`, its colour, `Move left`, `Move right`, `Add a lane after this`, `Edit lanes` and `Remove lane`. A lane locked by Keep the room calm (Labs) has none.
- **Name.** `Rename` turns the heading into a field, up to 32 characters. Enter or leaving it keeps the name, Escape does not. The add field then says `Add to <lane>`.
- **Colour.** Eight colours, or the session's own. A lane with a colour is a soft tray in it, with its cards resting on top, and wears it on its mark and count. A colour changes with no notice, as pressing another puts it back.
- **Order.** Drag a lane by its heading with a mouse, or use the menu. A tilted picture of the lane goes along, a hatched slot stays where it stood, and a line shows the side it will land on. The lanes then glide to their new places on every screen, and simply stand there under reduced motion.
- **A new lane.** The slim `+` beside the last lane opens a name and a colour nobody uses yet; the keyboard then goes to the new lane's add field. A session holds up to 8 lanes. With more than three, each keeps room for its words and the board scrolls sideways.
- **Removing one.** Its cards show in the lane beside it, and the notice says where: `Wild ideas removed. Its 3 cards are in Decided now.` `Undo` puts the lane and its cards back. The last lane cannot be removed.
- **Edit lanes.** One sheet with every lane: names, colours, order (drag a row by its handle, or use its arrows), a new lane, and `Removed lanes`, where `Bring back` returns a lane at any time, with the cards nobody has moved since. In a narrow window, the pencil beside the lane tabs opens it.

Lanes go with a duplicate and with a remix of the same kind. A saved template (Labs) keeps them too, and so does `Use this shape in another project` (Labs) where words may go: names, colours and order, without the lanes that were taken off (`src/laneShape.ts`). A lane is an entry `lane:<id>` in the room (`src/laneItems.ts`), and only for lanes people changed. Removing one writes no cards: its entry says which lane shows them, so nothing is lost when two people work at once.

### Voting

By default anyone who can write votes once on as many cards as they like. Whoever runs the session (the host while it runs, else anyone who can write) can change that in `More`, `Voting`:

- **A vote limit.** `No vote limit`, `3 votes each` or `5 votes each`. With a limit, a line above the board shows a dot for each vote (filled once given) and `2 votes left` in words. With none left, a vote not given is drawn dashed and stays pressable: pressing it says `You have used all 3 of your votes. Take one back to vote for another card.` in that line and to a screen reader, and votes nothing. A vote can always be taken back. A vote for a deleted card is free again; a limit lowered below the votes given leaves them where they are.
- **When a change does not get through.** A vote, a reaction, a label or a move that did not reach the session says so above the board, with `Try again`, which makes that change once more unless the board shows it already. A change that was refused has no such button.
- **Hidden votes.** `Hide votes until I show them` hides every count: each person's vote button says `Voted` on their own votes and nothing on the others, the header tally and `Top` marks leave votes out, the cards keep the order they were written in (`Most votes first` is not offered), and the recap and summary leave counts out. The line above the board says `Votes are hidden until they are shown.`, with `Show votes` for whoever runs the session (also in `More`). When they are shown, the counts roll in one card after another (not under reduced motion), and everyone hears `Votes are shown.`

The rules are one entry of the session's room (`rules`, validated in `model.ts`), so they reach everyone like a card does; the last person to set them wins. The room itself does not check who set them: the controls are offered only to whoever runs the session.

### One lane at a time

At 760 px wide or less, the board shows one lane at a time, with a row of lane tabs above it (each with its lane's mark and card count; the shown one scrolls into sight when they do not all fit). Swipe the board sideways with one finger to go to the next or previous lane. A card you move to another lane is followed there.
With `Life on the lane tabs` (Labs) on, the hidden lanes' tabs also show who is there and what is new.
With `Within thumb reach` (Labs) on, a small dock at the foot of the screen holds the lane before and after, `Add a card` and, once live, Raise hand.

### Touch

- A finger that rests on a card for about half a second selects it, and a tap then selects others; moving first scrolls or swipes. On a phone the bar takes the width of the screen, with how many are selected on one line and the steps under it. With `Move cards by holding them` (Labs) on, holding carries the card instead, and `Select` is in its menu.
- When a finger is the only pointer (no mouse, trackpad or pen), cards are not draggable; the card menu's `Move to` moves them. With `Move cards by holding them` (Labs) on, holding a card carries it.
- On a touch screen, every Creative control, the live bar's controls, the filter chips and the rows of the card, session and reactions menus are at least 44 by 44 px. The card menu button is always visible. In a narrow lane the vote and the menu move to their own line.
- When the on-screen keyboard opens, the add field or the card being edited is scrolled back into sight.

### The live session

The board works without starting anything. Above it, a section says `This session has not started.` For someone who can start it, `Start session` adds a timer, raised hands and reactions. Others read `The host starts it. You can add cards while you wait.` (or `The host starts it.` when view-only). If starting fails: `Could not start the session. Try again.`

Before it starts, the section reads `Starting adds a timer, raised hands and reactions.` Once the board holds cards it is one slim line, `This session has not started.` with the same button, so the cards have the room.

While it runs, the live bar shows `Live`, the kind and the running clock, and who hosts; the title is in the header above it. Everyone has `Raise hand` and `React` (five reactions behind one button). The host also has `Timer` and `End`, which asks `End for everyone?` with `End session` and `Keep going`. While the host is the only one here, in the first ten minutes of a session in a shared workspace or project, one line under the bar says `Only you are here so far.` with `Copy invite`, which copies a message with the session's link for people of that workspace; it goes when somebody comes, and the Invite lab's own button takes its place. When the host has left, someone can `Take over as host`. The raised-hands count opens People.

- **Timer and hands.** The host's timer and the number of raised hands stand in large figures, to be read from across a room. The last minute gives the timer a light wash and an edge, and screen readers hear `1 minute left` once; at the end it is one filled pill, `Time is up`. Nothing blinks.
- **Time left.** A session from the Schedule shows how long is left (`12 min left`) with a thin line that shrinks, then `Almost out of time` under 2 minutes (its clock icon breathes softly, never flashing) and `Time is up` at the end.
- **On screen.** The card the host puts on screen shows above the board under `On screen for everyone`, with `Full view` and, for the host, `Take off screen`. Another card put there fades in over the old one.
- **Full view.** Shows that card big over the whole window, with its vote. It follows the host. If the host takes the card off screen, Full view closes and says `The host took this card off screen.`
- **People.** A column beside the board (below it on a phone) lists everyone here, with `Hand up` beside raised hands. It shows while the session runs or someone else is here, unless the person chose otherwise in `More`.
- **Reactions.** A reaction from someone else rises near the board and fades, at most three at once.
- **The end.** The start section comes back as `This session has ended.`, with `What next` as its main button (see [What next](#what-next)); the host can also `Start again`.

### Recap

Once the board has cards, a folded `Recap` sits under it. Open, it shows `Most votes` (the three cards with the most votes, with their labels, lanes and counts), then `By lane`: each lane with its card count and its cards, most votes first, with labels and counts (five a lane, then `Show N more`, which opens the rest in place, and `Show fewer`), and the total. A press on a card in it, or the button the keyboard finds in its row, goes to that card on the board and lights it for a moment; so does a press on an action item there. `Back to the recap` then stands over the foot of the board until you are back at the row, or begin a new card: one press on it, or Escape on the card, returns to the very row. The small copy button beside a lane's count (`Copy Actions`) copies that lane alone, as it reads in the summary, and says `Copied Actions`. `Copy summary` copies a Markdown outline (title, kind and day, then each lane with its cards, most votes first, each with its label as `Risk: …`; a card in a meeting's Actions, or labelled `Action`, is a task with an empty box, `- [ ] …`, which Notes can tick; a card made from a web page has the page after its words, as a link named for the site; what people answered stands on a line each under its card; a lane without cards is left out) and reads `Copied`. If the clipboard is refused, it says `Could not copy. Select the text instead.` and selects the recap. `What next`, beside it until the session ends, opens one menu with what usually follows a session (see [What next](#what-next)). Its `Save as file` hands the same outline to the downloads as `<title>.md` (`Sent to your downloads`), or says `Could not save a file here. Copy the summary instead.` `Copy summary` in `More` copies the same outline. While votes are hidden, the recap and both outputs leave the counts out. When a session ends, the recap opens by itself once per session in each tab.

Once cards have become tasks, the open recap starts with what came of them, `On the Board: 2 of 5 tasks done` (`all 5 done` in the end), and each of those cards says where its task stands, `Ben · Doing` or `Done`, as its chip on the board does. Cards that ask for something (the ones `Make tasks…` ticks by itself) and have no task yet are counted in the same line, `On the Board: 2 of 5 tasks done · 3 more could be tasks`, and pressing that opens `Make tasks…`. Once the session has ended it is said without any task too: `3 cards could be tasks on the Board`. Only people who can make them, with the Board installed, see it, also while votes are hidden: the number says nothing of them. `Copy summary`, `Save as file`, a lane's copy and `Make a note` carry it: a card with a task has a box in any lane, ticked once it is done (`- [x] …`), and ends with who has it until then (`(Ben, Doing)`). The Board shows everyone there who has a task, so that name may go; who voted still never does, and `Send to…` leaves the names out. Without the Board, or while it has not said anything about a task, all of this reads as before.

Under it, quiet lines say what you sent on from the session yourself, each with `Open` for the app it went to: `Follow-up sent to Schedule, for Thu, Dec 31, 10:00 AM`, `Put on a board in Canvas`, `Recap sent to Notes`, and `5 tasks sent to Notes` where the Board is not used. They are for you alone, kept on this device by session (at most 6; the same thing sent to the same app again replaces its line), and hold which app, when and that line, never what was sent. What you then made of it there is that app's to say.

### Make a report

`Make a report…` makes a document of the session to keep or hand on. It is in the recap's `Send or save`, in `What next` at the top once the session has ended, and in the wrap-up (Labs). It opens a preview of the finished report beside what can be chosen, and follows the board while it is open. In a narrow pane `Preview` and `Choices` take turns.

- **What is in it.** The title, kind and day, with a small drawing of the board; an opening; the numbers; then the recap's own parts in the recap's own order (the lane the session leads to, `Actions` with who has each and by when, `Open questions`), the three cards with the most votes, who took part, and `All cards` lane by lane, with labels, notes, checklists, answers, links and pictures. What the Labs add comes in where they are on: action items, what was agreed together, choices that were weighed, themes and parked cards. A part with nothing in it is not offered, and each of the others has a box to leave it out.
- **The opening** starts as two or three plain sentences about what the session came to, and follows the board until the person writes their own. Their words are kept on this device for that session; `Use the suggested opening` lets go of them.
- **The look.** `Bright`, `Classic`, `Bold` or `Compact` (small, for few pages), in one of six colours. This device remembers the look, the colour and the boxes for the next report.
- **Taking it away.** `Print or save as PDF` (Ctrl+P, Command+P on a Mac) opens the computer's print window with only the report on the paper. `Save web page` hands one file to the downloads, `<title>.html`, that holds everything, runs no script, fetches nothing, fits a phone and follows a dark screen. `Save table` hands over `<title>.csv` with a row for each card, for a spreadsheet; words that look like a formula stay words. Where no print window can open, the web page is saved instead and a line says so.
- **What stays private.** The report reads the board as this person may read it, by the recap's rules. While votes are hidden it has no counts, no top cards and no order made from them, and says so. Cards that are face down for this person, or that the host has hidden, are left out; a line says how many are face down. Who voted is never in it. `Who wrote it` is off until the person asks for it, and a card written without a name reads `Anonymous`. Once a board has such a card, or names are off, the people are listed by name alone, without how much each of them wrote. Nothing is sent anywhere, and people who can only look can make one too.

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
  does it: it starts with the person the card says, as in that dialog, else `Nobody yet`. A day the card names stands beside it
  (`Fri, Jan 1`) and goes with the task, unless its small X leaves it out. The sheet counts along (`Making 2 of 3 tasks…`, `Added` on a card's row). A card the Board refused
  stays with the reason and the button says `Try again`; one that someone else was quicker with says who. Closing the sheet stops
  nothing: what fails after that is said in the session's message line, and is still there when the sheet is opened again. Cards that
  have a task are not offered again: they stand under `Already on the Board`, and pressing one opens its task. When every card has one,
  the sheet says so and has no main button. `Send to…` sends the ticked ones to any app instead, and is the only button without the
  Board or for someone who can only look. There one card goes as one task; several go together as a list of tasks, so the chooser asks
  once.
- `Plan on a timeline` shows the cards by when they happen (see [Timeline](#timeline)).
- `Plan a follow-up` sends a new event, `Follow-up: <title>`, for the same weekday and time in the coming week, with what was decided or
  is still to do as its notes, each lane under its name. Schedule opens it filled in, and the person changes the time there.
  Once it is on the Schedule, the session says when it is, beside its kind and in the recap's foot: `Follow-up Thu, Dec 31, 3:00 PM`,
  or `… and 1 more`, which opens the list. Pressing it opens Schedule at the event, and this row reads `Open the follow-up` and does
  the same. `Copy summary`, `Save as file` and `Make a note` say `Next: Thu, Dec 31, 3:00 PM` at the top.
  In a shared session everyone sees it: the first time the Schedule of whoever planned it says so, the session's room keeps the event's title
  and times, and from then on each person's own Schedule says where it is now. An event made for `Only me` shows to the person who
  made it alone, never goes into the room and is never copied. Schedule is asked when the session opens and when the person comes
  back to it, never on a timer. Without Schedule, or while it does not say, the title and times the room keeps show; an event it
  knows is gone, or that is over, does not. Someone who can only look sees all of this and writes nothing.
- `Make a note`, `Put on a board`, `Make an app from this` and `Add to a task…`, as below.
- `Send to…` sends the recap as Markdown (kind, day and tally, then each lane that has cards) to an app picked in Mini's chooser:
  keep it as a note, ask the Agent, put it in a document.
- `Save as file` is here too.

**One card** goes on from its own menu: `Send to…` sends its words, with its label (`Risk: …`), titled with the session and its lane, and the
way back opens the session at that card. Who wrote or voted for it stays. A card's
menu shows at most ten rows too; when more of them apply, the ones used least wait behind `More for this card`.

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
  hidden and after it has ended, but not for someone whose access to the team is view only, whose link Board refuses.
  Opened from the task weeks later, the session shows under the title and times the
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
  `Done: …`. A heading over them is the title, not a card; a `Source:` line that names a page says where the words came from, and the
  line in brackets that the PDF Reader closes with is left out. A page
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

With Creative open in several panes, what was sent goes to the pane with a session open in the same project, the one used last when there
are several, and not to a pane on the list; the sheet opens over that session and its window part gets the keyboard. With no such pane it
stays where it came. The panes talk through Mini on this computer only (`panes.ts`).

A send is offered once, so a layout put back does not ask again; pressing `Send to…` again does. A hand-off older than 10 minutes, or
a send Creative cannot use, is said on the list. While the list is view-only the
sheet says so and adds nothing.

### Bring in from inside a session

The other way round: without leaving the session, `Bring in from other apps…` in `More` (B, or in the session's commands) opens a sheet of what the
project's other apps have, for anyone who can write on the board.

- **What there is to pick.** A search on top, then `Tasks` (the Board's open tasks, with who has each and its column; done ones come up
  in a search, last), `Notes` (the title and when it was edited; a search looks through the text too) and `Pages` (Browser's open
  pages, then its bookmarks, with their site). Only the apps that are here and may be read are offered, and with one there is nothing
  to choose. An app is asked only once its tab is looked at, never before the sheet is open, and what it answers is forgotten when the
  sheet closes. Private pages and bookmarks, and pages the Agent opened, are never in the list. At most 50 rows show; a search finds the rest.
- **Picking.** Press a row, or go down the list with the arrow keys and tick with Space; a letter typed there goes on in the search.
  What is picked stays picked in another tab or another search, `Show picked` lists it alone, and the button counts it: `Add 3 cards`,
  40 at most at a time. A thing that is on the board already says `Already here` and cannot be picked.
- **Where it goes.** The lane the keyboard was in last, or the one shown on a narrow window, unless you choose another. The cards land
  as one step with `Undo`, like those another app sends, and each keeps the button to what it came from. A note brings its title and
  never its text.
- **In a session other people can open** the sheet says at the top that everyone there will see what is brought in. A page's address and a Board
  task go on the card for all; where a note is stays on this device (see `Where a card came from` above).

### A record from an app your team made

In a workspace's session, `Records` in `Bring in from other apps…` lists the records of the apps the team made in Builder: customers, requests,
whatever they keep. A search looks through all of them. The link to a record (`Copy link` in its app), pasted into an add field on its own, makes the
same card.

- **What the card shows.** The record's name, what kind it is with its dates and people, its status, and `Open` (O), as they are now: a
  change in the app is on the card moments later. The same shows on screen, in Full view, in `Card details` and in `Present a board`.
- **Who sees it.** Each person sees what the app shows them. For anyone else the card says `A record in Sales` and `Not shared with you now`, and
  nothing more. The session keeps no name, date or status of the record.
- **Its status** can be changed on the card by whoever may change it in the app, with `Undo`.
- **Your own words.** Edit the card and your words show, for everyone, with the record's name under them for whoever may see it.
- **When it can't be read.** Offline, what was read last stays and says so. A record that was removed, or an app that is off here, says that.
- A personal session has no records to bring in: they are the team's.

### Labs: Cards light up with votes

Off by default. Turn it on in Settings › Advanced › Labs (`Cards light up with votes`) or in Creative's own settings. Cards then glow in the session's colour as they gather votes, in four steps against the most-voted card on the board, which is always the brightest; the count stays in words on the vote button. A vote that lands flicks the card once. The first three people who voted show as small faces on the card's top edge, in the colour they have in the header (a steady colour of their own if they are not here), with `+N` for the rest; the faces are pictures only, since the vote button and the card's menu already say the names. While any card has a vote, `More` adds `Dim cards without votes`: on your screen only, the cards nobody voted for fade back so the lit ones stand out; a dim card comes back under the pointer or the keyboard, and the card on screen is never dimmed. While a session's votes are hidden the lights stay off and the faces are not shown, since either would tell what the counts hide; they come on when the votes are shown. Under reduced motion there is no flick and the faces simply appear; under forced colours a lit card keeps an edge that thickens with its light.

### Labs: Catch up on a session

Off by default. Turn it on in Settings › Advanced › Labs (`Catch up on a session`) or in Creative's own settings. Opening a session you have been in before shows one quiet line over the board: the faces of who added things, then `Since you were here: 3 new cards and 5 votes, from Asha and Ben.` The new cards are marked `New`, and cards with new votes say how many (`2 new votes`). `Show me` walks through them one at a time in board order: each press brings the next card into sight (its lane first on a narrow window), lights a ring round it for a moment and says it in the status line, while the keyboard stays on the button; the button then reads `Next (2 of 3)`, and `Done` closes the line. The `X` dismisses it at once. Only other people's cards and votes count, cards that have since left the board are skipped, and while the votes are hidden they are left out of the line and the marks. A first visit says nothing. When you were last here is kept on this device only (`src/kept.ts`), set when the board loads and again as you leave or hide the window; nothing is sent to anyone.

### Labs: Comment pins

Off by default. Turn it on in Settings › Advanced › Labs (`Comment pins`) or in Creative's own settings. A `Comment` pill sits at the foot of a session's board, with the number of open comments beside it. Press it (or `C`), then choose a card or a spot in a lane, and write: a small pin in your colour drops there for everyone in the session, with a ripple where it lands. `C` on a card that has the keyboard comments on that card at once; `Escape` stops placing.

Open a pin to read its short thread and reply (`Enter` sends, `Shift+Enter` is a new line). Type `@` to mention someone: the names of people in the session and in the thread come up, and the person you mention sees the pin glow and gets a note. While someone is writing a reply, three dots show on the pin and `Ana is replying` in the thread. A new reply gives the pin a little wiggle and a dot until you read it. `Resolve` lets the pin go in a burst of its colour and takes it off the board; it stays in the list, where `Open again` brings it back. A thread only you wrote in can be deleted.

A pin on a card sits on the card's corner and follows it when it moves lane; a pin on a spot keeps its place in its lane. Pins closer than a fingertip gather into one round bubble with their count, which fans them out when pressed, and pins a lane has scrolled away wait at its edge (`2 comments below`). The number beside `Comment` opens the list of every comment, ones that mention you or have news first, with the resolved ones behind `Show resolved`. Comments are kept in a room of their own beside the session (`p.<session>`); which ones you have read is kept on this device only.

### Labs: What's happening in a session

Off by default. Turn it on in Settings › Advanced › Labs (`What's happening in a session`) or in Creative's own settings. It comes from Vinny's "Apps made together" prototype, where a room tells you in one line what is going on ("Kenji is wiring the RSVP table") and catch-up waits for you when you look away.

- **The line.** At the top of a session, beside the people here, one line says the newest thing someone else did: `Asha joined`, `Kenji added “Bring snacks” to Ideas`, `Ben voted for “Bring snacks”`, `Mia raised a hand`, `Asha started a 5 min timer`. A dot in that person's colour beats once as it lands and the words rise in; a burst of the same kind from the same few people within a few seconds counts up in place (`Kenji added 3 cards to Ideas`, `Asha and Ben voted 4 times`) instead of stacking up. After a few seconds the line rests, dimmed, with how long ago (`2 min`). Your own actions never show; votes are left out while they are hidden; cards dragged between lanes say where they went but not who moved them.
- **Opening and coming back.** Opening a session that is already going says what is there so far (`So far: 12 cards and 8 votes, from 4 people`). Coming back after the window or pane was hidden for more than 20 seconds says what happened meanwhile in one sentence (`While you were away: 3 cards and 2 votes, from Asha and Ben`). Either gives way after 30 seconds or as soon as something new happens.
- **The list.** Pressing the line opens `What's happening`: the last 12 happenings, newest first, with faces and how long ago. A quiet rule marks where you looked away and where you came in. A happening about a card that is still on the board is a button that brings the card into view (its lane first on a narrow window) and lights a ring round it.
- **Who is writing.** While someone types in a lane's Add box, `Kenji is writing` shows under that lane with their face and three slow dots; it goes when they send, clear the box, leave it, or stop for 6 seconds. A card someone is changing wears a ring in their colour and their name on a small tab. This rides on the session's own presence (the `editing` field it already shares), so nothing new is stored and nothing is kept after you leave; with the switch off, you share nothing of where you are writing.

- **Live now, on the list.** Above the list of sessions, `Live now` shows the sessions other people are in right now, busiest first, up to four (`2 more sessions are live. They are in the list below.`). Each is a small tile in its kind's colour with the live dot, its title, its kind and how long it has been going (`Brainstorm · 23 min`), faces in each person's colour and who is there (`Ana and Kenji are here`), what someone is doing when they say (`Kenji is writing in Ideas`, with three slow dots), and one button, `Hop in`, which opens the session as its row does. A room rises in as it goes live, a face pops in as someone arrives, and a new doing slides up in place. It draws nothing when nobody else is in a session. Each tile also counts the board's cards (`12 cards`); as a card lands, a small `+1` floats up off the count and a soft wash of the kind's colour sweeps across the tile once, so Home shows a session moving without opening it. While Welcome home is on, its On now tiles are Home's one live area: Live now's band stays away and the same here line (faces, who, doing, cards) belongs in those tiles. While a session is open with the switch on, your window says so in its presence on the list of sessions (which session, since when, and while you type, `writing in <lane>` or `changing a card`, never your words); presence goes with the window, so nothing is stored, and with the switch off nothing is said. The prototype's live rooms showed a fixed sentence per room; here the doing comes from what people are actually typing, live. `Hop in` grows the session out of its tile. When someone in a session keeps its door closed (Knock first), the button reads `Knock`, and a session a Schedule ticket already shows is not shown again here.

The line is a button whose name is the newest happening and how long ago, so a screen reader finds it when asked; nothing is announced on its own, because the live bar already announces hands and the countdown. Reduced motion swaps the words in place and holds the dot and the writing dots still.

### Labs: Card reactions

Off by default. Turn it on in Settings › Advanced › Labs (`Card reactions`) or in Creative's own settings. Each card gets a `React` button beside its vote (it shows with the card's menu: under the pointer, with the keyboard in the card, and always on touch). It opens one row of the same five marks a live session's reactions use, Agree, Applause, Love, Laugh and Not sure, so a session has one set of reactions; Left and Right move along the row as well as Up and Down. A reaction shows as a small pill under the card's text with its count; yours is pressed and on the session's colour. Pointing at a pill says who reacted (`Agree: Asha, Ben and you`), and a screen reader hears the same with what pressing does (`Press to add yours.`, `Press to take yours back.`). Pressing a pill adds yours or takes it back, and the status line says so. Reactions are kept apart from the votes: they never count toward a vote limit or the order by votes. While the votes are hidden, each person sees only their own reactions, because a heart can give a favourite away as surely as a count; everyone's come back when the votes are shown. A deleted card takes its reactions with it, and its Undo brings them back. People who can only read the board see the pills but cannot press them.

The recap then gives a few small awards under `Most votes`, headed `Reactions`: for each mark, the card with clearly the most of it (`Most loved`, `Most laughs`, `Most agreed with`, `Most applause`, `Most doubts`), with how many people gave it. A tie names nobody, and a card can win more than one. `Copy summary` and `Save as file` add the same as a `Reactions` section after the lanes. While the votes are hidden there are no awards, in the recap or the summary.

### Labs: Card stacks

Off by default. Turn it on in Settings › Advanced › Labs (`Card stacks`) or in Creative's own settings. After a busy session a lane often holds several cards that say much the same thing; a stack puts them in one pile under one card, so the lane reads as a few themes, the way sticky notes are grouped on a wall afterwards. To make one, drag a card onto the middle of another (the card under the pointer shows a dashed ring and `Stack here`; over its top or bottom edge the lane takes the card as before), or open the card's menu and pick `Stack onto`, which lists the other cards in the lane, nearest first. A card stacked onto a card that is already in a stack joins that stack, and a stack dropped on another card goes in whole, so a stack is always one card on top and a pile under it. A stack stays in its lane; stacking onto a card in another lane moves the cards there.

The top card shows the edges of the cards under it and a small `2 more like this` button; a screen reader also hears the votes of the whole stack (`3 votes in this stack`, left out while the votes are hidden). Pressing it opens the stack in place: the cards under it follow the top card, set in a little, and pressing it again closes it. Open stacks are yours alone. Each card keeps its own votes, reactions and label. The menu of a card in a stack has `Take out of the stack`, and the top card's menu has `Spread out the stack`; the status line says what happened. A card going into a closed stack slides up under the top card, so you see where it went. Deleting the top card leaves the cards under it on their own, and its Undo puts the stack back; deleting a card in a stack takes it out, and Undo puts it back in. People who can only read the board see stacks and can open them, but not change them. On touch, cards are stacked from the menu.

A stack can carry a name, the theme its cards share. The top card's menu has `Name the stack` (`Rename the stack` once it has one); a short field opens on the card, Enter or `Save` keeps the name, Escape leaves it as it was, and saving it empty takes the name off. The name sits above the top card's words with the stack mark, so it reads as the pile's theme rather than the card's. The recap lists every stack under `Themes`, the ones with the most votes first, then the biggest: its name (or its top card's words while it has none), its lane, how many cards it holds and their votes, which are left out while the votes are hidden. `Copy summary` adds the same list as a `## Themes` section. A name belongs to its top card: deleting that card takes the name with it, and Undo brings both back.

### Labs: Session marks

Off by default. Turn it on in Settings › Advanced › Labs (`Session marks`) or in Creative's own settings. Each session gets a small mark of its own: a mirrored field of glyphs drawn from the session, in the colour of its kind, with the kind's own glyphs (a brainstorm sparks, a meeting is rings, a build is blocks, a review is lines). Two sessions seldom look alike, and a session looks the same on every device. The mark leads each row on the list and sits beside the title inside the session.

The mark fills in as the board does: one glyph lights for each card, so an empty session is an unlit outline and a session with fifteen cards or more is a full, glowing face. Inside a session the glyph lights the moment a card lands. The list shows each session as full as it was when you last looked at it on this device (kept for the 80 sessions you looked at most recently); a session you have not opened here shows its whole face. The mark also says where the session is in time: a live session's glyphs twinkle, one still to come is faint, and a finished one is still, with no glow. The words beside it (`Live`, the kind, the time) stay as they were, so the mark is never the only signal, and screen readers skip it. Reduced motion stops the twinkle and the coming-up motion.

The idea comes from vibrant.design's [ASCII Glow Focus Cards](https://vibrant.design/feed/kratz70-ascii-glow-focus-cards) by Sean Galt, whose cards carry a glowing generated glyph picture; nothing is copied.

### Labs: Action items to Tasks

Off by default. Turn it on in Settings › Advanced › Labs (`Action items to Tasks`) or in Creative's own settings. Any card can become an action item: who does it and by when. Open the card's menu and pick `Make it an action`; a card labelled Action, or one in a meeting's Actions lane, also offers `Who's on it?` under its words. Creative fills in what the card's words say (`I'll send the deck` is yours; `Priya to book the room by Friday` is Priya's, due Friday; `@Ben`, `tomorrow`, `next week`, `Dec 20` and the like are understood) and opens a small card to change it: one row of faces for who does it (you, the people here and whoever wrote cards, or `No one yet`) and one row of days (`Today`, `Tomorrow`, `This Friday`, `Next week`, `No date`, or any day from the calendar button). Each press is saved for everyone at once.

An action item shows on its card as a small stamp in its owner's colour: their initials, `You` or their name, and the day (`Fri`, `Dec 23`, or `Was due Dec 15` in the warning colour once it has passed). It lands like a rubber stamp, for everyone in the session, and stays a little crooked. Once the card has a task, the task's own chip (`Priya · To do · Fri`) takes the stamp's place, so a card says who and when once; `Who and when` stays in the card's menu. A stamp with no owner is dashed and offers `I'll take it`. Pressing a stamp opens who and when again; `Not an action` takes it off.

The session keeps one line under its other lines while it has action items: `3 action items` with the owners' faces, how many are already in Tasks, and `Send to Tasks`. Opening it lists them by person, yours first. When the host ends the session the line opens by itself and reads `You leave with 3 action items`. `Send to Tasks` makes each item not yet sent its card's task on the Board (Mini's Tasks), the same one `Make a task` makes, with the same title, notes and way back to the card, the item's owner and day, and the label `creative`. The owner is assigned when the board lists them (you are always yours); otherwise the notes say who it is for. A card has one task: an item whose card has one already, made any other way, counts as in Tasks and is not sent, and a card whose item was sent offers `Open its task` everywhere. When a task is made from a stamped card with another person or day, the item takes them over. `In Tasks` in the list opens the task in Board. An item that was sent before cards and items shared one task keeps that task, and it is its card's task too, also for people without the lab. Without the Board there is no `Send to Tasks`. Changing the day or the owner of an item already sent changes the task too. While one person is sending, the others see `Asha is sending…` and their own Send leaves those items alone, so two people never make the same task twice. People who can only read see the stamps and can open tasks, but cannot change or send anything.

Sending runs on the press of the person who sends, through the Board's own actions, so Mini asks them the first time as for any app. Nothing is sent by itself. Under reduced motion the stamp does not land; the words are the same.

The recap lists the action items too, after the themes: one line each with the owner's face, the words, who and by when, and `In Tasks` once sent, with `Send to Tasks` for the rest. Copy summary and Save as file add an `Action items` part after the lanes, with names rather than `You`, since people who were not there read it.

### Labs: Writing round

Off by default. Turn it on in Settings › Advanced › Labs (`Writing round`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can start a few quiet minutes of writing from More › `Writing round`: `Write for 3 minutes`, `5 minutes` or `10 minutes`. The round is kept in the session, so everyone with the lab on sees it.

While the round is on, the cards other people write in it wait face down at the foot of their lane, in a small pile of card backs that says how many and from whom (`3 cards face down, from Ben and Asha`), never what they say. Your own cards show as usual, and so do cards written before the round. The lane you are writing in is lit warm, like the one desk lamp left on, and the rest of the board dims a little. A line above the board says `Writing round`, how full it is (`7 cards from 3 people so far`) and the time left as a clock; a thin lamp line drains as the time goes and warms in the last half minute. Screen readers hear the time left in words. Whoever runs the session can press `Finish now`, or `Finish the writing round` in More.

When the time is up, the face-down cards turn over into their lanes one after another, in the order they were written, and the session hears it once: `The round is over. 7 cards from 3 people turned over.` Reduced motion shows them at once. Face down is a courtesy, not a lock: the cards are in the session as always, and anyone with the lab off sees them while the round is on.

### Labs: Hear live sessions calmly

Off by default. Turn it on in Settings › Advanced › Labs (`Hear live sessions calmly`) or in Creative's own settings. A screen reader then hears what other people do in a session as it happens, in short lines that never talk over each other: `Ben added a card to Ideas: Tea`, `A card moved to Shortlist: Coffee`, `Asha voted for your card: Coffee`, `Ben reacted`. Everything the session says goes through one voice:

- **Alerts** (time is up) are said at once, in the assertive live region.
- **Your own actions** (a vote, a move, a save) are said promptly, one after another, in the polite region.
- **Other people's news** waits about a second and a half between lines. News of one kind in one place folds into one line while it waits (`Asha and Ben added 2 cards to Ideas`); more than three kinds at once become `5 changes from Asha, Ben and Cy. Recently said lists them.`; the same line is not said twice in a row.
- **While you type** in a card or a field, other people's news waits until you pause, and then starts `While you wrote: …`, so it never cuts into your own words.

Your own cards, your own votes and the card the keyboard is on are left out of the news (the status line says them as you act). While votes are hidden, new votes are left out too, and the change that shows the votes says nothing.

`Recently said` (Alt+Shift+H, or More › `Recently said`) lists the last 40 lines, newest first, with how long ago and `not read out` for a line that was folded, crowded or filtered. A line about a card that is still on the board has `Go to card`, which takes the keyboard there (its lane first on a narrow window). The same window chooses what to hear from other people: `Everything people do`, `Only what is about me` (votes and moves on your cards) or `Nothing from other people`. Time running out and your own actions are always said. The choice is kept on this device only (local storage).

Other features can speak through the same voice: `say({ text, level, topic, who, where, card })` from `voice.ts` returns `false` when the lab is off, and the caller keeps its own live region as before.

With or without the lab, Creative stops looping animations when the system asks for reduced motion, unless the person chose Full motion in Settings.

The idea comes from vibrant.design's [Letterfield Lamp-Lit Writing](https://vibrant.design/feed/sfggeag-letterfield-lamp-lit-writing) by Anirudh Pareek, a warm writing surface where only the words being written are lit; nothing is copied. Mini takes it from one writer to a group: everyone writes on their own before anyone reads, so the first idea in the room does not pull the others towards it.

### Labs: Weigh up a choice

Off by default. Turn it on in Settings › Advanced › Labs (`Weigh up a choice`) or in Creative's own settings. It gives a session ways to decide together that are not voting: voting counts heads, these show why. Anyone who can write starts one from More › `Weigh up a choice` once the board has two cards: say what you are deciding (`Which one should we go with?` when left empty) and pick two to six cards. The cards in the Shortlist lane are picked to start with when there are two to six of them. The question opens for everyone with the lab on, and each person can close it for themselves; a small line (`Still weighing up: …`, `Open`) brings it back.

`Pros and cons`: each choice has a column with a small balance, for on the left and against on the right. Each reason is a weight on its pan, a reason ticked `Matters a lot` is a bigger one that weighs double, and the beam tips towards the heavier side on a springy curve. Under it, the lean in words (`Leans for · 4 for, 1 against`) and the reasons with who gave them. Your own reasons can be taken back.

`Impact and effort`: a square with impact going up and effort going right, its corners named `Quick win`, `Big bet`, `Nice to have` and `Not worth it`. Everyone places each choice themselves, at the same time, by dragging its chip from the tray onto the square (or pressing it to start in the middle, then moving it with the arrow keys, Shift for bigger steps, Delete to take it off). The others' places show as small dots in their colours and move as they drag. Each choice sits where the group put it on average, as a numbered disc inside a soft halo as wide as people's disagreement; a wide halo turns dashed. A list under the square says where each one landed in words (`Quick win · placed by 3 · people agree`).

One quiet hint at a time helps the group decide well: when people place a choice very differently (`Talk about it before you decide`), when a choice has only reasons for while the others have been questioned (`Nobody has said what could go wrong with … yet`), or when one is clearly ahead on reasons.

Whoever put the question, or whoever runs the session, presses `Decide` and picks the choice, with each one's lean and place beside it. The decision is a moment: the chosen card rises, a `Decided` stamp lands on it and sparks in the colours of everyone who weighed it fly out, and the session hears `Decided: …`. What stays is a record: the chosen card, its reasons and place, who weighed it and who decided, the strongest reasons for and against, and the other choices with their lean. It can be opened again. Copy summary and Save as file add a `Decisions` section with each question and what was decided, and why, or that it is still open.

Nothing here changes the cards, their lanes or their votes. A reason or a place is kept in the session under its own entry, so two people never overwrite each other. Under reduced motion the balances and dots move without easing and the decided moment is still.

The idea comes from the decision tools teams use beside a vote (pros and cons lists, the impact and effort matrix); Creative takes them further by letting the room watch a choice tip and settle live, by showing disagreement instead of hiding it in an average, and by making the decision itself a moment the session keeps.

### Labs: Game modes

Off by default. Turn it on in Settings › Advanced › Labs (`Game modes`) or in Creative's own settings. Whoever runs a session can start a game from More › `Play a game`, over the whole board or one lane. A game takes over the top of the session for everyone with the lab on, and can be made smaller to a one-line strip on your own screen. Picks and builds are kept apart from votes, so a game never changes a card's votes.

- `Idea battle`: up to 12 cards meet two at a time, each card up to three times (every other card when there are four or fewer). Everyone picks one of the two; a match closes when its 20 seconds run out, or a moment after everyone here has picked. A level match is a draw. The leaders show as the battle goes, and it ends on a podium and the rest of the ladder.
- `Bracket`: up to 16 cards in a knockout, seeded by votes (by the order they were written while votes are hidden), so the top two can only meet in the final and the top seeds get byes. A level match sends the higher seed through. It ends on one winner, with the runner-up and how many upsets there were.
- `Hot seat`: one card per person who wrote (a few more when only one person did), each in the seat for a minute while everyone writes short builds on it (`And what if…`, up to 140 characters). It ends on every card with its builds.

Two cards slide in face to face. Each pick shows as a dot in its person's colour, and a line under the cards leans towards the side ahead. A ring drains the time and pulses in the last seconds. When a match closes the winner rises and the other card tips back, and a close call, a landslide or an upset is called out. Builds land around the card in the hot seat in their writers' colours, and a bracket's winner gets a burst of colour. Under Reduce Motion everything appears in place. Screen readers hear each start, each result and the end once, and every card can be picked from the keyboard.

### Labs: Reveal together

Off by default, and it adds to the Writing round, so turn on both in Settings › Advanced › Labs (`Reveal together`) or in Creative's own settings. Writing apart is only worth it if the ending is a moment the whole group shares, so this lab makes the round's end one.

While a round is on, a strip under the round's line shows a face for each person here: lifted with a moving pen while they write, filled in with a tick once they are done, faint while they are not writing. A lane someone else is writing in shows a dashed ghost at its foot (`Someone is writing here`, `2 people are writing here`). Nobody sees a word, and a ghost never says who. Each window shares only the lane it is writing in and whether its person is done, through the live session's presence; nothing is saved.

Anyone can press `I'm done`, and `Still writing` takes it back (so does starting to type again). When everyone here is done, at least two people, the round ends by itself: the person who started the round, or if they have gone whoever sorts first, ends it, as long as they can run the session. Otherwise `Everyone is done` waits for whoever runs it.

Every ending, by the clock, by `Finish now` or by everyone being done, ends on the same count: `3`, `2`, `1` over the board, with the face-down piles shivering, and then the cards turn over as before. Finishing early moves the round's stored end to three seconds from now, so every screen counts to the same moment rather than to a message.

Once the cards have turned over, cards from different people that say the same thing light up together for a few seconds, each set in its own colour, with one line naming them (`Asha and Ben both wrote about onboarding`, `4 people wrote about pricing`), and screen readers hear it once. One person's cards alone never make one, a card an app wrote is left out, and an anonymous card is counted, never named.

### Labs: Playful sessions

Off by default. Turn it on in Settings › Advanced › Labs (`Playful sessions`) or in Creative's own settings. It changes how a live session's reactions and greetings look; nothing new is saved to the board.

A reaction rises from the card its sender is looking at, or from the foot of the board when they are on no card, with their initials on a small chip in their colour. Each kind moves its own way: Agree nods, Applause claps, Love floats up slowly, Laugh wobbles and Not sure tilts and hesitates. The same person sending the same reaction again within a moment and a half does not stack another mark: the one mark pops and counts up (`×2`, `×3`, up to `×9`). At most six marks are in the air at once.

When several people send the same reaction within a couple of seconds (three, or everyone when fewer are here), the separate marks give way to a chorus: one larger mark in the middle of the board, ringed with a dot in each person's colour, with a line under it (`Chorus: 3 people, Applause`). The same reaction cannot start another chorus for a few seconds after.

More › `Wave at everyone` (shown while someone else is here) waves at the room. A small stack of notes at the foot of the screen, at most three, says who waved (`Ben waved at you · Wave back`, `Ben waved at everyone · Wave back`) and who just arrived (`Asha is here · Wave hello`), and says `You waved at everyone` when you wave. A wave that answers yours within twenty seconds is a high five: `You and Ben high-fived`, with two hands meeting, and no button, so two people cannot wave at each other for ever. Each note goes by itself after a few seconds, and stays while the pointer or the keyboard is on it.

More › `Say something` (shown while someone else is here) opens one small field at the foot of the screen: `Say something at your card`. While you write, three dots in your colour sit on the card you are on for everyone; `Say it` or Enter puts your words (one line, at most 80 characters) in a small bubble on that card, or at the foot of the board when you are on no card, for seven seconds. Escape closes the field and takes the dots down, and the keyboard goes back where it was. Nothing said is kept; a screen reader hears each person's note once (`Ben says: Ship it`).

The board celebrates a few group moments: everyone here has added a card (`Everyone's in: all 4 of you have added a card`), everyone here has voted (not while the votes are hidden), and 10, 25, 50 and 100 cards. One line appears at the top with a small spark, and a handful of tiny cards in the colours of the people here pop out of it and tumble away. Each moment shows once per visit, only when a card or a vote makes it true, never for what the board already had when it opened or because someone left. A wave is shared for six seconds and then taken down; people already waving when you open the session are not announced.

More › `Play sounds` (a checked row, off until you turn it on) adds soft sounds. It is the same switch as Settings › Advanced › Labs › `Sound for live moments` below, so the row, Creative's settings and Labs never disagree, and the sounds play through the same engine, volume and calm. A device that chose `Play sounds` before the two were one switch carries the choice over once. Each person has a note of their own, taken from their colour in a five-note scale, so a room of reactions plays as a small tune: Agree is a soft pluck, Applause two quick taps, Love a warm rising pair, Laugh three bouncing notes and Not sure a falling bend, and a combo climbs one step with each press. A chorus is everyone's notes at once, a group moment everyone's notes rising one after another, a wave a small hello, a high five two bright taps and a note at a card one soft tick. Turning sounds on plays one hello so you hear what you chose. The sounds are quiet and short, moved into the session's own key and timbre, spaced and folded into chords as the room fills (see below), never while the window is hidden, and silent where there is no audio. Sounds are made on the device; there is no audio file. With Playful sessions on, a reaction plays its own note here rather than the plainer reaction sound below, so nothing is heard twice.

Under reduced motion nothing moves: the board's still line says who reacted, a chorus is one still line, the notes, bubbles and writing dots appear and go without moving, and a moment is its line alone. A screen reader hears each note and each chorus once. The marks and the chorus take no pointer, so they never get in the way of the cards.

The idea comes from Vinny's live-building prototype, "Apps made together", where people wave, react and see each other at work; Creative takes it further by putting each reaction where its sender is and letting the room answer together.

### Labs: Session commands

Off by default. Turn it on in Settings › Advanced › Labs (`Session commands`) or in Creative's own settings. It makes everything in a session one key away; nothing new is saved to the board, and the bar reaches only what the session's own buttons and keys already do. Mini's own ⌘K (Ctrl+K) stays the palette for the whole of Mini.

K, outside a field, opens a bar over the board (also More › `Commands`). With nothing typed it lists what can be done here, in groups: the card that had the keyboard (`On the card …`: vote, edit, add a card to its lane, label, move, react, put it on screen), the live session (react, raise your hand, timers for whoever runs it, start), the people here, the lanes, and the session (show people, Full view, show the votes, writing round, copy, hand-offs, shortcuts). The four commands used last on this device come first, under `Recent`. Each row that has a key shows it.

Typing narrows the list: a command matches by the start of its words or by its initials (`ryh` finds `Raise your hand`), and the cards that hold the words are listed under `Cards`, to jump to. The words themselves become a new card (`Add “…” to Ideas`), in the lane of the card that had the keyboard; starting with a lane's name and a colon (`Shortlist: rent bikes`) puts it there. A sentence of three words or more puts adding it first. A number (`7`, `7 min`) offers a timer of that length to whoever runs the session. `@` lists only the people here, each with what they are looking at or last wrote; choosing one goes to that card. With Playful sessions on, `Wave at …` rows wave at everyone or at one person.

Outside the bar, while the session runs, 1 to 5 send Agree, Applause, Love, Laugh and Not sure, and H raises or lowers your hand; the line under the board says what was sent. N on a card goes to the add field of its lane. After a command that has a key is run from the bar, a small note at the foot says `Next time, press …` once per command on this device (the five reactions count as one).

Up and Down move through the list (and wrap), Enter runs, Escape closes and gives the keyboard back to where it was. The bar drops in with a small spring, rows arrive one after another, one highlight glides between rows, a chosen reaction's picture tilts, and the card a command goes to pulses. Under reduced motion nothing moves.

The idea comes from Vinny's live-building prototype, "Apps made together", where a session is quick enough to keep up with the people in it; Creative takes it further by letting the same bar find a person, write a card and send a reaction, so the board never waits on a pointer.

### Labs: Move cards by holding them

Off by default. Turn it on in Settings › Advanced › Labs (`Move cards by holding them`) or in Creative's own settings. It is for touch screens, where a card cannot be dragged.

Rest a finger on a card for about a third of a second. A soft ring gathers round the card while you hold, then it lifts: a copy of it follows your finger a little larger, with a deeper shadow, leaning into the way you move, and the card left in the lane dims. The phone gives one short tap where it can. Lanes the card can go to light up as they do for a mouse drag, and the one under your finger shows `Drop here`.

- Let go over another lane to move the card there, at the end of the lane. Let go in its own lane, or anywhere else, to put it back; the copy springs home.
- With one lane at a time (760 px wide or less), hold the card over another lane's tab for a moment, or at the left or right side of the screen, and that lane opens under your finger. Letting go on a tab moves the card into that lane, and the copy shrinks into the tab.
- Near the top or bottom of the board it scrolls, faster nearer the edge.
- With Card stacks on, the middle of another card puts it into that card's stack (dashed outline), as dropping one card on another does with a mouse.
- A finger that moves before the hold is a scroll or a lane swipe, as before, and picks nothing up. Holding a button, a field or a card being edited does nothing new, and a second finger lets the press go.

A screen reader hears what was picked up and where it went (`Picked up “Try a shorter standup”…`, `Moved to Shortlist.`, `Shortlist is open.`, `Put back.`). Under reduced motion the copy follows without leaning, the board does not scroll by itself, and it goes when you let go, without flying. In forced colours the target tab and card are outlined in the system highlight.
### Welcome home (Labs)

`Labs: Welcome home` (off by default, also in Settings › Advanced › Labs) turns the top of Home into a welcome. It greets you for the time of day (`Morning, Asha.`, `Evening, Asha.`, `Still up, Asha?`), shows who else has Creative open, and says in one sentence what is going on: one session on now (`“Retro” is on now, 12 min left. Hop in.`), several, one starting within 12 hours, who is here, or how to begin. The light behind it follows the hour, from a warm morning wash to a deep night one, and three small cards drift in the corner.

Sessions on now become tiles under the greeting, each with its time left, kind, who started it and a `Hop in` button, with a soft ring that breathes while it is live. They take the place of `On now` while there are six or fewer and nothing is searched. A session someone made in the last 15 minutes without a time joins them as `Just started · 3 min ago`, and the greeting says so (`Asha just started “Quick retro”. Hop in.`). A session people are inside right now joins them too, whatever its time, as `People inside · 3 people inside`: presence is the truest sign a session is live. Each tile has room for who is inside it (faces, who is writing), which the live activity work fills in.

Sessions starting within 12 hours (up to three) show under `Starting soon`, each with a ring in its kind's colour that fills over the last hour (`Starts in 25 min`). Five minutes out the ring breathes and `Open early` stays shown, so people can gather before the time. Each tile leaves its row in the list while it is a tile.

Below the start form sits a deck of templates: `Quick retro`, `Wild ideas`, `Weekly check-in`, `Pick what to build`, `Name it` and `Show and tell`. Each one is a small stack of the cards it starts with, which fans out when you point at it or move to it with the keyboard. One press starts the session (with the typed title, or the template's name and today's date) and puts those cards in their lanes, with `Quick retro: 3 cards to get you going. Change or remove any of them.` A line under the deck says who will see the new session. Under reduced motion nothing drifts, breathes or fans.

Pressing a tile opens its session out of the tile itself, as a row on Home does (Hop in, `hop.ts`); under reduced motion the session simply appears.

The idea comes from Vinny's own "Apps made together" prototype, whose home feed greets you, shows who is building and offers live rooms to hop into. Mini takes it to Creative's own sessions and goes further with templates that show their first cards before you pick one.
### Labs: Draw together

Off by default. Turn it on in Settings › Advanced › Labs (`Draw together`) or in Creative's own settings.

**Draw on a card.** A card's menu has `Draw on this card` (`Add to the drawing` once it has one); a card with a drawing shows it above its words, and pressing the drawing opens the pad too. The pad flies out of the card and back. Three tools: `Pen`, `Marker` (broad and see-through, drawn under the pen lines) and `Eraser` (takes away whole strokes it passes over, anyone's, as on a shared board), five inks (Pencil, Blue, Orange, Green, Pink, each a theme colour so a sketch reads in light and dark) and three thicknesses. `Undo` takes back your own steps on the pad. Keys: P, M, E for the tools, Ctrl or Cmd+Z to undo.

**The pen.** Points are smoothed as they come in, a pen's pressure sets the width (a mouse or a finger gets a pressure from its speed: slow is full, fast is thin), and both ends of a stroke taper. Once a pen has touched the pad, a hand resting on the screen draws nothing. Each finished stroke is kept straight away; one that just arrived on a card settles for a beat, like ink drying.

**Sketch a card.** While a lane's add field is empty it offers `Sketch`: draw, add an optional caption (`What is it?`, the card says `Sketch` without one) and `Add to <lane>` puts the card and its drawing in the lane in one write.

**Live.** In a live session each stroke travels with the drawer's presence as it is drawn, so everyone watches it arrive on the card, with a dot in the drawer's colour and their first name at the tip of the pen. While someone sketches a new card, their lane shows a faint dashed card filling in with their strokes (`Priya is sketching a card`), which fades when they add it or stop.

**What is kept.** Each person's strokes on a card are one entry, `ink:<card>:<who>` (up to 60 strokes and 2,400 points each, a card shows at most 240 strokes), so two people drawing on one card at once never overwrite each other. Points are whole numbers on a 1000 by 600 sketch, with a pressure from 1 to 9. Deleting a card deletes its drawings, and Undo brings both back. Live strokes are shared under the presence key `creative.ink` and never saved.

Under reduced motion the pad appears in place, nothing dries or breathes, and the nib does not glide. A screen reader hears who drew a card's sketch (`Sketch by Priya and Sam`) and who is drawing on it now.

The idea comes from Vinny's live-building prototype, "Apps made together", where people see each other at work; Creative takes it onto the cards, where a sketch is often quicker than words, and lets a sketch become a card in one move.

### Labs: Launch cards

Off by default. Turn it on in Settings › Advanced › Labs (`Launch cards`) or in Creative's own settings. It turns a session into a card that says what came of it and who made it, and shares it inside Mini only.

In a session's recap, `Make a launch card` opens a sheet with the card already made: the session's title, a one-line pitch (the top pick, or what the session was), a small picture of the board where each lane's cards are tiles lit by their votes with the top pick marked, and the credits. Everyone who wrote, voted or reacted is on the card with one plain line each (`Hosted`, `Wrote the top pick`, `Wrote the most cards`, `2 cards, 1 vote`); the host comes first when the session ran live. A card an app wrote credits nobody. A person can rename the card, change the pitch and pick a colour; the credits are worked out and nobody can be left off. While the votes are hidden the card names no picks and lights no tiles.

`Post to Launches` puts the card on the Launches shelf of this workspace, a room of the workspace, so only people who can open the workspace see it; in a personal workspace it stays on this device and the sheet says so. The card lifts off the sheet and settles back with the words saying where it went. Posting again updates the same card. `Copy as text` copies the card as plain lines. Nothing is ever posted outside Mini.

Creative's Home shows the shelf above the sessions: the newest four cards, each leaning a little as if pinned up, with `Show all` for the rest. Cards that arrived since the last visit drop in and carry a `New` mark. Each card has `Open session`, and whoever posted it can `Take down`, with Undo.

Under reduced motion nothing on the cards moves: they do not lift, drop or fill in, and the words still say where the card went. The idea comes from the publish flow in Vinny's live-building prototype, "Apps made together", where a finished app goes out as a launch card that credits co-builders; Creative makes the card from what people actually did in the session and keeps it inside the workspace.

### Labs: Keep the room calm

Off by default. Turn it on in Settings › Advanced › Labs (`Keep the room calm`) or in Creative's own settings. It gives the host of a session (the person who started it, or ran it last) a few calm tools for when things go wrong, kept out of sight until then: one row in More, `Keep the room calm`, opens them.

- **Pause the board:** nobody else can add, edit, move or delete cards for a moment. Votes and reactions still count. Everyone sees a soft band under the live header, `The host paused the board for a moment.`, with a mark that breathes slowly.
- **Lock a lane:** the same for one lane. Its add field gives way to `<Host> locked this lane. You can still vote.`, a small lock drops shut beside its title, and other lanes' cards cannot be moved into it.
- **Pause someone's reactions:** their reactions stop flying up on every screen, and their card reactions are left out. Only they are told, privately: `The host paused your reactions for now. Everything else works as before.`
- **Ask someone to leave:** asked once more in place (`Ask Ben to leave? What they wrote stays.`). Their screen closes the session and shows `The host asked you to step out of this session.`, with `All sessions` and `Try again`. Cards they already wrote stay; new ones from them are left out while they are asked out. `Let back in` undoes it.
- **Who can join:** `Anyone with the session` or `Only people here now`. Someone arriving after that sees `This session isn't taking new people right now.`
- **Hide from everyone:** a row in a card's menu, for the host. The card leaves every board; the host gets `Show again` for a few seconds, and the panel lists hidden cards to bring back. The person who wrote it is told once that the host hid a card of theirs.

While anything is in effect, a small shield beside More shows how many things (only the host sees it), and `Lift everything` at the foot of the panel turns them all back at once. Asking someone to leave and closing the session apply only while it runs; a pause, a lock or a hidden card stays until the host lifts it.

Nobody is told who was paused or asked to leave, so nobody is shamed in front of the room. Every Creative screen honours what the host set, with or without the switch, but this is a courtesy each screen keeps, not a permission: a room has no per-person rights, and someone using another client could ignore it.

The tools come from Vinny's live-building prototype, "Apps made together", where a host runs the room; Mini takes them past a kick button towards something gentler, where each step can be taken back and the person on the other end is spoken to kindly.

### Labs: Idea maps

Off by default. Turn it on in Settings › Advanced › Labs (`Idea maps`) or in Creative's own settings. It lets people draw links between cards, so a board of separate notes becomes a map of how the ideas hang together. A link is its own relation, beside stacks: a stack says two cards are much the same, a link says how two different cards are tied.

Hover a card and a small knob shows on its edge (the edge facing the next lane). Pull it: a thread follows the pointer on a spring, snaps to the card it is over with a ring round it, and letting go there links the two cards. Let go on nothing and the thread springs back; Escape puts it away. Pressing the knob without pulling, or `Connect to…` in the card's menu (for the keyboard and for touch), opens a list of cards: the ones already linked first, ticked (pressing one takes that link off), then the cards in other lanes with their lane's name, then the rest of its own lane, eight at a time with `Show all`.

Each line follows both cards wherever they go: across lanes, up a lane as votes reorder it, into a stack (it is drawn to the stack's top card while the stack is closed), and out of sight as a lane scrolls, when the end runs dashed to the lane's edge. A line across lanes runs between the cards' facing edges with an arrowhead at the card it points to; a line within a lane is an arc beside it. Lines are quiet until a card they touch is under the pointer or has the keyboard: then its links come forward and the rest step back.

Halfway along each link is a small pill: a dot, or the link's name. Pressing it names the link in one press (`leads to`, `because`, `needs`, `goes with`, `blocks`, `instead of`) or in your own words (up to 40 characters), turns it around, or takes it off (`Undo` puts it back). A link someone else makes draws itself on from its first card in their colour, then settles to the board's ink; linking two cards that are already linked pulses the link that is there. One link is kept for each pair of cards, either way round. Deleting a card takes its links with it, and its `Undo` brings them back.

With one lane at a time (a narrow window or a phone), a link to a card in another lane is a small tag on the card's lower edge naming that lane (`Ideas · 2` for two); pressing it shows that lane with the linked card in focus.

**Tidy as a map** (More, when the session has at least two cards) lays the linked cards out over the lanes, reading left to right: each card stands after the cards that lead to it, cards joined by links sit together, a loop is drawn as an arch back over the tops, and the biggest group comes first. Each card flies from its place on the board to its place on the map, the first column first; the ground fades in under them and the lines draw on after they land. Cards with no link wait in a row below (`Not connected yet`). The map follows the room: a link someone draws while it is open moves the cards it touches to their new places. Pressing a card on the map, or a card in the row below, flies the cards back and shows that card on the board with the keyboard on it (its lane first, with one lane at a time); `Back to lanes` or Escape flies them back too. On the map every card stands on its own, even one tucked into a closed stack. Under reduced motion the map comes and goes at once.

In a live session, people see each other connecting: while someone pulls a thread or has Connect to… open, everyone else sees a dashed thread in that person's colour reaching out of the card it starts at (to a ring on the card they are over, once they are over one) and a small tag by the card, `Ben is connecting`. It goes when they let go, or after twelve seconds without news from their window. Copy summary and Save as file add the links after the lanes, under `## Connections`, one line each: `- Faster sign-up → leads to → More people stay`.

Under reduced motion nothing draws on or springs: lines and the thread move straight to where they belong. Each pill says its link in words to a screen reader (`Link: Faster sign-up leads to More people stay`), and the status line says each link made, named or taken off.

The idea comes from the live board in Vinny's "Apps made together" prototype, where people build one thing together and see how its parts connect; Creative takes it into thinking together, with threads pulled between cards and lines that keep up as the board moves.

### Labs: Names off

Off by default. Turn it on in Settings › Advanced › Labs (`Names off`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can press More › `Turn names off`, so people can add ideas and feedback without their name. It is kept in the session, so it holds for everyone, including people who do not have the lab on; the lab only offers the switch.

While names are off, a `Names off` pill with a small mask sits in the header for everyone, and each lane's Add box wears the mask too (it drops in lane after lane when names go off; under reduced motion it simply appears). The box reads `Add an idea without your name`. A card written then goes into the session with no name at all, not a hidden one: its foot says `Anonymous` beside the mask, and nobody can see who wrote it, the person running the session included. The pill opens a short note saying so, and whoever runs the session also sees a caution when fewer than three people are here, since then the cards are easy to place.

Only the person who wrote an anonymous card knows it is theirs, on the device they wrote it on: its foot says so when they hover it, and its menu offers `Put my name on it`. Signing puts their name on the card for everyone, with the mask lifting off and the name settling in for a few seconds; the card keeps a note that it was written without a name.

So that nothing else gives a writer away while names are off, Creative stops sharing which card each person is looking at (the people list and Playful sessions' reactions then show no card), the writing round counts cards without saying how many people wrote them, `Catch up` says `without names` instead of naming writers, the helper's summary counts only cards, and a card you wrote without your name is not marked new for you. Votes and reactions still show who gave them; they are not who wrote a card.

More › `Turn names back on`, or the button in the pill's note, brings names back for new cards. Cards already written without a name stay that way. Everyone here hears each change once: `Names are off. New cards go in without a name.`

The idea comes from Vinny's live-building prototype, "Apps made together", where everyone in the room adds ideas; Mini's take makes the anonymity real (no name is stored, not merely hidden), lets a writer step forward later, and makes every other live signal keep the secret.

### Labs: Everyone heard

Off by default. Turn it on in Settings › Advanced › Labs (`Everyone heard`) or in Creative's own settings. It is for whoever runs a live session, and only they ever see it.

While the session runs, a small ring sits beside the people in the header with a count beside it (`4 of 6`, how many people here have added a card). Each dot is one person here, in their colour and in the order they came in, never sorted by how much they wrote:

- **Filled:** they have added a card since the session started. The dot blooms the moment they add their first one.
- **A small centre:** they are joining in with votes, reactions or stacks, with no card yet.
- **Open:** quiet so far. Someone who came in less than two minutes ago shows faint and is never called quiet.
- **A soft halo:** the one person writing most of the cards, once there are at least six cards and three people here.

When something becomes worth a look (someone quiet for a while, or one person writing most of the cards), the ring's edge warms and the chip glows once. It does not glow again for the same thing.

Pressing the ring opens a short panel titled `Everyone heard`, `Only you see this`, with a larger ring (each dot says who and how they are taking part) and a few calm sentences, such as `Ravi and Ben have not added anything yet.` or `Asha has written about half of the cards so far.` Then gentle ways to bring people in, each shown only when it fits:

- `Give everyone 2 minutes` starts the live timer for everyone, labelled `Everyone adds one card`. It names nobody, and it is not offered while a timer is running.
- `Wave at Ravi` (with Playful sessions on) sends Playful sessions' own wave, which only that person sees.
- `Start a writing round` (with Writing round on) starts a three-minute round so everyone writes at the same time.
- `Hide for this session` puts the ring away on this device until the next session.

The session's first two minutes say nothing about balance. When it is the host who is writing most of the cards, the panel says so to them alone and suggests asking the room first. While names are off on the board, the ring does not show at all, since saying who has not written would tell who wrote the anonymous cards. It works from the board on the host's device, and stores and sends nothing except the timer or the wave the host chooses. Under reduced motion nothing blooms, breathes or glows.

### Labs: Live sessions from the Schedule

Off by default. Turn it on in Settings › Advanced › Labs (`Live sessions from the Schedule`) or in Creative's own settings. It reads Schedule's planned live events and nothing else. Without Schedule the row says so in a line (`Planned live sessions show here once Schedule is installed and turned on.`), and if Creative has not yet been allowed to read them, the line points to Requests. The rest of Creative is unchanged.

Live events planned in Schedule for the next two weeks show at the top of the list of sessions, under `Coming up live`, as a row of tickets. Each ticket has a stub with the day, the title, the kind of session, the host, `Repeats` for a repeating event and `You're invited` when you are on its list. The tickets arrive one after another along the row. A ticket warms up as its start nears: a thin fuse along its foot burns down over the last hour, the ticket breathes gently in the last ten minutes, and it lights up in the session's kind colour once it starts, with `Go in` (or `Hop in` once it is under way). The ticket's own session drops out of `Coming up` below, so nothing is listed twice.

Under a ticket, `I'm in`, `Maybe` and `Can't make it` answer for you (the host is not asked), and the faces of who is going sit beside a line such as `Ana, Kenji and 3 more are in · 1 maybe`. A face that joins while you look drops in. Your answer punches a hole in the ticket and turns into a pill with `Change`; in the last ten minutes, `Go in early` appears. Each person writes only their own answer; the others in the same place see it, and it is not sent anywhere else.

`Plan a live session` opens Schedule's new event, already marked live and set to the kind you last started; you choose the title, the time and who to invite there. People who can only read the Schedule see a line saying so instead.

Five minutes before a session you host, are invited to, or said `I'm in` or `Maybe` to, a quiet bar slides down (`Design review starts in 5 min`, with `Asha hosts · 2 others are in` under it) and `Go in early`. When it starts, the same bar turns in place: the bell gives way to the live dot, and it says `Design review is starting`, with `Go in` taking you straight into the session. Each nudge comes once, even after a reload, slides back up when closed with its own button, and never shows while you are already in that session. `Can't make it` means no nudge. Under reduced motion the tickets and the bar do not move, and the fuse is a still line.

The idea comes from the build-alongs in Vinny's "Apps made together" prototype, a host, a time and an RSVP; Creative takes it further by letting a planned session warm up on its ticket as the start nears, and by giving the moment it starts its own place.

### Labs: Sessions in your other projects

Off by default. Turn it on in Settings › Advanced › Labs (`Sessions in your other projects`) or in Creative's own settings. When you have other projects or workspaces, a quiet button sits under the list of sessions: `Look in your other projects`, with `Reads the lists of sessions there, once, when you press` beside it. A search that matches nothing here offers the same button beside `Clear search`, and keeps the words you typed. Nothing is read before the press, and nothing is read again until you press `Look again`.

The press opens a section, `In your other projects`, with one group for each place that has sessions: the project's name with its organisation and workspace beside it (`Launch plan`, `Acme · Design`), a workspace with its organisation, or a workspace on this device with `On this device`. A session on now comes first, with `Live` and `Join`, then the ones coming up, then the newest; a place shows four, then `Show N more`. The end of each heading says what is happening there: `1 live now`, else `Next: tomorrow 10:00`, else `Last: 2 days ago`. With a mouse those words come out, and the place's name turns to full ink, when you point at the place or move the keyboard into it; on touch and for screen readers they are always there. The places come in one after another, a beat apart; under reduced motion they are simply there.

The list's search and its kind chips go over these rows too, and the search field shows once there are more than 8 sessions here and there together. `Unfinished` leaves them out, because a half-written card is known only for the sessions here. Pressing a session takes you to its project and opens it there, by the title and kind the list there has now (`Opening one takes you to its project.`). View-only members can look and open too.

What could not be read is said at the foot (`2 places could not be read.` with `Try again`), and so is a look that stopped at the first places. While you are presenting, or someone is beside you, the section says so and shows nothing. `Put away` closes it and gives the keyboard back to the button. Putting it away, moving to another project or workspace, opening a session or turning the lab off forgets everything it read: nothing is kept on this device or in Creative's storage, and nothing is written in the other places. What comes back is read as strictly as the list here, so a malformed entry never shows.

The idea comes from vibrant.design's [Scrolling World Clock List](https://vibrant.design/feed/tjt6iz3-scrolling-world-clock-list) by Swami, a quiet list of places where pointing at one brings out what the time is there; nothing is copied.

### Labs: Take a session to another project

Off by default. Turn it on in Settings › Advanced › Labs (`Take a session to another project`) or in Creative's own settings. It takes chosen cards, or only how a session is set up, to another of your projects or workspaces. There are always two presses: you choose the place in Mini's own dialog, and there a sheet shows everything that came and adds it only when you say so. Nothing changes in the place it came from, and Creative never learns which places you have or which one you chose. It also works the other way, at the end of this section: cards from another place, brought into the session you are in.

- **Cards.** Select cards on the board, then `Move to` › `Take to another project…` (someone who can only look has it in the bar itself). Their words, lanes and labels go, at most 60 cards at a time; more than that is said, and nothing is left behind quietly. A link card goes with its address; a picture or a file stays, and Creative says so.
- **The shape.** `Use this shape in another project…`, in a session's `More` and in its row's menu on the list, takes the session's kind, its lanes and its voting rules: no card, and neither its name nor its project's. Lanes that people changed keep their names, colours and order in places of the same organisation, and from a workspace of your own in any place. The names are words people wrote, so a team's stay in its organisation: anywhere else the session starts with the usual lanes of its kind, and Mini's dialog says so. The sheet there names the lanes that come.
- **What never goes:** who wrote or voted, votes and any order made from them, reactions, answers, comments, links to tasks. A card that is face down for you in a writing round cannot be selected, so it cannot go. Cards of a team's session go only to places of the same organisation; Mini's dialog says so.

There, a sheet opens over the list, `Bring in “Names for the launch”`, with a line that says where it came from and who will see it (`From Launch plan. Everyone in Website refresh will see what you add.`). Every card comes ticked, with `Untick all`, and goes to a `New session`, whose title you can change, or to one of six sessions here near to today. A card whose lane is not there goes to the first one. `Start the session` or `Add 4 cards` writes it, as cards of yours, and opens the session with `4 cards added` and `Undo`. Undo takes off exactly those cards, except one that somebody changed or voted on since, and takes a session started for them off the list again unless something else was put in it. Someone who can only look there is told so. The sheet is offered once on this device, for ten minutes, in that place alone, also with the switch off there; after that the plain list shows. The cards settle in one after another; under reduced motion they are simply there.

**The other way: bringing cards.** `Bring cards from another project…`, in a session's `More` beside `Use this shape in another project…`, opens a sheet over the session you are in. It is there when you can add cards here and have another project or workspace.

1. **Pick a session.** Pressing the row reads the lists of sessions in your other places, once. They stand by place, the most recent first, four a place until `Show more`, with a search when there are more than eight. Cards of a team come only into places of the same organisation, which Mini itself enforces; cards of a workspace of your own may come anywhere.
2. **Tick cards.** The session's cards show under their lanes, none ticked, with `Tick all` for a lane and a search when there are more than twelve. `Add 3 cards` puts them into this session as your own, in the lanes they had or the first one where a lane is not here, at most 60 at once, with `3 cards added` and `Undo`. Pictures and files stay there, and the sheet says how many.

Names, votes, reactions, answers, comments and links to tasks never show or come along. What that session hides from you stays hidden: cards face down in a writing round, hidden by the host, parked, or written at another table. A session its host closed to you `cannot be opened now`. Nothing is written there, and what was read is forgotten when the sheet closes, or at once when you start presenting.

The idea of the settling cards comes from vibrant.design's "Playful Language Switcher Menu" by ozkan; nothing is copied.

### Labs: Invite people to a session

Off by default. Turn it on in Settings › Advanced › Labs (`Invite people to a session`) or in Creative's own settings. A session in a shared workspace or project shows `Invite` beside the people at the top. It opens a sheet with a QR code, one line on who can join (`Anyone in Studio can join with this link.`), the link with `Copy link`, `Copy invite message` (the session's name, how to open it and the link, ready for a chat) and `Show to the room`, which fills the window with a large code, the session's name in its kind's colour and how many people are already here, for a shared screen or a projector; Escape or `Done` goes back to the sheet. The code draws itself as round dots that ripple out from the middle, the three corner eyes landing last; under reduced motion it is simply there. The code is dark on light paper in both themes, so cameras can read it. A session on this device only has no `Invite`, because nobody else could open it.

The link is Mini's own deep link, `mini://open?app=dev.mini.creative&view=main&session=…&ws=…` (`prj=…` for a project's session). It names the session and where it lives, never its title or cards. Pasted into Mini's search, it opens that session for someone already in that workspace or project, with the title the list there has; for anyone else the shell says `That link is for a workspace you are not in.` A session that is no longer in the list says so on the list, and nothing opens. Opening a session by its link never adds it to the list or changes it. Links clicked outside Mini do not open Creative yet, so the hint under the link says to paste it into Mini's search.
### Labs: Warm-ups

Off by default. Turn it on in Settings › Advanced › Labs (`Warm-ups`) or in Creative's own settings. Whoever runs a session (the host while it runs, else anyone who can write on the board) can start a quick game for everyone from More › `Warm up`:

- `This or that` (30 seconds): two choices, everyone picks a side.
- `Quick poll` (45 seconds): one question and two to four answers.
- `One word` (60 seconds): everyone says one word.
- `Idea sprint` (2 minutes): as many ideas as the room can write, towards a goal of five ideas a person (10 to 100).
- `Pass the pen` (20 seconds a turn): one piece written a line at a time, each person in turn. It needs someone else in the session.

Choosing one deals a prompt that fits the session's kind (a meeting gets `How much of this meeting do we need?`, a build gets `Ship today or polish tomorrow?`), ready to go: the keyboard is on `Start for everyone`, so Enter starts it. `Shuffle` deals another prompt, every word can be changed first, and nobody else sees it until it starts. Escape puts it away.

Once it starts, everyone with the lab on sees a panel above the board, with the clock and a thin line that drains as the time goes. Picks show as they happen: in This or that a knot on a rope between the two sides leans towards the side more people picked, and each side shows the faces of the people on it; in a poll each answer's bar grows with its share; in One word each word joins a cloud, and a word said again grows a size. A line under it says who picked the same as you (`You and Ben picked Coffee.`). You can change your answer until the time is up.

An idea sprint has no answers of its own: each idea is a real card, put straight into the lane new ideas go to, and every card written on the board while it runs counts. A meter fills towards the goal (`7 of 15 ideas. Can we get there?`), with a dot in its writer's colour dropping in for each idea; reaching the goal makes the meter glow once for everyone, and a small tally shows how many ideas came from each person. The box keeps the keyboard, so ideas can come one after another.

In Pass the pen, the people in the session take turns, the starter first and then the others by name (twice round when there are three or fewer, 12 turns at most). The faces sit in a row and a small pen slides from one to the next. Whoever holds it gets the box with the keyboard already in it and writes one line (`Pass to Ben`, or `Finish it` on the last turn); everyone else watches `Ben is writing` and then the line arrive under the ones before. A turn with no line after 20 seconds passes by itself. The pen moves on as soon as a line comes, so the piece is done as soon as the last turn is. The result card is the whole piece: `Pass the pen · A rainy Tuesday: It was raining. / Then the sun came out.` Only the person whose turn it was can write that turn's line. Whoever runs the session can press `Finish now`, or `Finish the warm-up` in More. The session hears the start and the end once.

When it is over, the winning side or answer is marked, and a moment later (so a late answer still counts) the result goes on the board as one card in the lane new ideas go to (a meeting's Notes, a brainstorm's Ideas): `Warm-up · Coffee or tea? Coffee 5, Tea 3`. It is put there by whoever started it, or, if they have gone, by whoever runs the session; `Put it on the board` does it at once. The panel says `On the board, in Notes` and a copy of the result flies to its card on the board (or drops towards the board when that card is out of sight). Then the panel folds to one line that says what it came to (`Tea 1, Coffee 0 · On the board, in Ideas`); the arrow opens it again. Someone who arrives after the result landed sees it folded. The result stays above the board for 10 minutes or until you close it. Reduced motion keeps the panel still and folds it without moving.

When a session's board is empty and someone else is there, whoever runs the session sees one line above the board with the faces of the people here: `Ben is here. Start with a warm-up?`, with `This or that`, `One word` and `Idea sprint`. One press deals that game. `Not now` puts the offer away for this visit, and it goes by itself once there is a card or a warm-up. Before a planned session starts, while people gather for it, the same offer shows even when the board has cards on it: `Ben is here early. Warm up while you wait?`, with the faces swaying gently in turn.

Once a warm-up is over, whoever runs the session sees `Play again` in its header, folded or not. It deals the same game again, starting from the prompt after the one just played, so the room gets a new question with one more press. Each person's answer is their own entry in the session, so nobody's answer can overwrite another's.

The idea comes from Vinny's "Apps made together" prototype, whose live rooms start with a quick shared moment (pick the day-two adventure, say you're in); nothing is copied. Mini makes it the first minute of any session, deals the prompt so starting takes one press, and keeps the result on the board. The sprint and the pen take the prototype's "build together" feeling into writing: a goal the whole room fills, and one piece passed from hand to hand.

**Knock first.** At the foot of the invite sheet, `Knock first` closes the door: everyone already in the session stays in, and anyone who arrives later meets a door instead of the board. Until they are let in, its picture in the gallery and its cards in Decisions and actions stay out of their lists too. The door has a little round window with the faces of who is inside, the host's name (`Hana asks people to knock`) and `Knock`. A knock shakes the door three times, with a ring going out at each, and the host sees a chip under the header, `Lou is at the door`, whose face nods in the same rhythm, with `Not now` and `Let in`; two or more knocking show as a count with `Let everyone in`. Let in swings the door open on its hinge onto the board (`You're in`). Not now tells them `Not just yet` and holds the Knock button for 20 seconds. A person who joined as a guest is marked `Guest` on the chip and, at the door, told that they can look and react while the workspace decides whether they can add cards. Escape or `Back to sessions` leaves the door.

The door travels in presence (`creative.door` from the host, `creative.knock` from whoever knocks), so nothing is written to the board or the list, and it opens again when the host leaves or unticks it. It is a courtesy, not a lock, and the sheet says so: anyone who can open the session can still read its cards. A door someone closed is honoured even by people who have not turned the lab on, so the ask reaches everyone; only a host with the lab on can close one. Under reduced motion nothing shakes or swings.

**Hop in.** This one is on for everyone, with or without the Labs switch. A session opened from a row on Home, a ticket from the Schedule (`Go in`, `Hop in`, `Go in early`) or the starting-now bar grows out of what was pressed: the screen opens from that row's box to the whole window, and a soft ring spreads from where it was, so the eye follows the row into the room (`hop.ts`). Under reduced motion, or with motion off, nothing is kept and the session slides in or simply appears as before. A press older than a second and a half is not used, so a slow open lands without a hop.

### Labs: Session templates

Off by default. Turn it on in Settings › Advanced › Labs (`Session templates`) or in Creative's own settings. The list of sessions gets a `Templates` button in its header (not for someone who can only view the sessions); it opens `Start from a template`.

The gallery holds fifteen ready-made sessions, each with a warm-up, cards to start with and the steps it goes in: Retro, Pre-mortem and Interview debrief (`Look back`); Brainstorm, Wild ideas and Name it (`Ideas`); Design crit and Show and tell (`Feedback`); Planning, Kickoff, Weekly check-in and Pick one (`Plan`); Hack day, Pick what to build and Bug bash (`Build`). The chips narrow the gallery to one of those; `Surprise me` opens one at random. Each template is drawn as the session it becomes: a small board in its lanes with its first cards on it, and a ribbon of its steps, each as wide as its minutes, the warm-up hatched. Pointing at a template, or moving the keyboard to it, plays it through: the light walks the ribbon, the step's name shows under the template's name, and the lane each step works in lights on the small board. Under reduced motion nothing plays.

Choosing a template opens its setup page, which grows out of the tile: the title (`Retro · Dec 18`), `How long do you have?` (`Shorter`, `As planned`, `Longer`; the steps refit to the time and keep their shares, at least a minute each), the steps with what everyone does in each, and `Cards to start with`, each of which can be left out. `Start session` lists the session, writes the cards into their lanes and the steps into the session, and opens it. If the cards and steps cannot be written, the session still opens, empty.

In the session, one line over the board says how it goes: before it starts, the template's name, how many steps and how long; during a step, `2 of 5`, the step's name, what to do and the time left (`4 min left`, then `2 min over`), with a thin line filling as the time goes; after the last, `All steps done`. The lane the step works in is lit on the board. Whoever runs the session presses `Start`, then `Next: …` (it turns primary when the time is up) and `Finish`, or `Start again` at the end; anyone can hide the line for themselves until the next step. Screen readers hear each new step once (`Step 2 of 5: What went well, 6 minutes. Everyone writes what went well, one thing per card.`). The steps are kept in the session, so everyone with the lab on sees the same step; anyone with it off sees the cards and no steps. The steps are a guide, never a lock: nothing stops a card being written anywhere at any time.

Any session can become a template from its More menu: `Save as a template` opens a sheet filled in from the session (its title as the name, what it is for, its lanes with their names, colours and order, the session's steps or one step per lane when it ran without, and its first twelve cards ticked). A small board and a ribbon show the template as the gallery will draw it. `Save template` keeps it in the workspace's `templates` room, so everyone in the workspace sees it on a `Made here` shelf at the top of the gallery, with who made it. Your own have a Remove button, and `Undo` puts one back while the gallery is open. A saved template is checked key by key like everything else in a room: cards and steps must sit in lanes the template has, and nothing else rides along. Templates saved before lanes could be changed have the lanes of their kind. A version of Creative from before this does not show a template with lanes of its own.

The idea comes from the ready-to-remix spirit of Vinny's live-building prototype, "Apps made together"; Creative takes it to how a session is run: a template shows the session it becomes before you open it, refits to the time you have, and stays with the session as one calm line.

### Labs: Present a board

Off by default. Turn it on in Settings › Advanced › Labs (`Present a board`) or in Creative's own settings. While a session is live and the board has cards, the host's `More` menu offers `Present the board`. A sheet suggests a path (`Every card`, `One stop per lane` or `Most votes`, plus `Last time` when an earlier show exists); each stop can move up or down or be left out, up to 40 stops, and `Start presenting` begins. Everyone in the session then sees the show over the board: one stop at a time, a card large, a stack fanned out or a lane as a small grid, flying out of its place on the board and back into it when the show moves on (it slides in from the side when that place is out of sight). The host moves with `Next` and `Back`, the dots along the bottom, or the arrow keys, Page Up, Page Down, Space, Home and End; the last stop's button reads `End the show`. Each stop also puts its card on screen with the live spotlight, so people without the lab still see it on the stage.

The audience reacts with the buttons along the bottom or keys 1 to 5. Reactions rise in each person's own colour, the stage warms with how much the room answered, and each dot along the bottom keeps that warmth, so the host sees where the room leaned in. The writer of the card on screen sees `Your card is up`. `Explore on my own` (or Escape) steps out to the board; a `Rejoin` chip brings them back to the current stop, and the host sees how many are exploring. When the show ends, the three stops the room answered most stay on screen for a few seconds. Anonymous cards stay anonymous. The show is one entry in the room (`show`), so a person who joins late lands on the current stop. Under reduced motion stops simply appear and nothing rises; under forced colours the dots and the current stop keep system colours.

### Labs: Life on the lane tabs

Off by default. Turn it on in Settings › Advanced › Labs (`Life on the lane tabs`) or in Creative's own settings. It changes only the lane tabs of a narrow window (one lane at a time); a wide window shows every lane and is unchanged.

- **Who is there:** in a live session, a hidden lane's tab shows a small face in each person's colour, with their shape and initials, for everyone on a card in that lane (two, then `+N`). Faces overlap like a stack of chips and move from tab to tab as people move.
- **What is new:** when someone else adds cards to a lane you cannot see, its tab shows how many (`+2`, up to `9+`) in the session's colour, popping each time it grows. Opening the lane clears it. Your own cards, and cards added to the lane you have open, never count. A card that is deleted or moved on stops counting.

A screen reader hears each tab's name, its cards, what is new and who is there (`Shortlist, 5 cards, 2 new, Amy Park here`), and one line when cards arrive out of sight (`2 new cards in Shortlist.`). Under reduced motion nothing pops. In forced colours the faces and the count are outlined.


### Labs: Within thumb reach

Off by default. Turn it on in Settings › Advanced › Labs (`Within thumb reach`) or in Creative's own settings. It shows only in a narrow window (one lane at a time); a wide window is unchanged.

On a phone held in one hand the top of the screen is the hardest to reach, and that is where the lane tabs and the live bar sit. A small dock rests at the foot of the screen instead, clear of the home indicator:

- **The lanes either side:** one press goes back or on (`Back to Ideas`, `On to Shortlist`). At the first or last lane that button is dimmed. The tabs stay at the top for reading.
- **Add a card:** the lane's own wording and its name (`Add an idea · Ideas`); a press takes you to that lane's add field, wherever it is in a long lane. Someone who can only look sees the lane's name instead.
- **A dot per lane:** the shown lane's dot stretches long, and with `Life on the lane tabs` on, a hidden lane with cards new to you glows in the session's colour.
- **Raise hand:** once the live session has started.

The dock rises in once, the lane's name slides in from the side the lane came from, and the dock steps down out of the way while you write or edit a card or carry one, coming back when you are done. Every target is at least 44 px. Under reduced motion nothing moves; in forced colours the dock and its dots are outlined. In a right-to-left language the arrows turn round.

### Labs: Cards you can pick up

Off by default. Turn it on in Settings › Advanced › Labs (`Cards you can pick up`) or in Creative's own settings. It changes only how cards look and move; nothing new is saved to the board.

Each card rests at a slight lean of its own, under a degree either way and the same on every device, so a board looks placed by hand. Pointing at a card, focusing it, opening its menu or editing it straightens it. Pressing it sinks it a little into the board before it comes away.

Picked up, the browser's still drag picture gives way to a picture of the card drawn over the page: it lifts a touch, its shadow drops away under it and softens, and it tips from where you hold it and swings behind you as you carry it, on springs. Let go on a lane and it flies to its new place as the lane makes room, then is pressed down with a small give; let go nowhere and it flies home. Dropped on another card (Card stacks), it slides under that card, which sinks a little to take it. A stack's edges lie a little crooked, and an open stack deals its cards out.

A new card is pressed on like a sticker, with a little bounce; a card someone else added lands from higher, so it is noticed across the room.

With reduced motion, or with the lab off, cards lie flat and drag as before. On a touch screen cards are moved with their menu, as before.

The idea comes from the sticker-board revamp of Vinny's live-building prototype, "Apps made together", where cards sit tilted on a pinboard and straighten when touched. Creative takes it from a hover to the whole life of a card: picked up, carried, put down and arriving.

### Labs: Zoom and board map

Off by default. Turn it on in Settings › Advanced › Labs (`Zoom and board map`) or in Creative's own settings. It changes how you move around a session's board on a window wide enough for the lanes side by side; on a narrow window, where one lane shows at a time, the board is as before. Nothing new is saved to the board, and nobody else's view moves.

The lanes stop scrolling one by one: the whole board is one plane that scrolls together. Pinch on a trackpad, or hold Ctrl (⌘ on a Mac) and scroll, to zoom at the pointer, from 30% to 200%. Drag any empty part of the board (between cards, a lane's title, the space under its cards) to move it; a quick drag throws it and it slides to a stop. The middle mouse button drags from anywhere. Double-click empty board to see the whole board at once, and again to go back to 100% where you clicked. Cards keep every press, drag and key they have without the lab, at any zoom. Zoomed out, the lane titles grow back so they stay readable.

A small pill at the bottom left zooms out (`−`), says the zoom and goes back to 100% when pressed, zooms in (`+`), fits the whole board (`Fit`), and shows or hides the map. The same keys work outside a field: `−`, `+` (or `=`), `0` for 100% and Shift+1 for the whole board. The status line says the new zoom (`Zoom 80%`).

While some of the board is out of view, a map rises in at the bottom right: the lanes, every card, the part of the board on screen, a dot in each person's colour on the card they are looking at, and a soft glow, breathing slowly, where things have just happened. A card glows when it is added, edited, moved, labelled or voted on, and while people are looking at it; the glow cools over a minute or two. Press the map to glide there, or drag on it to move the view as you go. Under the map, a face for each person on the board (up to five) flies to the card they are looking at, and `Busiest` flies to the warmest part of the board. Long trips rise a little in the middle, so the board passes under you, and on arrival a ring blooms around the card in that person's colour; the status line says where you are (`Ben is looking at: Ship on Friday`, `Busiest spot: …`). Whether the map shows is kept on this device.

Under reduced motion nothing glides or breathes: the board jumps to where it goes and the map is still. Under forced colours, the part on screen and the arrival ring use the system highlight.

The idea comes from Vinny's live-building prototype, "Apps made together", where the whole build is in view with everyone on it. Mini takes it further with a map that shows where the room's attention is, not only where people are, and a way to go there in one press.

### Labs: Remix a session

Off by default. Turn it on in Settings › Advanced › Labs (`Remix a session`) or in Creative's own settings. Anyone who can start a session here sees a `Remix` button under a session's title. It opens an invitation, `Remix this session`: the cards that would come along fan out like a hand of cards and deal again as the choice changes. Choose `Every card`, `The ones people voted for` (offered only while votes are shown and some cards have them) or `Just the lanes`, what kind of session it becomes, and its title (`Remix of …`). The line under the choices names who stays credited. `Start my remix` gathers the hand and lifts it away, and the new session opens with its cards dealing onto the board.

A remix copies the words of the cards people wrote, their labels and who wrote them, so every card is still credited to its writer. Votes, reactions, stacks, rounds and cards an app wrote stay with the original. A remix of the same kind keeps each card's lane; a remix of another kind starts every card in its first lane, ready to sort again.

Under a remix's title, `Remix of Team retro · made by Asha, Ben and 2 others` says where it came from, with their faces; a session that has been remixed says `Remixed 3 times`. On the list of sessions, a remix's row says `Remix of …`. When someone else remixes a session you have open, a soft line says so (`Ben just remixed this`, with `Open theirs`) for two minutes, and screen readers hear it once.

Pressing either line opens `How this session travelled`: a family tree from the first session down through every remix, a generation per row, with curved lines in each session's colour. The lines draw in a generation at a time; pointing at or focusing any session lights its path back to the first. Each session shows who started it and how many cards it carried; yours says `You are here`. Pressing one opens it. A session no longer on the list stays in the tree as a dashed outline, named from its remix's credit line. The tree keeps up to 40 sessions and 8 generations and says how many more there are. Reduced motion draws it at once.

The credit line is all a remix stores of its source: the source's id, title and kind, up to 8 of the people who wrote its cards (most cards first), how many people wrote cards, and how many cards came along. It sits on the new session's entry in the list (`SessionInfo.from`, checked by `isRemixFrom`), so the family can be drawn from the list alone. The idea comes from Vinny's "Apps made together" prototype, where a remix always credits the people who built the original and a profile shows how an app travelled; Creative takes it from apps to sessions and makes the remix an invitation with a dealt hand rather than a copy command.

### Labs: Huddle

Off by default. Turn it on in Settings › Advanced › Labs (`Huddle`) or in Creative's own settings. It is for people talking while they work on the board. Mini has no way to carry live sound between people, so the huddle works like a walkie-talkie: hold Talk to say something, let go and everyone else in the huddle hears it. Who is in and who is talking is shared through presence only while it lasts; clips go in a room of their own beside the session (`v.<session>`) and never become cards.

More › `Join the huddle` (in a live session) puts your face in a small dock at the bottom-right of the screen, beside anyone already in, in the order people came. While others are in and you are not, the dock is one line with a Join button (`Asha and Ben are in a huddle`). The first time you join, a quiet line says how talking works.

Hold `Hold to talk`, or hold the Space bar anywhere on the board but a field, a button or a menu, and you are talking: your face lifts out of the row, rings ripple out of it, and everyone's dock reads `Asha is talking about “Hack week”`. The card under your pointer, or the card with the keyboard when you talk from the keyboard, is ringed in your colour with your name on a small tag on every screen, so "this one" means the same card for everyone. Moving to another card while you talk moves the ring with you. Letting go, leaving the window or switching away stops talking; a talk is let go by itself after three minutes.

`Mute` keeps you in the huddle with Talk locked and a slashed microphone on your face; pressing Talk while muted says `You're muted. Unmute to talk.` `Leave the huddle` (in the dock or in More) takes you out. Leaving the session, closing the window or turning the lab off takes you out too. A person with two windows open shows once: in if either is, muted only if both are.

#### Sound

While you hold Talk (up to 30 seconds), Creative records through Mini's microphone bridge (`huddleMic.ts`, the one Voice uses; the app frame cannot open the microphone itself). Your face rings as loud as you are, on every screen. When you let go, the clip is cut into parts under a room entry's 32 KB and written to the voice room (`huddleVoice.ts`); everyone else in the huddle hears it, one clip after another in the order they were said, while the speaker's face rises and glows with the sound and the caption reads `Hearing Asha about “Hack week”`. A clip that reaches 30 seconds is sent by itself and says so.

- Creative declares `device.microphone` and opens the microphone only while Talk is held: nothing listens before the first hold, between holds, while muted or outside the huddle. Mini shows "Mic in use" whenever it records.
- If Creative has not been allowed the microphone, the first hold says so with `Allow the microphone`, which opens Creative's page in the Library; the huddle still shows who is talking. A Mini without the bridge, or without the voice room, keeps the huddle silent and says so once.
- Only people in the huddle open the voice room, so only they hear clips. Nobody hears their own clip, a clip is played once, and a clip that arrives more than 90 seconds late is not played. Someone who may only look at the session hears the huddle but cannot send clips.
- When the window may not play sound until it is pressed, clips wait under the dock (`Asha said something` with `Play`).
- The speaker removes their clips two minutes after saying them; anyone in the huddle clears clips left behind for ten minutes. Muting mid-hold, leaving or closing the session throws a half-said clip away.

Under reduced motion nothing ripples or lifts: a talking face keeps a thick still ring and the caption says who is talking. A screen reader hears who joins, who leaves and who starts talking, once each. The rings on the cards take no pointer.

The idea comes from Vinny's live-building prototype, "Apps made together", where people build while they talk. Creative takes it as far as a board can: who is in, who is talking, which card they mean, and what they said.

### Labs: Tell me when it's live

Off by default. Turn it on in Settings › Advanced › Labs (`Tell me when it's live`) or in Creative's own settings. Nothing is written to any session and no one is messaged.

Each session in the list has a small bell beside it, shown when the row is pointed at or focused and kept once it is rung. Pressing it swings the bell and says `I'll tell you when Design review goes live`; pressing it again quiets it. A person can ring the bells of eight sessions per workspace; ringing a ninth quiets the one rung longest ago and says so.

When someone starts a session whose bell you rang, Creative tells you once:

- **You are looking at Creative:** the bell on that row rings with a soft ring around it, and one calm note appears at the foot of the screen, `Design review is live · Priya is hosting`, with `Hop in`. It goes by itself after twelve seconds, and stays while the pointer or the keyboard is on it.
- **You are anywhere else in Mini, or Mini is in the background:** Mini's own toast, `Design review just went live · Priya is hosting`, with `Hop in`, which opens Creative straight into that session. When no Mini window is in front, Mini may show it as a system notification, under Mini's usual notification settings and its limit of six an hour per app.
- **Do Not Disturb is on:** nothing is shown. When it ends, one toast says `While Do Not Disturb was on, Design review went live, and it's still going`, and only if it is still going.

It stays calm: starts that land within a couple of seconds are told together (`Design review and Retro just went live`, `3 sessions you follow just went live`, with `See them`), toasts are at least a minute and a half apart, each start is told once even across reloads, and nothing is told for a session you are already in, one you started yourself, or one that started more than a quarter of an hour ago. Creative listens while it is open, even on another screen or in a hidden pane; it does not wake Mini.

The idea comes from Vinny's live-building prototype, "Apps made together", where people are drawn into a session as it happens; Mini takes it further by letting each person choose the sessions they care about and telling them in the quietest way that still reaches them.

### Labs: Rewind a session

Off by default. Turn it on in Settings › Advanced › Labs (`Rewind a session`) or in Creative's own settings. Anyone in a session with at least two cards can open More › `Rewind the session`. A line of fine ticks appears under the header, one for each slice of the session from its first card to now, each as tall as the writing in that slice, so a burst of ideas and a quiet stretch can be seen before any card is read. The tick under the thumb stands tallest.

Moving along the line puts your board back as it was then: cards written later leave, and votes, reactions and stacks count only as far as that moment. The line says where you are (`12 min in`, `Now`) and how full the board was (`9 cards from 3 people`). The session's moments sit above the ticks as small marks (`The writing round started`, `The writing round ended`, `The first vote`), and the line names one when you reach it. `Play` walks the whole session from its first card to now in about six seconds; under reduced motion it moves a tick at a time. The arrow keys, Home and End move the line too, and screen readers hear where you are in words. `Back to now` or Escape returns to the live session.

Looking back is read only and for you alone: nobody else's board moves, and you cannot write, vote or move cards until you are back to now. What is shown is when each card was written; a card edited or moved later shows its words and lane as they are now. A writing round's face-down cards stay face down.

The idea comes from vibrant.design's [Earth Deep-Time Scroll Timeline](https://vibrant.design/feed/36imvo0-earth-deep-time-scroll-timeline) by manu, a scroll-driven scrubber of fine ticks that walks a long history back to today; nothing is copied. Mini makes the ticks the session's own rhythm, marks its moments, and lets the board itself go back in time.

### Labs: Parking lot

Off by default. Turn it on in Settings › Advanced › Labs (`Parking lot`) or in Creative's own settings. Anyone who can write in a session can choose `Park for later` from a card's menu (`Park the stack for later` on a stack's top card). The card leaves the board and waits under the lanes as a numbered ticket (`No. 03`) that keeps its lane, who wrote it and who parked it. The session hears it once: `Parked: Weekly demo. 3 cards parked.`

The lot shows only while something is parked. Its button says how many (`3 cards parked`) and opens the tickets. `Bring back` returns a ticket to its lane, and `Surprise me` brings one back at random, for when the room needs a nudge. A parked card keeps its votes, reactions and place in a stack: they count again once it is back, and a parked stack stands again once all its cards are back. While a card is parked its votes do not count against anyone's limit.

In a session with an end time, the lot opens once in the last five minutes and says what is still parked (`The session ends soon. 2 cards are still parked.`), since the end is when a parking lot is meant to be gone through. Copy summary and Save as file list parked cards under `Parked for later`, without their votes. Looking back with Rewind shows a card on the board for as long as it was there. Parked is a place, not a lock: with the lab off, every card shows on the board as before.

The idea comes from vibrant.design's [Sardine Tin Mini-Projects](https://vibrant.design/feed/ee7afuq-sardine-tin-mini-projects) by Anni Wang, small projects as numbered tickets spilling from an open tin with a Surprise me die; nothing is copied. Mini turns it into a facilitator's parking lot, so a room can move on without anyone's idea being thrown away.

### Labs: Agree together

Off by default. Turn it on in Settings › Advanced › Labs (`Agree together`) or in Creative's own settings. Whoever runs the session can choose `Put on the table` from a card's menu. The card shows above the board (`On the table · put there by Ana`), one card at a time; putting another card there starts again with nobody agreeing.

Everyone who can write holds `Hold to agree`. The button is cut into one segment per person here, and each person's segment fills when they agree, so the room sees how near it is and who is still to say; with more than 12 people a segment stands for a few. A pointer holds the button until its segment fills (under a second); letting go early agrees to nothing and says `Hold the button until it fills to agree.` A keyboard or a screen reader presses it once, which agrees at once. The line under it says where the room is (`2 of 5 here agree`, `All 5 here agree`), and someone who agreed and then left still counts. `Take it back` withdraws an agreement until the card is decided.

`Decide` (or `Decide now`, before everyone here agrees) decides the card with the names of those who agreed. In a brainstorm it moves to `Decided`; in other kinds it stays in its lane. The card keeps a mark (`Agreed by Ana, Ben and 2 more`, every name on hover and for a screen reader), and Copy summary and Save as file list it under `Agreed together` with the names. `Take it off the table` clears the card and its agreements. Looking back with Rewind shows a mark only from when the card was decided. With the lab off, the bar and the marks are not shown, and decided cards stay where they are.

The idea comes from vibrant.design's [Hold to Delete Confirmation](https://vibrant.design/feed/g830j8v-hold-to-delete-confirmation) by aadi, a delete dialog whose wide button is cut into segments that fill while it is held; nothing is copied. Mini turns the deliberate hold from "are you sure" into "I agree", with one segment per person, so a group decision is visible and nobody is counted who did not take part.

### Labs: Several votes on a card

Off by default. Turn it on in Settings › Advanced › Labs (`Several votes on a card`) or in Creative's own settings. It works in a session with a vote limit (`3 votes each`), where a vote given to one card is one fewer for another. Once you vote for a card, a round `+` beside its vote puts another of your votes on it, up to 3 on one card. Pressing the vote itself then takes one back at a time, and the last press takes your vote off the card as before. The session hears where you are once each lands (`2 of your votes are on Weekly demo`).

Your votes on a card show as a small stack of coins in its vote, the newest dropping in last, and the card's count includes them. The vote line shows the votes you have left as full coins and the ones you have spent as empty rings, so you can see at a glance how many you still hold. With none left, the `+` says why, as a vote does. Without a vote limit there is nothing to spend, so the `+` does not show.

A person's votes on a card stay one stored vote with a count, so the board counts them the same with the lab on or off, and older sessions read as one vote each. Hidden votes stay hidden: you see only your own coins until whoever runs the session shows the votes. Catch-up counts each vote that was added while you were away, and Rewind shows a card's votes from when the first one was given.

The idea comes from vibrant.design's [Skeuomorphic Swipe Action Buttons](https://vibrant.design/feed/icycq8f-skeuomorphic-swipe-action-buttons) by Adi., where a coin slides into a slot to pay; nothing is copied. Mini turns the coin into a vote you spend, so a room's limited votes feel like something worth placing, and putting more than one on a card shows how strongly people feel, not only how many.

### Labs: Sound for live moments

Off by default. Turn it on in Settings › Advanced › Labs (`Sound for live moments`) or in Creative's own settings, where `How loud live moments are` sets Quiet (the default), Medium or Loud. Even Loud stays soft: these are cues, not alerts.

Creative plays small sounds for what other people do in a session: someone joining, another person's card landing, a live reaction, votes being shown or a writing round's cards turning over, the session starting and the session ending. A hand going up is heard only by whoever runs the session. What you do yourself makes no sound, and what was already true when you opened the session is not news, so nobody "joins" while the room is still connecting.

Nothing is downloaded or bundled. Every sound is made on the spot from a few soft tones, and all of them are in the session's own key: a brainstorm sparkles (C major), a meeting is soft felt (F major), a build is wooden (D major) and a review is glass (A minor), each on a five-note scale, so many sounds at once still make one chord. Each person has a two-note motif picked from their presence colour, the same colour as their face, so a join is heard as theirs, and their cards land on their note. A card is heard from the side of the board its lane is on.

A busy room gets calmer, not louder. Each kind of sound has a shortest gap between two of its kind, there is a small budget for every three seconds (votes shown, the start and the end always pass), sounds held back fold into the next one as a fuller chord rather than more notes, and the level drops as sounds crowd and as the room fills. From 20 people, a card landing is heard at most every few seconds. A soft limiter sits at the end, so nothing peaks. Nothing plays while the window is hidden, and turning the switch off lets the audio go entirely.

For other parts of Creative: `cue(moment, options)` in `src/sound.ts` is the one way to make a sound. Call it when the moment happens (`join`, `land`, `react`, `reveal`, `start`, `celebrate`, `hand`, `tick`, `wave`, `say`, with `lane`, `voice`, `voices`, `reaction` or `mine`); it does nothing while the switch is off and spaces bursts itself. A part with a figure of its own, like Playful sessions' notes, plays it with `playFigure(moment, tones)` through the same switch, volume and calm. There is no second switch or engine.

The idea comes from the live rooms of Vinny's "Apps made together" prototype, where you notice people arriving and work landing; Creative takes it further by giving each person a sound of their own and keeping the whole room in tune.

### Labs: Lively motion in Creative

Off by default. Turn it on in Settings › Advanced › Labs (`Lively motion in Creative`) or in Creative's own settings.

Creative has grown many small animations, each tuned on its own. This switch gives them one feel. Every movement is one of nine moments, and each moment's curve is drawn from a real spring rather than a hand-picked curve:

- **Arrive:** a new card, a person joining, the stage opening. One soft bounce.
- **Settle:** a lane, a slot or the recap easing into place. No bounce.
- **Leave:** something going away. Quick and plain, so the eye moves on.
- **Lift and drop:** a card picked up tilts a touch and grows; a pin or a ticket dropped lands with a clear bounce.
- **Nudge:** a pin or a vote meter waggles once to ask for a look.
- **Cheer:** a vote, a reaction or being caught up pops a little more than anything else.
- **Glide and follow:** things that travel or track a pointer, with no bounce.

A busy room moves quicker: with five to eight people in a session each moment takes a little less time, and with nine or more less still, so a full room is never left in constant wobble. The shapes stay the same, only the timing tightens.

Lists that arrive together come in one after another, on one shared step, and never take longer than the cap however long the list is. Floating reactions in Playful sessions now last exactly as long as the reaction does, so a love mark is no longer cut short.

Under reduced motion nothing travels, grows or turns: the moments become short fades and loops stop. With Mini's motion turned off, nothing animates. A hidden window stops its loops.

For contributors: the moments are `--cr-<moment>-dur` and `--cr-<moment>-ease` on `:root`, always defined. With the switch off they equal the kit's own timings, so using them changes nothing until it is on. In script, `crMotion(moment)` gives the timing for the current motion level and `crAnimate(el, frames, moment)` plays a Web Animation that drops movement under reduced motion. Distances (`--cr-rise`, `--cr-pop-from`, `--cr-nudge-by`, `--cr-lift-scale`) go to nothing under reduced motion, so a keyframe built on them is safe without its own reduced rule.

### Labs: Live windows

Off by default. Turn it on in Settings › Advanced › Labs (`Live windows`), and turn on `Live windows in Notes` too. A session's More menu
has `Copy a live window`; pasted on a line of its own in a note, the session shows there as a small live window: lanes filling,
the newest card arriving, who is there and `Hop in`. Watching from a note never shows you in the session. The rules are in
[design/live-windows.md](../design/live-windows.md).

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
| D | Open `Decisions and actions` |
| `?` | Show the keyboard shortcuts |
| P | On a session, pin it or unpin it; only you see your pins |
| A | On a session that is over, archive it; on an archived one, bring it back |
| Escape | In the search, clear it |
| Arrow keys | In the kind choice, choose another kind |
| Enter | In `New session`, start the session |

In `Decisions and actions`, `/` goes to its search, Up and Down go from row to row, X selects a row, T makes a task of it or opens the one it has, and Escape clears the selection, then goes back to the list.

### A session

| Key | Where | What it does |
| --- | --- | --- |
| `/` | Anywhere outside a field | Go to the add field of the first lane shown |
| S | Anywhere outside a field | Go to `Find a card` (only when it shows) |
| Enter | `Find a card` | Go to the first card found |
| Escape | `Find a card` | Clear the words, then the filter |
| B | Anywhere outside a field | Bring in tasks, notes and pages from your other apps (also in `More`) |
| P | Anywhere outside a field, in a session | Show the cards on a timeline, or go back to the lanes (also in `More`); on a card, at that card. With Everyone's pointers on (Labs) P points at a card instead, and the timeline opens from `More`; over the timeline P still goes back |
| ← →, Page Up, Page Down | On a bar of the timeline | Move it a day, or a week; with Shift its end, with Alt its start |
| ↑ ↓ | On a bar of the timeline | The card before or after it |
| Delete | On a bar of the timeline | Take the card off the timeline |
| `?` | Anywhere outside a field | Show the keyboard shortcuts (also in `More`) |
| Enter | Add field or card edit | Add the card, or save the edit |
| Shift+Enter | Add field or card edit | New line |
| Escape | Add field | Leave it; what is typed stays as a draft |
| Escape | Card edit | Close the edit; what you changed is kept (`Kept your change`), and the keyboard goes back to the card |
| Up, Down | On a card | Previous or next card in the lane |
| Left, Right | On a card | Nearest card in the next lane that has cards (mirrored right to left) |
| Ctrl+C (Command+C on a Mac) | On a card, with no words selected | Copy its words |
| Ctrl+A (Command+A on a Mac) | On a card | Select every card in its lane |
| Ctrl+Z (Command+Z on a Mac) | Outside a field, while a notice offers `Undo`, here and on the list | Undo the latest step |
| X | On a card | Select it, or let it go; with Shift, every card from the last one pressed in its lane |
| Shift+Up, Shift+Down | On a card | Select from this card to the next ones, one at a time; the other way lets them go again |
| O | On a card that says where it came from | Open the page, PDF, note or task it came from |
| W | On a card that says who wrote it | Show only the cards of that person |
| V | On a card | Vote, or take your vote back |
| E | On a card | Edit |
| D | On a card | Open its details: notes, checklist and cover |
| Up, Down | On the handle of a checklist step | Move the step up or down |
| L | On a card | Next label: Idea, Question, Risk, Action, none |
| A | On a card that asks something | Answer it, or change your answer |
| Enter | Answer | Send it |
| Escape | Answer | Cancel; the keyboard goes back to the card |
| T | On a card, with the Board app installed | Make a task from it, or open its task |
| `1`, `2`, `3` and so on | On a card | Move it to the first, second or third lane, and so on, with `Undo` for 6 seconds; the keyboard goes with it |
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
| K | Anywhere outside a field, with Labs › Session commands on | Open commands: find any action, a card or a person, or write a card |
| 1 to 5 | Anywhere outside a field, while a session runs (Session commands) | React to everyone: Agree, Applause, Love, Laugh, Not sure |
| H | Anywhere outside a field, while a session runs (Session commands) | Raise or lower your hand |
| N | On a card (Session commands) | Go to the add field of the card's lane |
| @ | Commands | List the people here |
| Up, Down, Enter | Commands | Choose a row and run it |
| Escape | Commands | Close; the keyboard goes back to where it was |

A lane is one Tab stop: Tab lands on the last card focused there, or its first card. Apart from Ctrl+A, Ctrl+C, Shift+X and Shift or Alt with Up or Down, the card keys never act with a modifier held; none acts in a field or while a menu or dialog is open. These keys are read from one list (`src/shortcuts.ts`), which the `Keyboard shortcuts` sheet shows; `test/session-voting.test.tsx` checks that every key there is in this table. Once someone reaches a card from the keyboard, a line under the board says `Arrow keys move between cards. V votes, E edits, L labels, X selects, 1 to 3 pick the lane` (view-only: `Arrow keys move between cards`); using the pointer puts it away.

## Rules for contributors

Creative's tests hold most of these; keep them when changing it.

- **Draft protection.** Never drop text a person typed. Card edits and renames are written with `room.patch(id, change, base)` against the value the edit started from, so a newer change by someone else is not overwritten. Open edits live in the session (`CardActions.kept` and `keep`), not in the card, so they outlive a move or a delete. Failed adds and orphaned edits go to the `Card draft` banner. Words in an add field outlive the session's screen: `App.tsx` keeps them (`unsent`, by session and lane, in memory only) until they are added, cleared, or the person or workspace changes. Drafts are retired when the room is replaced, turns read-only, closes or loses access.
- **Focus never falls off the page.** Each screen calls `useKeepFocus(screen, recover)` (`src/keepFocus.ts`). When what had the keyboard leaves and nothing else took it, `recover` picks a sensible place nearby. A new thing that can take focus and then disappear needs a case there.
- **Lists that reorder use `useFlipSettled`** (`src/flipSettled.ts`), not the kit's `useFlip` directly, so a card or row still playing its entrance is measured where it will rest.
- **Notices at the top of a screen go in a `NoticeSlot`** (`src/undo.tsx`), so the screen eases down to make room and back up when the notice goes. One message at a time.
- **Keep views.** The board is built with `keepViews(previous, boardOf(...))` (`src/model.ts`), and `CardItem` and `LaneColumn` are memoised, so a vote or a new card redraws one or two cards. Keep card props and the `act` object stable.
- **All the labs at once.** `tools/e2e/creative-labs.e2e.mjs` opens a session with every lab on in a real browser: More stays two short views, what a card's menu opens stays open, Find stands over the lanes, a game and an idea link are drawn, and nothing runs frame after frame while nothing happens. `test/labs-names.test.ts` keeps two labs from using one class or keyframe name.
- **Reduced motion, twice.** Every animation or transition that moves something is turned off both in `@media (prefers-reduced-motion: reduce)` and under `:root[data-motion="reduced"]` (Mini's own setting). In script, motion runs only when `motionLevel() === "full"`.
- **Forced colours.** A custom mark drawn by a wash, shadow or fill keeps an edge or fill in a system colour under `@media (forced-colors: active)`.
- **Tokens only.** Spacing uses the kit's `--sp-*` tokens (a 1px hairline aside); font sizes, weights, line heights, radii, shadows and colours use kit tokens too. `test/a11y-tokens.test.tsx` and `pnpm lint:style` check this.
- **Touch.** Dragging starts only from a mouse or pen (`grabbable`), and no card is draggable when touch is the only pointer (`useTouchOnly`). Targets on a coarse pointer are at least 44 px.
- **Kept on this device.** Creative's frame has no storage of its own: `localStorage` and `sessionStorage` throw there. Small choices (the kind last chosen, a session's card order, sounds, when you were last in a session, what you have read) go through `onDevice` in `src/kept.ts`, which keeps them in `mini.kv` for each person in each workspace.
- **Where a card came from.** `Card.source` is read with `sourceOn` and nothing else, and a new card's source goes through `CardSources.keep`: in a shared session only what `teamSource` lets through is written on the card or shown from it. A PDF's path, a note's id and a chat's id never reach the room. The Board task a card came from is read with `sourceTask`, and `tasksOf` (`cardTasks.ts`) puts it with the tasks made here, so ask that one for a card's task; it is never written to the room.
- **Pictures say less than boards.** A picture on the gallery is drawn before anyone asked for it, so `pictureOf` (`boardPicture.ts`) leaves out what the session keeps to itself: anything new that a session can hide (words, names, votes, whole cards) needs a case there and in `test/boardPicture.test.ts`. A room read for it is opened with presence off.
- **Personal or shared.** Pins, folded groups and the choice of view are this person's, through `onDevice`; groups and the archive are the workspace's, in the room `sessions.shelf`. The screen says which, where it is done. A session that is on now or to come is never hidden by either.
- **What the Agent is told.** `letIn` (`agentSessions.ts`) stands before every action of the Agent, and a board is read with `readable` (`boardPicture.ts`), which knows nobody. A new way to hide something is left out there, with a case in `test/agentSessions.test.ts`. The widget's own action still answers the person alone.
- **Across sessions.** A thing that a board leaves out for somebody (a new way to hide a card, a mask, a private lane) is left out in `foundIn` (`outcomes.ts`) too, with a case in `test/outcomes.test.ts`. A new lane or kind that says something came of a session goes in `outcomeOf` there.
- **When a card happens.** Read a card's days and person with `rowsOf` (`cardDays.ts`), which knows where each is kept, and never write a last day to a `when:` entry while the card has a Board task or an action item.
- **Words.** Plain words, no codenames or ids as labels, no exclamation marks. Lines that tests read are exported constants in `src/Session.tsx` (for example `CARD_KEYS`, `EDIT_GONE`, `STAGE_LABEL`); change them there.

## Where this lives in the code

| Feature | Files |
| --- | --- |
| Opening a session, handover from other apps | `apps/creative/src/App.tsx`, `model.ts` (`parseParams`) |
| The list of sessions, search, start cards | `apps/creative/src/Home.tsx`, `model.ts` |
| Pins, groups and the archive | `apps/creative/src/shelf.ts` (what is kept, the order of the list, words), `useShelf.ts` (the room, changing it, taking it back), `ShelfParts.tsx`, `shelf.css`, `Home.tsx`, `sideSessions.ts` (the sidebar's rows); a row marked `archived` in `ui/shell/src/state/sidebarModel.ts` and `liveSessions.ts` |
| With Mini's Agent | `apps/creative/src/agentSessions.ts` (who is let in, reading, changing, taking back), `box.ts` (writing on this device, and telling a session that is open), `outcomeKinds.ts`, `worker.ts`; the switch `agentSessions` in `manifest.json` |
| The gallery of boards | `apps/creative/src/boardPicture.ts` (what a picture shows and leaves out), `readPictures.ts` (reading the boards in sight), `SessionPicture.tsx` (drawing one), `shelf.css` |
| Board, cards, drag, stage, Full view, recap | `apps/creative/src/Session.tsx`, `model.ts` |
| Find a card | `apps/creative/src/FindCards.tsx`, `model.ts` (`findCards`), `Session.tsx` (`lanesFound`) |
| Voting rules, labels | `apps/creative/src/model.ts` (`rulesOf`, `votesLeft`, `veil`, `LABELS`), `Session.tsx` (`VoteMeter`) |
| Present a board (Labs) | `apps/creative/src/present.ts`, `showItems.ts` (the `show` entry), `PresentShow.tsx`, `present.css` |
| Keyboard shortcuts sheet | `apps/creative/src/shortcuts.ts`, `KeyboardSheet.tsx` |
| Several panes of Creative | `apps/creative/src/panes.ts` (which pane has a session open, and handing it what was sent), `App.tsx` |
| Into a session from any app | `apps/creative/src/arrivals.ts` (what a send puts on the sheet, which cards are new, words) over the kit's `ui/kit/src/sentIn.ts` (reading words and pages from any app), `sessionChoices.ts` (which sessions, a look into one), `AddToSession.tsx`, `addToSession.css`, `cardsSent.ts` (onto the board), `App.tsx`; the senders' side in `sdk/js/src/sessionCards.ts` |
| Bring in, from inside a session | `apps/creative/src/bringSources.ts` (which apps, what is asked and kept of the answer, words), `BringIn.tsx` (the sheet, B), `bringIn.css`; the cards go on through `cardsSent.ts` |
| A record of a made app on a card | `apps/creative/src/cardRecord.ts` (what the card keeps, a pasted link), `useCardRecords.ts` (reading them, with `@mini/sdk/recordWatch`), `RecordBlock.tsx` (drawing one), `recordBlock.css` |
| Where a card came from | `apps/creative/src/cardSource.ts` (reading one, what a team may have, words, opening it, what is kept on this device), `SourceChip.tsx`, `sourceChip.css` |
| Session commands (Labs) | `apps/creative/src/commands.ts` (what is listed), `CommandBar.tsx`, `commands.css` |
| Save as file | `apps/creative/src/saveFile.ts` |
| Make a report | `apps/creative/src/report.ts` (what is in it, the choices, the suggested opening), `reportPaper.ts` (the document and its looks, with colours of its own since a saved file has none of Mini's tokens), `reportTable.ts` (the table), `reportPrint.ts` (the print window), `ReportDialog.tsx`, `report.css`, `Session.tsx` (`reportSource`); checked in the built app by `tools/e2e/creative-report.e2e.mjs` |
| Add and edit field | `apps/creative/src/CardField.tsx` |
| Size the work | `apps/creative/src/sizeItems.ts` (what the room holds: the round at `sizing`, a choice under `sp:<person>`, a size under `size:<card>`), `sizes.ts` (the table, what a spread says, sums and words), `useSizes.tsx` (what is stored and taken back), `SizeStage.tsx` (the table, the window that picks the cards, a lane's total, the size in a card's details), `sizes.css` |
| A card's details | `apps/creative/src/detailItems.ts` (what the room holds), `cardDetails.ts` (reading them, words, what a copy takes), `mergeWords.ts` (two versions of one text), `sharedWords.ts` (one text several people write in), `useCardDetails.tsx` (what is stored and taken back), `CardDetails.tsx` (the marks and the window), `cardDetails.css`; checked in the built app by `tools/e2e/creative-card-details.e2e.mjs` |
| Answers on a card | `apps/creative/src/answers.ts` (which cards ask, what is open, words), `answerItems.ts` (what the room holds), `CardAnswers.tsx`, `answers.css` |
| A task from a card, and where it stands | `apps/creative/src/cardTaskItems.ts` (what the room holds), `cardTasks.ts` (making it once, reading the Board, words), `whoWhen.ts` (who and when a card's words say), `CardTask.tsx` (the chip, the dialog), `cardTask.css` |
| The timeline of a session | `apps/creative/src/timelineItems.ts` (what the room holds), `cardDays.ts` (which cards, where a date is kept, moving, words), `useTimeline.ts` (reading and writing, Undo), `Timeline.tsx` (the view), `TimelineDoor.tsx` (P, the menu rows, a card's days, the recap), `timeline.css`, `timelineDoor.css`, `Session.tsx` |
| The follow-up on the Schedule, and when a card is planned | `apps/creative/src/planItems.ts` (what the room holds), `plans.ts` (reading Schedule's answer, what shows, what is written, words), `PlanChips.tsx` (the chips, asking); Schedule's side: `apps/schedule/src/originEvents.ts` (action `schedule.origin.events.v1`) |
| Cards that are done on the Board | `apps/creative/src/doneOnBoard.ts` (which cards, words), `Session.tsx` (the line, `moveMany`) |
| Carry on from last time | `apps/creative/src/lastTime.ts` (which session, which cards, once for everyone), `lastTimeTasks.ts` (what the Board says of them, the writes), `LastTimeLine.tsx`, `Session.tsx` (`bringLast`) |
| Several cards into tasks, and what came of them | `apps/creative/src/MakeTasks.tsx` (the sheet, and the making that goes on without it), `taskRun.ts` (one after another, its words), `taskOutcome.ts` (the recap and its copies) |
| What a session came to, for Mini's search and home page | `apps/creative/src/cameTo.ts` (working it out, keeping it), `sideSessions.ts` (the rows) |
| Decisions and actions, across sessions | `apps/creative/src/outcomes.ts` (what counts, what stays private, looking, the copy), `useLibrary.ts` (which sessions are read and when), `Library.tsx`, `library.css`, `LibraryDoor.tsx` (the way in), `librarySpot.ts` (coming back to the row); a task is made by `CardTask.tsx` (`taskFromCard`) |
| What waits in a session, on the list | `apps/creative/src/waitingFor.ts` (the line, reading the rooms), `WaitingLine.tsx`, `landing.ts` (opening on it) |
| Your own lanes | `apps/creative/src/laneItems.ts` (what a lane is, and the layout a session has), `useLaneTools.ts` (each step, with its Undo), `LaneEdit.tsx` (the lane menu, a new lane, `Edit lanes`, dragging), `lanesHere.ts` (the lanes for the parts of a session), `laneEdit.css` |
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
| What's happening in a session (Labs) | `apps/creative/src/activity.ts`, `ActivityLine.tsx`, `ActivityLine.css`, `Session.tsx`; Live now: `liveNow.ts`, `LiveRooms.tsx`, `LiveRooms.css`, `Home.tsx`, `App.tsx` |
| Card reactions (Labs) | `apps/creative/src/reactions.ts`, `model.ts` (`reactionsOf`), `Session.tsx`, `styles.css` |
| Card stacks (Labs) | `apps/creative/src/stacks.ts` (stacks, names, `themesOf`), `model.ts` (`Stack`, `StackName`, `removalOf`), `cardLeave.ts`, `Session.tsx`, `styles.css` |
| Session marks (Labs) | `apps/creative/src/marks.ts` (the glyph field, `litCount`, `markWhen`, what is kept per session), `SessionMark.tsx`, `Home.tsx`, `Session.tsx`, `styles.css` |
| Action items to Tasks (Labs) | `apps/creative/src/actionItems.ts` (the item, whether it is in Tasks, grouping), `whoWhen.ts` (guesses from a card's words, days), `CardTask.tsx` (the task it becomes), `ActionStamps.tsx` (stamp, who and when, the line), `actionItems.css`, `model.ts` (`Item`, validation), `Session.tsx` |
| Comment pins (Labs) | `apps/creative/src/pins.ts` (pins and replies, threads, mentions, gathering close pins, what you have read), `PinBoard.tsx` (the layer over the lanes, the `Comment` pill, a thread, the list), `pins.css`, `Session.tsx` (one mount, `data-lane`) |
| Writing round (Labs) | `apps/creative/src/round.ts` (the round entry, which cards are face down, piles, counts and words), `RoundBar.tsx`, `model.ts` (`Item`, validation), `Session.tsx`, `styles.css` |
| Sessions in your other projects (Labs) | `apps/creative/src/elsewhere.ts` (reading the answer, place names, `momentWords`, what is said), `ElsewhereList.tsx` (`useElsewhere`, the button, the section), `elsewhere.css`, `Home.tsx`; the reading is the shell's, through `mini.places` (`sdk/js/src/places.ts`) |
| Take a session to another project (Labs) | `apps/creative/src/carry.ts` (what goes, the strict reader, what is said), `CarrySheet.tsx`, `carry.css`, `App.tsx` (`addCarried`), `Session.tsx` (`takeAway`, the Undo of `carried`), `PickedBar.tsx`, `Home.tsx`, `duplicate.ts` (`rulesIn`); the choice of place is the shell's, through `mini.places.take`. Bringing cards: `bring.ts` (which places, `pickFrom`, what is said), `BringSheet.tsx`, `bring.css`, `Session.tsx` (`bringIn`); the reading is the shell's, through `mini.places.look` |
| Invite people to a session (Labs) | `apps/creative/src/invite.ts` (the link, what it may carry, who can join), `InviteSheet.tsx`, `door.ts` and `KnockDoor.tsx` (Knock first), `door.css`, `invite.css`, `hop.ts` (Hop in, on for everyone), `App.tsx` (opening by link), `Session.tsx`; the shell's copy of the link rules in `ui/shell/src/state/openLink.ts`; the QR encoder in `ui/kit/src/qr.ts` |
| Weigh up a choice (Labs) | `apps/creative/src/decide.ts` (questions, reasons, places, the view, hints and words), `DecideSpace.tsx`, `decide.css`, `model.ts` (`Item`, validation), `Session.tsx` |
| Game modes (Labs) | `apps/creative/src/games.ts` (the game, pick and build entries, pairings, the bracket, standings and words), `GameStage.tsx`, `games.css`, `model.ts` (`Item`, validation), `Session.tsx` |
| Playful sessions (Labs) | `apps/creative/src/play.ts` (combos, chorus, waves, notes, moments and their words), `PlayLayer.tsx`, `PlayMore.tsx` (Say and moments), `playSound.ts` (the notes and cues, played through `sound.ts`), `play.css`, `liveExtra.ts` (shares several live extras at once), `liveSignals.tsx`, `Session.tsx` |
| Hear live sessions calmly (Labs) | `apps/creative/src/voice.ts` (the voice: levels, spacing, folding, typing hold, what to hear, board news), `LiveVoice.tsx` (live regions, `Recently said`, `VoiceLine`, `useBoardVoice`), `voice.css` (also the reduced-motion net), `Session.tsx`, `liveSignals.tsx` |
| Move cards by holding them (Labs) | `apps/creative/src/holdMove.ts` (targets, paging, scrolling, lean and words), `HoldCarry.tsx` (the touch path and the copy that follows the finger), `holdMove.css`, `LaneSwitch.tsx` (no swipe while a card is carried), `Session.tsx` |
| Idea maps (Labs) | `apps/creative/src/links.ts` (which links are drawn, the card list, the words and the tidy map layout), `LinksLayer.tsx` (the lines, the knob, the pills), `IdeaMap.tsx` (Tidy as a map), `links.css`, `model.ts` (`Item`, validation, a card's links go with it), `Session.tsx` |
| Names off (Labs) | `apps/creative/src/namesOff.ts` (the names entry, anonymous cards, signing, which are yours on this device, words), `NamesMask.tsx` (pill, mask, card foot), `namesOff.css`, `model.ts` (`Card.anon`, validation), `round.ts`, `catchUp.ts`, `helper.ts`, `Session.tsx` |
| Live sessions from the Schedule (Labs) | `apps/creative/src/liveAhead.ts` (reading Schedule's answer, warmth, answers, nudges), `LiveTickets.tsx`, `liveAhead.css`, `App.tsx`, `Home.tsx`; Schedule's side: `apps/schedule/src/liveAhead.ts` (action `schedule.live.upcoming.v1`), `planLive.ts` |
| Life on the lane tabs (Labs) | `apps/creative/src/laneLife.ts` (who is in each lane, what is new, words), `LaneLifeWatch.tsx` (follows the board and the live session), `laneLife.css`, `LaneSwitch.tsx` (draws it in each tab), `Session.tsx` |
| Everyone heard (Labs) | `apps/creative/src/heard.ts` (who has added a card, who is joining in, who is quiet, who is carrying a lot, and the words), `HeardRing.tsx` (the ring, the panel and its actions), `heard.css`, one mount in `Session.tsx` |
| Within thumb reach (Labs) | `apps/creative/src/thumbReach.ts` (what the dock offers, dots, slide side), `ThumbDock.tsx` (draws it, Raise hand), `thumbDock.css`, `Session.tsx` |
| Welcome home (Labs) | `apps/creative/src/welcome.ts` (greeting, headline, templates), `WelcomeHome.tsx`, `WelcomeHome.css`, `Home.tsx`, `App.tsx`, `Session.tsx` (placing a template's cards) |
| Cards you can pick up (Labs) | `apps/creative/src/tactile.ts` (springs, a card's lean, the card in the hand, landing and settling), `tactile.css` (loaded after `styles.css` in `main.tsx`), `Session.tsx`, `flipSettled.ts` |
| Zoom and board map (Labs) | `apps/creative/src/boardMap.ts` (zoom steps, fit, heat that cools, the busiest spot, flights), `BoardZoom.tsx`, `BoardZoom.css`, `Session.tsx` |
| Remix a session (Labs) | `apps/creative/src/remix.ts` (what comes along, credit, the family and its layout, writing the cards), `RemixLine.tsx` (the line under the title, the invitation, the family tree), `remix.css`, `model.ts` (`RemixFrom`, `SessionInfo.from`), `App.tsx`, `Session.tsx`, `Home.tsx` |
| Huddle (Labs) | `apps/creative/src/huddle.ts` (who is in and talking, clip parts, and the words), `HuddleLayer.tsx` (the dock, push to talk and the rings on cards), `huddleMic.ts` (the microphone through Mini), `huddleVoice.ts` (sending, hearing and clearing clips), `huddle.css`, `liveExtra.ts`, `Session.tsx` |
| Tell me when it's live (Labs) | `apps/creative/src/liveNotifyRules.ts` (who is told, how, and the words), `LiveNotify.tsx` (the bell, the listener and the note), `liveNotify.css`, `App.tsx`, `Home.tsx` |
| Rewind a session (Labs) | `apps/creative/src/rewind.ts` (the span, the board as it was, ticks, moments and words), `RewindBar.tsx`, `Session.tsx`, `styles.css` |
| Parking lot (Labs) | `apps/creative/src/park.ts` (tickets, numbering, words and the summary part), `ParkLot.tsx`, `model.ts` (the stored parking), `Session.tsx`, `styles.css` |
| Agree together (Labs) | `apps/creative/src/agree.ts` (the call, agreements, segments, words and the summary part), `AgreeBar.tsx`, `model.ts` (the stored call, agreements and decided cards), `Session.tsx`, `styles.css` |
| Several votes on a card (Labs) | `apps/creative/src/coins.ts` (the setting, what the buttons do and say), `CoinStack.tsx`, `model.ts` (a vote's count, up to 3), `catchUp.ts`, `Session.tsx`, `styles.css` |
| Draw together (Labs) | `apps/creative/src/ink.ts` (strokes, the pen, live strokes, limits), `InkLayer.tsx` (card sketches, live strokes, ghosts), `InkPad.tsx`, `ink.css`, `model.ts` (the `ink` entry), `Session.tsx` |
| Session templates (Labs) | `apps/creative/src/templates.ts` (the gallery's catalogue, refitting steps to a length, starting a session from a template), `guide.ts` (the steps kept in a session, their validation and words), `TemplateGallery.tsx`, `GuideLine.tsx`, `templates.css`, `model.ts` (`Item`, validation), `Home.tsx`, `Session.tsx`; saving your own: `saved.ts`, `laneShape.ts` (its lanes), `SaveTemplate.tsx`, `MadeGallery.tsx` |
| Warm-ups (Labs) | `apps/creative/src/warmup.ts` (the warm-up and answer entries, prompts, counts, the cloud, the result card and words), `WarmPanel.tsx` (dealing one and the live panel), `model.ts` (`Item`, validation), `Session.tsx`, `styles.css` |
| Lively motion in Creative (Labs) | `apps/creative/src/motion.ts` (the springs, `crMotion`, `crAnimate`, the switch), `motion.css` (the `--cr-*` moments, reduced motion), `motionAlign.css` (existing animations on the shared moments) |
| Live windows (Labs) | `apps/creative/src/glanceLink.ts` (what a window shows, serving and watching `work.glance.creative`), `App.tsx`, `Session.tsx` (Copy a live window); Notes' side: `apps/notes/src/liveWindows.ts`, `ui/LiveWindowBlock.tsx`, `markdown.tsx`; the window: `ui/kit/src/liveWindow.tsx` |
| Styles | `apps/creative/src/styles.css` |
| Tests | `apps/creative/test/` |
