# Portal collaboration and project management (design)

Date: 2026-11-11. Status: authoritative for the Portal app's collaboration surface; server items marked **Next** or **Future** are proposals and need an owner decision before they are built. API facts are from `docs/PORTAL_API.md`; event delivery from `docs/design/portal-realtime-and-gateway.md`; touch and breakpoints from `docs/design/mobile-and-cross-platform.md`; gaps PO1–PO11 from `docs/research/apps/portal.md`, T1–T13 from `docs/research/apps/teamboard.md`.

## 0. Summary

Mini's portal already stores everything a small team needs to run projects: workspaces, projects, scoped roles, a shared task board per scope, an org-wide task query, shared read-only snapshots, versioned team skills, published policy and a live change feed. Until this lane, the Portal app showed only the admin half of that. This design makes the Portal app the **team's front door**: members land on their own work, everyone sees project health across the org, shared snapshots and team skills are first-class, and the admin console stays where it was.

Three rules shape every decision below:

1. **The portal owns data and permissions; apps own interaction.** Portal (directory, governance, portfolio), Team board (execution), Notes (writing), Dashboard (pulse and inline approvals) and Agent (automation) each keep their own job. They meet through portal records (tasks, snapshots, skills, policy) and the org event feed, never through each other's internals.
2. **No new core for collaboration.** Everything in **Now** runs on existing `/portal/v1` routes. Later features add portal tables and routes behind the existing `Tx` repository trait, not host code.
3. **Idle is free.** No timers while hidden, no polling where the feed already says what changed, one pass over data per view.

## 1. Actors, roles and scope

### 1.1 The containment tree

```
Portal (server)            operator
└─ Organisation            owner · admin · approver · developer · member · guest
   └─ Workspace            admin · member          (an initiative or a team)
      └─ Project           manager · member        (a bounded piece of work with a board)
         └─ Tasks, snapshots shared to it, project app settings
```

An org admin is implicitly admin of every workspace; a workspace admin is implicitly manager of every project in it. Guests see only the workspaces and projects they were added to.

### 1.2 Personas

| Persona | Portal role(s) | Comes to the Portal app to | Lands on |
| --- | --- | --- | --- |
| Operator | portal `operator` | Run the server, approve public listings, block versions | Home, then Server |
| Owner | org `owner` | Everything an admin does, plus owners, org identity, last-owner safety | Home (admin badges in nav) |
| Admin | org `admin` | Members, invites, workspaces, policies, catalog, devices, audit | Home, Overview |
| Approver | org `approver` | Decide high-risk agent requests and listings inside the SLA, read audit | Approvals (island links straight there) |
| Workspace admin | workspace `admin` | Create projects, manage workspace members, approve workspace listings | Projects (filtered to their workspace) |
| Project manager | project `manager` | Watch progress and overdue work, manage project members, approve project listings | Projects |
| Developer | org `developer` | Ship apps and recipes, publish team skills, follow their tasks | Home |
| Member | org `member` | See their tasks, find shared work, know the rules in force | Home |
| Guest | org `guest` | Work on the one or two projects they were invited to | Home (only their scopes appear) |
| Agent | acts *for* a person (`via`) | Create and move tasks, write comments, share run snapshots, read skills and policy | No UI; appears as `via` on tasks and as `actorKind: agent` in audit |

Agents are never principals. An agent acts through a person's connection; the actor stays the person and `via` names the agent (PORTAL_API § Team board). Approval routing of high-risk agent actions follows the `agent` policy area (`routeTo: approvers | admins`, SLA minutes).

### 1.3 Collaboration permission matrix

Rows the Portal app shows under Groups and roles (`apps/portal/src/perms.ts`, group *Collaboration*); the server enforces the same rules. `←` means the same scoped rule as the cell to its left.

| Action | owner | admin | approver | developer | member | guest |
| --- | --- | --- | --- | --- | --- | --- |
| Read tasks on boards they can see | yes | yes | yes | yes | yes | yes (own scopes) |
| Create, edit, move and comment on tasks | yes | yes | yes | yes | yes | no |
| Delete a task | yes | yes | creator, or workspace admin of that board | ← | ← | no |
| Read team skills and snapshots shared with them | yes | yes | yes | yes | yes | yes |
| Publish a team skill (new version) | yes | yes | no | yes | no | no |
| See skill version history | yes | yes | no | yes | no | no |
| Retract a team skill | yes | yes | no | no | no | no |
| Delete a shared snapshot | yes | yes | author, or admin/manager of where it is shared | ← | ← | ← |
| Manage project members | yes | yes | workspace admin or project manager of that scope | ← | ← | no |
| Read audit | yes | yes | yes | no | no | no |

The client mirrors these to hide controls a person cannot use; it never relies on them. A `403` from the server is shown in plain words (`host.ts` `explain`).

**Several people at once.** "Add several…" beside "Add" in a member list (`addPeople.ts`, `sections/AddPeople.tsx`) ticks people, or takes
over those of another project or workspace the person can see. Each ticked person's role stands beside them before anything is sent. It is
the one they have in the other place when both are projects or both are workspaces. Between the two kinds, somebody who runs one comes in as a
member, and a viewer stays a viewer. They are added one after the other (`POST …/members`), so one refusal keeps nobody else out; whoever
could not be added stays ticked, with the reason. "Undo" takes out those who were just added.

## 2. Project management model

### 2.1 Objects

| Object | Today (served) | Next (proposed fields or tables) |
| --- | --- | --- |
| **Initiative** | A workspace. Workspaces already group projects, members and apps. | Optional `workspaces.description`, `lead_user_id`. No separate initiative table: one level of grouping is enough for teams of up to a few hundred. |
| **Project** | `projects(id, workspace_id, slug, name, …)` with `manager`/`member` roles and its own board. | `description`, `status` (`planned \| active \| paused \| done`), `health` (`on_track \| at_risk \| off_track`, set by a check-in), `target_date` (`YYYY-MM-DD`), `lead_user_id`. All nullable; the Portal app already reads them when present (`types.ts` `Project`). |
| **Milestone / cycle** | Not modelled. Teams use a `Sprint` select field (Software team template) or labels. | `milestones(id, project_id, name, starts_on, due_on, closed_at)`; tasks get an optional `milestone_id`. Cycles are milestones with a cadence, generated by a recipe, not a new concept. |
| **Task** | `tasks` with column, assignee (user or agent), due, labels, custom fields, comments. `GET /orgs/{o}/tasks` returns every readable task with `scope`, `columnName` and `done`. | `task_links(task_id, blocked_by_task_id)`; the API adds `blockedBy: [taskId]` and refuses a move into a "started" column while a blocker is open (`409 conflict`, `detail.reason: "blocked"`) — this is T4. The Portal app already counts `blockedBy` when sent. |
| **Check-in** | Not modelled. | `project_updates(id, project_id, author_id, via NULL, health, body_md ≤ 8 KB, created_at)`; posting one sets `projects.health`. Feed action `project.update`. Weekly reminder via `notify`. |
| **Shared snapshot** | `POST/GET/DELETE …/snapshots`, kinds `board \| run \| note \| dashboard`, share narrowed to workspace/project/people, secrets refused. | A check-in can attach snapshot ids. Optional `expiresAt` defaults per policy (`snapshots.defaultTtlDays`). |
| **Team skill** | Versioned Markdown instructions per org; latest non-retracted is live. | Optional `scope` (workspace) once an org asks for team-specific skills; "required" flag so the agent loads it for every run in that scope. |

### 2.2 Health

Until projects carry a `health` from a check-in, the Portal app **derives** it from the tasks (`projects.ts` `deriveHealth`) and says so ("Worked out from overdue work and the target date"):

* nothing open → on track;
* target date passed with open work, or ≥ 25 % of open work overdue, or ≥ 5 overdue → off track;
* any overdue, or the target date within 7 days → at risk;
* otherwise on track.

A portal-supplied `health` (or a `status` with one of the three values) always wins and is labelled "Set by the project". Health is never shown by colour alone: every pill carries its words.

### 2.3 Rollups

One `GET /orgs/{o}/tasks` per Projects view; one pass over the array (`rollupProjects`) produces per project: total, open, done, overdue, due this week, assigned to me, unassigned, with agents, blocked, next due, percentage done. Workspace-level boards get their own row only when they hold tasks. Boards the person's `/me` tree did not list (an org admin sees every board) are named from the task's `scope`. Cost is O(tasks) memory and time on the client and one indexed query on the server; at the 10 000-task scale of a mid-size org this is about 3 MB of JSON, which is the point where the server should add `GET /orgs/{o}/projects/rollup` (one `GROUP BY project_id` over `tasks`, see § 4.3).

## 3. How the apps collaborate

```
            ┌──────────── portal (records + permissions + feed) ────────────┐
            │ tasks · snapshots · skills · policy · audit · events (seq)    │
            └───▲──────────▲──────────────▲────────────▲───────────▲────────┘
                │          │              │            │           │
   Portal app ──┘   Team board       Notes        Dashboard      Agent + recipes
   directory,       execution:       RFCs,        team pulse,    team skills,
   portfolio,       columns, fields, meeting      inline         persistent bots,
   governance       comments, moves  briefs       approvals      run snapshots
```

| Flow | What happens | Records touched |
| --- | --- | --- |
| Portal → Team board | "Open board" on a project card or task row calls `mini.ui.openView({app: "dev.mini.teamboard", view: "main", params: {account, org, workspace, project, task?}})`. Team board opens the task sheet when `params.task` is set. | none (navigation) |
| Notes → tasks | A meeting brief or RFC section becomes tasks through `teamboard.task.create.v1` with `via: "notes"`; the brief itself is shared as a `note` snapshot to the project. | `tasks`, `snapshots` |
| Team board → snapshot | "Share board view" posts a `board` snapshot (`{columns, tasks}` with titles only) so a stakeholder without board access sees the state. The Portal renders it by column. | `snapshots` |
| Agent → Review | A run tied to a task posts its result as a `run` snapshot and moves the task to Review (T5). High-risk steps go through `agent-requests` and the approver's SLA. | `tasks`, `snapshots`, `agent_requests` |
| Skills → Agent | Members' hosts sync `GET /orgs/{o}/skills` on `portal.invalidate {scopes: ["policy"]}` and give the latest version of each to the agent as org instructions. | `skills` |
| Dashboard ↔ Portal | Dashboard shows pulse (my open tasks, overdue, approvals waiting) from the same endpoints and can decide approvals inline when the `dashboard.inlineApprovals` policy allows; the Portal remains the full approval view. | read-only, `agent_requests` decide |
| Portal → Dashboard, sidebar | The "Projects" widget (`portal.widget.projects.v1`, `projectsWidget.ts`) lists the projects of the organisation in front that the person can see and that are not finished or archived. Each says one thing: overdue tasks, the health its team set, a target date that passed, the next date, or how much is done. What needs attention comes first, by the rules of § 2.2, except that overdue tasks and a passed target date show also when a manager set "On track". A row opens the project's Home. It asks at most six workspaces for their rollup, and the organisation's tasks at most once, only when a row still needs them. What could not be read is said, and never shown as on track. It answers the person and the app that draws the card; an agent or a run gets nothing. | read-only: `me`, project rollups, `tasks` |
| Portal → any app of the project | "Open in" on a project's Home lists Mini's work apps that are on in the project (`projectApps.ts`), those the team has things in first, and opens one with `mini.ui.openView({app, view, context})` in the project's own workspace (decision 2). Only the context goes along. It shares the read of "What we are working from" (§ 3.2) and is not there when the apps cannot be read. | none (navigation) |
| Portal → Board, Notes, Agent | "Use in…" on a shared item hands its readable text, with who shared it and when, to `create.task`, `create.note` or `ask.agent` (`useShared.ts`), with `back` to the item (ids only). A task is offered only where the board in front is the item's own, or the item is for the whole organisation, and Mini asks first when more people see that board than saw the item. "Add to a task…" beside it puts a link on a task that is there: `task.link` (CONTRACT § 3.8, `linkFor`) with the title and `back` alone. Board asks which task and shows that link only to the person who added it, on this device, so it is offered on any board of the organisation, and the menu says who sees it. Text that looks like a password or key is not handed on. A pane showing another workspace offers only a copy. | `tasks`, by the person's press; a note or a link on this device; nothing for the Agent until the person sends |
| Portal → Schedule | "Add to Schedule" on an open milestone that is due today or later, and on a project's target date in its Overview, sends `create.event` (`projectDates.ts`): the name of the date and the project, the milestone's description as notes, the day as `start`, and `back` to the project and the milestone (ids only). Text that looks like a password or key is not handed on. Schedule opens its New event form filled in. | none in the Portal; an event, once the person creates it in Schedule |
| Schedule → Portal | With the Portal picked in Schedule's "Dates from your apps…", the target dates of projects ("Spring launch: target date") and the due dates of their open milestones ("Public launch · Spring launch") show beside the person's events (`portal.dates.list.v1`, `forSchedule.ts`, `dates.items` in INTEGRATION.md). A press opens the project, at that milestone. It covers the organisation in front and the projects the person can see. Finished and archived projects, closed milestones, and a passed target date with no task left open are left out; what is late stands on today and says so. It asks at most six workspaces for their rollup, and at most twelve projects for their milestones, the nearest first; what is past those limits is not shown, and the answer has no way to say so. When a read fails, the whole answer fails, so Schedule keeps what it had. Only the person and Schedule are answered; other apps, agents and runs are refused. | read-only: `me`, project rollups, `milestones` |
| A person's sheet → Team board | "Between you two" lists the open tasks a teammate has that the reader may read, and the ones they gave the reader, with who gave each; a row opens the task on its board. It also names the projects of the workspaces both are in, and never says that this is all of their work. Not on one's own sheet, and not for a guest (`personWork.ts`). | read-only: `tasks` |
| A person's sheet → a new task | "Give a task…" in "Between you two" adds a task for this teammate, with a title and an optional day, on a board both are members of and may work on: the workspaces the directory names for them with their projects, and the reader's other projects whose own members include them (read when the form opens, at most 24, four at a time). The board in front comes first. An admin who only sees a board is not on it; a guest gives and is given nothing; a failed read is said and never taken for "no board". After a lost answer it looks for the task before it sends again. Nothing newly shared: the Portal checks both again (`giveTask.ts`, `sections/GiveTask.tsx`). | `tasks`, by the person's press |
| A person's status → the Portal | What a teammate says of themselves (collaboration-framework.md, "Status") stands under their name in the people directory ("Away, until Monday"), at the top of their sheet, and beside them in "Give a task…", "Send to a teammate…" and "Add to…" on a message: "Ben says: Back on Monday. Sara looks after their work until then." On the sheet Sara's name opens hers. It informs, stops nobody and changes nothing about who gets it. A status counts only when the person it is about wrote it; of several workspaces the one said last wins, and one that is over does not show. Who covers is named from the Portal's people, not once they left, and not for a board or item of another workspace. The rooms of the workspaces the reader is a member of are read once for the page (at most 12, four at a time), kept for a minute, and read again when the view is looked at after that. A failed read says nothing (`statuses.ts`, `useStatuses.ts`, `sections/StatusSays.tsx`). | read-only: room `core/status` |
| A person's sheet → Notes, Schedule | "More" beside "Give a task…" in "Between you two" gets ready for a talk with this teammate (`pairDigest.ts`, `sections/TalkMenu.tsx`). "Agenda in Notes" sends `create.note` with what each has, late first, what one handed the other in a discussion (§ 3.2), eight lines each and then a count, and an empty "Decisions" list; it is offered when there is something to list. "Plan a talk in Schedule" sends `create.event` with both names alone: no day, and nothing of the tasks, because a new event is for everyone in the workspace unless the person changes that. Discussions are read when the agenda is chosen (at most 24 places, the teammate's own first), and only where they were not read in the last minute. A part that could not be read is named. Teammates' words, secrets and the way back (the person's id only) go as for "Write it up…". Nobody is invited or told. | a note on this device; nothing in Schedule until the person creates the event |
| Portal → Team board, a project like another | "Start another like this…" in a project's sheet, or "New project" on the Projects page with a project picked under "Start from" (one dialog; "Nothing" is the default there), makes a new project with the old one's milestones, tasks (title, notes and labels, all open in the first column), description and, where the project has its own, board columns, each of which can be left out (`projectLike.ts`, `sections/StartLike.tsx`). It is offered to who may create projects. Dates move by the days between the old target date (or last milestone) and the new one; without a new one none come along. People, comments, shared items, check-ins and access are never read for it. It starts in the old one's workspace when the person may create projects there. Another workspace is the person's own choice, and the dialog says that everyone there can see what comes along. Text that looks like a password or key stays behind. At most 200 tasks and 50 milestones. A stop half way goes on where it stopped, and after a lost answer it looks before it sends again. | a project, its board's columns, `milestones`, `tasks` |
| Portal's Home → another organisation | "In your other organisations" says how much waits in each other organisation of the same account, in counts only (`elsewhere.ts`), by the rules of "Needs you". A row switches the Portal to that organisation. No title, name of a person or text of one organisation shows in another. At most six are asked, two at a time, after Home's own reads, and again when Home is looked at after more than five minutes. Other accounts are not included. | read-only: tasks, notifications, conversations, and approvals where the role may see them |
| Any app → Portal | "What we are working from" on a project's Home, and "With your teams" on Portal's Home across every workspace and project, list what teammates keep on the team shelf or discuss (§ 3.2). A row opens the item in its own app through `mini.shared.openItem`. | read-only: rooms `core/shelf`, `core/items` |
| Every app → Portal | A project's Home begins with "How it stands" (`projectStand.ts`): one state, what is done and late, the next milestone, and at most one thing to do. Under it, each only while there is something in it: "Requests waiting" (`projectRequests.ts`, Board's own rules for what came in), "Decided" (`projectDecided.ts`, the last 14 days from meetings, polls, discussions and the Board, read by the one rule in `apps/schedule/src/decidedHere.ts`; a row opens where it was decided), "People" (`projectPeople.ts`: the lead, who is away until when and who covers, and who to ask about what) and "Apps shared here" (`madeApps.ts`: what a teammate shows from Builder, and Library apps shared with the project). A part that cannot be read says so in its own place and holds nothing else back. The parts share their reads (`teamRoom.ts`). Mini's Home, the workspace menu and "Here now" lead to this page. Linked work of other projects is in Overview, and reviews from outside are under More. | read-only: rooms `core/asked`, `core/items`, `core/starters`, `board.requests`, `team-apps`, `schedule`, `schedule-talk`; `milestones`, members, `time-away`, the project's board |
| Any app → Portal | "What changed" on a project's Home says who did what in the last 14 days, over every app, one row for each thing, five of them before "Show all" (`projectChanges.ts`). Apps tell it with `mini.shared.did`; for tasks the portal's own feed and the tasks say it, so Board does nothing for it. The same thing done by one person to several tasks within 4 hours is one row ("Priya added 3 tasks"). The feed starts again with the portal and holds only its last changes, so older ones are missing, except for who added a task. A row opens the task, the item in its app, the tab or the shared page. | read-only: room `core/activity`, `GET /orgs/{o}/events`, tasks, `snapshots` |
| Schedule → Portal's Homes | "Coming up" on a project's Home and on a workspace's lists the next 14 days, five rows before "Show all": the open milestones and target dates there and the events of the team's Schedule in that same place (`comingUp.ts`, `sections/ComingUp.tsx`), and on a project's also the tasks that are due and up to three points of its next meeting. It asks `schedule.events.list.v1` with `{ from, to, limit: 100 }` and names the place (CONTRACT § 4, `context`), and keeps an event's id, title, start and end in memory. An Only me event is left out, given as busy or in full, also for its owner. The host answers for the place in front when it does not know the one named, so only a place in the person's own list is asked for. People, notes, links and busy times are dropped; a repeating event shows once. Schedule answers from what it keeps on this device, so where it was never opened there are no events. A date that a project's line on the workspace's Home says already, or that someone made an event of, is said once; milestones of no project are left out. It reads when nearly on screen and when the view is come back to after more than five minutes, never on a timer. An event opens in Schedule, a milestone in its tab, a target date in the project. | read-only: `milestones`, Schedule's events on this device |
| Mini's search → Portal | "Find in your organisation" finds projects, workspaces, what teams work from, people and shared pages of the organisation in front (`portal.launcher.search.v1`, `launcher.ts`). It answers only the person: an agent, a run or another app gets nothing, and the portal is not asked. A project opens here or goes on to its board, a person opens their sheet or a new message, and a shared item opens under Shared (`launcherOpen.ts`). The next step is there too: "Check in…" on a project, only where the person may post one, opens its Check-ins with the form, and "Give a task…" on a teammate opens their sheet with the form when a board is on offer. A form opens once for each press (`linkOnce.ts`), not when the pane starts again later, and nothing is posted before the person does it. A workspace, at most four and found by its own name, opens on its Home (`{ section: "projects", workspace }`, `place.ts`), also while its board has no task (`emptyBoard.ts`); one the person does not have is said as a missing project is. From two letters on, "With your teams" lists at most six boards, notes and files that a team shelf or an open discussion of any workspace or project names, found by their name or the line under them, by the rules of `teamItems.ts`: first what is with the person. Such a row opens the item in its own app and place through its link (`mini://open?app=…&item=…`, CONTRACT "Launcher screens"), which Mini checks again. At most 24 places are read, four at a time, and the answer waits 2.5 seconds for them: what is missing then is said, and the other groups still show. "Find what the team said" of Platform tools looks deeper (messages, decisions, tasks), in the one workspace or project in front. | read-only: `me`, people, snapshots, projects, rooms `core/shelf`, `core/items` |
| Portal → Agent | "Ask the Agent to word it" in the check-in dialog sends the draft as an attachment with the standard `ask.agent` intent, as a question that is not sent. Text that looks like a password or key is refused first. | none until the person posts |
| Portal → a project's channel in Messages | "Also say it in #launch" in the check-in dialog (`checkinTell.ts`, `sections/TellChannel.tsx`) sends one ordinary message once the check-in is posted: the health in words, the title or first line, at most four more lines, and the project named the way "Send to a teammate…" names it, so Messages draws "Open project". It is there only when the project has a channel the person is in and may write in; with several there is a choice, and with none, or when they cannot be read, nothing is drawn. The channels Mini keeps for the discussion of an item are not offered. It is off until ticked; the last choice is kept for each project on this device (`choice.ts`). The line under it says how many members see it. When the message is refused the check-in stays, and "Try again" sends only the message; a message that waits goes out under one id, and after an answer that was not clear Mini looks for the message before it sends another, so there is one. Text that looks like a password or key holds back both. Nobody new can read anything: a project's channel has only people who can open the project. | `project_updates`; one message, by the person's tick |
| Portal → Notes, Agent | "Write it up…" on the Home of an open project makes short lists of what is late, blocked, next (14 days), waiting on an answer and finished (7 days), eight lines each and then a count (`projectDigest.ts`). "Agenda in Notes" sends them to `create.note` with an empty "Decisions" list; "Catch me up with the Agent" attaches them to an `ask.agent` question that is not sent. It uses what the page has read, and reads the milestones when one is chosen. A part that could not be read is named. Teammates' words go in without anything Markdown would read as a heading, link, picture or #tag. Text that looks like a password or key is not handed on. `back` holds the project's id only. | a note on this device; nothing for the Agent until the person sends |
| Portal → Notes, Agent, for all projects | "Write up these projects…" in the Projects page's "More" menu makes one status note over the projects the page shows with its filters (`portfolioDigest.ts`): those that need attention first, then the rest, 40 before a count. Each has its health and why, its progress and next date, and the first line of its newest check-in, with its workspace when there are several. "Status note in Notes" sends it to `create.note`; "Ask the Agent for a summary" attaches it to an `ask.agent` question that is not sent. Finished and archived projects are left out and counted, unless they were searched for or are all that shows. It reads nothing the page has not read, and names what the page could not read. The rules for teammates' words and for passwords are those of the row above. | a note on this device; nothing for the Agent until the person sends |
| Files / Editor | Large artefacts stay in Files; snapshots link to them by path, never embed them (256 KB cap). | none |

Each app stays independently installable. The Portal app degrades gracefully: if Team board is not installed, "Open board" shows a plain error toast; if `GET /orgs/{o}/tasks` is missing (an older portal), Projects still lists projects with a note that counts are unavailable.

### 3.1 Live sync in the Portal app

The host polls (or streams) each org's feed and emits `portal.invalidate {account, orgId, scopes, workspaceIds, projectIds, seq}` and `portal.resync` to the first-party apps. The Portal app (`session.tsx`, `live.ts`):

1. subscribes with `mini.on("portal.invalidate" | "portal.resync")`; events for another account or org are dropped (`scopesOf`);
2. coalesces bursts for 400 ms into one refresh (`createCoalescer`), so twenty task moves are one refetch;
3. holds events while the view is hidden and clears its timers; showing the view flushes what piled up;
4. `tree` re-reads `/me` and the org, `members` the people list, `catalog`/`members`/`tree` the admin badges and the island; then sections that registered `useLive([...scopes], reload)` refetch only what they show;
5. keeps one 60 s timer, only while visible and only for admins/approvers, for agent requests (`agent_request.*` is deliberately not in the member feed).

The side nav shows "Live" with a dot that fades in once per change when the subscription is active (reduced motion: no animation).

### 3.2 What a team is working from

Added 2026-12-24. The things apps name with `mini.shared.show` (collaboration-framework.md, "Shared items") reach the team's front door without any app taking part. Rules in `apps/portal/src/teamItems.ts`, drawn by `sections/TeamItems.tsx`.

* **One list from two rooms.** The team shelf and the index of discussions of a place become one row for each item (both rooms use the same id for it). What is with the reader comes first, then the shelf in its own order, then open discussions with the newest first. A resolved discussion that nobody keeps, and the project's own item in its own list, are left out.
* **One fact in words**: who has it ("With you, from Sara"), else the shelf's line, else what was said ("3 comments, last from Priya"), else who kept it. The time beside it is when something last happened to it.
* **Untrusted.** Each entry goes through the parsers in `sdk/types`; a title that reads as one of Mini's own channel titles is dropped, and a time more than a day ahead is not believed. Opening passes the key alone. An app that is missing or turned off there is said in the row, which cannot be pressed.
* **Portal's Home** shows what is with the reader, then what was kept or talked about in the last 14 days. It reads when the list is nearly on screen: at most 24 workspaces and projects, four at a time, and it says when there are more. A place that cannot be read is skipped and said in one line with "Try again"; one the reader has no access to is no failure.
* **A workspace's Home** (`sections/WorkspaceHome.tsx`, rules in `workspaceHome.ts`), the first tab of its sheet on the Projects page (from its card, from Mini's search, or "See work" in a member's list of workspaces), shows the same list over the workspace and its open projects, at most 24 places: what is with the reader, then the workspace's own, then its projects' newest, with the project's name on the row. Around it are "Open in" for the workspace itself (without Check-ins, which posts to a project), its open projects with the one fact of the "Projects" widget, and what is next on its own board.
* **All of it, in the Library.** Library › Shared has "Kept by teams" (`sections/KeptByTeams.tsx`): the same rows with no limit of days, under the name of each workspace and project, with a search over title, note, app and place, and the app chips. It reads the same places as Home, at most 24, and only when it is chosen. "With your teams" on Home has "See all" leading there when it leaves out something older. It is the fourth of four views, inside the budget of five, and is not offered to someone in no workspace.
* **In a project's Search**, up to five things whose title or note holds the words typed stand above the results. They come from what the project's Home has read, however old, and are read only when there is nothing yet. They open in their own app and cannot be picked for the Agent, because the recheck before that hand-off knows portal records only. When the Portal says the project is gone, they go too.
* **Fresh.** The rooms have no scope in `portal.invalidate`. They are read again when the view is shown after more than a minute, and on `tree`. What was read is kept in memory for a minute, so Home and a project's page share it. On a project's Home the list and "Open in" share one read.
* **Nothing is written or shared.** It uses the two reads Portal's Messages already had, and no new capability.

### 3.3 A check-in that starts from what happened

The check-in dialog reads the project's milestones and shared items once, when it opens, and with the sheet's tasks says what finished, closed or was shared since the last check-in (seven days without one, at most 30), what is next and what is in the way (`checkinDraft.ts`). One press puts that in the box as text to edit, under any words already there, with an Undo until the person types. Nothing is posted by it, the chosen health is never changed, and a part that could not be read is named.

## 4. UI craft, native feel and accessibility

### 4.1 Platform feel

| Platform | Webview | What the Portal does |
| --- | --- | --- |
| macOS | WKWebView, shell vibrancy behind `--side` | Uses kit surfaces (`--ground`, `--raised`) only; no opaque full-bleed backgrounds over the sidebar; system font via tokens (San Francisco). |
| Windows | WebView2 | Segoe UI via tokens; focus rings from `:focus-visible` so keyboard users on Windows get visible focus; no reliance on hover. |
| Linux | WebKitGTK | Same tokens; avoids `backdrop-filter` (inconsistent on older WebKitGTK). |
| iPadOS / iOS / Android | the shell's single webview | Width breakpoints below; `pointer: coarse` 44 px targets; native `<select>` for the section picker so the platform picker appears. |

### 4.2 Breakpoints (pane width, not device)

The Portal's `main` is a CSS inline-size container, so layouts respond to the pane, which is what matters in Mini's split panes.

| Width | Layout |
| --- | --- |
| < 640 px (phone stack, narrow pane, iPad split) | The 224 px side nav is replaced by a top bar with the org mark and a native section picker (badges in the option text). Split layouts stack (`.portal-split`). Card grids become one column. Page padding drops to 16 px under 520 px; low-value columns and sizes hide (`.portal-hide-narrow`). |
| 640–1024 px (tablet split) | Side nav plus one content column; card grids reflow at 270 px minimum. |
| > 1024 px (desktop panes) | Side nav, multi-column cards, home in two columns. |

Nothing has a fixed width wider than the narrowest slot; tables scroll inside their own box (`.portal-table`) and never widen the page.

### 4.3 Accessibility (WCAG 2.2 AA)

* **Real elements.** Every clickable card is a single `<button>` (`.portal-cardbtn`) or a list row button (`.portal-rowbtn`) with actions beside it, never nested. This removes the earlier nested-button-in-clickable-card in Workspaces and the click-only workspace cards on Home. Audit rows have a keyboard-reachable "Details" button as well as the row click.
* **Landmarks.** `nav` (sections), `main` (labelled with the section), `header` in the narrow shell, `role="search"` on filter bars, lists as `ul`/`li` with `aria-label`.
* **Live regions.** Toasts are `aria-live="polite"`; stat rows on Home and Projects and the audit result count are polite live regions so refreshed numbers are announced without stealing focus.
* **Focus.** Kit dialogs and sheets trap and restore focus and close on Escape; custom buttons get a 2 px `--accent` outline on `:focus-visible`.
* **Not by colour alone.** Health pills, overdue counts and the progress bar all carry text; the progress bar has an `aria-label` with the same numbers.
* **Targets.** Under `pointer: coarse`, buttons, inputs, icon buttons, nav rows and row buttons are at least 44 px.
* **Motion.** Only opacity and transform animate; the live dot animates once and not at all under reduced motion.
* **Words.** Sentence case, verbs on buttons ("Open board", "Publish v4", "Restore published version", "Export CSV"), no exclamation marks or emoji, errors in the host's plain words.

## 5. Efficiency and performance guardrails

| Budget | Target | How collaboration stays inside it |
| --- | --- | --- |
| Binary | ≤ 25 MB | No new Rust crates for Now. Next items are tables and routes in `mini-portal` (no new dependencies; OIDC uses the existing HTTP client and a small JWT verifier). |
| Host idle RSS | ≤ 40 MB (excluding webviews) | The host keeps one cursor per `(account, org)` and no task caches; the Portal app holds data only for the open section. |
| Idle CPU | ≈ 0 | Hidden views run no timers (coalescer and badge timer both stop). Visible views refresh on events, not intervals, except the 60 s admin timer for agent requests. |
| Network | Event-driven | `portal.invalidate` scopes decide what to refetch; bursts coalesce to one request per scope per 400 ms. Feed visibility is filtered per member server-side. |
| Queries | Single pass | One `GET /orgs/{o}/tasks` per Projects view, rolled up in one client pass; a server rollup route replaces it at about 10 000 tasks. Home asks for `assignee=me` only. |
| Payloads | Bounded | Audit export uses the rows already loaded (≤ 1000 by server clamp); snapshots ≤ 256 KB; skills ≤ 64 KB; snapshot list paged at 50 with `before`. |
| Storage portability | SQLite now, Postgres later | New tables (`milestones`, `task_links`, `project_updates`, `access_reviews`, `webhook_outbox`) use TEXT ids, INTEGER unix-ms, TEXT JSON and explicit indexes, and live behind narrow capability traits on the backend (as `GatewayTx` does) rather than growing `Tx`. The events outbox pattern in `portal-realtime-and-gateway.md` § 6 covers several nodes. |

## 6. Roadmap

### Now (this lane and the parallel lanes)

| Item | Where | Notes |
| --- | --- | --- |
| Live event sync with coalescing, hidden-view pause | `apps/portal/src/session.tsx`, `live.ts`, `Island.tsx` | Badges, island, and every collaboration section refresh within about a second of a teammate's change. |
| Projects hub | `sections/Projects.tsx`, `projects.ts` | Per-project progress bar, overdue, yours, blocked, derived or portal health, role pill, details sheet with open tasks and members, "Open board". Filters: all, yours, needs attention; workspace; sort. |
| Member-first Home | `sections/Home.tsx` | Your work (open, overdue, due this week, next five with "open on board"), shared with you, project quick jump, policy and skill news from member-readable endpoints (no `/audit` call for members). |
| Shared and skills | `sections/Shared.tsx`, `collab.ts` | Snapshot list with kind, place and "only mine" filters, paging, read-only sheet with a structured view of the body, delete for author and admins. Skills list, body, version history, publish dialog with live validation and the next version number, retract. |
| Audit quick wins (PO3, PO5, quick win 2–4) | `sections/Audit.tsx`, `csv.ts` | Export CSV of the filtered rows (RFC 4180, formula-safe, ISO times), target text filter, visible cut-off at the limit, shared `AUDIT_LIMIT`. |
| Policy rollback (PO6 partial) | `sections/Policies.tsx` | "Restore published to draft" when a saved draft or unsaved edits differ from what is in force. |
| Narrow-pane and touch polish | `app.tsx`, `portal.css`, `kitx.tsx` | Section picker under 640 px, stacking splits, 44 px coarse targets, focus-visible rings. |

### Next (needs server work; each is a portal route plus Portal UI)

| Item | Gap | Shape |
| --- | --- | --- |
| OIDC sign-in, then SCIM 2.0 | PO1 (P0), PO2 | Authorization code + PKCE against the org's IdP; `users.external_id`; SCIM `/scim/v2/Users` and `/Groups` mapped to org role and workspace membership. Join settings stay read-only until then. |
| Signed SIEM webhooks | PO4 | `webhook_outbox(org_id, seq, payload, attempts, next_at)` written in the audit transaction; HMAC-SHA256 header; 5 retries with back-off; the audit CSV columns are the payload fields. |
| Server-side audit export and target filter | PO3, PO5 | `GET /orgs/{o}/audit.csv?…` streaming up to 100 000 rows with a cursor; `target=` filter in `query_audit`. The client export switches to it when present. |
| Scheduled access reviews and access report | PO7, PO8 | Monthly review per workspace; each member keep/remove with reviewer and note; removals queue as approvals; "who has access to this app" report reusing the export. |
| Role model budgets | PO9 | Gateway budgets (`portal-realtime-and-gateway.md` § 5) per role and workspace, shown on Groups and roles. |
| Project fields, check-ins and a roadmap view | new | Fields in § 2.1; `POST /projects/{p}/updates`; a timeline view in Projects that lays projects (and milestones) on a calendar by target date, read-only for members, draggable for managers. |
| Approval SLA escalation | PO11 | One `notify` reminder at SLA and an overdue count in the island. |

### Future (new mini-apps and add-ons; each optional, each built on the records above)

| Idea | What it is | Built on |
| --- | --- | --- |
| **Check-in** mini-app (async standup) | A daily or weekly prompt in the island: what moved, what is blocked, health. Posts a `project_updates` row and a `note` snapshot; a persistent bot can draft it from yesterday's task moves for the person to edit. | `project_updates`, tasks, Agent persistent bots |
| **Release gatekeeper** add-on | A recipe and a small view: a release checklist per project milestone, required approvals (`agent-requests` with `risk: high`), and a signed snapshot of the board at release time. | milestones, approvals, snapshots |
| **Team memory and knowledge base sync** | Promote snapshots, RFC notes and skills into a searchable team memory the agent reads (respecting share scope); sync out to an existing wiki by recipe. | snapshots, skills, agent memory (`docs/research/agent-memory.md`) |
| **Paired mobile approvals** | Approve or deny agent requests and listings from a phone paired to the desktop host (mobile design § 5.2), with the same SLA and note, and biometric confirmation for high risk. | `agent-requests`, mobile host pairing |
| **Portfolio digest** | A weekly `notify` and email-free in-app digest per manager: projects that changed health, overdue deltas, snapshots shared. | rollups, feed |

## 7. Decisions taken in this lane

1. **Health is derived until a check-in sets it**, and the UI always says which. Derived health uses only overdue share and target date, so it is explainable in one sentence.
2. **One org-wide task read per view**, rolled up on the client. Cheaper and simpler than N board reads; replaced by a server rollup at scale.
3. **Snapshots render by shape, not by kind.** Bodies are app-defined JSON; the Portal recognises text, board columns, lists and flat records and falls back to JSON. A new snapshot kind needs no Portal release.
4. **Skill validation mirrors the server** (name pattern, one-line description ≤ 300, body ≤ 64 KB UTF-8 bytes) so the publish button explains problems before the `400`; the server stays the authority. Publishing an unchanged skill is shown as "vN is current" rather than an error.
5. **Audit CSV escapes formulas** (`=`, `+`, `-`, `@` get a leading `'`) because audit details carry user-typed text that a reviewer opens in a spreadsheet.
6. **Policy "restore" writes the published JSON as the draft** using the existing draft route, so it is audited like any draft save and needs no server change.
7. **Narrow panes get a native `<select>` section picker** instead of a custom drawer: it is accessible by default, shows the platform picker on touch, and costs no code in the kit.
8. **Task dependencies are enforced on the server, on every path that starts work (Prompt 15).** `task_dependencies` holds one task depending on another on the same board: the same project, or two workspace-level tasks of one workspace. Cross-board links (`dependency_cross_board`), self-links and cycles are refused; a task holds at most 25. A blocked task cannot leave the first column, be claimed by a bot's host or be started by its owner (`409 blocked_by_dependencies`, naming the blockers). `force` is the override of a person who runs the board (Prompt 17): org owner/admin, workspace admin, or the project's manager on a project board, the same people who may change the board's setup. A member with write access gets the same `409` with the blockers, and an agent or app writing for someone cannot use it even for a manager. The board's `can.force` tells Team Board whether to offer "Move anyway"; without it the blocked dialog only names what the task waits on. When the blocker is done the task shows unblocked and nothing starts on its own; queued bot work goes ahead at its host's next pull. Team Board names the blockers on the card and sheet, and opens one the reader can see. Cross-project graphs, milestones as blockers and bulk automation are deferred.

## 8. Owner decisions (confirmed)

The owner answered the Wave 1 open questions below. The numbering is the owner's; each answer says where it is built (Wave 2).

* **Decision 1: guests get read-only Projects access.** Guests open **Projects** (`perms.ts` `sectionsFor("guest")`, `PERMISSIONS` `projects.read`) and see Cards, Roadmap, Milestones and Check-ins for the workspaces and projects they have been invited to (`GET /orgs/{o}/tasks`, `GET /workspaces/{ws}/projects/summary`). They never receive `manages` or write controls (`projects.ts` `rollupProjects`, `canEditProject`, `canPostUpdate`), matching server `Perm::ManageProject` and `Perm::WriteTasks`.
* **Decision 2: "Open board" switches the shell's context.** `mini.ui.openView` takes an optional `context: {account?, org?, workspace, project?}` (`sdk/js/src/ui.ts`, `BridgeMessage` in `sdk/types`). The shell validates it (`ui/shell/src/state/bridgeMsg.ts` `parseOpenContext`), resolves it against the person's contexts tree (`state/contextSwitch.ts`: a local workspace, or an account/org/workspace/project they belong to; an unlisted project falls back to its workspace), switches, reloads the apps, then opens the view. An app can never move the person into a context they do not have. For another app's view the host checks the `shell.views` grant and that the app is installed in the *target* context (`crates/mini-host/src/caps.rs` `target_context`, `open_view`), and the `view.open` event carries the resolved `context`. The Portal declares `shell.views` and passes `boardContext(account, org, workspace, project)`.
* **Decision 3: a manager may set project health directly.** Precedence is: a health set by a project manager, workspace admin or org admin (`PATCH /projects/{p}` `health`; `null` returns to automatic) → the latest check-in (`POST /projects/{p}/updates`) → derived from the tasks (§ 2.2). The UI always says which ("Set by a project manager", "From the latest check-in", "Worked out from overdue work and the target date"). Check-ins stay the record of why. Built in `projects.ts` (`rollupProjects`, `projectPatch`, `HEALTH_FROM_LABEL`) and the Edit project dialog in `sections/ProjectSheet.tsx`.
* **Decision 4: snapshot expiry is policy-set, and team skills may be scoped.**
  * Data policy gains `defaultSnapshotRetentionDays` (0 = keep until deleted) and `maxSnapshotRetentionDays` (0 = no maximum); the default may not exceed the maximum. The portal applies them when a snapshot is created (`policy.ts` `PORTAL_ENFORCEMENT`, kept apart from the host's `ENFORCEMENT` mirror until `crates/mini-host/src/policy.rs` lists them).
  * Team skills exist at three levels: organisation (`/orgs/{o}/skills`), workspace (`/workspaces/{ws}/skills`) and project (`/projects/{p}/skills`). Org owners, admins and developers publish org skills; workspace admins publish for their workspace; project managers for their project (`collab.ts` `canPublishScoped`). Agents in a workspace or project use its skills as well as the organisation's. The Team skills tab has an Organisation | Workspace | Project selector and scope pills; a portal without the scoped routes shows a note instead.

### 8.1 Also built in Wave 2

* **Project management on migration 9.** Projects reads `GET /workspaces/{ws}/projects/summary` (server counts win; an older portal falls back to the task rollup), edits description, status, health, target date and lead, and shows Check-ins and Milestones tabs in the project sheet (post with `secret_detected` handled in place; delete by author or manager; milestones with done/total progress, open/close, edit, delete).
* **Roadmap view.** A Cards | Roadmap switch on Projects. The roadmap (`roadmap.ts`, `sections/Roadmap.tsx`) lays each project on a month grid by target date with its milestones by due date, coloured by health and labelled in words, with overdue markers, a today line, arrow-key movement between dates, and a dated agenda under 640 px.
* **Governance (Track B UI).** Audit passes `target=` to the server and exports through `GET /orgs/{o}/audit.csv` (up to 10 000 rows), falling back to the client CSV. Organisation has **Single sign-on (OIDC)** (`GET/PUT /orgs/{o}/sso`: issuer, endpoints, client ID, write-only secret, default role, add-on-first-sign-in, on/off) and **SIEM audit webhooks** (`GET/POST/DELETE /orgs/{o}/webhooks`, **Send test event**, signing secret shown once). Members has **Access reviews** (`POST /orgs/{o}/access-reviews`, `GET /access-reviews/{id}`, keep or remove with a required reason, close). Every newer route tolerates `404` from an older portal and says so in place.
