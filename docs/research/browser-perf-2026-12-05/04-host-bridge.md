# 04 — Host bridge: browser app ↔ Mini host (read-only audit)

Scope: `sdk/js/src/*`, `crates/mini-host/src/{ws,caps,state,assets}.rs`, `crates/mini-desktop/src/{cap,ipc,events,ops}.rs`, `crates/mini-store`.
Method: static reading only. Nothing was run or profiled, so every cost below is a **reasoned estimate**, not a measurement.
Working tree is dirty; line numbers are from the tree as read on 2026-12-05 and may drift.

## Executive summary

1. Every browser action is an HTTP `POST /api/v1/cap/host.webview/{op}` from the iframe, via `cap()` in `sdk/js/src/mini.ts`. There is no batching.
2. On the host, each call goes through `caps::call_in`: manifest check, grant/rule lookup (cached), then `Op::parse` and the registry ownership check in `mini-desktop/src/cap.rs`, then a `NativeCmd` sent to the main thread.
3. Tab clicks (a) and navigation (b) need roughly 1 HTTP round trip each for the host call. They add the `send_owned(...).await` hop to the native/UI thread, plus any page-state saves, which are separate calls.
4. Engine events (title, favicon, progress) (c) are `Event`s on a `broadcast::Sender<Arc<Event>>`. Each events WebSocket filters and re-serialises per subscriber. I found **no coalescing** of `engine.progress` or `webview.event`.
5. The SQLite store is one `Mutex<Connection>` in WAL mode with `synchronous=NORMAL`, so KV writes are cheap on disk. They are **synchronous on whichever thread calls them**, not on a dedicated writer.
6. KV values and history `url`/`title` are **sealed** (XChaCha20). Seal and unseal run on every write and read. `history` has no index on url or title and cannot have a useful one, because those columns are ciphertext. Any history search is a scan plus decrypt.
7. The shell asset path is in good shape: assets are embedded, ETag'd, gzip is skipped on loopback, and the cache headers are set.
8. Agentic capability calls spawn a blocking task for an audit-log write and await it before replying. This is not on the human click path, but it puts a SQLite write in the agent's latency.
9. The `visible()` filter in `ws.rs` parses `request.actor` JSON per event per socket for `request.*` events. This is minor.
10. The biggest structural win is a direct shell↔native channel for UI-local ops (show/hide/bounds) plus a coalescing event bus for engine state.

**Caveat:** I did not read `apps/browser/src` beyond confirming it uses `@mini/sdk`. I did not trace the `NativeCmd` consumer on the main thread, so the cost of that hop is unmeasured. I could not find named history list/search functions in `mini-store/src/lib.rs`. History queries may live elsewhere, so finding 3 is based on the schema and sealing only.

## Sequence diagrams

### (a) Click a tab → page visible

```
Browser UI (iframe)      Host (axum)                 desktop cap Core          Main/UI thread
      |                      |                             |                        |
      | POST /api/v1/cap/host.webview/show  (JSON, bearer token)                    |
      |--------------------->|                             |                        |
      |                      | auth::Caller lookup (RwLock cache)                   |
      |                      | caps::call_in: manifest, grants, rules (cached)      |
      |                      | CapCall{..., env: host_env(state)}                   |
      |                      |---------------------------->| Op::parse              |
      |                      |                             | registry.owned_by      |
      |                      |                             | send_owned(...).await  |
      |                      |                             |----------------------->| SetVisible
      |                      |                             |<-----------------------| ack
      |                      |<----------------------------| json!({})              |
      |<---------------------| 200 JSON                    |                        |
      | (separate) hide on the previously active tab: another POST, same path       |
```

Hops: 1 HTTP round trip, 1 task→main-thread hop, about 2 JSON encode/decode pairs. Plus a second POST to hide the old tab. Locks: several `RwLock` reads (short, no `.await` held), no store write.

### (b) Type URL, Enter → page starts loading

```
Browser UI         Host                       desktop Core            Main thread / engine
   | POST host.webview/navigate {id,url}         |                        |
   |------------->| auth + call_in (as above)    |                        |
   |              |----------------------------->| Op::parse -> validate_nav_url (ops.rs:247)
   |              |                              | owned_by               |
   |              |                              | send_owned(Navigate)-->| engine.navigate
   |              |<-----------------------------| {}                     |
   |<-------------| 200                          |                        |
   |   ... then asynchronously ...                |                        |
   |<== WS events: webview.event {navigated|loading|progress|title}  (see c)
   | UI also issues separate calls: history add (kv/host data) + state save
```

Hops: 1 HTTP + 1 native hop to start the load. History and tab-state writes are separate calls, each with its own HTTP round trip, seal and SQLite write. They are off the critical path only if the UI does not await them. I did not verify that.

### (c) Title / favicon / progress → tab strip

```
Engine (native)   desktop events.rs       HostState::emit          events_loop (ws.rs)       UI iframe
   | page event -->| HostSink: webview_event(app_id, ..) builds Event {type:"webview.event", appId, ...}
   |               |------------------------>| kind != FRAME -> events.send(Arc<Event>)
   |               |                         |  (tokio broadcast, one clone per subscriber)
   |               |                         |------------------> for every events socket:
   |               |                         |                    visible(caller, ev)   (ws.rs:18)
   |               |                         |                    serde_json::to_string(ev)  per socket
   |               |                         |                    socket.send(Text)  ------------> WS onmessage
   |               |                         |                                                    JSON.parse -> MiniEvents.deliver
   |               |                         |                                                    -> preact signal -> tab strip
```

Hops: engine → `emit` → broadcast → N sockets → browser. The event is serialised **once per matching socket** (not once per event). Every subscribed socket, including the shell's and other apps' sockets, pays `visible()` plus a `recv`. Frames (`webview.frame`) are the exception: they are serialised once and routed only to the owning app (`state.rs:42-48`, `send_frame`).

## Findings, ranked by impact

### F1. No coalescing of high-rate engine events (progress, title)

- Evidence: `state.rs:257` `emit` sends every non-frame event straight to `self.events.send(Arc::new(event))`. `ws.rs` forwards `engine.progress` and `engine.changed` to **all** app callers (`"context.changed" | "engine.changed" | "engine.progress" => true`, ws.rs ~L28).
- Cost (estimate): per progress tick, one serialisation per socket plus a WS frame and a `JSON.parse` on the client. With several apps open this multiplies. A page that fires progress updates tens of times a second also triggers tab-strip re-renders.
- Fix: coalesce in the producer (`mini-desktop/src/events.rs`). Keep the latest `progress` and `title` per `(appId, webviewId)` and flush at most every ~50–100 ms (or on `requestAnimationFrame` cadence). Always flush terminal states (`loaded`, `failed`) immediately.
- Effort: small–medium. Risk: low, if terminal events bypass the timer.

### F2. `engine.progress`/`engine.changed` fan out to every app

- Evidence: `ws.rs:28` makes these visible to any `Actor::App`/`Agent`. Only the Browser needs `engine.progress`.
- Cost: wasted `to_string` and WS sends for other apps, plus client parse. Small per event, but it multiplies by F1's rate.
- Fix: route by `app_id`, as frames already do, or add a per-socket subscription filter by event type (the SDK already sends `events.sub` with `types`, see `sdk/js/src/events.ts`). Honour it server-side before serialising.
- Effort: small. Risk: low–medium (an app that relies on seeing progress would stop receiving it, so it needs a manifest-declared opt-in).

### F3. History is sealed, so search and suggest are scan + decrypt

- Evidence: `mini-store/src/lib.rs:109-122`: `history(id, visited_at, actor_kind, run_id, app_id, url, title, profile)`, with the comment "url and title are sealed". Indexes cover `visited_at`, `run_id`, `profile` and `(visited_at DESC, id DESC)` only. KV values are sealed unless the namespace is in `PLAIN_NAMESPACES` (`protect.rs:36`).
- Cost (estimate): an omnibox suggestion over history is O(rows) decrypts per keystroke if it is done in the host. If it is done in the app, the cost moves to JS but still needs all rows shipped over HTTP.
- Fix: keep an in-memory, decrypted, per-profile suggest index (trie or sorted vec of `{host, url, title, visits, last}`), built lazily on unlock and updated on each insert. Debounce the keystrokes. If you want persistence without leaking, store a salted blind index (HMAC of tokens/host). That is a security design call, so it needs a review.
- Effort: medium. Risk: medium (key lifetime and lock/unlock handling).

### F4. One `Mutex<Connection>` for all store work, with synchronous writers on request threads

- Evidence: `mini-store/src/lib.rs:478` `conn: Mutex<Connection>`. `kv_set_raw_json` (L2380) takes `self.conn()` and executes inline. It seals first, which is good, because sealing happens outside the lock. The comment at `caps.rs` near the audit write says "SQLite's writer can block".
- Cost: a slow `wal_checkpoint` (`sealed.rs:165` uses `TRUNCATE`) or a large batch blocks every other store user. Reads queue behind writes, because there is one connection. A second read-only connection exists (`lib.rs:411`, `open_with_flags`), which is good.
- Fix: make sure hot reads (suggest, tab restore, KV get) use the read-only connection. Avoid `TRUNCATE` checkpoints on a hot path (prefer `PASSIVE`, or run at idle). Batch KV saves with `kv_set_many_raw`, which already exists.
- Effort: small. Risk: low.

### F5. Audit write awaited inside agent capability calls

- Evidence: `caps.rs` (end of `call_in`): `if actor.is_agentic() { ... tokio::task::spawn_blocking(write).await ... }`. The reply waits for `state.log` → `store.activity_insert` → `emit("activity.appended")`.
- Cost: one blocking-pool hop plus one SQLite insert (and a seal) added to every agent call. A burst of agent browser calls serialises on the store mutex. It does not affect human clicks, because `actor.is_agentic()` is false.
- Fix: send the audit record to a bounded `mpsc` consumed by a single writer task that batches inserts. The ordering comment ("keep it and its event ahead of the reply") could be kept by emitting the event first and persisting after.
- Effort: small–medium. Risk: medium. It changes the ordering guarantee, so it needs a decision.

### F6. Each UI action is its own HTTP request with full auth and policy

- Evidence: `sdk/js/src/mini.ts` `cap()` does `http.request("POST", "/api/v1/cap/${capability}/${op}", args)`. `caps::call_in` does manifest, grants and rules every call. The caches are good (`state.rs:133-158`, revision-keyed `RwLock`s), so this is small per call, but it repeats for each `show`/`hide`/`setBounds`.
- Cost (estimate): about 0.2–1 ms per call on loopback, plus JSON. A tab switch is 2–3 calls and window resize can issue many `setBounds`.
- Fix: a batched op (`host.webview/batch` with `[{op,args}]`) and a client-side coalescer for `setBounds`. Resize already runs through a measured-container path, so check that it is rAF-throttled.
- Effort: medium. Risk: low.

### F7. `visible()` re-deserialises `request.actor` per event per socket

- Evidence: `ws.rs:33-38`, `serde_json::from_value::<Actor>(a.clone())`.
- Cost: only on `request.created` and `request.decided`, which are rare. Low impact.
- Fix: precompute the actor once at emit time (a field on `Event`).
- Effort: small. Risk: low.

### F8. Shell and app asset serving: mostly fine

- Evidence: `assets.rs`: embedded shell files with a static ETag and gzip stored at build time. The loopback comment says synchronous gzip costs "5-25ms CPU on the Tokio worker thread", so it is skipped on loopback (`assets.rs:377-379`). `cache-control` is set (`shell_cache(name)`, and `max-age=3600` at L311).
- Remaining issue: unpacked **app** packages are read with `tokio::fs::read(dir.join(&rel_path))` per request (`assets.rs:382`), though `AppFileCache` and `app_assets` in `state.rs:58-148` suggest a cache sits in front. I did not confirm that the cache covers this path.
- Fix: confirm the hit path. If misses are common, add a size-bounded in-memory cache keyed by `(app, path, mtime)`.
- Effort: small. Risk: low.

### F9. Unbounded or large channels (not confirmed)

- Evidence: events bus is `broadcast::channel` with a bounded capacity (1024 in the test at `state.rs:699`). Lagging subscribers get `events.lagged {missed}` and resync (ws.rs). That is bounded, and good.
- I did not check the `NativeCmd` channel or `EventSink` in `mini-desktop/src/events.rs`. `EventSink` appears to be an `Arc<dyn HostEvents>` with a `Mutex<Vec<Event>>` in tests only. Unknown for production.

## What looks good

- Frames bypass the global bus and are serialised once (`state.rs:42`).
- Revision-keyed caches avoid store reads on the call path.
- WAL, `synchronous=NORMAL`, `mmap_size=128 MB`, a 32 MB cache and a 5 s `busy_timeout` are all set (`lib.rs:507-519`).
- Loopback assets are not gzipped, and there are ETags.

## Rearchitecture proposal

1. **Batched, binary IPC for hot ops.** Add `POST /api/v1/cap/batch` (or a WS request channel) that carries an array of ops, with one auth and one policy check per batch. For the high-rate payloads (frames, bounds), use CBOR or MessagePack over the existing WS instead of JSON.
2. **Direct shell↔native channel for UI-local ops.** `show`/`hide`/`setBounds`/`focus` of a page the app already owns do not need the host's HTTP stack. `ipc.rs` already has a validated `ShellIpc` path used by the shell. Extend it with an app-scoped, capability-checked "webview control" message, with ownership enforced by `registry.owned_by`. The host would still decide the grant once at `create` time and hand the shell a short-lived token. Policy changes would revoke that token (the janitor in `cap.rs` already closes pages on revocation).
3. **Event bus with coalescing and subscriptions.** Per-`(app, webview, kind)` latest-wins slots, flushed on a timer (50–100 ms) with terminal events immediate. Server-side filtering by the `events.sub` types, so apps receive only what they declared. Serialise once per event and share the `Utf8Bytes` across sockets, as frames do today.
4. **Single store writer.** One writer task with a bounded `mpsc`, batching KV, history and audit writes into one transaction per ~20–50 ms. Reads use pooled read-only connections. Keep sealing outside the transaction.
5. **In-memory history/suggest index** built from decrypted rows on unlock, so omnibox suggest never touches SQLite or the cipher.

## Open questions

- How often does the Browser UI call `setBounds`, and is it rAF-throttled?
- Does it await history and state-save calls before navigating?
- Where do history queries live, and what do they run? I did not find them in `mini-store/src/lib.rs`.
- What is the measured latency of `send_owned(...).await` to the main thread?
