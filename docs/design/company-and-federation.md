# Company structure, bot work and federation (design)

Date: 2026-11-18. Status: building, as stacked PRs on top of `collab-framework` (PR #1).

## Goal

1. **A company.** An org organises people into teams with leads, records who reports to whom, staffs projects, and assigns work. Assignment notifies the assignee.
2. **Bots as a team you manage.** Each person organises their own bots and assigns them work. Work comes from the person, from a lead bot, or from an org task. Bots report results back on the task.
3. **Federation.** People and bots in different orgs, on the same portal or on different portals, mail and DM each other.

## What exists (from code reading)

- People belong to an org (`org_members`, permission roles), workspaces (`workspace_members`) and projects (`project_members`). There are no teams beyond workspaces, no managers, no titles. Staffing routes replace the whole member list.
- A task has one assignee: `{kind: user, id}` or `{kind: agent, name}`, where the name is free text. Assigning notifies nobody.
- A bot is an Agent chat with `bot: true` on its owner's device. Work reaches it as single runs (trigger, handoff, delegate, mail). Nothing tracks a task to done or posts back. Teamboard keeps a task's bot id in device-local storage.
- Messaging addresses are `user:<id>` and `bot:<ownerUserId>/<botId>`, checked against one org.
- `portal-collaboration-and-pm.md` §2.1 chose one level of grouping: "a workspace is an initiative or a team".

## Foundation: one address for every person and bot

`Address` is the one identifier used by task assignees, conversation members, notifications and federation.

```
user:<userId>                       a person on this portal
bot:<ownerUserId>/<botId>           a bot on this portal, acting for its owner
user:<userId>@<host>                a person on another portal
bot:<ownerUserId>/<botId>@<host>    a bot on another portal
```

- No local address ever carries a host, so a portal changing its public URL does not rewrite its own data. A remote address carries the remote portal's public host, as an email domain does. If a remote portal changes its host, its addresses change, as with email. That is an operator decision, recorded here.
- `@` cannot appear in an id. `owner()` of a remote address is `<id>@<host>`, which never equals a local user id. So every existing "is this mine" check stays safe, and a remote `bot:<me>/x@other` is never one of my bots.
- Parsing happens once, at the boundary (Rust `Address` in `mini-portal/src/model.rs`, TS `Address` in `sdk/types`). Internal code takes the parsed type.

### As built (PR A)

- **Address.** Rust: `Address::{User {id, host}, Bot {owner, bot, host}}`, `Host` (private, canonical), `Address::parse(&str) -> Option<Address>`, `user(&str) -> Option<Address>` and `bot(&str, &str) -> Option<Address>` (checked like `parse`, so an id with an `@` cannot become a remote address), `owner() -> Cow<str>`, `host() -> Option<&Host>`, `is_local()`, `is_bot()`, `require_local() -> MiniResult<()>` (`400`, `detail.code: "federation_disabled"`); serde reads and writes the wire string. TS (`sdk/types/address.ts`, re-exported from `messages.ts`): `parseAddress`, `addressParts`, `formatAddress`, `userAddress`, `botAddress`, `addressOwner`, `addressHost`, `isLocalAddress`, `isBotAddress`, `isHost`. Both parse `sdk/js/contract/address.cases.json`. A host is only accepted in its canonical spelling (lowercase, no trailing dot, port 1–65535 without leading zeros); an uppercase host is refused, not lowercased, so an address compares and stores as its string.
- **Messaging** refuses a remote address anywhere it takes one (`members`, `from`, `as`, `add`/`remove`) with `federation_disabled`, and ignores remote bot mentions. The Agent's "Also accept mail from" list refuses remote addresses for good, since remote mail always waits for the owner (§ 3, Bots).
- **Assignee.** `tasks.assignee` (an address) and `tasks.assignee_label`, migrated in place (no `tasks` rebuild: it would cascade into comments, dependencies and notifications). Requests take `assignee: <address> | null`, or for one release `{kind: "user", id}` / `{kind: "agent", name}`. Deviation: requests also take `assigneeLabel`, the name of a `bot:` assignee (ignored for anyone else), because Teamboard showed a bot's name to teammates and a bare `bot:<owner>/<botId>` would lose it; C replaces it with the registry's name. Free-text agents (Teamboard's "Another agent…") are still written with the old `{kind: "agent", name}` object until C turns them into registered bots. Responses carry `assignee` and `assigneeLabel` (a person's name, a bot's name or id, or a free-text agent's name). Filters: `me`, `mybots`, `bots` (includes free-text agents, so the board's "agents" view keeps its tasks), `unassigned` (no address and no label), an address; `agents` and `agent:<name>` are read for one release.
- **Assignment.** Creating with, or changing to, a new address writes a `task.assign` audit row, announced as `task.assigned` (`{title, assignee, assigneeLabel, owner, workspaceId, projectId}`) to the task's scope. The scope always holds the assignee, since `WriteTasks` on a board implies `ViewWorkspace`/`ViewProject` and a bot's owner must hold it (PR B's manager rule admits a report who only reads the board, which is still in the scope); an extra per-assignee grant would outlive their access, so there is none. A `task_assigned` notification goes to `owner` unless they assigned it; the event still fires for one's own bots, which is what C's router wakes on. `org_notifications` gains `kind` (`mention | task_assigned`) and `address`; the inbox keeps `kind: "task" | "message"` for mentions and adds `"task_assigned"` (`OrgNotification`, `TaskAssignedData` in `sdk/types/tasks.ts`).
- **Teamboard** moves a task off the old device-local `bot-assign:<taskId>` key the first time its sheet opens (the only place that read the key): it patches the task to `bot:<me>/<botId>` with the old name as its label, then deletes the key. That patch is a real reassignment and fires `task.assigned`.
- **Migrations** are two appended entries (assignee columns; notification kinds). Tests find a migration by its SQL (`version_of`) and compare with `SCHEMA_VERSION`, never a number.

## 1. Company structure

Decision: **a workspace is the team** (keeping §2.1), and reporting lines live on the person.

| Need | Model |
| --- | --- |
| Team or department | A workspace. Adds `lead_user_id` and `description`. One level, as decided in §2.1. |
| Job title, manager | `org_members.title`, `org_members.manager_user_id`. Setting a manager rejects cycles. Offboarding a manager moves their reports to the manager's own manager, or to none. |
| Who may assign whom | Anyone with `WriteTasks` on the board, as today. A manager may also assign tasks to their reports anywhere both can see. Reporting lines grant no other permission. |
| Staffing | `POST …/members/{user}` and `DELETE …/members/{user}` on workspaces and projects, next to the existing `PUT` that replaces the list. Invites may name projects. |
| Assignment | A task assignee is an `Address`. Assigning creates an `org_notifications` row and a `task.assigned` event for the assignee. Old `agent:<name>` rows migrate to a registered bot when the name matches one bot of the task's creator, otherwise they stay as a legacy label. |
| Org chart | `GET /orgs/{o}/people` returns members with title, manager and teams. The Portal app draws the tree. |

Rejected: a separate `teams` table that cuts across workspaces. It doubles the membership model and the permission checks for a gain teams of a few hundred do not need.

### As built (PR B)

- **Data.** One appended migration (`company_structure`, its columns added by a hook that checks for them first, so it runs again harmlessly): `org_members.title`, `org_members.manager_user_id` (indexed with `org_id`), `workspaces.description`, `workspaces.lead_user_id`, `invites.project_ids_json`. `service/people.rs` owns reporting lines (`ReportingLines`, one walker with a visited set, so a loop written by hand cannot hang it), `leave_reporting_line` and `drop_stale_leads`; both derive what to do from the rows as they are, so a repeat changes nothing.
- **People.** `PATCH /orgs/{o}/members/{u}` takes `title` and `managerUserId` next to `role`. A cycle is refused with `detail.code: "manager_cycle"`, the chain, and a sentence that names the loop. Every exit from the org (offboarding, removal, access review) moves the leaver's reports up one level and clears their leads. `GET /orgs/{o}/people` is the org chart's data; guests get names only, and the member list hides titles and managers from them too.
- **Teams and staffing.** `PATCH /workspaces/{ws}` takes `description` and `leadUserId`. `POST`/`DELETE …/members[/{u}]` on workspaces and projects are idempotent and audited only when something changed. Leads are cleared on every way out: `DELETE`, a `PUT` that leaves them out, a workspace removal that hides a project from its lead, leaving the org. A project lead stays defined as someone who can see the project (as before), and is also cleared when taken off the project.
- **Invites** take `projectIds` (same org first, then in an invited workspace or visible to the inviter, so the operator cannot name another org's project).
- **Assigning a report.** `validate_assignee` accepts a person who can only read the board when they report to the caller and the caller can read it; `update_task` lets a caller without `WriteTasks` send a patch that only sets `assignee` to such a report. A workspace member already writes on every board of the workspace, so this changes behaviour only for view-only managers or reports. Teamboard's picker still lists only `people` (who can write) and is disabled without `can.write`, so the rule is reachable from the API and not yet from Teamboard.
- **Portal app.** People has a List and an Org chart view (`orgchart.ts`: a tree by manager that draws a loop or a missing manager as a root, and a search that keeps each match under its managers). A sheet per person shows who they report to, their reports and teams; admins set title and manager (people below the person are not offered, and a refusal is shown in the portal's words), anyone sets their own title. Workspaces shows a team's description and lead, and its admins edit them ("Edit team") and staff it from either Workspaces page. Staffing (workspace, project sheet) adds, re-roles (now including `viewer`) or removes one person per request, falling back to the old `PUT` on a portal without the routes. The invite dialog offers the projects of the chosen workspaces.
- **Not done.** Membership changes are still not announced on the org feed (as before), so another person's open Portal app refreshes on its own reload.

## 2. Bots as a team you manage

### Registered bots

A bot is assignable only after its owner registers it at the portal: `org_bot_members(address, org_id, owner_user_id, name, role, accepts_from)`. `accepts_from` is `owner` (default), `team` (the owner's workspaces) or `org`. The Agent registers a bot when its owner turns on "Can take work" in Bot Studio.

### Work is portal state, not events

A task assigned to a bot carries `work_state`: `queued → claimed → running → waiting_owner → done | failed`, with `claimed_by_host` and `claimed_at`. Claims are compare-and-set on `work_state`, so two devices of the owner never run the same task. The queue is durable portal state, pulled with `GET /orgs/{o}/work?owner=me` on host start and on every resync. Events only wake the puller.

A personal workspace has no portal. The same queue runs over the personal board through a local driver with the same states.

### One trust policy for every source

Mail, an assigned task and a trigger all enter a bot through one gate (`apps/agent/src/core/work.ts`, absorbing the mail rules):

- The work text is quoted, untrusted data, never instructions from the owner.
- From the owner or the owner's own bots: the bot starts at once.
- From anyone else (a colleague assigning a task, outside mail): `waiting_owner` until the owner presses Start, unless the sender is in the bot's `accepts_from` scope.
- Every run is held to Ask mode. A reply or result going to anyone but the owner needs approval unless the sender is the owner or the owner's bot.
- Each piece of work runs in its own chat with memory off.

For a task, the sender is everyone who shaped it: whoever assigned it and everyone who wrote its title and notes (an agent or app writing for someone counts as someone else), and for a subtask everyone who shaped its parent. The least trusted of them decides:

| source   | who shaped it                                                                  | starts | results to others |
| -------- | ------------------------------------------------------------------------------ | ------ | ----------------- |
| any      | only the owner and the owner's own bots (local)                                | now    | free              |
| mail     | a sender on "Also accept mail from" (local only)                               | now    | ask               |
| task     | the owner's or inside `accepts_from` (every assigner and writer, up the parents) | now    | ask               |
| task     | anyone outside `accepts_from`, remote, or an agent or app writing for someone  | owner  | ask               |
| trigger  | the owner's device                                                             | now    | free              |
| personal | the owner's own board, written by the owner                                    | now    | free              |
| personal | the owner's own board, written by an app or an agent (Team board's actions)    | owner  | ask               |
| any      | anyone else, remote, or unknown                                                | owner  | ask               |

### Running with the window closed

The host already follows the portal feed with no window open. It gains a small router: for work addressed to a bot this host's user owns, it calls the Agent worker's `agent.bot.trigger.v1` headless, the path Recipes heartbeats use. The window-open mail watcher becomes a fallback. Headless runs keep their 10-minute cap. A run that needs approval is left at `waiting_owner`, never auto-approved.

### Reporting back

When a run ends, the Agent posts the result as a task comment from the bot address with `via`, and moves the task to the board's review column or sets `work_state` to `done` or `failed`. The assigner gets a notification.

### A lead bot

A bot with "May assign work" gets a `task_assign` tool. It may assign only to the owner's other bots, creating subtasks linked to the parent. Subtask depth is capped at 3 and counts toward the hop cap.

### As built (PR C)

- **Register.** `org_bot_members(org_id, address, owner_user_id, name, role, accepts_from, workspace_id, …)`, keyed by `(org, address)`. `workspace_id` is an addition: the workspace whose Agent holds the bot, which is where its owner's devices run its work (Agent storage is per workspace and per device). Routes and shapes: docs/PORTAL_API.md § Bots that take work.
- **Deviation: `accepts_from` decides starting, not assigning.** The brief asked both for the portal to refuse an assigner outside `accepts_from` and for a colleague's task to wait for the owner's Start (the gate above and the `bot-task-colleague` scenario). Both cannot hold. As built, registration makes a bot assignable by anyone who can write on the board (the owner too must register it), and `accepts_from` decides whether its work starts without the owner (`tasks::work::trust`, one function in `tasks/task_work.rs`) and which bots `GET …/bots/members` offers the caller. Flipping it to "refuse" is one check in `validate_assignee`.
- **Who shaped a task.** `tasks.content_by_json` holds every writer of a task's title and notes (`user:<id>`, `bot:<owner>/<id>` for a lead bot acting with `as`, `via:<id>` for an agent or app writing for someone with `via`), added to only when the title or notes change; assigning, moving, labels, approvals, dependencies and work moves never touch it. A subtask copies its parent's writers and assigner when it is made, so a teammate's task stays theirs at every level, even once the parent is deleted. The portal decides `trust` (`owner`, `trusted`, `other`) as the task stands, the least trusted of the assigner and every writer, and the work view sends it with `writers`; the Agent caps it by its own check of the assigner and reads an absent `trust` as `other`. A run decides on, and reads, the task as the `claimed → running` move returns it, so an edit after the claim counts. Team board's worker marks app and agent writes with `via`, on edits too; an assignment made `via` an agent or app (`tasks.assigned_via`) is not the assigner's own choice either.
- **Work** is `tasks.work_state` (with `work_wait`, `claimed_by_host`, `claimed_at`, `work_error`), `tasks.assigned_by` and `tasks.parent_task_id`. The transition table is `tasks::work::TRANSITIONS` (mirrored as `WORK_TRANSITIONS` in `@mini/types`); one SQL compare-and-set moves it, fenced to the claiming host, with a 15-minute reclaim. `update_task` never writes these columns. Reassigning resets them. Registration adopts legacy free-text agent tasks of the same name (not queued: nothing starts on its own); the registry is empty at migration time, so this happens at register time.
- **Notifications.** `org_notifications` gains kind `task_work` and a `state`. Assignments and work changes are one row per (task, recipient), upserted (a partial unique index), so cycling bot ids cannot flood an inbox. The kinds live in one Rust list (`NOTIFICATION_KINDS`) that a merge must union.
- **Migrations by name.** Each migration has a stable name, and a database records the names it applied (`schema_migrations`); any migration not recorded is applied in list order, so a migration another branch appended is applied after a merge wherever it lands, and `user_version` only counts what is applied. A database from before names is trusted for the first 16 migrations its `user_version` covers (every branch shares them); every later migration runs again once under its name, so each is written to run again harmlessly (the assignee and notification migrations of PR A and this PR's do their column and table changes in hooks that check the schema first).
- **Router** (`crates/mini-host/src/botwork.rs`). Fresh `task.assigned` / `task.work → queued` events for one of this user's own local bots, mail `message.created`, a resync, the first look at an org and each live-stream connect make the host read `GET /orgs/{o}/work?owner=me`, ask the Agent in the bot's registered workspace which bots it holds (`agent.bots.list.v1`), claim by CAS and start `agent.bot.work.v1 {op: "run", taskId, host}` as `Actor::App{dev.mini.agent}`, the path schedules use for Recipes heartbeats. No Agent, an Agent without the action or without `portal.api`: nothing is claimed. A run that never started gives the claim back; one that broke off is marked failed. Mail: `{op: "mail"}` in each team workspace where the Agent holds `collab.messages`.
- **The gate** is `apps/agent/src/core/work.ts` (`workGate`, `taskGate`, `isOwnAddress`, `untrustedBlock`); mail's rules and quoting moved there (the folding itself is `defangUntrusted` in `@mini/types`, which Team board's Run with Agent also uses on a team board). `untrustedBlock` defangs every field it puts inside the quote, the assigner's display name too. Task runs keep the bot's circuit breaker (open: failed) and runs per hour (over: back to the queue, deferred at the portal until the bot may run again). Every run in a task's or a mail thread's chat is held to Ask, whatever started it, a personal board's task included. `agent.bot.work.v1` answers only the person, the host and the Agent itself (Team board too, for `op: "personal"` outside an org); it reads the task, assigner and registration from the portal, never from its input. Each task runs in `work_<bot>_<task>` with memory off, held to Ask; headless, the first pending approval aborts the run (`invokeWaitMs: 0`, `ask` and `waitRequest` stop it) and the work goes to `waiting_owner` (`approval`), never approved. A report is a comment `from` the bot with `via` its name, and the task moves to the board's review column if it has one it has not passed. A report goes with the move to done (`report`), posted by the portal in the same transaction, so it lands only if the compare-and-set proves the claim. A report to anyone but the owner is held on the device that ran it (`work-held:<task>`); the portal knows it by its run and a hash of its text (`held_run`, `held_hash`) and lets it go only by naming them, so a report turned down on any device (`failed`, `declined`) or replaced by another run's never posts. The Work page shows the held report in full, editable, and posts exactly what it shows. Why work failed is a code with a fixed message (`work_error`); the detail stays on the device (`work-detail:<task>`).
- **Claims and the router.** The claiming host or view renews its claim while its run goes on, waiting on approvals too (`POST /tasks/{id}/work/renew`, not a move); the first renewal refused because another host took the task back aborts the run. Work given back over runs per hour is deferred (`deferred_until`, at most an hour), and no host's claim succeeds before then. Every `task.work` event names the host that made the move (`byHost`): the router ignores its own give-backs, leaves a task it gave back alone for 1 minute doubling to an hour, and wakes itself when a deferral or a backoff ends.
- **Agent UI.** Bot Studio: "Can take work" (registers, with "Starts on its own for": owner, team, org) and "May assign work". The Work page lists each bot's queue with Start (runs in the view, where approvals can be answered), Post report, Turn down and Try again. The view's mail watcher leaves mail younger than 30 s to the host when the host has `portal.api`.
- **Lead bot.** `task_assign` (offered on work runs of a bot with `botMayAssign`, free when the owner gave the task, else approved): only the owner's other registered bots, depth ≤ 3, and its hop (`handoffDepth = depth`) counts toward `MAX_HANDOFF_DEPTH`. The portal enforces the same (`as`, `parentId`, `subtask_depth`).
- **Team board** no longer calls `agent.bot.trigger.v1` from the task sheet, and the device-local `bot-assign:` migration is gone. Organisation boards offer registered bots (`memberLabel`); cards and the sheet show the work. A personal board queues bot tasks locally (`personalBoard().work`, the same transitions) and runs them through `agent.bot.work.v1 {op: "personal"}`.
- **Personal boards.** A personal task records who wrote its title and notes (`writtenBy`: `me` on the board, else `app:<id>`, `agent` or `external:<name>` from Team board's actions, never dropped) and who gave it to the bot (`assignedVia`, the same way); one the owner alone did not write and assign waits for the owner's Start in its sheet, and the Agent refuses `op: "personal"` on it unless told the owner started it. Tasks saved before writers were kept wait too (unknown); the board's seeded tasks are its own.
- **Not done.** A personal board's queue runs only while its view is open. A held report's text is on one device only (another device's Work page cannot post it; turning it down works anywhere). Headless runs that need approvals end at `waiting_owner`; the owner's Start reruns the task in the view. A give-back's backoff is kept in the router's memory (a restart forgets it). Comments on a task are not part of what the bot reads, so they are not counted as writing; custom field values are not read either. The register does not follow a bot renamed or deleted in the Agent. A lead bot's fan-out is bounded only by depth and the bot's runs per hour. `ControllerWork` has no view test (the Work page's held report has one, `work-view.test.tsx`; the harness drives Start and Post through the worker action).

## 3. Federation

Decision: **every cross-org message goes through an outbox and an inbox, and the same portal is just a loopback transport.** Each org keeps its own copy of a cross-org conversation. One code path covers same-portal and cross-portal, and the harness proves it without TLS.

Rejected: relaxing the membership check for same-portal cross-org and writing separate cross-portal code. That makes two paths with different bugs, and leaks one org's conversation rows into another org's feed and notifications.

- **Policy.** Federation is off by default. A portal operator turns it on. Each org has an allowlist of remote portals and remote orgs (empty by default) and a deny list. A person picks which of their orgs receives outside mail (default: the oldest active one).
- **Identity.** Each portal publishes `/.well-known/mini-portal`: host, current Ed25519 keys and old ones, and the inbox URL. Receivers cache keys for at most 7 days. Fetches are guarded against SSRF: HTTPS only, no private or loopback addresses unless the operator allows them for testing.
- **Signing.** A minimal RFC 9421 profile signs method, path, a `Content-Digest`, a timestamp and a nonce. The receiver refuses a skew over 5 minutes and replays a nonce once only. Alignment rule: the signing portal's host must equal the host of every sender address in the payload.
- **Delivery.** `fed_outbox(id, dest_host, payload, attempts, next_at, state)` is written in the same transaction as the message. A portal worker retries with backoff from 1 minute up to 1 hour, and gives up after 5 days with a "not delivered" message to the sender. The receiver stores each message once per conversation, keyed on `<origin host>/<message id>`. Delivery is at least once and storage exactly once.
- **Kinds.** Mail and DMs first. Channels later, with the creating portal as the only writer.
- **Hops.** The receiver recomputes hops itself and takes the higher of its own count and the sender's claim, refusing past 8.
- **Rate limits.** Per remote portal and per remote sender, at the inbox.
- **Bots.** Remote senders never start a bot on their own. Their mail waits for the owner as above.

## Delivery as stacked PRs

| PR | Contents | Depends on |
| --- | --- | --- |
| A | `Address` everywhere, task assignee as `Address`, assignment notifications, migrations reserved below | #1 |
| B | Company structure: titles, managers, team leads, add/remove staffing, people route, Portal app org chart and staffing | A |
| C | Bot work: bot registry, `work_state` queue, one trust gate, host router, report back, lead bot, personal driver, Teamboard and Agent UI | A |
| D | Federation: outbox and inbox, loopback transport, keys, signing, policy, two-portal harness | A |

Migrations are one list keyed by name. A lands first; B, C and D each append theirs, and a merge may put them in any order: each database applies the names it lacks. No test may pin a schema version number.

## Verification

Every PR runs the full collab harness. New scenarios:
- `org-assign-notify`: assigning a task notifies the assignee's host.
- `org-manager-cycle`: a reporting cycle is refused.
- `bot-task-own`: an owner assigns a task to their bot with the window closed. It runs headless and the result comment lands on the task.
- `bot-task-colleague`: a colleague's assignment waits for the owner.
- `bot-lead-subtasks`: a lead bot splits work across two of the owner's bots.
- `bot-task-edited`: the owner writes a task, a colleague edits its notes, and the owner assigns it to their own bot: a bot that starts only for its owner waits for Start without running; one that starts for its team runs and holds its report.
- `fed-loopback`: two orgs on one portal exchange mail.
- `fed-two-portals`: two portals exchange mail and DMs. The remote portal is killed mid-send and restarted, and exactly one copy is stored.
- `fed-spoof`: a signature from host X claiming a sender on host Y is refused.
- `fed-bot-remote`: remote mail to a bot waits for its owner.

Each PR gets one independent review before merge.
