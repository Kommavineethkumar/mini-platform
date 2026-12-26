# History by workspace

Status: built 2026-12-24, behind Labs, off: the Browser's own setting `labsWorkspaceHistory`. Tabs and bookmarks were already kept for
each [workspace](workspaces.md); Mini's own list of visited pages is one list for the computer, so History mixed them.

## What a person sees

* History opens on **This workspace**, with **All workspaces** beside it. The choice is remembered for each workspace.
* In a project the same line holds one more: "In Lisbon", "This workspace", "All workspaces". How much of history to show is one
  question, so it is one choice. A project belongs to a workspace, so "In Lisbon" looks in this workspace's pages, and leaving the
  project goes back to the choice from before.
* Search, days, a single site and who opened a page work inside the choice. A search that finds nothing offers to look in all workspaces.
* In "All workspaces" a page from another workspace says "in Work" at the end of its row. A workspace the person has left or signed
  out of is "in another workspace", never its name, and so is every one while presenting, locked, or with someone beside them.
* With one workspace, and nothing from another, there is no choice to make and none is shown.

## Where a visit was

* **New visits.** The Browser is the only writer of Mini's list (`POST /api/v1/history`), for the person's and the Agent's tabs, and it
  knows its workspace. With the lab on it sends the id with each visit. Private tabs are never recorded, as before.
* **Older visits** say nothing. The Browser also keeps a list of its own for each workspace (at most 5,000 visits), so an older page is
  in "This workspace" when that list has it. That is known, not guessed. The others are named once, at the end of the list: "Mini did not
  note the workspace of some pages from before 24 December. They are under All workspaces."
* **Storage.** `history.workspace` is an optional column added when the first visit says its workspace. It is not a schema version:
  one would lock the profile to every older Mini, which reads and writes this table by column name and passes over the new one. Backups
  carry the field, and an older backup without it reads as before. Like the actor and the profile it is an id and is not sealed; the
  address and title stay sealed.

## Who can read it

Only the shell and the Browser's own page. An agent that lists the host's history, or exports the person's data, gets the pages without
the field, cannot write it, and cannot delete by it. The Browser's actions read its own list, which never holds it. The shell tells the
Browser the ids and names of the workspaces the person can open (`labs.workspaceNames`), and tells no other app.

## Clear history

While "This workspace" shows, Clear history deletes from this workspace and says so. The host deletes the visits that say this workspace,
this workspace's own list, and the host's rows for exactly the visits in that list. Visits nobody noted a workspace for stay, and both the
question and the answer say so. A Mini too old for this refuses, so nothing more than was said is ever deleted. While "All workspaces" shows
it deletes from all of them, as it always did, and now says that. Settings, "Delete browsing data", and the time Mini keeps history cover every workspace,
as before.

## What did not change

The address bar's and the new tab page's suggestions, the command bar's history rows and the Agent's history search read the Browser's
own list, which is one workspace's already, so none of them ever offered another workspace's page. They are the same with the lab on.

Code: `apps/browser/src/core/historyWhere.ts` (pure), `historyWhere.ts` (switch, names, choice), `ui/HistoryWhere.tsx` (the line),
`state.ts` `clearWorkspaceHistory`; `ui/shell/src/frame/workspaceNamesFrames.ts`; `crates/mini-store/src/sealed.rs`,
`crates/mini-host/src/dataapi.rs`, `retention.rs` `clear_history_workspace`.
