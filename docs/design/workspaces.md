# Workspaces: one model

Date: 2026-12-23. Status: decided (D86 in [DECISIONS](../DECISIONS.md)). Code: `sdk/types/workspace.ts`, `crates/mini-contract/src/workspace.rs`, shared cases in `sdk/js/contract/workspace.cases.json`.

Mini already had every part of this. What it lacked was one answer: "personal or team?" was asked in about fifteen places with five different rules, and the screen used five names for two things. This page is the one answer. It adds no new kind of object.

## The model

1. **A workspace is a place to work.** Apps, their data, the layout, the folder and the rules belong to it.
2. **There are two kinds.**
   - **Personal:** the person's own. It lives on the computer that runs Mini and is never shared. There is always at least one. It can have a folder.
   - **Team:** an organisation's. It lives on the organisation's portal, has members with roles, and follows the organisation's policy. Each person can give it a folder on their own computer (D104).
3. **A project is a part of a team workspace.** A personal workspace has none.
4. **People and agents work inside a workspace.** Human and agent are who is working, not a third and fourth kind of place.
   - **A person's side** is the panes and tabs they opened there.
   - **An agent's side** is one agent session there: its chat, and the tabs, terminals, files and board that session made or opened. It has the workspace's data and rules, never more, and it can use its own folder copy (a git worktree).
5. **Everything has one address:** `{account?, org?, workspace, project?}`, the `Context` that exists today. Something an agent made also names its session: the Agent's app id and the chat's row id.

"Individual workspace" and "local workspace" mean personal. "Organisation workspace" means team. The words on screen are **Personal** and **Team**. `local:` stays as the id prefix and `local` as the field in `GET /api/v1/contexts`; they are ids, not labels.

## The one rule for the kind

A context is in a **team** workspace when it has an account that is not Mini's own (`acct_personal`), and a workspace whose id does not start with `local:`. Everything else is **personal**, so a context that is not surely a team's never causes something to be shared.

| Ask | TypeScript (`@mini/types/workspace`) | Rust (`mini_contract`) |
| --- | --- | --- |
| Which kind is this context in? | `workspaceKind(ctx)`, `isTeamWorkspace(ctx)` | `ctx.workspace_kind()`, `ctx.is_team()`, `ctx.is_personal()` |
| Only an id is known | `isPersonalWorkspaceId(id)` | `is_personal_workspace_id(id)` |
| Is this name allowed? | `workspaceName(name)`, `WORKSPACE_NAME_MAX` (80) | `workspace_name(name)` |

Two questions look like this one and are not:

- **Where does this app keep its data?** Ask `mini.collab.scope()`. An app can work on a "personal copy" while the window stays in the team workspace, and then the scope is `personal` and the context is still a team's.
- **Do an organisation's rules apply?** The host asks `ctx.org`, as before.

## An agent's side, with what exists

No new record is needed. An agent session is a chat of the Agent app, stored per workspace. The things it makes already name it:

| Thing | How it names the session today |
| --- | --- |
| The run | its sidebar row has `parentId`, the chat |
| A browser tab the agent opened | `run.foundBy`, published as a `found` link |
| A terminal the agent started | `kinFrom`, kept as the session's `opened` link |
| A file or note it made or changed | a `made` or `found` row under the chat |
| Its own folder copy | `conversation.worktree` |

So "show me this agent's workspace" is a filter on rows that are there, by `{appId, chat id}`. A board per session (the session boards proposal, not approved yet) would name the session the same way.

## What each idea builds on

| Idea | Builds on | What it still has to add |
| --- | --- | --- |
| Browser, Agent and Terminal tabs in the sidebar | Rule 5: one list of rows, each with its app, its kind and, for an agent's, its session | Grouping by who is working |
| Tabs with several panes | A Room: a saved arrangement inside one workspace | Drawing it as a tab |
| Split screen with another workspace | Rule 5: each pane carries its own address. Today every pane of a window follows the active workspace, and the frame is already bound to the context it opened in (`AppFrame` `contextOverride`) | An address saved on the pane, and a mark that says which workspace a pane is in |
| A person beside an agent | The same workspace on both sides: the person's panes, and the agent's rows and tabs | A side that follows one session |
| Shared folder and environment | Both kinds can have a folder on this computer. A team workspace's is kept by its address and never sent to the team (D104) | Nothing in the model |
| Shareable layouts | Already saved per workspace and project; the team's layout resolves project, then workspace, then organisation | Nothing in the model |
| Org pages | A team workspace's address with no project, or the organisation alone | A page type owned by the organisation |
| Canvas tab | The collaboration scope: `personal`, `workspace` or `project` | Left to the session boards work |

## A board copied to another workspace

Nothing goes from one workspace to another by itself (D103). Canvas has one way to take a board along on purpose, behind Labs › Copy to another workspace (`labsCarry`, off by default; D160): "Copy to another workspace…" for the board (More menu), or for the frame or shapes picked (right-click, "More…"), and both in the command menu.

1. **It is a copy, and it lands as the person's own.** In the workspace chosen it is one more board on the person's own list, on this device (`apps/canvas/src/boards.ts`). It never lands on a shared board, nothing goes to a portal, and the board it came from is only read.
2. **The shell asks where.** Canvas says what it would copy (`board.copy`) and hears only that there is somewhere to copy to (`labs.boardcopy {on}`), never which workspaces there are or which was chosen. The list, the choice and the press are in the shell's own sheet (`ui/shell/src/frame/CopySheet.tsx`). It is not offered, and an open sheet closes, while someone else may be looking (presenting, locked, `onlyYou`): it shows the names of workspaces.
3. **Only that press copies.** The shell runs Canvas's worker action `canvas.board.receive.v1` in the workspace chosen, as the person. The worker refuses every other caller: an app (Canvas's own view too), an agent, a connected assistant, a routine, and any call made inside a run.
4. **What goes along:** shapes, words, colours, frames, lines and links to web pages. **What stays:** links to notes, chats and PDFs, comments, votes, chat, history, speaker notes, and every mark that ties a shape to this workspace (what an app was made from, a review, a talk). `leaving` in `apps/canvas/src/carry.ts` keeps a list of the fields that may go, so a mark added later stays until someone puts it on that list. A shape of a kind this Canvas does not know stays too.
5. **An organisation can say no.** `data.allowExport` off, which its members read in the Portal as "You can't export organisation data from apps", means nothing is copied out of its workspaces this way, also not to another workspace of the same organisation. The shell asks when the sheet opens and again on the press; when it cannot tell, it does not copy. The Portal still lists the key as "Not enforced yet", because saving to a file does not ask it.

**How it arrives.** The worker writes the board on the list and its shapes beside it (`mini.canvas.waiting.v1:<board>`) in one conditional write, so a board is never on the list without its shapes, and a list changed by another pane is read again. The room's name comes from the sheet, so pressing again after an answer that got lost makes no second board. Canvas fills the room the first time the board is opened, with only the shapes it does not have yet, and lets the waiting ones go last: a fill cut short is finished by the next opening. Every shape is checked at both steps, and one that does not read refuses the whole.

**Limits.** 900 KB, because the shapes wait in one stored value of at most 1 MB; Canvas says a larger board is too large before the sheet opens. 100 boards of one's own a workspace. A name already taken there gets a number. A workspace without Canvas, with Canvas turned off, or with a Canvas from before this says so on its row. Mini's main window only: a Canvas in a window of its own does not offer it.

## Rejected

- **Filling the room from the worker.** It would write the collaboration store's own format a second time, and a large board in many writes that can stop halfway.
- **A third kind, "agent workspace".** It would need its own members, rules, storage and way to share, and an agent's work would sit somewhere the person is not. It also goes against D82 (the agent is a participant).
- **A `kind` field on the wire.** The context already decides it. A second copy could disagree.
- **Renaming `local:` ids or the `local` field.** Stored data, links and apps use them, and nobody sees them.
