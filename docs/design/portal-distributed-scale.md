# Scaling Mini Portal to 1,000,000 Connected Users and Distributed Deployments

> Status: Architecture blueprint & operational scaling guide (includes immediate single-node/client fixes shipped alongside this document).

Mini's default deployment (`mini portal`) is intentionally a single static Rust binary backed by SQLite + local disk blobs so small and mid-size teams can self-host with zero external dependencies. That single-node server already includes serious low-level engineering (~104 B idle `StreamConn` in a `Slab`, a 64-phase keepalive wheel, pre-encoded `OnceLock<Bytes>` SSE frames, separate ephemeral presence rings, 256-shard auth/visibility/presence caches holding 2M+ entries, and SQLite group-commit write batching).

However, **1,000,000 concurrent connected users** cannot be served by a single SQLite writer, a single local disk blob directory, or an in-memory single-process `EventHub`. This document covers:

1. **Immediate production scaling bugs fixed now** (client & single-node Portal).
2. **Exact single-node bottlenecks** found in the current codebase (`crates/mini-portal`, `crates/mini-host`, `crates/mini`).
3. **Target distributed architecture for 1M+ connected users** (Edge/SSE tier, stateless API fleet, NATS JetStream / Kafka event backbone, cell-sharded PostgreSQL behind `Tx`, object-store + CDN package delivery, distributed Relay & async Gateway).
4. **Zero-downtime deployment handling at 1M users** (expand-contract schema migrations, cell-ring canary rollouts, staggered SSE drain, PITR backups, and SLOs).

---

## 1. Immediate Scaling Fixes Already Shipped

Before introducing external distributed infrastructure, five production-breaking failure modes that amplify load catastrophically under high concurrency were fixed directly in the codebase:

| Issue | Previous behaviour | Fix shipped |
|---|---|---|
| **429 / 5xx SSE overload amplification** (`crates/mini-host/src/portal.rs`) | `open_event_stream` returned `Ok(None)` for *any* non-SSE HTTP response (including `429`, `500/502/503/504`, `401/403`), pushing `watch_org` into a **10-minute 5-second JSON polling loop** (~200k req/s at 1M users). | `classify_stream_response` falls back to JSON polling **only** on non-SSE `2xx` or `404/405/406/501`. `429`, `5xx`, and `401/403` return `StreamOpenOutcome::Backoff`, exponentially backing off with jitter and honoring clamped `Retry-After` (1–300 s). |
| **3 SQLite writes per idle webhook long-poll** (`crates/mini-portal/src/http/webhook_inbox.rs`, `service/webhook_inbox.rs`) | Every 20 s long-poll ran `s.store.write` 3 times even when 0 deliveries existed. | Added read-only `svc::peek_pending` on `s.store.read`; escalates to `s.store.write(svc::pending)` **only** when `rows.last().seq > inbox.read_seq`. |
| **Cross-org write-lock amplification** (`crates/mini-portal/src/events.rs`, `store/sqlite.rs`) | `MembershipDelta::ScopeAdd`, `ScopeRemove`, `ConvAdd`, `ConvSetFloor` lacked `org_id`, forcing `apply_membership_deltas` to acquire `bus.topics.write()` on **every live org** synchronously on `portal-db-w`. | Every `MembershipDelta` now carries `org_id` via primary-key lookup; `apply_membership_deltas` locks **only the affected org(s)** — O(1) instead of O(total orgs). |
| **Idle SSE token-touch write storm** (`crates/mini-portal/src/service/mod.rs`, `store/mod.rs`) | `TOKEN_TOUCH_MS = 60_000` triggered ~33,333 SQLite `touch_token` + `touch_device` UPDATEs/s at 1M idle users. | Default raised to 300 s (5× reduction on a 30-day TTL) and made operator-tunable via `MINI_PORTAL_TOKEN_TOUCH_SECS` (10–86,400 s). |
| **Hard shutdown cliff & host proxy limits** (`crates/mini/src/main.rs`, `packaging/`) | `STOP_TIMEOUT = 5s` called `exit(1)` before WAL checkpoint finished; systemd unit had default 1,024 FD limit; Caddyfile lacked `flush_interval -1` on Portal. | Shutdown timeout defaults to 15 s and is tunable via `MINI_PORTAL_SHUTDOWN_TIMEOUT_SECS` (5–300 s); systemd sets `LimitNOFILE=1048576` & `TimeoutStopSec=30`; Caddyfile disables SSE buffering with `flush_interval -1`. |

---

## 2. Measured Single-Node Limits in Today's Codebase

| Subsystem | Code location | Hard bottleneck at 1M users |
|---|---|---|
| **Primary database** | `crates/mini-portal/src/store/mod.rs` (`type Backend = SqliteBackend`), `WRITE_BACKLOG = 64`, `READ_BACKLOG = 512`, `PRAGMA secure_delete = ON` | Single SQLite file + single writer thread (`portal-db-w`). Group commit caps at ~5–15k ops/s; `secure_delete = ON` zeroes freed pages on every `DELETE`/`UPDATE`. |
| **Event hub & replay** | `crates/mini-portal/src/events.rs` (`EventHub`, `REPLAY_CAPACITY = 1024`), `scale.rs` (`AdaptiveScaleHub` unwired) | In-memory per-process only. Any restart changes `event_epoch`, forcing clients to emit `portal.resync { restored: true }` and run full reconnect + CAS resend storms. |
| **Org-wide tree fanout** | `crates/mini-portal/src/events.rs`, `crates/mini-host/src/portal.rs` (`org.tree_changed`) | Every org tree change wakes all org members within 0–3 s jitter to fetch `GET /me` + up to 200 sequential scoped skill GETs. In a 50k-member org, one workspace edit generates >1M HTTP requests. |
| **Package blob storage** | `crates/mini-portal/src/store/blobs.rs`, `service/packages.rs` (`audit` write on every download) | Local filesystem blobs cannot be shared across stateless replicas; auditing every download inside `store.write` serializes fleet-wide app rollouts through the single writer. |
| **Remote Relay** | `crates/mini-portal/src/relay.rs` (`MAX_SESSIONS = 1024`, `MAX_SESSIONS_PER_HOST = 16`, in-memory `DashMap`) | Process-local session map hard-capped at 1,024 active remote sessions; cannot share host tunnels across nodes. |
| **Gateway proxy** | `crates/mini-portal/src/gateway_proxy.rs` (`MAX_ACTIVE = 32`, `MAX_ACTIVE_PER_ORG = 8`, blocking `ureq`) | Blocking HTTP client on worker pool with 32 global concurrent slots; starves under large org model/gateway traffic. |
| **Auth & rate limiting** | `crates/mini-portal/src/service/auth.rs` (`argon2_semaphore` 2–8), `http/rate.rs` (`MAX_KEYS = 262_144`, unauthenticated routes only) | Password sign-in caps at ~30–80 logins/s per node; rate limiter is in-memory per node and does not protect authenticated hot routes. |
| **Table growth & admin scans** | `audit`, `org_gateway_requests`, `audit_list`, `list_users` | Unbounded `audit` and `org_gateway_requests` tables grow forever; admin listing endpoints scan without keyset pagination. |
| **Schema upgrades & backups** | `crates/mini-portal/src/store/sqlite.rs` (`refuse_unknown`), `packaging/backup.py` | Strict `refuse_unknown` blocks rolling N / N+1 dual-version deploys; `backup.py` copies SQLite and `blobs/` non-atomically. |

---

## 3. Target Distributed Architecture for 1,000,000 Connected Users

Mini's data model is **strongly org-partitioned** (`org_id` scopes memberships, events, packages, collab rooms, conversations, policies, and skills). That makes **Cell-Based Architecture + Stateless Edge/API Tiers** the cleanest, highest-reliability path to 1M+ concurrent users without sacrificing Mini's security invariants.

```mermaid
flowchart TB
  Clients["1M Mini Desktop / Web Clients (HTTP/2 + SSE + WebSocket)"]
  CDN["Global CDN / Edge WAF (Immutable .minipkg + Icons + Rate Limits)"]
  LB["Anycast L4/L7 Load Balancers (TLS Termination, Consistent Hash by org_id)"]

  subgraph Edge["Stateless Edge & Realtime Tier (20-30 nodes, ~50k SSE conns/node)"]
    SSE["mini-portal-edge (SSE fanout, presence, keepalive wheel, token cache)"]
    API["mini-portal-api (Stateless REST, Auth/Argon2 pool, Async Gateway)"]
    Relay["mini-relay-edge (Distributed Tunnel & Session Router)"]
  end

  subgraph Bus["Distributed Event & Coordination Backbone"]
    NATS["NATS JetStream / Kafka (Partitioned by org_id, durable replay)"]
    Redis["Redis Cluster (Token revocation, rate limits, Relay routing, presence)"]
  end

  subgraph Cells["Org-Sharded Data Cells (N Cells, ~50k-100k users/cell)"]
    PG1["Cell 1: PostgreSQL Primary + Read Replicas"]
    PG2["Cell 2: PostgreSQL Primary + Read Replicas"]
    PGN["Cell N: PostgreSQL Primary + Read Replicas"]
  end

  Obj["Object Storage (S3 / GCS / R2: Content-Addressed .minipkg Blobs + WAL-G Backups)"]

  Clients --> CDN
  Clients --> LB
  CDN --> Obj
  LB --> SSE
  LB --> API
  LB --> Relay
  SSE <--> NATS
  SSE <--> Redis
  API --> NATS
  API --> Redis
  API --> PG1 & PG2 & PGN
  API --> Obj
  Relay <--> Redis
```

### 3.1 Capacity Envelope (1,000,000 Concurrent Connections)

* **SSE / Realtime Edge Tier (`mini-portal-edge`)**:
  * ~104 B per idle `StreamConn` + ~6–12 KB kernel TCP/TLS + HTTP/2 state ≈ **~16 KB/connection** (~800 MB RAM for 50k connections per pod, ~2–3 GB with headroom and replay buffers).
  * **20–25 edge pods** at 40k–50k concurrent connections each (30%+ N+2 failover headroom), fronted by L4/HTTP/2 load balancers (`SO_REUSEPORT`, `net.core.somaxconn=65535`, `fs.file-max=4194304`, `LimitNOFILE=1048576`).
  * Edge pods run the existing `EventHub` topic index locally **for only the connections they hold**, subscribing to the durable event bus for only the `org_id` subjects with active local listeners.
* **Stateless API Tier (`mini-portal-api`)**:
  * Horizontally autoscaled (HPA on CPU + p99 latency + PgBouncer pool saturation).
  * Password hashing (`Argon2id`) isolated onto a dedicated worker pool or separate `/auth` deployment so login bursts after outages never starve API or SSE workers.
  * Gateway proxy migrated from blocking `ureq` (`MAX_ACTIVE = 32`) to async `reqwest` connection pools with per-org token-bucket budgets and streaming backpressure.
* **Durable Event Backbone (NATS JetStream or Kafka)**:
  * Wire the existing `AdaptiveScaleHub` / `EventHub` boundary (`crates/mini-portal/src/scale.rs`) to a `DistributedEventBus` trait backed by NATS JetStream (one stream per cell, subjects `org.<org_id>.<seq>`, 15–60 min durable replay window) or Kafka (partitioned by `org_id`).
  * **Eliminates restart resync storms**: `event_epoch` is owned by the durable stream, not the edge process. Restarting an edge pod causes clients to reconnect with `Last-Event-ID` and resume seamlessly from the JetStream/Kafka replay window with **zero** `restored: true` storms.
  * Ephemeral events (`collab.presence`, typing indicators) publish over non-persistent core NATS pub/sub, keeping them completely off disk and off durable seq counters.
* **Cell-Sharded PostgreSQL Behind the Existing `Tx` Seam**:
  * `crates/mini-portal/src/store/mod.rs` already isolates SQLite behind `type Backend = SqliteBackend` and `Tx`. Introduce `PostgresBackend` (using `sqlx` or `deadpool-postgres` + PgBouncer transaction pooling) behind a `StoreBackend` trait, keeping SQLite as the zero-config single-node default (`--storage sqlite|postgres`).
  * Partition organisations into **Cells** (e.g., 10–20 cells of 50k–100k users each). A lightweight global **Control Directory** (cached in Redis + edge memory) maps `email_hash / org_id / invite_token -> cell_id`.
  * Each cell runs a PostgreSQL primary + 1–2 streaming read replicas (`s.store.read` routes to replicas; `s.store.write` routes to primary).
  * **Async audit & download telemetry**: Move `audit` writes on package downloads (`service/packages.rs`) and `org_gateway_requests` logging to an asynchronous batched sink (buffered in-memory -> NATS -> ClickHouse / partitioned Postgres audit table with monthly `DROP PARTITION` retention).
* **Package Blobs & CDN Offload**:
  * Store immutable content-addressed `.minipkg` packages (`sha256`) in S3/GCS/R2 instead of local disk.
  * `GET /packages/{id}/versions/{v}/download` authenticates and authorizes the caller on `mini-portal-api`, then returns a short-lived (`60 s`) signed CDN redirect URL (with `Cache-Control: public, max-age=31536000, immutable`). Fleet-wide app rollouts to 1M devices then serve 100% from CDN edge PoPs at zero Portal bandwidth/DB cost.
* **Distributed Relay (`mini-relay-edge`)**:
  * Remove the `MAX_SESSIONS = 1024` single-process limit by storing `(host_id -> relay_edge_node_id)` leases in Redis with TTL heartbeats; incoming browser/phone sessions either consistent-hash directly to the host's edge node or proxy internally over gRPC/mTLS between relay edge nodes.
* **Eliminating `org.tree_changed` Amplification**:
  * Replace coarse org-wide `org.tree_changed` broadcasts with **scoped delta events** (`workspace.changed`, `project.changed`, `skill.changed { scope, id, version }`), plus a single batched `GET /orgs/{org}/skills/bundle?etag=...` endpoint instead of up to 200 sequential per-skill HTTP requests.
  * Move `touch_token` / `touch_device` updates to a coalesced Redis/memory buffer flushed in bulk `UPDATE ... FROM UNNEST(...)` batches every 5–15 minutes.

---

## 4. Deployment Handling & Zero-Downtime Rollouts at 1M Users

Operating a 1M-user distributed Portal safely requires disciplined deployment mechanics across four axes:

### 4.1 Expand-Contract Schema Migrations (Zero Downtime)
Today's `refuse_unknown` check (`crates/mini-portal/src/store/sqlite.rs`) rejects any database with a schema version newer than the binary, which forces hard stop-the-world downtime on upgrades. For distributed Postgres cells:
1. **Expand**: Apply backward-compatible additive migrations (new nullable columns, new tables, `CREATE INDEX CONCURRENTLY`) via an idempotent migration job *before* rolling new pods. Track `min_compatible_binary_version` alongside `schema_version` so N and N+1 binaries coexist safely.
2. **Rollout**: Deploy N+1 binaries progressively while both N and N+1 read/write cleanly.
3. **Contract**: Only after 100% of cells run N+1 for ≥24 h (past rollback window), drop deprecated columns/tables in a follow-up release.

### 4.2 Cell-Ring Canary Deployments
Never upgrade all 1M users simultaneously. Roll out in concentric blast-radius rings with automated SLO rollback gates:
* **Ring 0 (Internal / Canary Cell, ~0.1% users)**: Deploy, run synthetic SSE + collab + package install probes, soak 30 min.
* **Ring 1 (1% – 1 small cell)**: Verify p99 latency, 5xx rate < 0.05%, SSE reconnect rate, DB write lock wait, and memory growth.
* **Ring 2 (10% – 2 cells)** → **Ring 3 (50%)** → **Ring 4 (100%)**: Automated abort & instant traffic shift back on SLO breach.

### 4.3 Staggered SSE Connection Drain (Preventing Reconnect Thundering Herds)
If Kubernetes terminates 20 edge pods simultaneously, 1,000,000 clients reconnect in the same second and DDoS TLS handshakes + auth caches.
1. Set `maxUnavailable: 1` (or ≤5% of edge pods) and `terminationGracePeriodSeconds: 180` (matching `MINI_PORTAL_SHUTDOWN_TIMEOUT_SECS`).
2. On `SIGTERM`:
   * Immediately flip `/readyz` to `503` so the load balancer stops sending new connections.
   * **Staggered GOAWAY / SSE close**: Drain existing SSE streams linearly over 60–120 s (e.g., ~500–1,000 streams/s per pod) by sending a `retry: <jittered_ms>` hint + clean EOF so clients spread reconnects evenly across healthy pods and resume from `Last-Event-ID` with zero lost events.
   * Wait for in-flight HTTP requests & WAL/pool flush before exiting cleanly.
3. On the client side (`crates/mini-host/src/portal.rs`), full-jitter exponential backoff + `Retry-After` handling guarantees that even an ungraceful pod crash never degenerates into a polling storm.

### 4.4 Backups, Disaster Recovery & Load Verification
* **Backups**: Replace non-atomic `packaging/backup.py` with PostgreSQL continuous WAL archiving (**WAL-G** / **pgBackRest** to cross-region object storage, RPO < 60 s, automated weekly restore drills into a staging cell) and S3 object versioning/cross-region replication for `.minipkg` blobs. (For single-node SQLite deployments, use `VACUUM INTO` / SQLite online backup API so backups are always transactionally consistent.)
* **Observability & SLOs**: Export OpenTelemetry metrics per cell (`sse_active_conns`, `sse_lagged_disconnects`, `db_write_queue_depth`, `event_bus_publish_p99`, `auth_cache_hit_ratio`, `gateway_active_streams`).
* **Continuous Load Testing**: Run automated soak tests simulating 100k connections per cell (50k per edge pod) with synthetic `org.tree_changed`, collab burst edits, and pod-kill chaos drills before every major release.

---

## 5. Phased Implementation Roadmap

| Phase | Target scale | Key changes |
|---|---|---|
| **Phase 0 (Shipped)** | Up to ~50k idle / ~5k active single-node | Client 429/5xx SSE backoff + `Retry-After`, read-only idle webhook long-polls, O(1) org-scoped `MembershipDelta`, configurable `TOKEN_TOUCH_MS` & shutdown timeout, `LimitNOFILE=1048576`, Caddy `flush_interval -1`. |
| **Phase 1 (Shared State)** | 100k–250k users | `PostgresBackend` behind `StoreBackend`, S3/CDN signed package redirects, async `reqwest` gateway proxy, Redis token-revocation + rate-limit store, batched `audit` sink, expand-contract migrations. |
| **Phase 2 (Distributed Realtime)** | 250k–1M users | Wire `AdaptiveScaleHub` / `EventHub` to NATS JetStream (durable per-org replay + non-persistent presence), split `mini-portal-edge` & `mini-portal-api`, staggered SSE drain on `SIGTERM`, distributed Relay routing, scoped delta events replacing `org.tree_changed` storms. |
| **Phase 3 (Multi-Cell & Multi-Region)** | 1M–10M+ users | Cell router (`org_id -> cell_id`), per-cell Postgres + JetStream clusters, regional edge PoPs, automated cell-ring canary deploys & cross-region failover. |
