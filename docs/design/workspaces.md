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
| Split screen with another workspace | Rule 5: each pane carries its own address. A pane from somewhere else keeps its address in its params (D103), and a line above its app names the workspace or project while the window is in another one (`frame/OtherWorkspacePane.tsx`). An app opens one with `openView` and `beside` (CONTRACT § 5) | Nothing in the model |
| A person beside an agent | The same workspace on both sides: the person's panes, and the agent's rows and tabs | A side that follows one session |
| Shared folder and environment | Both kinds can have a folder on this computer. A team workspace's is kept by its address and never sent to the team (D104) | Nothing in the model |
| Shareable layouts | Already saved per workspace and project; the team's layout resolves project, then workspace, then organisation | Nothing in the model |
| Org pages | A team workspace's address with no project, or the organisation alone | A page type owned by the organisation |
| Canvas tab | The collaboration scope: `personal`, `workspace` or `project` | Left to the session boards work |

## Rejected

- **A third kind, "agent workspace".** It would need its own members, rules, storage and way to share, and an agent's work would sit somewhere the person is not. It also goes against D82 (the agent is a participant).
- **A `kind` field on the wire.** The context already decides it. A second copy could disagree.
- **Renaming `local:` ids or the `local` field.** Stored data, links and apps use them, and nobody sees them.
