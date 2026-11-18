# Company structure, bot work and federation (design)

Date: 2026-11-18. Status: building, as stacked PRs on top of `collab-framework` (PR #1). Federation (PR D): built, see § 3 As built.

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
- **Assignment.** Creating with, or changing to, a new address writes a `task.assign` audit row, announced as `task.assigned` (`{title, assignee, assigneeLabel, owner, workspaceId, projectId}`) to the task's scope. The scope always holds the assignee, since `WriteTasks` on a board implies `ViewWorkspace`/`ViewProject` and a bot's owner must hold it; an extra per-assignee grant would outlive their access, so there is none. A `task_assigned` notification goes to `owner` unless they assigned it; the event still fires for one's own bots, which is what C's router wakes on. `org_notifications` gains `kind` (`mention | task_assigned`) and `address`; the inbox keeps `kind: "task" | "message"` for mentions and adds `"task_assigned"` (`OrgNotification`, `TaskAssignedData` in `sdk/types/tasks.ts`).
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

### Running with the window closed

The host already follows the portal feed with no window open. It gains a small router: for work addressed to a bot this host's user owns, it calls the Agent worker's `agent.bot.trigger.v1` headless, the path Recipes heartbeats use. The window-open mail watcher becomes a fallback. Headless runs keep their 10-minute cap. A run that needs approval is left at `waiting_owner`, never auto-approved.

### Reporting back

When a run ends, the Agent posts the result as a task comment from the bot address with `via`, and moves the task to the board's review column or sets `work_state` to `done` or `failed`. The assigner gets a notification.

### A lead bot

A bot with "May assign work" gets a `task_assign` tool. It may assign only to the owner's other bots, creating subtasks linked to the parent. Subtask depth is capped at 3 and counts toward the hop cap.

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

### As built (PR D)

The wire format and routes are in docs/PORTAL_API.md § Federation; operator setup in docs/DISTRIBUTION.md. Code: `crates/mini-portal/src/federation/` (`policy`, `keys`, `sign`, `net`, `wire`, `inbox`, `outbox`, `routes`).

- **Switch.** `--federation` / `MINI_PORTAL_FEDERATION=1`, off by default, also for two orgs of one portal. Another portal is reached only with an HTTPS `--public-url` without a path; without one the portal federates its own orgs only (`federation_unavailable`). `--federation-insecure-local` allows HTTP and local peers and takes the host from the listen address; only with it does `MINI_PORTAL_FEDERATION_RETRY_MS` shorten the first retry (the harness restarts a peer).
- **Policy.** `fed_org_policy(enabled, allow, deny)`; entries `*`, `host[:port]`, `host/slug`, `local`, `local/slug`; deny wins; empty allow admits nobody. Outbound to another portal checks the host only (that portal picks the receiving org), inbound checks `<origin>/<slug>`. `fed_user_settings.receive_org_id`, default the oldest active org. Routes `GET/PUT /orgs/{org}/federation` (owner, admin edit; members read) and `GET/PUT /me/federation`. Portal app: Organisation > "Mail outside the organisation"; Home shows the person's address and receiving org.
- **Identity.** `federation-keys.json` (0600 on Unix), `mini portal federation-key --rotate` keeps the old key with `notAfter`. A key verifies only signatures `created` at or before its `notAfter`. Peer keys are cached up to 7 days; an unknown key id, or a failed fetch, is fetched again at most once a minute.
- **Signing.** Label `fed`, components exactly `@method`, `@target-uri` (the receiver's own inbox URL, not the request's Host), `content-digest`; parameters `created`, `nonce`, `keyid="<host>#<id>"`, `alg="ed25519"`. Known-answer test against RFC 9421 § B.2.6. Nonces are stored (`fed_nonces`) for twice the skew window, so a replay is refused across a restart too.
- **Copies.** A conversation copy records its origin `<host>/<id>` (`local/<id>` for an org here) in `fed_conversations`; a stored message records `<origin>/<message id>` in `fed_messages` (unique per copy). The inbox finds a recipient's copy in the org already holding the conversation with them, else their receiving org; it finds the copy by origin, a DM also by its two members (two people who wrote first both ways get one DM), and writing into a conversation that started on the receiver takes being its member. Members of a new copy are the local recipients and the sender; later senders join (the brief's union). Consequence: someone copied on a third portal does not see the other recipients' answers (reply, not reply-all).
- **Outside members.** Remote addresses carry a host; a person of another org here is a bare local address, so `fed_outside` records whom a conversation was opened to. A former org member is never one, and gets nothing through the loopback. Outside members are allowed in mail and DMs only, org-wide (`federation_kind`, `federation_scope`). Tasks stay local: a remote assignee is still `federation_disabled`.
- **Delivery.** One `fed_outbox` row per destination (`local` or a host), written after the message so a `clientId` retry never queues twice. One pass at a time (worker and tests), woken by each send and every 30 s, never holding a transaction across HTTP; the loopback stores the copy and marks the row delivered in one transaction. Refusals and give-up post a notice: written as the sender, with the failed message's hops and `replyTo`, recorded in `fed_notices`, never sent on; the Agent skips it.
- **Hops.** The receiver counts with `hops_for` (a remote bot address works as a string in `message_latest_bot_to`) and keeps the higher of that and the claim.
- **Rate limits.** The existing token-bucket limiter gains `fed-inbox` (per client address, before verification, so a forged keyid cannot drain a real peer's bucket), `fed-portal` (`local/<slug>` for the loopback) and `fed-sender`; `429` carries `Retry-After`, which the outbox honours. At most 8 key lookups for unverified requests run at once (5 s each) and 1024 peers are cached, so naming slow hosts cannot tie up the blocking pool the store uses.
- **Isolation.** Copies are ordinary rows of the receiving org; inbound messages create no notifications (people mentions never resolve to remote users), and names of remote addresses are never looked up locally. The portal operator, who acts as an owner of every org, can still read any org's conversations they are a member of, as before.
- **Agent.** `mailStartsBot` refuses any address with a host first, so even a stored "Also accept mail from" cannot start a bot for remote mail; the watcher skips notices. The gate change stays in `mail.ts` for C's `work.ts` to absorb.

## Delivery as stacked PRs

| PR | Contents | Depends on |
| --- | --- | --- |
| A | `Address` everywhere, task assignee as `Address`, assignment notifications, migrations reserved below | #1 |
| B | Company structure: titles, managers, team leads, add/remove staffing, people route, Portal app org chart and staffing | A |
| C | Bot work: bot registry, `work_state` queue, one trust gate, host router, report back, lead bot, personal driver, Teamboard and Agent UI | A |
| D | Federation: outbox and inbox, loopback transport, keys, signing, policy, two-portal harness | A |

Migrations are one contiguous list. A lands first; B, C and D each append theirs and are renumbered at merge, so no test may pin a schema version number.

## Verification

Every PR runs the full collab harness. New scenarios:
- `org-assign-notify`: assigning a task notifies the assignee's host.
- `org-manager-cycle`: a reporting cycle is refused.
- `bot-task-own`: an owner assigns a task to their bot with the window closed. It runs headless and the result comment lands on the task.
- `bot-task-colleague`: a colleague's assignment waits for the owner.
- `bot-lead-subtasks`: a lead bot splits work across two of the owner's bots.
- `fed-loopback`: two orgs on one portal exchange mail.
- `fed-two-portals`: two portals exchange mail and DMs. The remote portal is killed mid-send and restarted, and exactly one copy is stored.
- `fed-spoof`: a signature from host X claiming a sender on host Y is refused.
- `fed-bot-remote`: remote mail to a bot waits for its owner.

Each PR gets one independent review before merge.
