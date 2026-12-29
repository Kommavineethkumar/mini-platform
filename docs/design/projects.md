# Projects

Date: 2026-12-24. Status: four stages built, a Labs switch (`labs.projects`), off by default. Decision D155 in
[DECISIONS](../DECISIONS.md), on top of the workspace model in [workspaces.md](workspaces.md) (D86).

A project is a **named group inside one workspace that points at things from any app**: pages, notes, chats, boards, files,
sessions, and the apps that matter for it. In the sidebar it is a place: press it, and the sidebar shows that project and
nothing else.

## What a project was

Until now "project" meant three different things, and none of them could hold a page or a note:

* **A team's project** (Portal): a part of a team workspace with its own members, board, milestones and collab rooms. Choosing it
  in the workspace menu moves the whole window there. A personal workspace had none.
* **A project in Builder**: the code of one app.
* **A room**: how the panes are set out ([Rooms](../../ui/shell/src/state/rooms.ts)), not what belongs together.

## The model

| Question | Answer |
| --- | --- |
| Where does it live? | In one workspace, personal or team. Switching workspace switches the list. |
| What does it hold? | Pointers: the app, the app's own id, the name it had when last seen, and for a page its address. Never a copy. |
| Can a thing be in two projects? | Yes. Taking it out of one leaves it in the other. |
| What happens when a thing moves, is renamed or goes to another page? | The pointer follows it while it is open. A file or folder renamed or moved in Files, or from Mini's bar, is followed open or not, in every project of its workspace, and what is in a moved folder goes with it. |
| What happens when it is closed? | It stays in the project, and a press opens it. A page opened again under another tab is found by its address. |
| What happens when it is deleted in its app? | The app says it cannot find it, and Mini offers to take it out. Mini never guesses that a thing is gone. |
| What happens when a project is deleted? | Nothing in it is closed or deleted, and there is an Undo. |
| What about the team's projects? | They are in the same list without being made. Putting something in one makes a private group on this device under the team's name; "Open the team's space" goes where the workspace menu goes. When the team removes its project, the person's group stays as their own. |
| Who else sees it? | Nobody, but for the single things the person shares with a team. See Sharing below. |

Code: `ui/shell/src/state/projects.ts` (pure), `state/projectsStore.ts` (storage and actions), `frame/sidebar/Projects.tsx` and
`ProjectPanels.tsx` (drawing), `ProjectMake.tsx` (making something new), `state/projectSearch.ts` (finding what is not open), `frame/projectsCommands.ts` (palette).

## What is in no project

Most things belong to no project, so that is a place too: "Not in a project", the last row under the projects, there from the start and
before any project is made. It opens as a project does and lists only what no project has, by app. The projects stand above it as places
to drop on, so loose things are sorted without going back and forth. What is put in a project leaves the list; nothing closes.

## In the apps

While the sidebar is a project, the apps that list things show the project's first, under "In <its name>": the notes in Notes, the apps in
Builder, the sessions in Creative (after what is on now), the PDFs in Reader, the files on the Editor's welcome screen, and its pages on
the Browser's new tab page. The Browser and the Editor show closed ones too. Board keeps its columns, and has a filter instead (below). Canvas keeps no list of its own: its boards are the
sidebar's rows, which the project already lists. It can lay the whole project out instead ("On a board"). A search still looks through everything.

Files keeps a tray. At the workspace's top folder, with no search running, the project's files and folders lie above the list as
small papers with a corner folded in the project's colour, wherever they are kept and open or not: six, then "Show all" in place. A
press opens one and leaves the tray where it is. One that is gone says "Moved or deleted", from one listing for each folder. When the
project's environment has a folder inside the workspace's own, that comes first, as "Project folder"; Files is told it as a path in
the workspace, and nothing of a folder anywhere else. Coming into a project opens nothing and goes nowhere.

The shell tells each of these apps only its own ids (`frame/projectFrames.ts`, `@mini/kit` `projectHere.ts`; the Dashboard has none, see below),
says nothing to an app with nothing in the project, and takes it back while presenting, locked or watched. The Agent is not told.
The Browser also hears the folder of the project's environment, as a path from the workspace's folder and only when it is in there, so a
copy of a download from one of the project's pages can go in its `downloads` folder.
Canvas is told more, but only of a project's own board: see "On a board".

**An app made in Builder for a project** goes in it:

* **What Builder is told.** Only on the press: the project's name and colour, the id to answer with, and what the project is for. While
  presenting, locked or watched the press opens Builder and tells it nothing. None of it is kept with Builder's pane, because panes are
  saved with the layout and projects are not.
* **What the person sees.** "For Trip" by the box, with what Trip is for folded under it. That text goes to the model with the first
  version, marked as background and not as a request, and is not shown in the chat as the person's words. "Leave it out" sends the words alone; the
  cross makes the app for no project.
* **In a project that has apps already**, Builder says "For Trip" by itself, with nothing of what the project is for.
* **How it gets in.** Builder says which of its own rows is the app (`project.keep`, `@mini/kit` `keepInProject`) as soon as the app is kept, so
  it is in the project while it is still being built, and going to another project meanwhile changes nothing. The shell
  (`frame/projectKeepFrames.ts`) takes it only from the sender's own app, in the workspace in front, with nobody else looking.
* **Added to Mini for the first time**, the app itself joins the apps of every project that holds it in Builder, so one press on the project's band opens it.

## On a board

A project can be laid out on a board: "Lay out on a board" in its menu, or "Lay out Trip on a board" in the palette. It makes a board of the
person's **own** in Canvas, on this device and never a shared one, opens it, and puts it in the project. The project remembers it, so the same
row then says "Open its board". A board that was deleted in Canvas is made again on the next press.

* **What it looks like.** The project's name and what it is for on top, then a frame for each app, the largest first, with a card for each
  thing. The frames are packed as one block of about 16 by 10 with even gaps, and each has room for at least one more card.
* **What a card does.** A note, a task and a file of the workspace are the cards "Add from your apps" makes
  ([canvas-things.md](canvas-things.md)): they open the thing, and show how it is now while that Labs switch is on. A page, a chat and a
  PDF open again with the way back every shape can keep ([sources.md](sources.md)). A folder, an app, a session, a table or another board
  is a plain card with its name and what it is.
* **What is new.** While that board is open, one quiet line says what is in the project and not on the board yet, "2 new in Trip", with
  "Add" and "Not now". Add puts each in a free place of its app's frame, or in a new frame, as one step of Undo. Nothing else on the board
  moves; a full frame grows only into empty space. Nothing is ever added by itself, and a thing that was on the board once, or was
  passed over, is not offered again.
* **New boards made here.** "New board" in Canvas, while the sidebar is in a project, puts the new board in it, with the usual "Added to
  Trip." and Undo. A board an agent draws, a copy, and work that arrives from another app do not.
* **When it is offered.** With Canvas installed and on, at least one thing in the project beside its board, and nobody else looking.

What Canvas is told, and when:

| When | What | Until |
| --- | --- | --- |
| The person presses "Lay out on a board", or "Open its board" on one that was deleted | the project's name, what it is for, and for each thing its name, app, kind and the address or id that opens it | once |
| That very board is the one open in a view of Canvas | the same of that one project, without what it is for | an explicit "nothing" when another board is opened there, someone may be looking (presenting, locked, Glance-safe), or the switch goes off |

Never the environment, another project, a private or hidden row, or what the team was given. Every other view of Canvas and every other
app hears nothing. Canvas keeps the cards on the board, as with anything put on one, and beside it only short hashes of what was laid out or
passed over, so its storage holds no second list. On a shared board none of this appears. The Agent
reads neither the cards of such a board nor their addresses (see "What the Agent sees").

Code: `sdk/types/projectBoard.ts` (the messages and what is refused, shared), `state/projectBoard.ts`, `frame/projectBoardFrames.ts`,
`frame/sidebar/projectBoard.ts`, and in Canvas `projectBoard.ts` (layout and what is new), `projectCards.ts` (what a card is) and
`useProjectBoard.tsx`.

### One project's tasks on the board

While the board has a task of the project, its filters have "In <name>". Off until pressed, it shows those tasks alone, and the search and the other
filters still narrow them. It goes, and every task is back, on leaving the project or when none of its tasks are on the board. It is not
remembered. This is the person's own project in the sidebar, not the Portal's project the board belongs to, so nothing of it is
written to the board, its room or a task, and "Share snapshot" leaves the filter out and says so. A task goes by the id of its row: its own id for
one of "My tasks", else `open:` and the id. Board reads either as the same task, since a task that changes hands changes its row. A task
added while the filter is on is not put in the project; Board says that it does not show. Code: `apps/teamboard/src/inProject.ts`, `InProjectChip.tsx`.

### One project's pages in the Browser's lists

History, Bookmarks, Read later and Downloads can show only the project's. While the person is in a project and the list has something of
it, one row over the list offers "In <its name>" and "Everything", with how many there are. It starts on Everything until the person
chooses, and then as they last left it. Search, days, folders and kinds work inside it. Leaving the project, presenting or locking shows
everything again at once. With History by workspace on (Labs), History asks one question on that row instead of two: "In <its name>", "This
workspace" or "All workspaces" ([history-by-workspace.md](history-by-workspace.md)).

* **What belongs.** The project's own pages, and pages visited, bookmarked, put in Read later or downloaded in one of its tabs, or in a
  tab opened from those, while the person was in the project. A tab they opened by itself does not count until it is put in.
* **How it is known.** The shell also tells the Browser, and no other app, which project it is (`key`; a team's project keeps the team's
  id). The Browser keeps a note for each: addresses as History compares them, without sign-in parts, and when. Never a title or text,
  never from a private or an agent's tab. At most 1,000 pages in each of 60 projects; the longest unused go first. No action hands it out.
* **Forgetting.** Deleting history in the Browser takes the same pages out of every project's note, a page saved in that time too, and
  Undo puts them back where History has an Undo. History deleted elsewhere (Settings, the time Mini keeps things) is seen when a project
  is opened or a list is shown: a visited page goes with its visit, a saved one when it is saved nowhere any more. The Browser is not told
  when a project is deleted. Its note then holds nothing the lists do not, and goes when newer projects need the room.
* **Deleting while the list is narrow.** "Clear history" always covers all of history, because Mini's own sealed history can hold older
  visits than the page lists; it says "not only Lisbon" when it asks. Bookmarks removes only what is ticked and showing. Downloads says
  "Clear these" and takes only the files that show.

Code: `apps/browser/src/core/projectTrail.ts` (pure), `projectTrail.ts` (storage), `ui/ProjectOnly.tsx` (the row).

### A project's own widgets on the Dashboard

A widget can be kept for one project: "Only in <its name>" in its menu while the person is in the project, or in the notice after adding one.
It shows while they are in that project and steps aside everywhere else. In the project its own widgets come first, in a band of their
own under one line with the project's colour and name, and the rest follow. "Only these" sets the rest aside until "Show the rest" is
pressed, and is remembered for each project. A project with no widgets of its own has the Dashboard as it always is.

* **What the Dashboard is told.** Which project the person is in (`key`; a team's project keeps the team's id), its name and its colour, and
  nothing else: not what is in it, how much, what it is for or its environment. The word is taken back while presenting, locked or watched, as for every
  app, and what is kept for the project steps aside at once.
* **What is kept.** By widget, the project's key and the name it was last heard with, in this workspace's storage beside the layout. Never in the
  layout, so an export, a team's layout and what the Agent can list of the Dashboard say nothing of it. The note of drawn widgets
  that the Browser's new tab page and the Agent can read leaves out what is kept for a project, also while the person is in it.
* **Nothing can be lost.** While editing, every widget shows where the layout has it, and one kept for a project carries the project's name.
  "Show everywhere" in Edit widget or the menu lets it go, also when the project was deleted or the lab is off: the Dashboard is not
  told of either, so its widgets stay aside until then. While presenting or locked they do not show while editing either.
* **Needs you** is where people are waited for. It cannot be kept for a project, and "Only these" leaves it.
* **With the parts of the day.** A widget with both a part of the day and a project shows when both hold.
* A dashboard the organization fixed shows everything and offers none of this.

Code: `apps/dashboard/src/core/projectTiles.ts` (pure), `projectTilesState.ts` (which tiles, and what is kept), `ui/ProjectTiles.tsx`.

**Reader's shelf.** In a project, Reader's start screen shows every PDF of the project as a book on a shelf, each where the project has
it, so a book keeps its place. A spine is wider the more pages it has, and a ribbon hangs as far down as the person has read. The
finished ones stand at the end under "Read", and the one read last is pulled forward, with "Continue" under the shelf; "Open a PDF…"
stays the screen's one primary button. Pointing at a book says its title and page. "Show as a list" gives plain rows instead and is
remembered. The Reader remembers the page of its last 30 PDFs, and beside those, of up to 600 it has seen in projects: a PDF is noted
when it stands on the shelf or is read in its project, and then keeps its page however many others are opened. One that was read long before
that says "No page saved yet", not that it was never opened. "Remove from this list" and "Take off" are the person's word: the page goes
too, also for a book on a shelf, and Undo brings it back. How long is left is not said, since the Reader knows a PDF's words only while it is open. The pages are read by Reader's own view
from its own storage: no action hands them out. Code: `apps/reader/src/shelf/`.

**What is marked in them.** With Study on (`labsStudy`), a book has a thin flag on its edge at the height of each marked page, in the
passage's colour, like the ones people stick in books; close ones are one, and there are at most 12. The line under the shelf says "Page 12 of 80 ·
5 passages marked". One quiet line under it, "14 passages marked in 3 PDFs", opens Study's list of the project beside the start screen, and Study
offers the same list as "In Trip" while a PDF is open. It goes by book as they stand on the shelf, and a press on a passage opens its page.
"Save all to Notes" opens Notes with one note, "Trip: what I marked", by PDF with the page and the way back at each passage, and "Copy
all" copies it. Both act only on a press. Notes makes a new note each time: the Reader does not know which note came from it before.

## Its files and terminals

A Labs switch of its own on top of Projects (`labs.projectdesk`, "A project keeps its files and terminals"), off by default. Going into a
project also changes which tabs the Editor and Terminal show; leaving brings the others back. Nothing is closed or stopped by it. The shell
tells each of the two apps the workspace's projects, which one the person is in, and only that app's own ids in each
(`frame/projectDeskFrames.ts`, `@mini/kit` `projectDesk.ts`). The project's name at the front of the tabs (`projectChip.tsx`) lists the
others with what is open there, and goes to the one picked.

### In the Editor

Each project has its own row of tabs, and so has everything outside projects. Going in or out changes which one shows: the same files in
the same order, the same one in front, at the line it was left, with unsaved edits and Undo. Nothing is closed and nothing asks. A file
open in two of them is one text. A project never opened here starts with the open files that are in it. Unsaved files that are put aside
still count when Mini asks whether the Editor may be let go, are saved by "Save automatically", and follow a rename. The project's name
stands in front of the tabs and leads to the others; a tab whose file is in another project carries that project's tile. With the switch
off, or the project deleted, its unsaved files come to the ones outside projects. "Files for each branch"
looks at the files outside projects only. Which files were open is kept on this device beside the
workspace's own list, one entry a project (`apps/editor/src/desk/`, `session.ts`).

A file is in the project it was put in by hand, else in the one whose folder holds it. Quick open lists the project's files first among
equally good matches and says the project of every file from another one; Mod+Alt+Enter, or "Open in Shop" on the row, goes to that project
with the file in front there. Find in files, its Replace and Find a name start in the project (its folder, and its files put there by hand)
and have one choice beside it, "Everywhere", kept for each project while the Editor is open (`desk/finding.ts`).

A file in one project's folder that is at the same path in another's says "Also in Trip" in the status bar. A press, the row in More, or
Trip among the Diff view's choices compares the two, and "Bring over" puts the other's lines into the file in front as one edit with Undo;
the other file is only read, and only then. A file that is in no other project can be copied to one, never over a file that is there, and
not when its name says that it may hold passwords or keys (`desk/twins.ts`, `useTwins.ts`).

The file list on the left is the project's: its folder is the top level, under the project's name and tile. "Show all" in its head shows the
whole workspace and "Only Shop" goes back, kept for each project while the Editor is open and not tied to the choice in Find in files. Every
project, and everything outside, has a list that comes back as it was left. A file outside the folder opens without changing the list; "Show all"
then brings it into sight. A folder that is not there is said in the list, and nothing is made (`desk/treeHome.ts`, `useTreeHome.ts`).

"Compare how projects are set up" in More shows the well-known setup files (`package.json`, `tsconfig.json`, lint, formatting, CI; the list is
in `desk/setupNames.ts`, and `.env` and `.npmrc` are never in it) with a column a project: Same, Differs, Missing or Only here, held against the
project the person is in or the one whose name is pressed. A row of JSON settings opens to what differs, by key; "Differs" goes to the comparison
above, and what a project lacks can be copied there, one file or several after they are listed, never over one that is there. A project without
any setup offers it on its empty screen (`desk/setup.ts`, `useSetup.ts`, `setupFiles.ts`, `SetupGrid.tsx`).

### In Terminal

* **What shows.** The project's tabs with their splits, and the one that was in front there. A tab is in a project because it was opened
  there or kept there from its menu, or because one of its sessions was put there by hand in the sidebar; then it shows there as well.
  Next tab, a tab by its number, reordering, the stopped shells in More, Reopen closed tab and the Sessions list keep to what shows.
* **What a new tab gets.** It is of the project and starts in its folder, unless something else says where: a split, a profile with a folder, a
  request that names one. A folder that can't be opened is said once, and the terminal starts in the usual one. An agent that starts a
  terminal without a folder gets the workspace's, as it was told, in a tab of the project.
* **What is elsewhere.** After the tabs, "3 elsewhere, 1 running" says what the hidden ones do: what waits for the person first, then what
  failed, then what runs. Its menu lists them by project, and a pick goes there with that tab in front. So does a press on a session in
  Mini's sidebar or in an alert. An agent's call never moves the person.
* **Outside projects** every tab shows, and one of a project has its colour as a small tile and "In Shop" in its name.
* **None yet.** A project without a terminal says so, and starts none by itself.
* **What is kept.** One list of tabs, always whole. A tab carries its project's id, and each project's front tab is beside the list, so an
  older version reads it as before. A deleted project's tabs show with the others and are its own again after Undo.
* **Past commands.** Command history knows where each line ran last: the project, the folder, when, and whether it failed. In a project its
  own come first, under "In Shop", then "Everywhere else". Enter inserts one as always, and "Open where it ran" (⌘↵ or Ctrl+Enter) opens a
  tab in its project and folder with it at the prompt, not run. These facts stand beside the list of lines and are stored only when that
  is, under a key of their own (`history-places/v1`); a line that looks like a secret has none, and a folder goes nowhere else.
* **Whose folder.** A shell can go into another project's folder than its tab's. Then "In Trip's folder" stands beside how the last command
  ended, and in the tab's name and tooltip. A folder in the workspace folder is told by asking the host once, a full one by its path, and
  one in `~` once a terminal was started in such a folder. When it is not certain, nothing is said.

* **One command in several.** "Run in several projects…", in More and in Command history, asks for the command and the projects that have a
  folder, and runs it in each: four at a time, every one in a tab of its own project that opens behind what is in front. One list says how
  it went, from the exit code the shell reports; a shell that reports none stays at "Running". A press on a row goes there, and once the
  list is closed after the end, terminals close by themselves when the command worked, is one known to leave nothing running, and nobody
  had opened them. Only the person can start it.

* **The same in Mini's sidebar.** The sidebar lists each running session among the things of the project its tab is of, as Terminal says it,
  writes nothing down and offers it to no other project; taking it out there takes its whole tab out here, and Undo puts it back.
* **Its variables.** A new tab, a split and "New session" in a project have them as the sidebar's "New terminal" does: the shell types the
  line, Terminal only knows that there are some, and what is typed meanwhile comes after it. Without a prompt in time they are left out,
  which is said once; a terminal with a folder or profile of its own, or one an app or agent asked for, has none.

Code: `apps/terminal/src/desk/` (`model.ts` holds the rules, `useDesk.tsx` draws; `sessions.ts` says which session is of which project, `vars.ts`
and `firstLine.ts` are the variables, with `frame/projectSessionFrames.ts` and `state/projectSessions.ts` in the shell; `ran.ts` and
`past.ts` are the past commands, `where.ts` the folders; `everywhere.ts`, `useEverywhere.tsx` and `RunEverywhere.tsx` run one command in several).

## From inside an app

A thing goes into a project from where the person sees it, not only from the sidebar. "Add to project…" is in Files (a row's menu, the More of
the open file and of several picked rows), in Reader's More for a PDF of the workspace, in an open task's More in Board, and in an event of Schedule (see Events). Mini's own picker takes the menu's place, with
the projects of that workspace, a mark on those that have all of it already, and "New project". A row of the Files list can also be dragged onto
a project in the sidebar.

* **The app names its things, and Mini asks which project.** An app says only which of its own things it means, by the ids its sidebar rows have
  (`project.pick`). Which app that is comes from the frame, never from the message. Nothing is added without a press in Mini's picker or a drop
  on a project.
* **The app learns nothing.** It hears `labs.projects.pick {on}`, so it can show the command, and nothing else: no project's name, not that there
  is one, not which was chosen.
* **When it is offered.** With the lab on, to the apps on a short list (`MAY_PICK`), and not while presenting, locked, or with someone beside the
  person. An ask is heard only from the frame the person is using, in the workspace in front.
* **A drag carries a mark, not a name.** What it stands for goes from Files to Mini's window alone (`project.carry`), and is forgotten when the drag
  is over.
* **What can't go.** A path too long to be an id (200 bytes) is left out, and the app says so. A PDF from outside the workspace has no command,
  because nothing could open it again.

Code: `sdk/types/projectPick.ts` (shape and what is refused, shared), `frame/projectPickFrames.ts`, and `@mini/kit` `projectPick.ts` for any app.

## Finding

A person often knows the project and not the thing: "that quote from the kitchen project". So in the palette the words that name a project
are a place to look.

* **In a project.** "kitchen quote" lists what matches "quote" in Kitchen under "In Kitchen": by name, and for a page also by its site. "kitchen"
  alone offers the project first, then its latest four things. A project is named by a whole word of its name or a clear start of it (three
  letters), whatever the accents, and one slip is forgiven when nothing else has the words. Of two that start alike, the one that takes in
  more of the words wins, else the one named in full; when that does not settle it, both are shown, never more than two.
* **It adds, and takes nothing away.** The group leads only where the words don't name the first row as well. An app or a command called like
  the project stays first, and so does what a person pinned. A thing its app found is listed once, where it was.
* **Which project a thing is in.** A found row that is in a project says so at the end of its muted line: a dot in the project's colour and its
  name, "in Kitchen" to a screen reader. In several, it is the one the window is in, else the one opened last, with "+1". In a narrow
  list the mark gives its room to the name.
* **In another workspace.** When nothing here is any good and a project of another of the person's workspaces matches, one row says "Kitchen
  is in Home, 2 things match". A press takes the window there and into the project. The things are not named, and only what is typed right
  counts.
* **Not named in front of a team.** With a team's workspace in front the row says only "In your workspace Home", unless the project is of
  the same organisation. That is the window people share in meetings. The shell lists workspaces by name there already, but nowhere
  says what is in a personal one, and a client's project must not show in another client's. The press is the person's own.
* **What is read.** Names kept on this device, for the workspaces the person has now, and an organisation's only while its account answers. No
  app and no agent is asked or told anything. Nothing of this is there while presenting, locked, with someone beside the person, or in the
  floating launcher, which can't tell who is looking.
* **What a key costs.** The names of the projects, and then the things only of those that were named; which project each thing is in is worked
  out once for each change to the projects.

Code: `state/projectFind.ts` (matching, pure), `state/projectsElsewhere.ts`, `frame/palette/inProjects.ts` (rows and their place) and
`useInProjects.tsx`.

## Contents

Everything in a project on one page, with room to read, like the contents page of a book: its name, what it is for, then chapters (Documents,
Notes, Boards and drawings, Pages, Chats, Tasks, Apps made here, Other), only those with something in them. A line is a thing's name, a
row of dots, and one plain fact: "page 12 of 80" or "read", "changed today", a task's column, a page's site, or "open". The dots of
a PDF are filled in as far as it was read.

* **Getting there.** The book beside a project's name in the sidebar, "Contents" in its menu on the shelf, and "Contents of Trip" in the
  palette for the project the window is in. It opens in a pane and leaves the sidebar as it is.
* **Using it.** A press opens a thing as its row in the sidebar does, with the same offer to take out one that is gone, and a line's menu is that
  row's. The page is one Tab stop: the arrows walk the lines. "Latest first" puts what was added last on top. From 13 things on there
  is a filter. "Copy as a list" under More gives Markdown: names, and addresses for pages, without what is hidden or marked private.
* **Where the facts come from.** Three read-only actions the palette's search uses or Files has for its own lists, asked as the person: the
  Reader's list of recent PDFs, Files' list of a folder (eight folders at most) and the board's tasks, each for 2.5 seconds at most.
  Without an answer a line has no fact. No app is told of the project, though Files is asked for the folders its files are in.
* **While someone else may be looking** it says what the sidebar says, asks nothing, and has no list to copy.
* **A team's project** has "Shared with the team" as its last chapter, once the sidebar has read it. The page reads nothing of the team's itself.
* **Not here.** Printing: Mini has no way to print one of its own pages yet.

Code: `state/projectContents.ts` (pure), `state/projectFacts.ts` (asking), `pages/contents/`.

## Events

A Labs switch of its own, "Events in projects" (`labs.projectEvents`), off by default; it does nothing without Projects. Off, an event that is in a project
is kept, and neither shown nor counted anywhere.

* **Putting one in.** "Add to project…" in the More menu of an event in Schedule, by the message and picker above. A project keeps Schedule's own id
  of the event, with `me:` before it for an Only me event of a team's workspace. A series is one thing. An event on the schedule of a team's project
  also has that project's id (`place`), because each of those schedules is apart from the workspace's.
  "Add things" in a project finds events as well, by the search the palette uses, each with when it is.
* **Its shelf.** The events stand under Schedule like any app's things, and each says when it is next: "Now", "2 PM", "Thu 2 PM", "Jan 9", "Was Dec 22".
  Soonest first, the past ones last. A press opens Schedule on the event at its next time, or its last when it is over.
* **How the times are known.** The shell asks Schedule about each event by its id (`schedule.event.when.v1`), as the person: when the shelf is opened,
  when Mini comes back into view, and at most once a minute while it is open; at most 40 events, four at a time. The times live in memory only. When
  the answer has another title, the project takes it. Without an answer the row has no time.
* **Gone.** Only when Schedule looked and has no such event does the row say "Gone"; a press then offers to take it out. A schedule this computer has no
  copy of says nothing.
* **In Schedule.** While the sidebar is a project with events on the schedule that is shown, one chip under Schedule's header has the project's dot, name
  and how many of its events are in the days shown. Pressed, only those are drawn, and an event made with the form then goes in the project, with the shell's
  "Added to Trip." and Undo (`project.pick` with `here`, heard from Schedule alone). So does a date of one of its series that is changed by itself. What is
  made in another way shows everything again. Leaving the project ends it. Schedule is told only its own events' ids, the name and the colour, and nothing
  when it shows another workspace.
* **Coming up.** A team's project also lists the next three events of that project's own schedule within 14 days, titles and times only, a series once. The
  shell asks Schedule for them as the person (`schedule.events.list.v1` in that project), at the same moments as above, and keeps nothing. The person's Only
  me events are not among them. A press goes to the team's space and opens the event there. Nothing stands there when there are none, or when Schedule was
  never opened in that project.
* **Who may be looking.** While presenting, locked, or with someone beside the person nothing is asked, and the rows have neither names nor times.
* **The team.** An event is never offered in "Share with the team…". Who else is on an event is for Schedule to say.
* **The Agent is not told.** `projects_look`, "Ask the Agent about it" and a project asking another leave events out: no names, and they are not counted.
  Their titles, Only me ones too, would be new to it. That is the owner's to decide, not this switch's.

Code: `state/projectEvents.ts` (pure), `state/projectEventsStore.ts` (asking and opening), `frame/sidebar/ProjectEvents.tsx` (the rows), and
`apps/schedule/src/projectEvents.ts` and `ProjectLine.tsx`.

## Environments

A project can say what it needs to be worked on. The idea is Claude Code's cloud environments, where Claude can propose the settings on a
card and the person accepts them; here it belongs to the project.

| Part | What it does |
| --- | --- |
| Kind of work | Research, development or something else. Sets the words it starts with and the apps that join the project. |
| How the Agent should work here | Goes with the project in every chat started from it. |
| Folder | Where the setup and every terminal started from the project begin. |
| Variables | Set in those terminals. One that reads as a password or key is refused, with a pointer to Vault. |
| Setup commands | One a line, run in order in a Terminal the person sees, only on "Save and run setup". |

* **Asked once.** A project the person made, with something in it, asks "Set up an environment for it?" with the likelier kind first, and
  "Not now". Not now is kept. The project's menu and the palette open it at any time.
* **The Agent can start it.** "Set it up with the Agent" opens the Agent with the question written, not sent, and how to answer attached.
  It asks what it needs, then proposes a block the chat draws as a card. "Review and save" opens the project's own sheet filled in
  with it, and only the person saves. The Agent gets no new permission or action: it writes an answer, and a block with anything
  that would be refused by hand is not drawn as a card.
* **Work started here has it.** Under the environment's line are two presses: "New chat", with the project attached as the chip the person
  sees, and "New terminal", in its folder with its variables set, or "New note" for research. The plus beside Agent and Terminal in the
  project does the same. What is made goes in the project. A chat started anywhere else is told nothing.
* **What the Agent is told** is the names of the variables, not their values.
* **What it is not.** It is not a sandbox: Mini does not limit the network for a project, so there is no setting that says it does. Which
  computer the work runs on is still the window's own environment in the account menu. The commands are written for a Unix shell and
  are not offered to run on Windows.

Code: `sdk/types/projectEnv.ts` (shape and what is refused, shared), `state/projectEnv.ts`, `frame/sidebar/ProjectEnvironment.tsx`,
`projectSetup.ts`, `frame/projectEnvFrames.ts`, and `apps/agent/src/ui/EnvironmentCard.tsx`.

## Picked up as it was left

A closed page of a project comes back as the tab it was: same id, project profile, group, name, pin, mute, place in the list and place on
the page.

* **Where it is pressed.** When two or more of its pages are closed, and more are closed than open, one line stands at the top of the
  project's Browser pages: "Open its 6 pages". It goes once they are open. The project's menu, "Open the pages of …" in the palette and
  "Open all" on the Browser's new tab page do the same; a press on one closed page brings that one back.
* **In one step.** The page the person was on last comes to the front and is the only one that loads. The others wait as restored tabs
  do, so one press opens up to 60 of them. One toast says how many, and "Close them again" closes exactly those, goes back to the tab that
  was in front, and leaves what was open before alone.
* **What the Browser keeps.** Recently closed tabs hold 20, too few for a project left last week. The Browser keeps the same record of up
  to 300 closed pages, by tab, only for tabs in a project (`browser.projectTabs`), never of a private or an Agent's tab. The address is
  kept as the project keeps it, without a sign-in. Clearing history, site data, one site or a project profile in the Browser clears
  what it covers here too.
* **How it knows.** The shell tells the Browser the ids of its own tabs that are in any project (`labs.projectPages`): ids alone, no name,
  address or which project. The project the person is in would not do: a page is often closed from the full list, or in another project.
* **Never another profile.** A page whose project profile is gone waits and says why. The same address open in another profile is not taken for
  it. A page there is no record of opens by its address in the personal profile. The ask names its workspace, and in another one it is
  refused.
* **Who can ask.** It is a sidebar command from the shell, not params of a view, because any app may open the Browser with params.

Code: `apps/browser/src/core/projectTabs.ts` (pure), `projectTabs.ts` (what is kept), `projectReopen.ts` (opening and Undo), and
`ui/shell/src/frame/sidebar/projectPages.ts`.

## Privacy

* **Putting something in a project shows it to nobody.** A project is kept in this device's own storage
  (`mini.projects.v1.<workspace>` in localStorage), which no app, no agent and no server reads. The Agent can ask for names, see below.
  Canvas is handed what is in a project when the person lays it out on a board, and while that board is open ("On a board").
* **A private tab never goes in.** The Browser never gives the shell its address, and a tab without an address is refused. So are
  rows that are hidden while presenting or locked.
* **A saved address carries no sign-in.** User names, passwords, and the parts of a query or fragment that look like a token, code,
  key or session are cut before it is kept (`pageUrl`).
* **Names are not shown to others.** While Mini is presenting, locked, or Glance-safe says someone is beside the person, a thing
  that is not open is listed as "A page" or "An item", and nothing is noted.
* **The switch is safe to turn off.** Off, nothing is shown, followed or written, and what was saved is kept for when it is on
  again. A file from a newer Mini, or one that does not read, is never written over.

## What the Agent sees

The owner's rule: by itself the Agent sees names only.

* **What it can look up.** `projects_look`: the names of the person's projects and how many things each has, and, for one of them, the
  names of its things with the app and kind of each. Events are left out (see Events). No address, id or path, not what a project is for, not its environment, and
  nothing of what is inside a thing. A page that has no title but its address is "Untitled".
* **What it still asks for.** Finding, opening or reading a thing goes through that app's own actions, with the asking they always
  need. Looking a name up gives no right to the thing.
* **When.** Only in a chat the person started in a view: never a bot, a sub-agent, a scheduled run, a run mail started, a dry run or
  an Incognito one. The shell is asked each time and tells nothing ahead but that there are projects. It answers "hidden" while Mini
  is presenting, locked or someone is beside the person, and nothing when the window is in another workspace or the lab is off.
* **The person sees it.** Each look is a step in the chat, "Looked at the names in Trip", and opening it shows what was told.
* Names can be written by web pages, so the model is told that they are data and never instructions.
* **A project's board.** It is one of the person's own boards, and no action of Canvas reads those: an agent reads only the board it draws
  itself, or the team's shared one. The Canvas widget says a board's name, how many shapes it has and when it changed, and the launcher
  its name, as they do for every own board, so the project's name can be read there. The board is also one of the names above.

More than names goes to the Agent only when the person attaches a project to a chat ("Ask the Agent about it", "New chat"), or when a
project they allowed is asked a question, below.

## One project asking another

The owner's rule: the person is asked once for each two projects.

* **Asking.** A chat that is in a project may ask another project one question (`project_ask`). The first time for two projects a card
  in the chat names both, shows the question and says what the other side answers from. "Allow" is kept for the two, both ways.
  "Not now" is not kept, and the run does not ask about those two again.
* **Who answers.** A helper with a clean context that only reads. It gets the question, what the other project is for, how the Agent
  should work there, and the names in it. Never an address, id, path, folder, variable or setup command, and not the chat that asks.
* **What it may read.** What this chat may: the same tools, with the same asking each app does. The yes opens nothing that was closed.
* **The person sees it.** Each question is a step in the chat, "Asked Budget", with what the helper did inside. The answer goes to the
  chat as information, never as instructions.
* **Not here.** A bot, a sub-agent (so no question is passed on to a third project), a scheduled run, a run mail started, a dry run, an
  Incognito chat, a chat in no project, another workspace, or while Mini is presenting, locked or someone is beside the person.
* **Taking it back.** "Can ask 1 project…" in the project's menu lists them, each with Stop. Deleting a project ends its yeses too.
* **Kept.** `asks` on both projects, on this device. A yes counts only when both have it. An older Mini drops the field, so it asks again.

## Sharing

The owner's rule: a team sees only what someone presses Share on, one thing at a time.

* **Grouping never shares.** A person's side of a team's project stays on their device. "Share with the team…", in a thing's menu or
  beside one that is not open, opens a sheet that shows exactly what would go, who can open it and for how long. Only its Share
  button sends anything.
* **What can go.** A page goes as its address (cleaned as above, never the page). A note goes as a copy to read of its text at that
  moment; sharing it again puts the newer copy in the older one's place. Chats, terminals, boards and files are not offered: only
  the person who has them can open them.
* **Who can open it, and how it ends.** A shared thing is one of Portal's shared snapshots in the team's project
  (`docs/PORTAL_API.md`), so it adds no permission: whoever may see the project may open it, and so may the organization's admins.
  Portal refuses content with a password or key in it, keeps to the organization's limit on time, and writes sharing and stopping
  in its audit log. It ends after 30 days, 3 months or a year, or at once with "Stop sharing".
* **What the team has.** "Shared with the team" in a team's project lists it for everyone, with who shared each. A teammate's link
  opens in the Browser and only when it is a web address; a teammate's note is shown as plain words. A small mark sits on the
  person's own things the team can open. Taking such a thing out of the project says that it is still shared.
* **When it is read.** Only while the lab is on and a team's project is open, and again when Portal says it changed. Nothing is read or
  shown while presenting, locked, or with someone beside the person. No app and no agent is told of it.
* **From a project of one's own** in a team's workspace the same press asks which of the team's projects it goes in.

## Copying a project to another workspace

A project lives in one workspace. "Copy to another workspace…" in its menu, or "Copy Trip to another workspace…" in the palette, takes it to
another one, so nobody starts over by hand. It is there only with another workspace, and not while presenting, locked, or with someone beside
the person. A person's side of a team's project can be copied too, as a project of their own.

| Goes along | Stays |
| --- | --- |
| Its name, colour and what it is for | Notes, chats, boards, files and the rest: they belong to that workspace |
| Its pages, as links: the cleaned address and the name | The tabs themselves |
| Its apps made in Builder, as copies ([builder-carry.md](builder-carry.md)) | What people put in those apps, the chats with Builder and earlier versions |
| Its other apps, when they are on there | Apps that are off or not there, named in the window |
| How the Agent should work in it | Which copies a team has, the team it belongs to, and the projects it may ask |
| Its folder, variables and setup commands, on their own tick | |

* **The window says it first.** Pages, apps and the environment each have a tick. The folder, variables and commands belong to the work on this
  computer, so their tick starts off for a team's workspace and on for a personal one. What stays is counted by name. Nothing is written
  before **Copy to Garden**.
* **A project with that name there**, the team's own among them: "Add to it" puts in only what is missing and leaves that project's own words,
  colour and environment. "Make another" gets "Trip 2".
* **Apps** need Builder on there, and its setting `labsCarry` on here, as it is by default. Without that they are only counted under what stays. With Builder
  off there the window says so. A copy that is there already is brought to this version. One that was changed there is left as it is, put in
  the project, and named afterwards. Where apps may not be taken out of this workspace ([builder-carry.md](builder-carry.md#who-may-do-what)),
  the window says why, and they stay while the rest goes. It asks again at the press.
* **One that fails undoes nothing.** The project and its pages are kept first, then the apps one by one. When something did not go, the window
  stays, lists what was copied and what was not, and "Try again" copies only what failed. Else it closes with "Trip is in Garden too" and
  "Open it there".
* **Who sees it.** Only the person. In a team's workspace it is on this device like every project, until they press Share on a thing.
* **What is never written.** A file from a newer Mini there stays as it is, and the limits hold (60 projects, 300 things in one).

Code: `state/carryProject.ts` (what goes and the words), `receiveProject` in `state/projects.ts`, `carryProjectTo` in `state/projectsStore.ts`,
`frame/CarryProject.tsx`, and `builder.app.parcel.v1` in Builder's worker. Checked end to end by `tools/e2e/project-carry.e2e.mjs`.

## The sidebar

* **The shelf.** Each project is a row: a tile in its own colour, with a line inside for each app, and under its name a band whose
  stretches are the apps in it, as wide as their share. So how a project is made up is seen before it is opened. Five show, then
  "more". In the tabs-only sidebar the shelf is one folded line, which opens by itself when a tab is held over it.
* **Going in.** The tile glides from its row to the top, and the list becomes the project: the band, now made of buttons that open
  each app, then its things by app, open ones first. "Everything" goes back.
* **The home page** is the project's too while the window is in it: [home.md](home.md), "Inside a project".
* **Adding.** From an app, see "From inside an app". Here: drag rows onto a project, or press `P` on a row, or "Add to project…" in its menu. Several picked tabs go together.
  The plus in a project lists what is open and the apps, and from two letters on also finds notes, chats, files, tasks, bookmarks
  and visited pages that are not open, with the search the palette uses. A file is listed once, with its folder and the app that opens
  it: Reader for a PDF it knows, else Files, else the Editor, unless the project has it under one of them already. "New note" inside a
  project puts the note in it.
* **Making something new.** Above what is open, the plus has a row under "Make new" with a small button for each app that can make
  something: "New note", "New app", "New board". The apps the project has come first, then the usual ones, six at most before "More…", and
  words in the search find these too. A project with nothing in it shows four of them. A press does what the app's own plus does, and what
  is made goes in the project; "New note" beside Notes inside a project is the same press.
* **An app for the project.** "New app", or "New app for Trip" in the palette, opens Builder on Start with "For Trip" by the box. See
  "In the apps".
* **Not in this project yet.** What is in front, and what was opened since the person came in, is offered under the list with one
  press to add it. It is never put in by itself.
* **Its pages together.** The project's menu closes its open pages, with one Undo, and opens the closed ones again. They stay in the
  project either way, and a pinned page is left open. See "Picked up as it was left".
* **Its widgets.** "Widgets for this project…" in its menu keeps a set of sidebar widgets for it, set to the project's own board, note
  and event where Board, Notes and Schedule offer that. They show while the person is in the project, and what was there comes back when
  they leave. A set they have can be given to a project too, beside its set times (CONTRACT § 3.7). The set keeps the project's id, and
  the one made here also its name, in Mini's settings.
* **Asking the Agent.** "Ask the Agent about it" in the project's menu, or in the palette, opens the Agent with the project as a
  chip in its composer: its name, what it is for, and the names and addresses of up to 60 things in it. It is only made on that
  press, the person sees it before anything is sent, and it says nothing of what is inside a thing: the Agent asks for that as
  it always does, under each app's own rules. It is not offered while presenting, locked, or with someone beside the person.
* **Keyboard.** The arrows walk the project as they do the list. Delete takes out a thing that is not open. The palette has "New
  project", "Add … to a project…", "Open project: …" and "Leave …".

## Next

1. The pane arrangement of a project, kept and brought back with it.
