# Teamboard: maturity research

Date: 2026-11-07. Scope: `apps/teamboard` (manifest, `src/`, `test/`) and the portal Team board it talks to (`crates/mini-portal/src/tasks.rs`, `boardcfg.rs`, `docs/PORTAL_API.md` section "Team board"). Research and documentation only; no code was changed.

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

## 1. Current state

### 1.1 What it is

- An organisation's shared task board. Tasks belong to a workspace or project board and are assigned to people or to named agents.
- Manifest `apps/teamboard/manifest.json` (532 lines, mostly the `orgSettings` defaults): views `main` (full-page, pane; default full-page) and `mine` (sidebar-panel). Seven actions: `teamboard.tasks.list.v1`, `teamboard.fields.list.v1`, `teamboard.task.create.v1`, `teamboard.task.update.v1`, `teamboard.task.comment.v1` (external), and the two widget actions. Capabilities `portal.api` and `shell.sidebar`. Intents `create.task` and `share.url`.
- Widgets: `due-soon` and `my-open` (sizes s, m, l; refresh 300 s). Both are read-only actions in `src/widgets.ts`.
- Org defaults (`orgSettings`): columns To do, Doing, Review, Done; one select field "Priority" (low, medium, high, urgent); card field Priority.

### 1.2 Code map

| Area | Files | What it does today |
| --- | --- | --- |
| Board | `src/Board.tsx` (382 lines) | Kanban columns, drag and drop with a drop line, Alt+Arrow keyboard moves, "Show tasks for" (everyone, me, agents), field filter, group-by, per-column counts, inline new task |
| Task sheet | `src/TaskSheet.tsx` (205 lines) | Edit title, notes, assignee (person or agent name), labels, due date, custom fields, comments, delete with confirmation |
| My tasks | `src/MyTasks.tsx` (111 lines) | Personal list in the sidebar panel, quick add for yourself |
| Sidebar | `src/sidebar.ts` | Publishes open tasks assigned to me as sidebar entries (kind `task`, due time at noon); handles `sidebar.activate` |
| Settings | `src/BoardSettings.tsx` (264 lines), `src/Templates.tsx` (172 lines), `src/fields.tsx` (176 lines) | Columns and fields editor; apply a template at org, workspace or project level with move and reset options and a dry run |
| Core rules | `src/core.ts` (613 lines) | Field types (11), filters, grouping, due tone, label kinds, assignee resolution, setup validation, four shipped templates |
| Portal client | `src/portal.ts` (93 lines), `src/api.ts` | Typed calls to the portal board API, through the host proxy in the view and `portal.api` in the worker |
| Agent path | `src/worker.ts` (222 lines) | List, create, update and comment; resolves "me" and "agent:<name>"; field names mapped to ids |

### 1.3 Behaviour notes

- Polling, not push: the board reloads every 10 s and My tasks every 15 s, only while visible. Writes are counted in flight so a poll waits for them (`Board.tsx` lines 14, 30, 48).
- Keyboard: Alt+Arrow moves a focused card between columns and positions (`Board.tsx` lines 152 to 160). Enter adds an inline task, Escape closes it. There is no search field, no create-by-key, and no status or priority keys.
- Filtering: three filters (everyone, me, agents), one field filter, and one group-by (select, person or agent fields). Column headers show "n of m" while filtered.
- Templates: Simple, Software team, Support desk, Marketing (`core.ts` `SHIPPED_TEMPLATES`). Applying one can move tasks and reset columns below the chosen level.
- Permissions: the view reads `can` from the portal (write, delete, columns, levels). Guests can read but not change.

### 1.4 Portal side (what the app can rely on)

- Boards per workspace and per project. Tasks have column, order, assignee (user or agent), due date, labels, custom fields, comments, and an audit trail (`task.create`, `task.update`, `task.move`).
- The task list endpoint accepts `q`, `assignee`, `column` and `label` filters (`PORTAL_API.md` line 171). The app's UI does not expose `q`.
- Not implemented (`PORTAL_API.md` line 177): attachments, task history beyond the audit log, per-person notifications, and moving a task between boards.
- The task model (`crates/mini-portal/src/tasks.rs`) has dependencies (`task_dependencies`, same board only, enforced on move, claim and start) but no risk level, run mode or task-level access. `Risk` exists only for agent requests (`model.rs`).
- The portal has 64 route definitions and none for an event stream (`http.rs`).

### 1.4a What already works well

- Moves are optimistic: a drop updates local state at once (`Board.tsx` line 147, `moveLocal` in `core.ts`) and the server write follows.
- Due dates read naturally: "Due today", "Due tomorrow", "Overdue 2 d", then weeks and months for older items (`core.ts` `dueInfo`, tones overdue, today, soon, later).
- Cards show at most two fields, taken from the board's `cardFields` (`core.ts` `cardFieldDefs`), so the card stays scannable.
- Labels map to colour kinds automatically: "high risk", "bug", "blocked" and "urgent" read as danger; "waiting" and "needs approval" as warn (`core.ts` `labelKind`).
- Agent assignees are first-class: "agent:<name>" in the worker and a named agent in the sheet, with the agent name list built from existing tasks.

### 1.5 Tests

About 57 test cases: `test/core.test.ts` (18), `test/fields.test.ts` (20), `test/worker.test.ts` (14), `test/widgets.test.ts` (5), `test/fake-portal.ts` (3). The fake portal lets the worker run without a server.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Linear | Keyboard-first: a command menu on Cmd or Ctrl+K, single keys for create (C), status (S), priority (P), assign (A) and labels (L), two-key jumps (G then a letter) to views, J and K to move, X to select, and a help sheet on the question mark. Vendor claim that shortcuts respond in under 50 ms. | [Linear shortcut guide](https://fastshortcuts.com/shortcuts/linear/) (third-party summary of Linear's keyboard docs) |
| GitHub Projects | Several saved views of one dataset (table, board, roadmap). Custom fields (date, number, single select, text, iteration) with a limit of 50 per project. Group by a field, and drag between groups to change the value. Filters apply to views and charts. Built-in workflows set fields, archive items and add matching items. Two-way sync with issues and pull requests. | [About Projects (GitHub Enterprise Server 3.17 docs)](https://docs.github.com/en/enterprise-server@3.17/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects) |
| Jira Cloud boards | Quick filters that show or hide work on the board, swimlanes, card layout and colours, workflow statuses mapped to columns, and column constraints (the page lists them as related topics only). | [Configure a company-managed board](https://support.atlassian.com/jira-software-cloud/docs/configure-a-company-managed-board) |

What makes each feel mature, beyond the feature list:

- **Linear.** The command menu reaches every action by name, so no action needs a visible button. Chords (G then letter) make navigation predictable. The summary page says teams moving from Jira or Asana often name keyboard coverage as their biggest upgrade; treat that as a claim, not a measurement.
- **GitHub Projects.** Views are cheap: a person can switch between board, table and roadmap over the same items, and the same filters carry over. Automation runs in the background and is visible on each item.
- **Jira boards.** Filters are first-class (quick filters sit above the board), so a team can narrow a board without changing its data. Card layout is set per board.
- Shared expectations: search or a command entry as the front door, one-action state changes, and immediate feedback on moves. Teamboard has the moves but not the front door.

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (README "Team board", PARITY X1) | Aside (docs and changelog) | Mini today |
| --- | --- | --- | --- |
| Board | Kanban Backlog, To do, Doing, Review, Done. Each task has project, priority, due, labels, assignee, dependencies, risk, run mode and access. Activity and comment log. Opened with ⌥⌘B. | No team board documented. Channel agents (2026-10-24) and tasks that message each other inside an account or project (2026-10-01) are agent features. | Board with 4 default columns, custom fields, templates |
| Dependencies | Tasks with unfinished dependencies cannot move to Doing or run | Not documented | Shipped: same-board dependencies; the portal refuses to move, claim or start a blocked task (`409 blocked_by_dependencies`) |
| Risk and approval | High-risk tasks need a lead's approval before anyone runs them. Changing description, risk, access or mode clears that approval. | Tasks that need full access must be confirmed (2026-10-20) | Not in the model |
| Agent run on a task | An agent can run a task. Runs land in Review unless the task says otherwise. A role's `maxAccess` caps the agent (read only, ask, full). | Agents act inside tasks (agent-side, not a board) | Assign to "agent:<name>" only; no run |
| Sidebar and CLI | Sidebar shows how many open tasks are yours. CLI `mini tasks` and `mini task <id> ...`. | Not documented | Sidebar entries for My tasks; no CLI |
| Live sync | Portal and each Mini hold one event stream, so a change appears at once (README "Team board") | Not documented | 10 s and 15 s polling |

Mini must match: the board, the due and priority picture, the sidebar count, and the run-and-review loop. Risk and run mode are the parts the original shipped that the portal model does not hold yet; dependencies now ship (T4).

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | No search field on the board | Every mature tracker has one; the portal already supports `q` | P1 | S | A search box filters visible cards by title, notes and labels within 150 ms on 500 tasks. "/" focuses it, Escape clears it. Beyond 500 tasks it calls `q` on the portal | None (portal `q` exists) |
| T2 | Keyboard coverage stops at Alt+Arrow moves | Linear users expect single keys and a command menu | P1 | M | Every board action is reachable without a pointer: S status, P priority, A assignee, L labels, C new task, J and K to move focus, "?" for help. A keyboard-only test covers each one | None; a shell palette entry is optional |
| T3 | Polling only (10 s and 15 s) | The original synced at once; stale boards cause clashes | P1 | L | A task moved by someone else appears on an open board within 3 s. Polling stops while a live stream is connected | Portal has no event route (64 routes, none for events); host portal client has no stream code |
| T4 | No dependencies or blocked state (shipped: Prompt 15 also covers bot claim and owner start) | Original behaviour: unfinished dependencies block Doing and runs | P1 | L | A task with an open dependency cannot move to Doing (the server refuses with `conflict`) and shows a Blocked badge. Closing the dependency clears the badge | New dependency table and rules in `crates/mini-portal`; board and sheet UI |
| T5 | No agent run on a task, Review landing, or high-risk approval | Original core loop; Aside's agents are the same class of worker | P1 | L | "Run with agent" starts a run tied to the task id. Results land in Review. A high-risk task needs an approver's decision before it runs. The run is in Activity | Agent app run contract (CONTRACT 3.2 `actions.invoke` as agent); portal approvals; task risk and access fields |
| T6 | No notification for assignment or mention | Users learn of work only by opening the board | P1 | M | Assigning a task to me raises a Mini toast or badge within 10 s while the board is closed | Portal has no per-person notifications (PORTAL_API 177); host `notify` (toast, badge) exists |
| T7 | Only a board view; no table or list | GitHub and Jira users sort and scan in tables | P2 | M | Switch to a table with sortable columns (due, priority, assignee). The chosen view and columns persist per board | None (client only) |
| T8 | Done column grows without limit | Long-lived boards become slow to scan | P2 | S | Tasks in Done older than 14 days are hidden by default and reachable with a filter. Archive is one action | None |
| T9 | No bulk select or bulk move | Linear and GitHub bulk-edit | P2 | M | Select 10 cards and move them to Review in one action; one Undo reverts the batch | Portal batch endpoint (new) |
| T10 | Comments only; no change history on a task | Users cannot see who changed the due date | P2 | M | The sheet lists field changes with actor and time, from the audit rows for that task | Portal audit filters by actor and action only (`query_audit`); add a target filter |
| T11 | Moves and field edits cannot be undone | Accidental drags are common | P2 | S | After a move, Undo within 8 s restores the previous column and index | None |
| T12 | WIP limits per column | Jira and kanban users use them to stop overload | P2 | M | A column header shows count against its limit and warns when exceeded; the limit is saved in the column definition | Column schema (portal `columns` setting) |
| T13 | Attachments and moves between boards | Listed as not implemented in PORTAL_API | P2 | L | Attach a file up to 10 MB to a task and see it in the sheet; move a task to another board with its history | Portal storage and API (new) |

## 5. Quick wins (each under a day)

1. Add a search box that filters the tasks already loaded on the board (T1 for up to a few hundred tasks). No server change.
2. Bind "/" to focus search and "C" to open the inline new-task field in the first column (T2, partial).
3. Show a last-synced time and a manual refresh in the board header, so the 10 s polling is visible.
4. Announce moves to a screen-reader live region, for example "Moved to Doing, position 2", if the board does not already do so.
5. Sort cards within a column by priority then due date, instead of stored order only.
6. Badge the app with the count of my open tasks through the host `notify` badge (`badge` event exists in CONTRACT 7).
7. Add an Undo toast after a move, using the previous column and index (T11).
8. Make "Done" visually distinct and show how many tasks it holds, to prepare for archiving (T8).

## 6. Open questions for the owner

1. Is Teamboard the system of record for team tasks, or a light board beside the agent? The answer decides whether T4 and T5 are in scope for v1.
2. Should agent runs on a task (T5) ship in v1, and who may approve a high-risk task: owners and admins only, or approver-role members too (`perms.ts` gives approvers that decision)?
3. Is 10 s polling acceptable until the event stream exists, or is live sync a v1 requirement (T3)?
4. Which views matter first: board only, or board plus table (T7)?
5. Done column policy: archive after N days, or keep every task visible?
6. Dependencies: answered. They block, as the original did: the server refuses to move a blocked task out of the first column or start its bot work. A person may `force` the move; an agent or app writing for someone may not.
7. Who receives assignment notifications (T6): the person in Mini, or also by email through the portal?
