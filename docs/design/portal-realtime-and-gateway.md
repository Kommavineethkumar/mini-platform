# Portal real-time events, shared snapshots, auth limits and the org model gateway

Status: events, snapshots and auth rate limits are **implemented** in `crates/mini-portal` (parity rows S6d, E1, and the push half of the Team board / Portal / policy work). The org model gateway (S9) is a **design** with concrete schemas and flows; nothing of it is built yet. The Postgres boundary (S6c) is described where the gateway needs it.

This file is the reference for the new endpoints until they are folded into `PORTAL_API.md`.

Contents: 1 Real-time events · 2 How `mini-host` subscribes · 3 Shared snapshots (E1) · 4 Auth rate limits (S6d) · 5 Org model gateway (S9) · 6 Postgres store boundary (S6c) · 7 Open questions

---

## 1. Real-time events: `GET /portal/v1/orgs/{org}/events`

Before this, every client polled. Now a client holds one cheap stream per org and learns about changes as they commit.

### 1.1 Where events come from

Every mutating service call already writes an audit row inside its transaction. The `Store` collects the audit rows a transaction wrote (`Tx::take_audit_log`) and hands them to the `EventHub` **only after the commit succeeded**. A rolled-back change never produces an event. The hub maps an audit action to an event type (table in 1.4), stamps a per-org sequence number, appends it to a bounded replay buffer and broadcasts it (`tokio::sync::broadcast`, one channel per org).

Consequences worth knowing:

* Anything with an audit row can become an event by adding one line to `events::translate`. Audit actions without a mapping (`auth.login`, `invite.create`, …) are not pushed.
* The audit row carries the routing data. Task rows now include `workspaceId` / `projectId`, listing rows `scopeKind` / `scopeId`, agent-request rows `routedTo` / `requesterId`, and `device.register` rows `status` / `orgIds`. A task event with no scope is dropped rather than guessed, so a gap fails closed.
* The hub is in memory and per process (1024 events per org). That is the right size for the single-node SQLite portal; section 6 says what changes with several portal nodes.

### 1.2 Request

```
GET /portal/v1/orgs/{org}/events
Authorization: Bearer <portal token>
Accept: text/event-stream            # SSE; anything else gets the JSON poll
Last-Event-ID: 41                    # SSE resume cursor (or ?since=41)
```

Authentication is the normal Bearer middleware: unknown or expired token `401`, token of a device that is still pending `403 device_pending`, caller not an active member of the org (and not the operator) `404`. `{org}` is an id or a slug.

Browsers' `EventSource` cannot set `Authorization`; the Portal web app reads the stream with `fetch` and a streaming body (same framing), and `mini-host` uses its own HTTP client.

### 1.3 Wire formats

**SSE.** Each event is one frame:

```
id: 42
event: task.moved
data: {"seq":42,"type":"task.moved","orgId":"org_…","at":1794342751757,"actorId":"usr_…",
       "scope":{"kind":"project","projectId":"prj_…","workspaceId":"ws_…"},
       "target":{"kind":"task","id":"tsk_…"},
       "data":{"title":"Ship it","from":"To do","to":"Doing"}}
```

Other frames:

| frame | meaning |
| --- | --- |
| `event: ready` (no `id`) | First frame. `{orgId, epoch, head, resync}`. `retry: 3000` asks the client to wait 3 s before reconnecting. |
| `event: resync` | The cursor could not be honoured (see 1.5). `{head, reason: "cursor" \| "lagged"}`. Refetch your state; the stream continues live from `head`. |
| `: keepalive` | A comment every 15 s (`EventHub::set_keepalive` changes it). It also triggers the re-check below. |

Without a cursor the stream starts at "now". With `Last-Event-ID` / `?since=<seq>` the events after the cursor that the caller may see are replayed first, then live events follow, with nothing missed and nothing delivered twice (replay and subscription are taken under one lock).

**JSON poll** (the fallback for networks that break long-lived responses):

```
GET /portal/v1/orgs/{org}/events?since=41&limit=100        (no text/event-stream in Accept)
→ 200 {"events":[…], "cursor":47, "head":52, "epoch":1794342700000, "resync":false, "hasMore":true}
```

`limit` defaults to 100 and is capped at 500. `cursor` is where to continue: it moves past events the caller may not see, so a quiet stream is not refetched forever. `hasMore` means poll again at once. **Without `since`** the response has no events and `cursor = head`: it tells a new client where "now" is.

### 1.4 Event catalog and who receives what

Delivery re-resolves the recipient's roles for **every event and every recipient** through `perm::can`, at delivery time, not at connect time. Removing someone from a workspace stops their open stream from receiving its events at the next event.

| `type` | from audit action | audience (all of them must be active members of the org) |
| --- | --- | --- |
| `policy.published` | `policy.publish` | any org member |
| `org.updated` (its name, address, colour, logo or bot sharing; no details, a client re-reads `/me`) | `org.update` | any org member |
| `skill.published`, `skill.retracted` | `skill.publish`, `skill.retract` | any org member |
| `listing.decided` (`decision`: approve, reject, block, withdraw) | `listing.*` | scope `org`: any member · `workspace`: who can see the workspace · `project`: who can see the project. User and public listings are not part of an org stream. |
| `task.created`, `task.updated`, `task.moved`, `task.deleted`, `task.commented` | `task.create/update/move/delete/comment` | project task: who can see the project · workspace task: who can see the workspace |
| `task.assigned` (`{title, assignee, assigneeLabel, owner, workspaceId, projectId}`) | `task.assign` | same scope rule; the assignee is always in it (docs/design/company-and-federation.md) |
| `board.updated` (columns changed) | `board.columns` | same scope rule |
| `board.template.applied` | `board.template.apply` | same scope rule |
| `appconfig.updated` | `appconfig.update` | scope rule; an org-level change goes to every member |
| `device.pending` | `device.register` with `status: pending` (one per org whose device policy holds it) | org owners and admins |
| `device.decided` (`decision`: approved, revoked) | `device.approve`, `device.revoke` | org owners and admins |
| `agent_request.created`, `agent_request.decided` | `agent_request.create`, `agent_request.decide` | the roles the request is routed to (`admin`: owners/admins · `approver`: approvers and above) and the person who raised it |

"Who can see" is exactly `Perm::ViewWorkspace` / `Perm::ViewProject`: a workspace member, a project member, or an org owner/admin (and the portal operator, who acts as owner everywhere). A member of the org who is in neither never receives that scope's task, board or app-setting events, in SSE, in replay and in the poll. Tests: `tests/events.rs`.

Every event also reaches the person who caused it (if they may see it). Payloads (`data`) are the audit detail: titles, column names, versions. They are **hints**: clients refetch the authoritative object under their own permissions (2.3) rather than trusting the payload.

### 1.5 Cursors, restarts and overflow

* `seq` starts at 1 per org for each server run and only grows. `epoch` (the start time in ms) identifies the run; it is in `ready` and in poll responses.
* The replay buffer keeps the last 1024 events per org. A cursor older than the buffer (`since + 1 < oldest`), or **ahead** of `head` (the client remembers a cursor from before a restart), cannot be served: the response is `resync` and carries no events. The client refetches its state and continues from `head`.
* A live receiver that falls behind the 256-slot channel is re-attached from the replay buffer; if what it missed is gone too it gets `resync`.
* Clients compare `epoch` across reconnects and treat a change like `resync`.

### 1.6 Keepalive, authorization re-checks, shutdown

* A comment every keepalive interval keeps proxies from idling the connection out (`X-Accel-Buffering: no` and `Cache-Control: no-cache` are set).
* On every keepalive tick, and for every event, the stream re-validates the bearer token (logout, expiry, a revoked device) and the org membership. A stream whose token died ends; the client's reconnect then gets a plain `401`.
* `RunningPortal::shutdown` closes the hub first: open streams end, so graceful shutdown never waits on a connection that would never finish. Requests to the endpoint during shutdown get `502 upstream_error` (retry elsewhere).

### 1.7 Not in v1

WebSocket upgrade (SSE covers the one-way push; the host's command channel stays HTTP), per-event-type filters (`?types=`), and delivery guarantees across restarts (clients resync).

---

## 2. How `mini-host` subscribes

`mini-host` is the only component that talks to the portal; apps never get a portal token. The portal client in the host owns the subscription and republishes to the local pieces that cache portal state.

### 2.1 One stream per signed-in org

On sign-in (and at host start with a stored session) the host opens `GET /orgs/{org}/events` for every org of `/me`, sends `Accept: text/event-stream`, remembers the last `seq` and `epoch` per org (memory only; a restart resyncs by refetching, which it does anyway on start), and reconnects with `Last-Event-ID`.

```
host start ─► GET /me ─► for each org: refresh caches (full fetch) ─► open stream (no cursor)
stream frame ─► dedupe (seq ≤ last) ─► classify ─► invalidate / patch ─► advance cursor
disconnect ─► backoff 1 s → 2 → 4 … max 60 s, ±20% jitter ─► reconnect with Last-Event-ID
`resync` or epoch changed ─► full refetch of every cache for that org, then continue from head
401 on connect ─► token expired/revoked: the usual re-login flow; 403 device_pending ─► "waiting for approval" state
```

If the stream cannot be kept (proxy buffers the response, three failed attempts with no frame), the host falls back to polling `?since=<cursor>` every 15 s (30 s when the window is in the background) and keeps retrying SSE every few minutes. Both paths deliver the same events.

### 2.2 What each event updates

| host cache | invalidated by | action |
| --- | --- | --- |
| **Team Board** (per workspace / project board, task detail, comment counts) | `task.*`, `board.updated`, `board.template.applied`, `appconfig.updated` for the Team board app | A `task.*` event names the task and scope: if that board is open, refetch `GET /tasks/{id}` (or the board when the event says `task.deleted` / `task.moved`) and patch it in; if not open, mark the board stale. `board.updated` / `appconfig.updated` refetch the board config. Local optimistic edits are reconciled by `seq` order and the server's answer. Also feeds the "what changed" toast and unread dots. |
| **Portal app** (members, approvals queue, devices, agent requests, listings) | `listing.decided`, `device.pending`, `device.decided`, `agent_request.*` | Refresh the queue the event belongs to; `agent_request.created` raises the approval notification for the people it is routed to; `device.pending` drives the admin badge. |
| **Policy cache** (effective policy, org templates) | `policy.published` | Refetch `GET /orgs/{org}/policy` immediately and apply it. This is what turns "policy takes effect within the poll interval" into "within a second". Skills cache: `skill.published` / `skill.retracted` refetch `GET /orgs/{org}/skills`. |
| **Catalog / required apps** | `listing.decided` (approve/block/withdraw) | Refresh the catalog and the required-app list; a `block` for an installed app triggers the existing disable-and-notify path. |

### 2.3 Rules the host follows

1. **An event is an invalidation, never the data.** The payload may be stale or partial. The host refetches through the normal API under the user's token, so permissions are applied a second time and a spoofed or replayed event cannot show anything the user could not already read.
2. **Idempotent handlers.** Duplicates (a replay overlapping a refetch) are harmless because each handler is "refetch X".
3. **Coalesce.** A burst (a board template that moves 200 tasks writes one `board.template.applied`) causes one refetch per cache per 250 ms window.
4. **Apps see local events only.** The host re-emits to apps through its existing event bus, with the capability model deciding who may subscribe (for example a `portal.events` read capability scoped to the org's boards). Apps never see raw portal envelopes or tokens.
5. **Cursors are advisory.** Any doubt (parse error, gap in `seq`, epoch change) is a resync.

---

## 3. Shared read-only snapshots (E1)

Share a sanitized copy of a conversation, run, note or report with colleagues through an expiring, revocable link, without exporting files.

### 3.1 API

| | |
| --- | --- |
| `POST /orgs/{org}/snapshots` | Create. Org members except guests. |
| `GET /orgs/{org}/snapshots` | List the active snapshots the caller may see. Metadata only. |
| `GET /snapshots/{token}` | Open one. Token optional (see 3.3). |
| `DELETE /orgs/{org}/snapshots/{id}` | Revoke at once. The creator or an org owner/admin. |

Create body:

```json
{ "title": "Release chat", "kind": "conversation",
  "content": "User: …\nAssistant: …",
  "visibility": "org",
  "workspaceId": "ws_…", "projectId": "prj_…",
  "expiresInSec": 2592000,
  "redact": false }
```

* `kind`: `conversation`, `run`, `note`, `report`. `content` is opaque text (Markdown, JSON lines, …); the portal never interprets it. At most **512 KB**, non-empty. `title`: 1–200 characters.
* `visibility`: `org` (default) or `link`.
* `workspaceId` / `projectId` (optional): tie the snapshot to a scope. A project implies its workspace (given both, they must match). The creator must be able to see the scope.
* `expiresInSec`: default **30 days**, minimum 60 s, maximum **365 days**.
* Response: `{snapshot: {id, orgId, title, kind, visibility, workspaceId, projectId, createdBy:{id,name}, createdAt, expiresAt, revokedAt, bytes}, token, path: "/portal/v1/snapshots/<token>", url, redactions}`. `url` is set when the portal has a public URL.

The **token is shown once**. Only its SHA-256 is stored (the way session tokens and invites are), so lists never contain links and a database leak does not leak working links.

### 3.2 Secrets

Title and content are scanned for obvious secrets: API keys (`sk-…`), GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), Slack tokens (`xoxb-`, `xoxa-`, `xoxp-`, `xoxr-`, `xoxs-`), AWS access key ids (`AKIA…`, `ASIA…`), `Bearer <token>` values and PEM `PRIVATE KEY` blocks. A hit needs a word boundary, a token-shaped run of the right length and, for `sk-` and Bearer, some randomness (a digit or capital), so `task-list` and "use a Bearer token" pass.

* Default: `400 invalid_input` with `detail: {code: "secrets_detected", findings: [{field, kind, line}]}`. The response never repeats a value, and nothing is stored.
* `redact: true`: each hit is replaced by `[REDACTED:<kind>]` and the response reports `redactions: n`.

This is a safety net for pasted transcripts, not data-loss prevention. The host should still sanitize (strip tool outputs, env dumps, absolute paths) before it sends; the portal rejects what slips through.

### 3.3 Who can open a snapshot

| `visibility` | anonymous | org member | member outside the snapshot's workspace / project | non-member |
| --- | --- | --- | --- | --- |
| `org` | `401` | yes | `404` | `404` |
| `link` | yes | yes | yes | yes |

A snapshot tied to a workspace or project is, for `org` visibility, readable only by people who can see that scope (org admins included). `link` means "anyone holding the link", which is the point of the option; an org can forbid it later with a policy switch (7). Unknown, expired and revoked tokens all answer `404 not_found` with the same message, so a probe cannot tell them apart. A stale bearer token is still `401`.

The list shows a member their own snapshots, all of them for org owners/admins, and the others' that are not tied to a scope they cannot see. Expired and revoked snapshots drop out of the list at once; expired rows are deleted by the 30-second sweeper one week after expiry.

### 3.4 Storage and audit

```sql
CREATE TABLE snapshots(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, visibility TEXT NOT NULL,
  workspace_id TEXT NULL, project_id TEXT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER NULL, revoked_by TEXT NULL);
CREATE INDEX snapshots_org ON snapshots(org_id, created_at);
CREATE INDEX snapshots_expiry ON snapshots(expires_at);
```

Portable SQL only (migration 8). Audit rows: `snapshot.create` (title, kind, visibility, bytes, scope, expiry, redaction count; never the content) and `snapshot.revoke` (title, creator). Revoking twice is a no-op and writes nothing. Opening is not audited (anonymous, noisy); a later `snapshot_views` counter can be added without touching this API.

---

## 4. Auth and invite rate limiting (S6d)

Token buckets in `ratelimit.rs`, in memory, per process. A request takes one token; with none left the answer is

```
HTTP/1.1 429 Too Many Requests
Retry-After: 3
{"error":{"code":"rate_limited","message":"Too many attempts. Try again in 3 second(s).","detail":{"retryAfterSec":3}}}
```

(`rate_limited` is not in `mini-contract`'s `ErrorCode` yet; the envelope shape is the standard one. Add the variant with status 429 next time the contract is touched.)

| class | key | default |
| --- | --- | --- |
| `POST /auth/login` | client address | burst 20, one token back every 3 s |
| `POST /auth/register` | client address | burst 20, one token back every 3 s |
| `GET /invites/{token}/preview` | client address | burst 30, one token back every 2 s |
| failed logins | account (lower-cased trimmed email), any address | burst 8, one token back every 60 s |

* The three per-address limits run as route layers **before** the body is parsed or a password is hashed, so they also protect CPU (Argon2).
* The per-account budget stops credential stuffing spread over many addresses: a failed login (`401`) takes a token, a success restores the whole budget, and an account with no tokens left answers `429` even for the right password until one refills. It is checked before the password is verified, so it does not leak whether the account exists.
* The client address is the TCP peer. Behind your own reverse proxy set `MINI_PORTAL_TRUST_PROXY=1` and the **last** `X-Forwarded-For` entry (the one your proxy appended) is used; the header is ignored otherwise because anyone can send it.
* `MINI_PORTAL_RATE_LIMIT=off` disables limiting. Tests and embedders use `PortalState::set_rate_limits(RateLimits { … })` (also resets the counters).
* Idle buckets are forgotten after an hour; the table is swept every minute.

Not covered: audit-log signed webhooks and TLS flags (the other halves of S6d).

---

## 5. Org model gateway (S9)

**Goal.** An organization points Mini's `model` setting at its portal. Members get models without holding provider keys; admins set monthly budgets per org and workspace; spend is visible and enforced *before* a request is sent. Gateway traffic is just another model provider as far as the host is concerned.

> **Status (Prompt 28).** Sections 5.3 and 5.4 below are the original plan: the reservation ledger, `gateway_budgets` and
> `gateway_ledger` tables, request-body hashes and stored replies were **not built**. What exists is described in 5.7;
> where the two disagree, 5.7 is what the code does.

### 5.1 Shape

```
Mini host ──► POST /portal/v1/orgs/{org}/gateway/v1/messages            (Anthropic-compatible)
              POST /portal/v1/orgs/{org}/gateway/v1/chat/completions     (OpenAI-compatible)
                  Authorization: Bearer <portal token>      (device must be approved)
                  Idempotency-Key: <run>:<turn>:<attempt>
                  X-Mini-Workspace: ws_…   X-Mini-Project: prj_… (optional)
              ◄── response stream passed through, plus `x-mini-request-id`, `x-mini-budget-remaining`
```

Same wire formats as the providers the host already speaks (`mini-caps` has the parsers), so the host's change is a base URL and a token. The portal keeps the provider credentials (encrypted at rest with a key from the environment or KMS); they never reach a client. Prompts and completions are **not stored**: only the ledger row below.

### 5.2 Policy and permissions

* New policy area `models` (draft/publish like the others): `{providers:[{id, kind, baseUrl, keyRef}], allow:[{provider, model, maxOutputTokens, inputPer1M, outputPer1M}], defaultModel, retention: "none"}`. A model not on the list is `403 denied_by_rule`.
* New `Perm::UseGateway` (org members except guests; policy can narrow to developer+) and `Perm::ManageBudgets` (org owner/admin). Workspace budgets are managed by workspace admins for their workspace, within the org budget.

### 5.3 Request lifecycle

```
 1 authenticate ─► 2 idempotency ─► 3 price+estimate ─► 4 reserve (one tx) ─► 5 forward ─► 6 settle (one tx)
        │                │                                    │                   │                 │
      401/403     replay or 409                         402-style refusal     upstream error     ledger + budgets
                                                         budget_exceeded      ⇒ release           updated
```

1. **Authenticate and resolve scope.** Org from the path, workspace/project from headers (must be visible to the caller), user and device from the token. Per-user/org request-rate limits reuse the token buckets from section 4 (`gateway_rpm`, `gateway_tpm`).
2. **Idempotency.** `Idempotency-Key` is required for streaming and recommended otherwise (the host always sends `<runId>:<turn>:<attempt>`, stable across its own retries). Row `gateway_requests` is unique on `(org_id, user_id, idem_key)` with a hash of the request body.
   * First sight: insert in state `reserving` (inside step 4's transaction).
   * Same key, same body hash, state `settled`: replay the stored outcome (status, usage, cost; for a non-streaming call also the stored response if retention allows, otherwise `409 conflict` with the original `x-mini-request-id` and usage so the client does not pay twice).
   * Same key, state `reserved`/`streaming`: `409 conflict` with `Retry-After` (the first call is still running).
   * Same key, different body hash: `422`-style `invalid_input` ("key reused with a different request").
   Keys live 24 h.
3. **Price and estimate.** Look up the allowed model and the current price row (integer **micro-USD** per million tokens, versioned: `price_version` is recorded on the ledger row so a later price change never rewrites history). Estimated input tokens use the provider's tokenizer when available, otherwise `ceil(bytes / 3)` (an over-estimate on purpose). Output reservation is `min(max_tokens requested, policy maxOutputTokens)`; if the request has none, the policy cap. `reserve = est_in·price_in + max_out·price_out`, rounded up.
4. **Reserve** in **one** transaction across every budget that applies (org month, workspace month, optional project month and user day):

   ```sql
   UPDATE gateway_budgets
      SET reserved_micro = reserved_micro + :r, version = version + 1
    WHERE id = :budget AND spent_micro + reserved_micro + :r <= limit_micro;   -- 0 rows ⇒ over budget
   ```

   All rows must update or the transaction rolls back and nothing is held. A refusal is `403 denied_by_rule` with `detail: {code: "budget_exceeded", scope: "workspace", period: "2026-11", limitMicro, usedMicro, resetsAt}`. The conditional `UPDATE` is portable and race-free on SQLite (single writer) and on Postgres (row lock), no `SELECT … FOR UPDATE` needed. Soft limit (`soft_pct`, default 80) does not refuse; crossing it emits `gateway.budget.threshold` on the events stream to org admins and an audit row.
5. **Forward.** Stream passthrough with a request timeout. The request moves to `streaming` on first byte. Client disconnect cancels upstream. Usage is read from the provider's usage fields (final chunk for streams); if the stream dies without them, usage is the tokens actually counted so far (input estimate + output chunks), flagged `usage_source: "estimated"`.
6. **Settle** (idempotent: guarded by `WHERE state IN ('reserved','streaming')`, so a retried settle is a no-op). Actual cost `c` from real usage (cached-input discounts applied by price row):

   ```sql
   UPDATE gateway_budgets SET reserved_micro = reserved_micro - :r, spent_micro = spent_micro + :c WHERE id = :budget;
   INSERT INTO gateway_ledger(...);   UPDATE gateway_requests SET state = 'settled', ...;
   ```

   If `c > r` (an under-estimate) the difference is still booked (budgets can overshoot by at most one request's error; admins see it as a negative headroom, never as a refused settlement). Failures: upstream error before any output ⇒ `released` (reservation returned, ledger row `status: failed`, cost 0); partial stream ⇒ settle for tokens delivered.
7. **Orphans.** A reservation carries `expires_at = now + timeout + grace`. The sweeper (same loop as offboarding) releases expired ones and writes a ledger row `status: orphaned`; policy `orphanBilling: "release" | "reserved"` chooses whether an orphan counts as spent (default `release`: a crashed portal must not bill people for nothing).

### 5.4 Tables (portable SQL)

```sql
CREATE TABLE gateway_budgets(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL,            -- org | workspace | project | user
  scope_id TEXT NOT NULL,
  period TEXT NOT NULL,                -- '2026-11' (UTC month) or '2026-11-11' for user/day
  limit_micro INTEGER NOT NULL,        -- micro-USD; NULL-like "unlimited" is a separate row flag, not 0
  soft_pct INTEGER NOT NULL DEFAULT 80,
  spent_micro INTEGER NOT NULL DEFAULT 0, reserved_micro INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
  UNIQUE(org_id, scope_kind, scope_id, period));
CREATE TABLE gateway_requests(
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, device_id TEXT NULL,
  workspace_id TEXT NULL, project_id TEXT NULL, idem_key TEXT NOT NULL, body_hash TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, price_version INTEGER NOT NULL,
  state TEXT NOT NULL,                 -- reserved | streaming | settled | released | orphaned
  reserved_micro INTEGER NOT NULL, budget_ids TEXT NOT NULL,   -- JSON array of the budgets holding it
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, settled_at INTEGER NULL,
  UNIQUE(org_id, user_id, idem_key));
CREATE TABLE gateway_ledger(              -- append-only
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL, org_id TEXT NOT NULL, workspace_id TEXT NULL, project_id TEXT NULL,
  user_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, price_version INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cached_tokens INTEGER NOT NULL,
  cost_micro INTEGER NOT NULL, status TEXT NOT NULL,           -- completed | failed | canceled | timeout | orphaned
  usage_source TEXT NOT NULL, latency_ms INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE INDEX gateway_ledger_org_at ON gateway_ledger(org_id, at);
CREATE INDEX gateway_requests_expiry ON gateway_requests(state, expires_at);
CREATE INDEX gateway_budgets_scope ON gateway_budgets(org_id, scope_kind, scope_id);
```

Money is always integer micro-USD (`1_000_000 = $1`): no floats in the ledger. Period rows are created lazily on first use from the budget's template (`gateway_budget_templates` or the `models` policy), so a new month starts at zero with no job. Unused budget does not carry over.

### 5.5 Admin surface

* `PUT /orgs/{org}/gateway/budgets` and `/workspaces/{ws}/gateway/budget` (limit, soft %, per-user daily cap).
* `GET /orgs/{org}/gateway/usage?from=&to=&groupBy=workspace|user|model` and `…/usage.csv` (the usage CSV of the parity row), straight from `gateway_ledger`.
* Audit: `gateway.budget.update`, `gateway.policy.publish`. Events: `gateway.budget.threshold` (admin audience) so the Portal app can show a banner without polling.
* Members see their own usage and the remaining budget of their workspace (`x-mini-budget-remaining` header and `GET /orgs/{org}/gateway/me`).

### 5.6 What can go wrong, on purpose

| failure | outcome |
| --- | --- |
| Portal crashes after reserving, before settling | Reservation expires; sweeper releases it; ledger `orphaned`. |
| Client retries after a timeout | Same idempotency key: 409 while running, replay/usage when settled. No double reservation or double spend. |
| Two requests race the last dollar | One conditional `UPDATE` wins; the other is refused with `budget_exceeded`. |
| Provider price changes mid-month | New requests use the new `price_version`; settled rows keep theirs. |
| Estimate too low | Booked at actual cost; the budget may end the period slightly negative, never refuses a settlement. |
| Provider returns no usage | `usage_source: "estimated"` from counted tokens, visible in the CSV. |

---

### 5.7 What is built (Prompt 28)

- **Config and usage.** The org's gateway config (switch, default model, allowed models, monthly org budget,
  per-workspace monthly budgets, per-member daily allowance, providers with encrypted keys) is one JSON row in
  `org_gateway_config`. Booked usage is counted in `org_gateway_usage` (org, workspace, member, month, day).
- **Decision log.** `org_gateway_requests` has one row per proxied call: `waiting`, `allowed`, `declined` or
  `failed`, with reason, scope, model, provider kind, token counts and cost. Never the prompt, the reply or a key.
  `GET /orgs/{org}/gateway/requests` lists it: members see their own rows, org admins see everyone's.
- **Admission.** Policy checks, the duplicate check and the `waiting` insert happen in one write transaction. A
  waiting call holds a worst-case estimate (input size plus the most output it may ask for, capped) against every
  budget it falls under, so concurrent calls cannot all pass. Settling replaces the hold with the booked cost; a
  failure clears it. Calls that finish together can still overshoot by at most the gap between one call's estimate
  and its real cost, because estimates are made from sizes and not from the provider's tokenizer.
- **In-flight safety.** Once a call is admitted, the upstream call and its settlement run in their own task, so a
  client that hangs up mid-call does not leave the row `waiting` and an answered call is still booked. A row still
  `waiting` after the upstream timeout plus a margin (`STALE_WAITING_MS`, 35 minutes) does not block a retry. The
  retry marks it `failed` with reason `outcome_unknown`: it was never billed, but the provider may have charged.
- **Retries.** A call with `Idempotency-Key: <run>:<attempt>` (or `X-Mini-Run`) that is still waiting is refused
  with 409 `duplicate_request`. A call that was already answered is refused with 409 `already_answered`. Replies are
  not stored, so no replay: a new attempt number sends the call again and is charged again.
- **Reconciliation.** `POST /orgs/{org}/gateway/reconcile` compares what the Portal booked for one run id with the
  run's own outcome. Each member sees only their own rows. If more than one member's calls carry the run id, an admin
  gets `several_members` with a per-member breakdown instead of a combined total.
  Totals cover every matching decision. The `requests` list contains up to 1,000 details, and `requestDetailsTruncated`
  is true when the run has more matching decisions.
- **Provider refusals.** A 401 is reported as a rejected key, and so is a 403 whose reply names the key. Any other
  403 is reported neutrally as the provider refusing the request. The provider's text is never passed through.
- **Retention.** `org_gateway_requests` is not pruned. It grows by one row per proxied call, including refusals: a
  retry loop against an exhausted budget adds one `declined` row per attempt. Each row is small (ids, counts, short
  reason strings), so this is left as is for now. Pruning by age, or folding repeated identical refusals into one
  row, is the follow-up if a team's log grows large.

## 6. Postgres store boundary (S6c)

The repository layer is already a trait (`Tx`) behind `Backend::run(write, closure)`, and all SQL is portable (TEXT ids, INTEGER unix-ms, TEXT JSON, explicit indexes). A Postgres backend implements `Backend` and `Tx` unchanged for the existing tables. Two things need care, and both show up in this work:

1. **Capability traits for new subsystems.** The gateway's reserve/settle must not grow `Tx` by twenty methods. Add a narrow trait the backend also implements:

   ```rust
   pub trait GatewayTx {
       /// Atomically reserves `micro` against every budget; Err(BudgetExceeded{scope, ..}) holds nothing.
       fn reserve(&mut self, req: &NewRequest, budgets: &[BudgetKey], micro: i64) -> MiniResult<Reservation>;
       /// Idempotent: a second call for a settled request returns the stored outcome.
       fn settle(&mut self, request_id: &str, usage: &Usage, cost_micro: i64) -> MiniResult<Settlement>;
       fn release(&mut self, request_id: &str, status: LedgerStatus) -> MiniResult<()>;
       fn find_by_idem(&mut self, org: &str, user: &str, key: &str) -> MiniResult<Option<RequestRow>>;
       fn expired_reservations(&mut self, now: i64, limit: usize) -> MiniResult<Vec<RequestRow>>;
       fn usage(&mut self, q: &UsageQuery) -> MiniResult<Vec<UsageRow>>;
   }
   // and `Tx: GatewayTx` (or `fn gateway(&mut self) -> &mut dyn GatewayTx`) so one transaction can write the audit row too
   ```

   SQLite runs it under the single-writer lock; Postgres under `READ COMMITTED` with the conditional `UPDATE` (row lock) — no serializable isolation or advisory locks needed. Ledger partitioned by month in Postgres.

2. **Events across nodes.** The hub is in memory, which is exact for one process. With several portal nodes, the `Store` publishes the same drafts through an **outbox** instead: `events(org_id, seq, type, audience, payload, at)` written in the writing transaction (`seq` from a per-org counter row updated in that transaction, so it is gap-free and monotonic across nodes), and each node's hub is fed by `LISTEN/NOTIFY` (or a 200 ms tail of the table). The wire protocol in section 1 does not change; `epoch` becomes constant and `resync` only happens after retention (`DELETE … WHERE at < now − 1 h`). The visibility check stays at delivery time.

Rate limits (section 4) stay per node (approximate across a fleet, which is fine for a brute-force brake); a shared counter table or the reverse proxy takes over if exact limits are needed.

---

## 7. Open questions

* **Link snapshots.** Should an org policy switch (`snapshots: {allowLink: false}`) force `org` visibility? Needed before regulated customers; trivial to add beside the other policy areas.
* **Event payload size.** Payloads are the audit detail. If an app ships large task `fields`, trim `data` to ids + titles and let clients refetch. Currently small.
* **Gateway prompt retention.** Default is none. A per-org opt-in retention window (for debugging, with its own audit rows) is a separate decision.
* **Budget currency.** USD micro-units everywhere; a per-org display currency is presentation only.
* **`rate_limited` in `mini-contract`.** Add the `ErrorCode` variant (429) and switch `ratelimit::Limited` to it.
