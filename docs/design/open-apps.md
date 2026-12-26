# Open apps in the sidebar

How the sidebar shows the apps you have open, and how you move between them.

## The problem

Opening an app in a one-pane window replaces the one before it. The replaced app is not closed: its frame waits hidden and alive (`ui/shell/src/state/frameLru.ts`). But nothing listed it, so the only ways back were to close the app in front or to open the earlier one from the launcher again. The dots under the pinned icons are not a way to tell either: they come from the "Apps that grow" lab and mark size.

The Browser layout did show tabs, chats and pinned items, each kind in its own section. With several apps that publish items, every section stays open and the list grows without an end, while an app that publishes nothing (Terminal, Editor) had no row at all.

## What was decided

**Every open app has one row, in the order the apps were opened.** The apps on screen are opened out with their items; each of the others is one line with what it is showing and how many items it holds.

* A press on a row of an app that is not in front shows the app exactly as it was left, with its items opened out. The rows never move because of it.
* A press anywhere on the row of the app in front folds its items, and the next one opens them again: the whole row does what its triangle does. The second press of a double click that brought the app here does nothing. An app with no items only comes to the front, and with Alt or Shift a press opens the app beside, as ever.
* The triangle looks inside an app without leaving the one in front, so an item of another app is one press on the triangle and one on the item. Folding and unfolding is remembered per app, and what was done last holds: an app folded in front is folded when it is behind too.
* One small mark at the end of a row says how the app's work stands: a turning ring while it goes, a raised hand while it waits for the person, a warning sign when it stopped before it was done, a dot for something new. While the items are opened out, the item has the mark and the app's row does not.
* An app joins the list when one of its views is shown in a pane or the dock. It leaves only when the person closes it. A hidden frame that is let go to save memory does not take its row with it.
* The close button on a row closes the app's views here, shown and hidden, brings back the app before it, and offers Undo.
* What was only open in the app goes with it: its files, PDFs and pages, the rows with a close button of their own. Before, a closed Editor still stood in the list as "Editor 2" with both files under it. The app keeps them and the search still finds them, and the rows are back when the app is, or with Undo. A pinned row stays, and so does one that works or waits for the person, and an app's own list (notes, boards, chats, tabs).
* Past seven apps, the ones left alone longest wait behind "More". An app that is on screen, busy or waiting for the person always shows.
* The list is kept per workspace on this device (`mini.openApps.<workspace>`).

| Considered | Why not |
| --- | --- |
| Everything opened out | What there was. The list grows with every app and every item. |
| Only the front app's items, like browser tabs | Tidy, but another app's item takes two trips: switch, find, and switch back. It also hides that anything else is open. |
| **One row per app, the ones on screen opened out** | Bounded by the number of apps, one press to any app, two to any item. |
| Most recent first | The row under the pointer would change with every switch. "The last app" has a key instead. |

**Long lists scroll in their own box.** With sixty tabs under Browser, the apps below it were a long scroll away. The items of an app now give up room first and scroll by themselves, down to four rows, so the rows of the other open apps stay in view.

**Closing many at once is one press.** The heading has a menu (its ⋯ under the pointer, a right press, or the menu key): "Close the 3 apps not on screen" closes every app nobody is looking at, with one Undo. One at work, with something new or with unsaved changes stays. A single app is closed from its own row, by its ×, a middle press or Delete.

**Many open apps above a list are icons.** Rows are the clearer way to show a few apps, but five of them and "More" took a third of a 820 px window, and a dozen open apps left three rows of tabs. So above a list an app has a row while the rows take about a fifth of the window's height (three in a low window, four at 820 px, at most five). With more apps open they all stand side by side as icons, six to a line, in the same order: a dozen take two lines, and the list keeps nine rows where it had three. An icon has what a row has: a press, a drag, the marks for working and waiting, its name and what it shows as a tip, and in its menu (right click or the menu key) the plus of its row and Close. A middle press closes it too. The button on the heading shows the names again, five before "More" (three in a low window), and that choice is kept on this device.

**The list follows the app you switch to.** When another app comes forward and its row or items are out of sight, the list scrolls to them, no further than it must (`frame/sidebar/useFrontReveal.ts`). An app with more rows than fit starts at its name, unless the item in use is further down.

The rows are the list itself in the Browser layout. The other layouts sort items by time, group or stack, so there the rows stand above the list, without items, and only while there is an app to go to. When widgets take room too, the open apps and the widgets shrink and scroll, and the list always keeps three rows. The icon rail keeps half of its height for the tabs (seven of them at 820 px). The rest holds the pinned apps, and an open app that is not among them takes the place of the last of them: the one in front first, then those that wait for the person, then the ones used last (`railApps`). All the others are behind All apps.

## Keys

| Key | What it does |
| --- | --- |
| Ctrl+` | Back to the last app; again, and you are back where you were |
| Alt+Q (Mac: ⌃⌘S) | "Switch apps": the open apps with pictures of what they show ([app-switcher.md](app-switcher.md)) |
| Ctrl+Shift+` | Into the sidebar, on the row in front; again, and you are back where you were, or in what you opened meanwhile. A hidden sidebar comes up over the page for it (`frame/sidebarKey.ts`) |
| no key | Next and previous open app, in the sidebar's order (Settings › Shortcuts can give them one) |
| Hyper+E, with the Hyper lab | The launcher on everything that is open, the view used last first. Typing "go to", "switch" or "open" there does the same (`frame/palette/openNow.ts`). It has no plain key by default, since every one that would suit it belongs to an app or a terminal |

They are Control on a Mac too: ⌘` belongs to macOS and switches windows. The keys work while an app has the keyboard, the Terminal included. They also work while a native web page has it (`RUN_KEYS` in `sdk/types/shellKeys.ts`; `assets/automation/page-peek.js`), and going back from the sidebar gives the page the keyboard again. A page that uses a key itself keeps it, and a key moved in Settings works there too. In a window of its own, the sidebar's key goes to that window's sidebar. The agent's own pages hand over no key.

F6, the usual key for going from part to part of a window, is not used for the sidebar: terminal programs and web pages have it, and a bare key is never taken from an app.

In the sidebar, Up and Down go from row to row, from the open apps into the list below them too (among icons the four arrows go by where they stand), Home and End go to the ends of a list, Left and Right fold and unfold, Enter or Space does what a press does (go to the app, or fold and unfold the one in front), and Shift+F10 or the Menu key opens a row's menu. Opening or closing a row leaves the keyboard on that row, or on the one that took its place.

## Items of more apps

A row's items come from the app (`shell.sidebar`, CONTRACT § 3.4). These apps list what they hold:

| App | Rows | The plus on its row |
| --- | --- | --- |
| Notes | The pinned notes, the nine newest others, the open one wherever it stands, and All notes | New note |
| Browser, Agent and the others that did before | As before | none |
| Builder | Every kept app, the ones pinned on Start first, with a spinner while it is being built and a dot when it needs an answer or was finished out of sight. Its menu has Start's Pin to top and Name and icon… | New app |
| Canvas | The team's first board, its other boards, pinned boards, and boards of the person's own | New board |
| Editor | The open files, each with a close button, beside the pinned ones | none |
| Creative | The sessions of the workspace | New session |

**The plus** is offered when the app's `shell.sidebar` capability has `create`, the words it says. A press brings the app to the front and sends `sidebar.create {}`.

**Several views of one app at work.** An app has one view until it is at work on something that must not stop. Builder builds one app per view. Asked for another app while it builds, it answers `{another: params}`: Mini opens a second Builder view on those params in the same place, and the first goes on hidden. A row carries the view it belongs to (`ownerInstance`), so a press brings back that view and not the one used last. A hidden view whose row says it is loading is not let go to save memory. Closing the app ends its builds.

**Boards of your own.** Canvas had one board per workspace or project. A new board is a room on this device, the same kind that Copy already made; until now such a copy could not be found again once its pane was closed. Boards have a name, changed in the header or with Rename… in the row's menu. Delete board takes it off the list at once, offers Undo for ten seconds, and then empties it. These boards are not shared with a team.

**The team's boards.** A workspace or project starts with one board, the room `canvas`, and it stays first. Anyone who may edit there can make more: New team board in the More menu, or the plus, which then asks for a name and whether the board is for the team or only for them. Everyone there gets the row at once; its second line says "Team board" or "Board on this device". A board of the person's own with the name of a team board has "(only you)" after its name there, and beside New team board the More menu's other row reads New private board. Each is a room of the workspace or project, `canvas.team.<id>`, with that place's own permissions, and one more room, `canvas.boards`, is the list: `{title, by, at, gone?}` per board, at most 50. Remove for everyone only marks the entry `gone`. Nothing on the board is touched, so Undo works, and whoever has it open keeps it, with a line that says who removed it and Put it back. Comments, chat, versions, history, tasks and the workshop have a room per board (`besideBoard`), and links, teammates' faces and mentions open the board they were made on. Share with the team copies a board of your own into a new team board; yours stays. An older Canvas shows only the first board. The Agent's live drawing, pins, and Builder's feedback stay on the first board.

**One view for each thing open** (`sdk/js/src/openItems.ts`). Files, Reader, Moldable, Recipes and Board share one small module for this. A view shows one thing (a folder, a PDF, a page, a recipe being written, a task) and says so with a row it owns. A press on the row of something else never takes its place: that opens in a view of its own, and the first stays as it was, with what was typed in it. A row stays when its view goes, and opens the thing again. What the Agent, another app or a link opens in Files or Reader goes into a view that is there, and what that view showed keeps its row. A task on another project's board opens in a pane beside when the open task has unsaved words, since showing it here would take the whole window to that board. At most 20 are kept, the ones left alone longest go first. An app that lists other rows as well publishes those with `setRest`, because `set` would take the open ones away.

**Long lists fold.** Past the newest five, an app's items wait behind "More", under an open app and in every layout's own list, whether the app is open or not. The one on screen, and one that works or waits for the person, always shows. In the layouts that go by time (Day, To do and the Tabs view) that counts for each app, so forty Builder apps do not bury the rest of the day.

**What the person pinned stays in sight.** A row its app says is pinned (it offers `unpin`: a note, a file, a board, a PDF, a chat) carries a pin and folds after the others, however long ago it was used: up to five of them show, with at least the two newest others. Before, a pinned note went behind "More" as soon as five others were newer.

**Other rows come before an app's tabs.** The Browser lists tabs, and above them the watched pages that changed and are not open
([page-updates.md](page-updates.md)): at most three rows, and none while nothing is new. Below a long list of tabs they would not be seen.

**The way to the rest comes last.** A list can end with a row that opens all of it in the app ("All notes"): no time, no words beside its name and no actions (CONTRACT § 3.4). It stands after "More", is not counted among the items and has nothing to snooze. The layouts that go by time leave it out.

| App | A row for | The plus on its row |
| --- | --- | --- |
| Files | Each folder or file the person went to, one per view; going on to another folder renames it | Open another folder |
| Reader | Each open PDF of the workspace; a pinned one keeps its pin's row only | Open a PDF |
| Moldable | Each notebook page and code file the person opened, and the script in Play once it is edited or run | New page |
| Recipes | A recipe being written or changed and not saved yet, beside the running and recent ones | New recipe |
| Board | An open task that is not one of the person's own, which have a row already | New task |
| Terminal | Each session, by its folder and the program that runs in it, counted when two read the same. They all keep running in one view | New session |

**An app with one thing to show** has its one row, which is all it needs to be switched to: Dashboard, Schedule, Capital, Check-ins, Focus, Remote, Voice, Island and System Monitor each show one screen of the workspace. Vault lists nothing on purpose: leaving it hides what it showed. Portal's conversations are its own list.

## Panes side by side

The sidebar follows the pane you are in, also with two panes of one app.

* A row opens in the pane you are in. When another app is in front, it opens in the pane of its app you used last.
* A row a pane shows already goes to that pane, so nothing is shown twice and no pane loses its place.
* Every row on screen carries the mark of its pane, and the small pane map names what each pane shows.
* Going back to one pane (or from three to two) keeps the pane you are in.
* A Browser tab belongs to no pane for good. A tab that was opened in another pane, or in one closed since, comes to the pane you are in with its page as it was: not loaded again, and what you typed in it kept.
* A row pressed while its app is still starting waits for it: an app is ready before it answers for its rows, so the shell asks again for a few seconds. A later press wins, and so does going to another app.
* A tab in a window of its own carries the mark of a window, and a press brings that window forward, on that tab. The page stays there. The other way round is the same: in that window's sidebar, a tab the main window holds carries the mark, and a press brings the main window forward on it.

Each view says which row it shows, because the views of one app publish one list between them (CONTRACT § 3.4, `sidebar.shows`).

## Where it is

| Part | File |
| --- | --- |
| The list, pure | `ui/shell/src/state/openAppsModel.ts` |
| The list, live | `ui/shell/src/state/openApps.ts` |
| The rows | `ui/shell/src/frame/sidebar/OpenApps.tsx` |
| Items under their app | `rowsByApp` in `ui/shell/src/state/sidebarModel.ts`, `ArcList` in `ui/shell/src/frame/sidebar/Arc.tsx` |
| Keys and the command bar | `ui/shell/src/frame/openAppsCommands.ts` |
| The list follows the app in front | `ui/shell/src/frame/sidebar/useFrontReveal.ts` |
| Another view, a row's own view, the plus | `ui/shell/src/frame/sidebar/commands.ts` |
| A tab in a window of its own | `ui/shell/src/state/tabWindow.ts`, `ui/shell/src/frame/sidebar/tabFromWindow.ts` |
| Which row each pane shows | `ui/shell/src/state/viewRows.ts` |
| Builder's rows | `apps/builder/src/core/sideRows.ts`, `apps/builder/src/ui/useSideRows.ts` |
| Canvas's boards | `apps/canvas/src/boards.ts`, `apps/canvas/src/useBoards.ts` |
| The team's boards in Canvas | `apps/canvas/src/teamBoards.ts`, `apps/canvas/src/useTeamBoards.ts`, `apps/canvas/src/NewBoardDialog.tsx` |
| The Editor's files | `apps/editor/src/openRows.ts` |
| Creative's sessions | `apps/creative/src/sideSessions.ts` |
