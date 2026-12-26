# Pages across workspaces

Date: 2026-12-24. Status: a Labs switch (`labs.pagesacross`, "Pages across workspaces"), off by default. It builds on the workspace model in
[workspaces.md](workspaces.md) (D86), the panes of another workspace (D103) and [browser-project-identities.md](browser-project-identities.md).

A Browser keeps its tabs, bookmarks and history for one workspace. A person with a personal and a team workspace, or two personal ones,
could look at the other one, and could not take a tab there or find a page that is there. This adds the two, and only on the person's press.

## Move tabs to another workspace

| Where | What it says |
| --- | --- |
| A Browser tab's menu in the sidebar | "Move to Work", or "Move to another workspace…" when there are several, which lists them by name with their own mark |
| The menu of several picked tabs | "Move 3 tabs to Work" |
| A tab group's menu | "Move group to Work". The group is made there too, or joined when one of that name is there |
| The command bar | "Move this tab to Work", one row for each workspace |

The row is not there with no other workspace, when the Browser there is missing, off or too old, and for a private tab, an agent's tab, a
snoozed one or one that shows no web page.

**In this order.** The Browser here says what the tabs are. The Browser there adds them. Only then do they close here, as one batch in
recently closed tabs. Whatever stops on the way leaves them open where they were, and the notice says what is true: "Moved" only for what is
there and no longer here, "Added … It is still open here too." otherwise.

**How they arrive.** In the background, asleep, with their title, the person's own name for them, their group and their order. What is in
front there stays in front. A pinned tab arrives as an ordinary one, since a pin is a place the person picked in the other workspace. Its
scroll position does not go along.

**Undo.** One notice: "Moved 3 tabs to Work.", with Undo and "Open Work". Undo takes the same tabs out again, each only while nobody has
opened, named, moved, pinned or snoozed it there, and then reopens them here where they were, with group, name, pin, profile and scroll. One that
was used there stays there, and the notice says so. Undo pressed from another workspace goes back to the one the tabs came from.

**Twenty at a time.** Recently closed tabs hold twenty, and a move that Undo could not bring back whole is not offered as one.

### What never moves

* **A private tab, or an agent's.** The row is not offered, the Browser here refuses it again, and its address is in no answer.
* **A sign-in.** No cookie goes along. The parts of an address that look like a password, code, token or session are cut, by the rule projects
  use (`pageUrl`, now `sdk/types/pageAddress.ts` for both). The Browser there checks the address again and refuses one that was not cleaned.
* **A project's tab, out of its profile.** Its sign-ins belong to that project. It moves only where the very same profile is (same key and same
  project). Otherwise it stays, and the notice says whose sign-ins it has. It is never opened in Personal instead.
* **Anything out of a team that keeps its data.** When the organisation's policy has `data.allowExport` off ("You can't export organisation data
  from apps"), no move out of its workspaces is offered, and the Browser refuses one asked anyway. While the policy could not be read, none is
  offered either. This is the only policy key about data leaving; elsewhere in Mini it is still "Not enforced yet".

### How it is built

* **The shell carries them as the person.** A Browser view's token is bound to its own workspace, so it can't reach the other one, and that stays
  so. The shell calls the other Browser's worker with that workspace's address: `browser.tabs.receive.v1`, and `browser.tabs.receive.undo.v1`
  with the answer of the first.
* **Only the person, in Mini's window.** The host refuses these two to every app (the Browser too), the Agent, bots, guest agents, chat channels and
  the command line, before any rule or question (`release::MINI_WINDOW_ONLY`). The worker refuses everyone but the person again.
* **A saved list loses nothing.** The tabs go in with one compare-and-swap on the list's first part, and a change by another view meanwhile is
  read and added to. A list saved in several parts keeps the others as they are. A Browser that is open there (a second window, a pane beside)
  hears the change as it hears another view's. With none open, the worker lists the new rows in that workspace's sidebar.
* **Projects** (`labs.projects`) that point at a moved page keep their pointer. It opens by its address, as for any closed page.

Code: `apps/browser/src/core/across.ts` (pure), `across.ts` (this side), `worker.ts` (the other side); `ui/shell/src/state/pagesAcross.ts` and
`pagesAcrossWords.ts`, `frame/sidebar/moveAcross.ts` and `AcrossMenu.tsx`, `frame/acrossCommands.ts`; `crates/mini-host/src/release.rs`.

## Find a page in your other workspaces

Typing in the command bar looks in the workspace in front and nowhere else (P8), and that stays so. With the switch on, the last row of a
search of everything, or of this workspace, says **Look for “invoice” in your other workspaces**. Only its press asks the others, once, for
the words as they stand. It comes once the apps here have answered.

* **What is asked.** Each other workspace's Browser, with that workspace's address: `browser.tabs.list.v1`, `browser.bookmarks.list.v1` and
  `browser.history.search.v1`, all read-only, 2.5 seconds each. Pages only, for now.
* **What it shows.** The row says "Looking in your other workspaces…", then gives its place to the pages under each workspace's name and mark, at
  most eight in each, every address once: "Open", "Bookmarked" or "Visited", then the site. Nothing found says so in the same row. A workspace
  that did not answer in full is named there, and in a line under the list when others had pages.
* **The keyboard.** The field keeps the focus. The first page found is selected if the row that looked still was; otherwise the selection stays
  on the row it is on. A screen reader hears that it is looking, and then how many pages are in which workspace.
* **Return goes there.** The page is checked first: an open tab that was closed since says so and nothing opens. Then Mini switches to that
  workspace and brings the tab to the front, or opens the bookmark or visit in a tab there. A visit made in a project's profile opens in that
  profile. When a tab there already shows the page, that one comes to the front instead of a second.
* **Open here**, in the row's actions, for a bookmark or a visit of the personal profile. It opens in the personal profile here, by its address
  without sign-in parts. It is not offered for a page of a team that keeps its data (`data.allowExport` off, or not known).
* **Left out:** private tabs, bookmarks made in a private tab, the Agent's tabs and the pages it visited.
* **Not while someone may be looking.** With Mini locked, while presenting, or with someone beside the person or the person away (Glance), the
  row is not there, and what was found goes. It is not in the floating command bar or in a window of its own either.
* **Nothing is kept.** What was found goes with the words, the workspace or the bar, and a page opened this way is not listed as opened lately.

`checkHit` still refuses a hit from another workspace. These pages have a check of their own (`checkElsewhere`), which takes only the Browser's
pages of the one workspace they were found in, and only while it is one of the person's; the actions of ordinary results refuse them as before.

Code: `ui/shell/src/state/elsewhereSearch.ts` (asking and checking), `frame/palette/elsewhere.tsx` (the row, the groups, going there).

## Next

* "Is this page already open elsewhere?", said quietly as a page opens here. It would ask other workspaces without a press, so it needs its own rule.
* Notes, files and chats in the same search.
* Seen with a real team, and in a running Mini: so far this is covered by tests only.
