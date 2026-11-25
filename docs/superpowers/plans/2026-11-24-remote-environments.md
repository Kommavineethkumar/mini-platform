# Remote Environments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Mini desktop can add another Mini as a remote environment, switch a window to it, and use it over one compressed multiplexed connection through the server's Relay tunnel.

**Architecture:** The server gains a WebSocket endpoint `/_relay/link` behind the existing Relay gateway guard; it carries HTTP requests, streams and WebSockets as multiplexed frames and dispatches each one as the paired device's Relay session. The client host (in `mini-host`, since `mini-desktop` has no HTTP stack) keeps one link per remote environment and exposes it as a loopback listener on a fixed port; the desktop window loads the shell from that listener exactly as it loads the local one. Shell and app files are served from on-disk caches keyed by build id and by (app id, version, sha256).

**Tech Stack:** Rust (axum 0.8 `ws`, tower 0.5, tokio-tungstenite 0.29, reqwest 0.12, flate2 1, mini-seal keystore), Preact 10 + `@preact/signals`, Vitest 3, pnpm 10.

**Spec:** `docs/superpowers/specs/2026-11-24-remote-environments-design.md` (read it with this plan; section numbers below refer to it).

## Global Constraints

- Work in the worktree `.claude/worktrees/mini-client-transport`, branch `spike/mini-client-transport`. Never touch `main`.
- Each task touches at most five files. After each **phase** (A, B, C, D) stop and wait for Vinny's approval.
- Before reporting a task done, run and pass: `pnpm typecheck`, `pnpm lint` (lint ratchet: warning counts may not rise), and the task's tests. Before the end of each phase also run `tools/gate.sh --fast`.
- `cargo` is at `~/.cargo/bin/cargo` (not on `PATH`). Single Rust test: `~/.cargo/bin/cargo test -p mini-host --lib <module path>::<test name>`.
- Re-read a file before every edit and after it; no more than three edits to one file without a verification read.
- Local is untouched: a profile with no remote environment must behave exactly as today. No migration, no record for local.
- The device credential (`mdev_…`) lives only in the OS keystore via `mini-seal`. It never enters a webview, a database, `localStorage` or a log line.
- The loopback listener has no route that returns a token and no route that reaches the server without a bearer token, except immutable shell and app files.
- `/_relay/rpc` and `sdk/js/src/relayRpc.ts` are not changed.
- Link protocol version is `1`. No fallback protocol.
- Nothing is replayed: a request already sent when the link drops fails.
- Timings (from the spike): ping every 5 s; link dead after 12 s without data; redial backoff 100 ms doubling to a 2 s cap; handshake timeout 5 s; a request made while the link is down waits at most 10 s.
- Not in this version: a direct same-network path; installing a `.minipkg` from the client's disk into a remote environment.
- `packages/catalog.json` is modified in the worktree by the build. Do not commit it except in Task 14, which repacks the catalog on purpose.

## Decisions made in this plan (not in the spec; flagged for Vinny)

1. **Compression is raw deflate (`flate2`, already a dependency), not zstd.** The spike measured zstd. Adding the `zstd` crate brings a C build into every target. Task 16 re-measures; if deflate loses more than 15% of the spike's saving on "data down", switch then (the hello frame names the protocol version, so the change is contained in `frame.rs`).
2. **The window gets a client-made window token, not the server's session token.** The endpoint accepts only that token and swaps it for the current server session token before forwarding. Reason: server sessions last 12 h and are renewed by the client; a token baked into a window at load would go stale. This is stricter than the spec (the server's token never enters the webview either). App tokens issued by the server pass through unchanged.
3. **Stable origin = a fixed port per environment**, allocated once from 7430–7499 when the environment is added and stored with it. (The local host uses 7410–7429.) If the port is taken at connect time the environment shows an error naming the port; it never falls back to another port, because that would silently reset the shell's `localStorage`.
4. **Client code lives in `mini-host`** under `src/environments/` (`src/remote.rs` already exists and means something else).
5. **Only the pairing link form `{url}/#pair=mpair_<64 hex>` is accepted** when adding an environment. A bare code has no address; the persistent link (`https://mini-relay.web.app/#/k/…`) is rejected with a message saying so.
6. **`/api/v1/environments` is a client-local API.** The local host serves it; the loopback endpoint answers it itself and never forwards it; the Relay gateway forbids it, as it forbids `/api/v1/relay`.
7. **WebSockets inside the link are served by dialling the server's own gateway listener** (`127.0.0.1:{origin_port}`) so they pass the same guard; HTTP streams use `tower::ServiceExt::oneshot` on the guarded router, as `rpc.rs` does.

## Review Focus

1. The environment's stored port is in use when the client starts → the environment shows "Port N is in use by another program", never a different port. (Test in Task 7.)
2. The device is revoked on the server while a remote window is open → the link closes, state becomes `Revoked`, open streams end, requests fail at once without the 10 s wait, and the window says the environment must be paired again. (Tests in Tasks 4, 6.)
3. The server is updated while the client is connected, so the shell build id changes on the next hello → the client serves the new build from the server, not its stale cache entry. (Test in Task 8.)
4. A large download or upload is in flight while the person types in the terminal → keystrokes are not delayed behind it. (Test in Task 3.)
5. The client sleeps longer than the 12 h session → on wake it exchanges the device credential again and reconnects without the person doing anything; the window token keeps working. (Test in Task 6.)

---

# Phase A: the link on the server

### Task 1: Shell build id

**Files:**
- Modify: `crates/mini-host/build.rs`
- Modify: `crates/mini-host/src/assets.rs` (near line 11, `static SHELL`)
- Modify: `crates/mini-host/src/api.rs` (status handler, line 194)

**Interfaces:**
- Produces: `pub fn shell_build_id() -> &'static str` in `assets.rs`: 64 lowercase hex chars. `GET /api/v1/status` gains `"shellBuild": <that string>`.

- [ ] **Step 1: Write the failing tests** in `assets.rs` tests and next to the existing status test:

```rust
#[test]
fn shell_build_id_is_sha256_hex_of_the_embedded_shell() {
    let id = shell_build_id();
    assert_eq!(id.len(), 64);
    assert!(id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    assert_eq!(id, digest_of(&SHELL)); // recomputed at run time from the embedded Dir
}
// status test: body["shellBuild"] == crate::assets::shell_build_id()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib assets::` — expected: FAIL, `shell_build_id` not found.
- [ ] **Step 3: Implement.** `build.rs` walks `MINI_SHELL_DIST`, sorts relative paths (forward slashes), and feeds SHA-256 with `path bytes, 0x00, file bytes, 0x00` for each file; emits `cargo:rustc-env=MINI_SHELL_BUILD_ID=<hex>` and `cargo:rerun-if-changed` for the directory. `shell_build_id()` returns `env!("MINI_SHELL_BUILD_ID")`. `digest_of(&Dir)` (test-only) applies the same rule to the embedded `Dir`. When `MINI_DEV_UI=1` serves from disk the id is still the embedded one.
- [ ] **Step 4: Run** the same command — expected: PASS.
- [ ] **Step 5: Commit** `Shell build id: a hash of the embedded shell, reported by /api/v1/status`.

### Task 2: Frame codec and compression

**Files:**
- Create: `crates/mini-host/src/relay/link/mod.rs`
- Create: `crates/mini-host/src/relay/link/frame.rs`
- Modify: `crates/mini-host/src/relay/mod.rs` (add `pub mod link;`)

**Interfaces:**
- Produces (all in `frame.rs`, re-exported from `link/mod.rs`):

```rust
pub const LINK_PROTOCOL: u32 = 1;
pub const PATH: &str = "/_relay/link";
pub const FRAME_MAX: usize = 16 * 1024;      // payload bytes per frame
pub const INITIAL_WINDOW: u32 = 256 * 1024;  // per-stream receive credit

#[derive(Serialize, Deserialize)] #[serde(rename_all = "camelCase")]
pub struct Hello { pub protocol: u32, pub api: String, pub version: String, pub shell_build: String }
pub struct ReqHead { pub method: String, pub path: String /* with query */, pub headers: Vec<(String, String)>, pub ws: bool }
pub struct ResHead { pub status: u16, pub headers: Vec<(String, String)> }

pub enum Frame {
    Hello(Hello),                              // type 0, stream 0
    Req { stream: u32, head: ReqHead },        // 1
    Res { stream: u32, head: ResHead },        // 2
    Data { stream: u32, bytes: bytes::Bytes }, // 3
    End { stream: u32 },                       // 4
    Rst { stream: u32, reason: String },       // 5
    Ping, Pong,                                // 6, 7, stream 0
    Window { stream: u32, credit: u32 },       // 8
}
pub enum FrameError { TooLarge, UnknownType(u8), BadPayload, Inflate }
pub fn encode(frame: &Frame, out: &mut Vec<u8>);
pub fn decode(buf: &mut bytes::BytesMut) -> Result<Option<Frame>, FrameError>;
pub struct Packer;   // one deflate stream for the life of the link, one direction
impl Packer   { pub fn new() -> Self; pub fn pack(&mut self, frames: &[Frame]) -> Vec<u8>; }
pub struct Unpacker;
impl Unpacker { pub fn new() -> Self; pub fn unpack(&mut self, message: &[u8]) -> Result<Vec<Frame>, FrameError>; }
```

- Wire layout: 9-byte header `u8 type, u32 BE stream, u32 BE length`, then the payload. `Hello`, `Req`, `Res` payloads are JSON; `Rst` is UTF-8; `Window` is `u32 BE`. For a stream opened with `ws: true`, each `Data` payload is one WebSocket message prefixed by one byte: `0x01` text, `0x02` binary. One `pack` call is one binary WebSocket message: the frames' bytes through raw deflate (`flate2::Compress`, no zlib header, level 6) ended with a sync flush.

- [ ] **Step 1: Write the failing tests** in `frame.rs`:

```rust
#[test] fn every_frame_type_round_trips_through_encode_and_decode()  // all nine variants, assert equality
#[test] fn decode_returns_none_on_a_partial_frame_and_keeps_the_bytes()
#[test] fn a_payload_over_frame_max_is_rejected()                    // FrameError::TooLarge
#[test] fn an_unknown_type_is_rejected()                             // FrameError::UnknownType(9)
#[test] fn two_packed_messages_unpack_in_order_with_one_context()    // second message relies on the first's dictionary
#[test] fn repeated_headers_shrink_after_the_first_message()         // pack the same Req twice; second.len() < first.len() / 2
#[test] fn garbage_fails_to_unpack_without_panicking()               // FrameError::Inflate
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib relay::link::frame` — expected: FAIL to compile.
- [ ] **Step 3: Implement** the items above.
- [ ] **Step 4: Run** — expected: 7 passed.
- [ ] **Step 5: Commit** `Relay link: frame layout and per-direction deflate`.

### Task 3: Multiplexer

**Files:**
- Create: `crates/mini-host/src/relay/link/mux.rs`
- Modify: `crates/mini-host/src/relay/link/mod.rs`

**Interfaces:**
- Consumes: `Frame`, `Packer`, `Unpacker`, `ReqHead`, `ResHead`, `INITIAL_WINDOW`, `FRAME_MAX` from Task 2.
- Produces:

```rust
pub enum Role { Client /* opens odd stream ids */, Server /* never opens */ }
pub enum CloseReason { Transport(String), Silent /* 12 s without data */, Protocol(FrameError), Local }
pub enum LinkError { Closed, Reset(String), Timeout }

pub fn spawn<T, E>(io: T, role: Role) -> (MuxHandle, Incoming)
where T: Sink<Vec<u8>, Error = E> + Stream<Item = Result<Vec<u8>, E>> + Send + Unpin + 'static, E: std::fmt::Display;

impl MuxHandle {                         // Clone
    pub async fn open(&self, head: ReqHead) -> Result<LinkStream, LinkError>;
    pub async fn closed(&self) -> CloseReason;
    pub fn close(&self);
}
impl Incoming { pub async fn accept(&mut self) -> Option<(ReqHead, LinkStream)>; }
impl LinkStream {
    pub async fn respond(&mut self, head: ResHead) -> Result<(), LinkError>;  // server side
    pub async fn response(&mut self) -> Result<ResHead, LinkError>;           // client side
    pub async fn send(&mut self, bytes: Bytes) -> Result<(), LinkError>;      // splits to FRAME_MAX; waits for credit
    pub async fn recv(&mut self) -> Option<Result<Bytes, LinkError>>;         // None after End
    pub fn end(&mut self);
    pub fn reset(&mut self, reason: &str);
}
```

- Behaviour: the hello exchange is **not** in the mux (Tasks 4 and 6 do it before `spawn`). The writer takes one frame from each stream that has data and credit, in round-robin order, and packs what is ready into one message. A receiver sends `Window` when it has consumed half of `INITIAL_WINDOW`. `Ping` every 5 s; no data for 12 s closes with `Silent`. When the link closes, every open stream's `recv` yields `Err(LinkError::Closed)` and `send` fails; dropping a `LinkStream` without `end` sends `Rst`.

- [ ] **Step 1: Write the failing tests** in `mux.rs`, over an in-memory pair of channels (`tokio::time::pause()` for the timing tests):

```rust
#[tokio::test] async fn a_request_and_its_response_cross_the_link()
#[tokio::test] async fn two_streams_interleave()
#[tokio::test] async fn a_one_byte_stream_is_not_delayed_by_an_8_mib_stream()
// start an 8 MiB send on stream A with a slow reader, then send 1 byte on B:
// B's byte arrives before A has delivered 512 KiB.   (Review Focus 4)
#[tokio::test] async fn a_sender_stops_at_the_window_and_resumes_on_credit()   // exactly INITIAL_WINDOW bytes arrive until the reader reads
#[tokio::test] async fn closing_the_link_ends_every_open_stream_with_closed()
#[tokio::test] async fn a_silent_peer_closes_the_link_after_12_seconds()       // CloseReason::Silent
#[tokio::test] async fn dropping_a_stream_resets_it_on_the_peer()              // peer recv -> Err(Reset(_))
#[tokio::test] async fn a_frame_for_an_unknown_stream_is_ignored()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib relay::link::mux` — expected: FAIL to compile.
- [ ] **Step 3: Implement** `mux.rs`: one task owning the socket, the stream table and the scheduler; streams talk to it over bounded channels.
- [ ] **Step 4: Run** — expected: 8 passed.
- [ ] **Step 5: Commit** `Relay link: multiplexer with per-stream credit and fair sending`.

### Task 4: `/_relay/link` endpoint

**Files:**
- Create: `crates/mini-host/src/relay/link/server.rs`
- Modify: `crates/mini-host/src/relay/link/mod.rs`
- Modify: `crates/mini-host/src/relay/rpc.rs:47` (`router`: add the route beside `PATH`, same `route_layer(guard)`)
- Modify: `crates/mini-host/src/relay/mod.rs:277` (keep the bound gateway port; add `pub(crate) fn gateway_port(&self) -> Option<u16>`)
- Modify: `crates/mini-host/Cargo.toml` (move tokio-tungstenite's `connect` feature from dev-dependencies to dependencies, add `rustls-tls-webpki-roots`)

**Interfaces:**
- Consumes: `mux::spawn`, `Role::Server`, `Incoming`, `LinkStream`, `Hello`, `LINK_PROTOCOL`, `PATH`; `assets::shell_build_id()`; `mini_contract::HOST_API_VERSION`; the guarded `inner` router that `rpc::router` already builds.
- Produces: `pub(super) async fn upgrade(...)` axum handler for `GET /_relay/link` (WebSocket upgrade; the guard has already resolved `?token=`), and `pub fn local_hello() -> Hello`.
- Behaviour:
  - First message each way is `pack(&[Frame::Hello(local_hello())])`. If the client's `protocol != 1`, or its `api != HOST_API_VERSION`, close with code `4406` and reason `protocol` or `api`. A different `shell_build` or `version` is accepted.
  - HTTP stream: build the request the way `rpc.rs:299 dispatch` does (public `Host`, public `Origin`, `User-Agent`, the stream's own `Authorization` and other headers), body streamed from `recv()`, `inner.clone().oneshot(req)`, then `respond` and copy the body out with `send`. Hop-by-hop headers and `Content-Length` are dropped in both directions.
  - `ws: true` stream: dial `ws://127.0.0.1:{gateway_port}{path}` with the public `Host` and `Origin` and the stream's headers; on success `respond(101)` and pump messages both ways; on failure `respond` with the upstream status.
  - Every 15 s, and on session-epoch change, check the session as `rpc.rs` does; if it is gone, close with code `4401`.
- [ ] **Step 1: Write the failing tests** in `server.rs`, reusing the `fixture`/`paired`/`connect` helpers at `rpc.rs:388–447` (make them `pub(super)`):

```rust
#[tokio::test] async fn hello_carries_protocol_api_version_and_shell_build()
#[tokio::test] async fn get_status_through_the_link_returns_200_and_the_relay_session()
#[tokio::test] async fn a_request_without_a_bearer_token_gets_401()
#[tokio::test] async fn api_v1_relay_is_forbidden_through_the_link()            // 403
#[tokio::test] async fn a_read_only_device_cannot_post_a_write_route()          // same status the gateway gives today
#[tokio::test] async fn an_event_stream_delivers_events_as_data_frames()        // GET /api/v1/events, first event arrives before End
#[tokio::test] async fn a_websocket_stream_echoes_through_the_link()            // spawn a pty, write "echo hi\n", read "hi"
#[tokio::test] async fn a_4_mib_upload_arrives_intact()                         // sha256 of what the host stored
#[tokio::test] async fn protocol_2_is_refused_with_close_4406_protocol()
#[tokio::test] async fn revoking_the_session_closes_the_link_with_4401()        // Review Focus 2
#[tokio::test] async fn no_token_on_the_upgrade_gets_401_and_no_socket()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib relay::link::server` — expected: FAIL to compile.
- [ ] **Step 3: Implement** as described.
- [ ] **Step 4: Run** the same command, then `~/.cargo/bin/cargo test -p mini-host --lib relay::` — expected: all pass, including the untouched rpc tests.
- [ ] **Step 5: Commit** `Relay link: /_relay/link serves requests, streams and sockets as the device's session`.
- [ ] **Step 6: Phase gate.** Run `pnpm typecheck && pnpm lint && tools/gate.sh --fast`. Stop for approval.

---

# Phase B: the client host

### Task 5: Environment records and pairing

**Files:**
- Create: `crates/mini-host/src/environments/mod.rs`
- Create: `crates/mini-host/src/environments/store.rs`
- Modify: `crates/mini-host/src/lib.rs` (add `pub mod environments;`)
- Modify: `crates/mini-host/src/api.rs:194` (status: add `"relayScope"` beside `relaySession` if it is not already reported)

**Interfaces:**
- Consumes: `mini_seal::OsKeyStore` (`create`, `read`, `delete`), `relay::sessions::Scope`, `POST {origin}/_relay/session` with `{"token","deviceName"}` → `{token, expiresAt, session, device:{secret,expiresAt}}`.
- Produces:

```rust
#[derive(Serialize, Deserialize, Clone)] #[serde(rename_all = "camelCase")]
pub struct Environment { pub id: String /* env_<12 hex> */, pub name: String, pub address: String /* https origin, no trailing slash */,
                         pub scope: Scope, pub port: u16, pub last_connected_at: Option<i64> }
pub enum AddError { NotAPairLink, PersistentLinkUnsupported, NotHttps, PairRefused(String), NotRemembered, NoFreePort, Unreachable(String), Keystore(String) }
pub fn parse_pair_link(input: &str) -> Result<(String /* origin */, String /* mpair_… */), AddError>;
pub struct Store;
impl Store {
    pub fn load(profile: &Path, keys: Arc<dyn OsKeyStore>) -> Store;   // <profile>/environments.json, missing file = empty
    pub fn list(&self) -> Vec<Environment>;
    pub async fn add(&self, input: &str, name: &str) -> Result<Environment, AddError>;
    pub fn remove(&self, id: &str) -> anyhow::Result<bool>;            // deletes the record, the keystore entry and <profile>/remote/<id>/
    pub fn secret(&self, id: &str) -> anyhow::Result<Zeroizing<String>>;
    pub fn touch(&self, id: &str, now_ms: i64);
}
pub const PORTS: std::ops::RangeInclusive<u16> = 7430..=7499;
pub fn keystore_account(id: &str) -> String;   // "relay-env.<id>"
```

- `add`: parse; redeem with `deviceName` = this computer's host name; `NotRemembered` if the reply has no `device` (the pairing was made without "remember"); read scope from `GET /api/v1/status` with the returned token; pick the lowest port in `PORTS` not used by another record; `create` the keystore entry; write `environments.json` (tmp file then rename, as `window_state.rs:64` does). The file never contains the secret.
- [ ] **Step 1: Write the failing tests** in `store.rs` (the server is a real host from `device_tests.rs`'s `host()` + `pair()`; allow `http://127.0.0.1` addresses only under `cfg(test)`):

```rust
#[test] fn parse_accepts_url_hash_pair_and_strips_the_path()        // "https://a.example/#pair=mpair_<64 hex>"
#[test] fn parse_rejects_a_bare_code_a_persistent_link_and_http()   // NotAPairLink, PersistentLinkUnsupported, NotHttps
#[test] fn parse_rejects_empty_and_whitespace_input()
#[tokio::test] async fn add_redeems_the_pair_and_the_server_lists_the_device()
#[tokio::test] async fn add_stores_the_secret_only_in_the_keystore()   // environments.json bytes do not contain "mdev_"
#[tokio::test] async fn add_without_remember_fails_with_not_remembered_and_stores_nothing()
#[tokio::test] async fn a_used_pair_code_fails_with_pair_refused()
#[tokio::test] async fn two_environments_get_ports_7430_and_7431_and_keep_them_after_reload()
#[tokio::test] async fn remove_deletes_the_record_and_the_keystore_entry()
#[test] fn a_profile_without_the_file_lists_nothing()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::store` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: 10 passed.
- [ ] **Step 5: Commit** `Environments: records in the profile, the device credential in the OS keystore`.

### Task 6: Link client

**Files:**
- Create: `crates/mini-host/src/environments/client.rs`
- Modify: `crates/mini-host/src/environments/mod.rs`

**Interfaces:**
- Consumes: `Environment`, `Store::secret`, `Store::touch`; `mux::spawn`, `Role::Client`, `MuxHandle`, `LinkStream`, `Hello`, `local_hello()`, `PATH`; `POST /_relay/session` with `{"device": secret}`.
- Produces:

```rust
#[derive(Clone, PartialEq, Serialize)] #[serde(tag = "state", rename_all = "kebab-case")]
pub enum LinkState { Connecting, Connected, Offline, Mismatch { message: String }, Revoked, PortInUse { port: u16 } }
pub struct LinkClient;   // Clone
impl LinkClient {
    pub fn start(env: Environment, store: Arc<Store>) -> LinkClient;
    pub fn state(&self) -> tokio::sync::watch::Receiver<LinkState>;
    pub fn server(&self) -> Option<Hello>;                    // last hello received
    pub async fn open(&self, head: ReqHead) -> Result<LinkStream, LinkError>;
    pub fn session_token(&self) -> Option<String>;            // current server session token
    pub fn stop(&self);
}
```

- Behaviour: loop — exchange the device secret for a session (401 → `Revoked`, stop); dial `wss://{host}/_relay/link?token=` with normal certificate verification and a 5 s handshake timeout; exchange hellos; `Connected`. On close: code `4401` → re-exchange once, and `Revoked` if that is refused; code `4406` or an HTTP 404 on the upgrade → `Mismatch` and stop; anything else → `Offline`, redial with backoff 100 ms doubling to 2 s. Renew the session 10 minutes before `expiresAt` by exchanging again and redialling. `open` while not connected waits up to 10 s for `Connected`, then `Err(LinkError::Timeout)`; in `Revoked` or `Mismatch` it fails at once.
- Exact messages for `Mismatch` (`{name}` is the environment's name):
  - upgrade answered 404, or server protocol lower: `{name} runs an older Mini. Update it to connect.`
  - server protocol higher: `This Mini is older than {name}. Update this Mini to connect.`
  - `api` differs: `{name} and this Mini use different host API versions. Update both to connect.`
- [ ] **Step 1: Write the failing tests** in `client.rs` against a real served host with the Task 4 endpoint (`tokio::time::pause()` where timing matters):

```rust
#[tokio::test] async fn connects_and_fetches_status_through_the_link()
#[tokio::test] async fn state_goes_connecting_connected_offline_connected_across_a_server_restart()
#[tokio::test] async fn a_request_made_while_offline_waits_and_succeeds_when_the_link_returns()
#[tokio::test] async fn a_request_made_while_offline_fails_with_timeout_after_10_seconds()
#[tokio::test] async fn a_stream_open_when_the_link_drops_ends_with_closed_and_is_not_resumed()
#[tokio::test] async fn a_revoked_device_becomes_revoked_and_open_fails_at_once()      // Review Focus 2
#[tokio::test] async fn an_expired_session_is_exchanged_again_without_help()           // advance 13 h; next open succeeds   (Review Focus 5)
#[tokio::test] async fn a_server_without_the_endpoint_is_a_mismatch_naming_the_server() // exact message above
#[tokio::test] async fn a_server_speaking_protocol_2_is_a_mismatch_naming_this_mini()
#[tokio::test] async fn a_different_shell_build_still_connects()
#[tokio::test] async fn connecting_updates_last_connected_at()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::client` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: 11 passed.
- [ ] **Step 5: Commit** `Environments: the link client redials, renews its session and reports its state`.

### Task 7: Loopback endpoint

**Files:**
- Create: `crates/mini-host/src/environments/endpoint.rs`
- Modify: `crates/mini-host/src/environments/mod.rs`

**Interfaces:**
- Consumes: `LinkClient` (`open`, `session_token`, `state`), `Environment.port`, `ReqHead`.
- Produces:

```rust
pub struct Endpoint;
impl Endpoint {
    pub async fn bind(env: &Environment, link: LinkClient, files: Arc<dyn LocalFiles>, local: LocalApi) -> Result<Endpoint, BindError>;
    pub fn url(&self) -> String;            // "http://127.0.0.1:{port}"
    pub fn window_token(&self) -> &str;     // "mwin_<64 hex>", made at bind, held in memory only
    pub async fn shutdown(self);
}
pub enum BindError { PortInUse(u16), Io(std::io::Error) }
#[async_trait] pub trait LocalFiles: Send + Sync {          // Task 8 implements; a stub that always returns None until then
    async fn get(&self, path: &str) -> Option<axum::response::Response>;
}
pub type LocalApi = axum::Router;           // Task 9 passes the /api/v1/environments routes
```

- Routing, in this order:
  1. `/api/v1/environments*` → `local`, requires the window token; never forwarded.
  2. `GET`/`HEAD` of a shell file or `/apps/{id}/{version}/{path}` → `files.get(path)`; on `None` fall through to 3 **without** requiring a token (immutable files only: the same set `gateway.rs:184` and `assets::shell`/`app_asset` serve unauthenticated).
  3. Everything else must carry a bearer token (header, or `?token=` on a WebSocket upgrade), else `401` locally without touching the link. If the token equals the window token it is replaced by `link.session_token()`; any other token is forwarded unchanged.
  4. Forward as one link stream (`ws: true` for upgrades, pumping messages both ways). `LinkError::Timeout` → `504`; `Closed` → `502`.
  - Response headers: in `Content-Security-Policy` and `Location`, replace the server's public origin (and its `wss://` form) with `http://127.0.0.1:{port}` / `ws://127.0.0.1:{port}`: the reverse of `gateway.rs:209–231`. Drop `Set-Cookie`. Requests whose `Host` is not `127.0.0.1:{port}` or `localhost:{port}`, or whose `Origin` is present and is not this endpoint, get `403` (the check `gateway.rs:101` makes).
- [ ] **Step 1: Write the failing tests** in `endpoint.rs` (real server host + `LinkClient` + `reqwest` against the endpoint):

```rust
#[tokio::test] async fn an_api_call_with_the_window_token_reaches_the_server()
#[tokio::test] async fn an_api_call_without_a_token_gets_401_and_opens_no_stream()
#[tokio::test] async fn an_api_call_with_a_wrong_token_gets_the_servers_401()
#[tokio::test] async fn no_route_returns_a_token()               // GET /api/v1/dev/shell-token without a token is 401; with the window token the body does not contain the window token
#[tokio::test] async fn only_shell_and_app_files_are_served_without_a_token()
// walk every GET route of the host router (api.rs route table); each one outside the shell/app file set returns 401 here
#[tokio::test] async fn a_foreign_origin_or_host_header_gets_403()
#[tokio::test] async fn an_event_stream_arrives_incrementally()
#[tokio::test] async fn a_pty_websocket_echoes()
#[tokio::test] async fn the_app_csp_names_the_endpoint_not_the_server()   // header contains "http://127.0.0.1:{port}" and not the public host
#[tokio::test] async fn set_cookie_is_dropped()
#[tokio::test] async fn a_port_in_use_fails_with_port_in_use_and_no_other_port_is_tried()   // Review Focus 1
#[tokio::test] async fn the_window_token_still_works_after_the_session_is_renewed()         // Review Focus 5
#[tokio::test] async fn a_request_while_the_link_is_down_gets_504_after_10_seconds()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::endpoint` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: 13 passed.
- [ ] **Step 5: Commit** `Environments: a loopback endpoint that forwards over the link and hands out no token`.

### Task 8: Shell and app file caches

**Files:**
- Create: `crates/mini-host/src/environments/cache.rs`
- Modify: `crates/mini-host/src/environments/mod.rs`
- Modify: `crates/mini-host/src/assets.rs` (expose `pub(crate) fn embedded(path: &str) -> Option<Response>` from the body of `shell`, line 51)

**Interfaces:**
- Consumes: `LocalFiles` (Task 7), `LinkClient::open`, `LinkClient::server()`, `assets::shell_build_id()`, `assets::embedded`.
- Produces: `pub struct Cache; impl Cache { pub fn new(profile: &Path, env_id: &str, link: LinkClient) -> Cache; pub fn prune(&self); } impl LocalFiles for Cache`.
- Rules (spec section 4):
  - Shell file: if `link.server().shell_build == shell_build_id()` → `assets::embedded(path)`. Otherwise read `<profile>/remote/<env id>/shell/<server build>/<path>`; on a miss fetch over the link, write (tmp then rename), serve. `index.html` and any path the server answers with `no-store` are fetched every time and never written.
  - App file `/apps/{id}/{version}/{path}`: the sha256 is the package hash in the server's app record (`GET /api/v1/apps/{id}`; the field is the one `apps.rs` already records. Read it there and name it in the code comment). Read `<profile>/remote/apps/<id>/<version>/<sha256>/<path>`; on a miss fetch, write, serve. The app record is fetched once per (id, version) per connection.
  - No server hello yet (link not up) → `None` for everything; caches never make an environment usable offline.
  - Never write a response that is not `200`, or whose body ended with a link error.
  - `prune()` runs at `new`: drop shell builds other than the two most recently used, and app entries not read for 30 days, then oldest-first until the cache is under 512 MiB.
- [ ] **Step 1: Write the failing tests** in `cache.rs`:

```rust
#[tokio::test] async fn equal_builds_serve_the_embedded_shell_and_open_no_stream()
#[tokio::test] async fn a_different_build_is_fetched_once_then_served_from_disk()
#[tokio::test] async fn a_new_server_build_is_not_served_from_the_old_builds_cache()     // Review Focus 3
#[tokio::test] async fn index_html_is_always_fetched()
#[tokio::test] async fn an_app_file_is_cached_under_id_version_and_sha256()
#[tokio::test] async fn the_same_id_and_version_with_a_different_sha256_is_fetched_again()
#[tokio::test] async fn a_404_and_a_truncated_body_are_not_written()
#[tokio::test] async fn nothing_is_served_before_the_first_hello()
#[tokio::test] async fn a_path_with_dot_dot_is_refused()                                // never escapes the cache directory
#[test]        fn prune_keeps_two_shell_builds_and_stays_under_512_mib()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::cache` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: 10 passed.
- [ ] **Step 5: Commit** `Environments: on-disk caches for the server's shell build and app files`.

### Task 9: Manager and the client-local API

**Files:**
- Create: `crates/mini-host/src/environments/manager.rs`
- Modify: `crates/mini-host/src/environments/mod.rs`
- Modify: `crates/mini-host/src/lib.rs` (build a `Manager` in `Host::build` when the role is `"desktop"`; expose `RunningHost::environments() -> Option<Arc<Manager>>`)
- Modify: `crates/mini-host/src/api.rs` (mount the routes)
- Modify: `crates/mini-host/src/relay/gateway.rs:104` (forbid `/api/v1/environments*` as `/api/v1/relay*` is)

**Interfaces:**
- Consumes: `Store`, `LinkClient`, `Endpoint`, `Cache`.
- Produces:

```rust
#[derive(Serialize)] #[serde(rename_all = "camelCase")]
pub struct EnvironmentView { #[serde(flatten)] pub env: Environment, pub link: LinkState, pub url: Option<String> }
pub struct Opened { pub url: String, pub window_token: String, pub env: Environment }
impl Manager {
    pub fn new(profile: &Path, keys: Arc<dyn OsKeyStore>) -> Arc<Manager>;
    pub fn list(&self) -> Vec<EnvironmentView>;
    pub async fn add(&self, link: &str, name: &str) -> Result<EnvironmentView, AddError>;
    pub async fn remove(&self, id: &str) -> anyhow::Result<bool>;
    pub async fn open(&self, id: &str) -> Result<Opened, BindError>;   // starts link + endpoint on first use; later calls return the same
    pub fn routes(self: &Arc<Self>) -> axum::Router;                    // also given to every Endpoint as LocalApi
}
```

- HTTP (shell token required; identical on the local host and on every endpoint):
  - `GET /api/v1/environments` → `{"environments":[{"id":"local","name":"This Mac","kind":"local","link":{"state":"connected"}}, {…EnvironmentView, "kind":"remote"}]}`. The local entry is always first. Its name is `This Mac` on macOS, `This PC` on Windows, `This computer` on Linux.
  - `POST /api/v1/environments` `{"link","name"}` → `201` with the view, or `400 {"error":{"code","message"}}`. Codes and messages: `not_a_pair_link` "Paste the pairing link from the other Mini's Relay settings."; `persistent_link_unsupported` "Use a pairing link. Persistent links can't be added as environments yet."; `not_remembered` "Create the pairing link with “Remember this device” turned on."; `pair_refused` "That pairing link has expired or was already used."; `no_free_port` "No free port between 7430 and 7499."; `unreachable` "Couldn't reach {address}."
  - `DELETE /api/v1/environments/{id}` → `204`; `id == "local"` → `400` `cannot_remove_local`.
- No endpoint is bound and no link is dialled until `open` is first called for an environment.
- [ ] **Step 1: Write the failing tests** in `manager.rs`:

```rust
#[tokio::test] async fn a_fresh_profile_lists_only_local_and_binds_no_port()
#[tokio::test] async fn add_then_list_shows_the_remote_after_local()
#[tokio::test] async fn open_twice_returns_the_same_url_and_window_token()
#[tokio::test] async fn open_reports_port_in_use()
#[tokio::test] async fn remove_stops_the_link_and_frees_the_port()
#[tokio::test] async fn local_cannot_be_removed()
#[tokio::test] async fn each_add_error_maps_to_its_code_and_message()
#[tokio::test] async fn the_endpoint_answers_the_environments_api_itself()         // server host's request log shows no /api/v1/environments
#[tokio::test] async fn the_relay_gateway_forbids_the_environments_api()           // 403, in relay/device_tests.rs style
#[tokio::test] async fn a_non_desktop_host_has_no_environments_routes()            // 404 under role "serve"
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::manager` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments:: relay::` — expected: all pass.
- [ ] **Step 5: Commit** `Environments: a manager and a client-local API the Relay gateway refuses`.
- [ ] **Step 6: Phase gate.** `pnpm typecheck && pnpm lint && tools/gate.sh --fast`. Stop for approval.

---

# Phase C: the desktop window

### Task 10: A window bound to an environment

**Files:**
- Modify: `crates/mini-desktop/src/ipc.rs` (`ShellIpc`, `parse` at line 534)
- Modify: `crates/mini-desktop/src/scripts.rs:130` (`shell_init_script_for`)
- Modify: `crates/mini-desktop/src/native.rs` (`WinCtx`, main window at 757, `build_shell` at 3104, pop-outs)
- Modify: `crates/mini-desktop/src/app.rs:428–470` (`make_ipc`)
- Modify: `crates/mini-desktop/src/window_state.rs` (`WindowState` and the `windows-open.json` record gain `environment: Option<String>`)

**Interfaces:**
- Consumes: `RunningHost::environments()`, `Manager::open(id) -> Opened`, `Manager::list()`.
- Produces:
  - IPC message `{"type":"environment.switch","id":"<env id or local>"}` → `ShellIpc::EnvironmentSwitch { id: String }`.
  - `window.__MINI__` gains `environment: { id, name, kind }` (`kind` is `"local"` or `"remote"`); for local it is `{ id: "local", name: <local name>, kind: "local" }`.
  - `shell_init_script_for` gains a parameter `environment: &EnvInit<'_>` where `pub struct EnvInit<'a> { pub id: &'a str, pub name: &'a str, pub kind: &'a str }`.
- Behaviour: switching rebuilds the sending window's webview with `url = Opened.url`, `token = Opened.window_token`, `host_url = Opened.url` (for local: the running host's values, as today). The window's `WinCtx` stores the environment id; pop-outs opened from a window inherit it and load `ipc::pop_url(<that window's host url>, req)`. `ops::same_origin` for a remote window checks against the endpoint URL. The window title is `{environment name}: Mini` for a remote window and unchanged for local. On launch each restored window reopens its stored environment; if `Manager::open` fails or the id no longer exists, the window opens on local. A `BindError::PortInUse` keeps the window on its current environment and replies through `window.__MINI_SHELL__.environmentResult({ok:false, code:"port_in_use", message:"Port {n} is in use by another program."})`; success replies `{ok:true}` before the reload.
- [ ] **Step 1: Write the failing tests** (in-file `#[cfg(test)]` modules):

```rust
// ipc.rs
#[test] fn parses_environment_switch()
#[test] fn environment_switch_without_an_id_is_rejected()
// scripts.rs
#[test] fn init_script_carries_the_environment_and_the_given_token_and_host_url()
#[test] fn a_remote_init_script_does_not_contain_the_local_shell_token()
#[test] fn environment_names_are_escaped_in_the_init_script()        // name: `</script><script>alert(1)//"`
// window_state.rs
#[test] fn the_environment_round_trips_and_old_files_load_as_local()  // a windows-open.json without the field
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-desktop --lib ipc:: scripts:: window_state::` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — expected: PASS. Then `~/.cargo/bin/cargo build -p mini` — expected: builds.
- [ ] **Step 5: Commit** `Desktop: a window is bound to an environment and loads its shell from that environment's endpoint`.

### Task 11: Notifications from a remote environment

**Files:**
- Create: `crates/mini-host/src/environments/notices.rs`
- Modify: `crates/mini-host/src/environments/manager.rs`
- Modify: `crates/mini-desktop/src/notifications/mod.rs:133` (`start`)
- Modify: `crates/mini-desktop/src/app.rs:528`

**Interfaces:**
- Consumes: `LinkClient::open` on `GET /api/v1/events`; `mini_host::delivery` types.
- Produces: `impl Manager { pub fn notices(&self) -> tokio::sync::broadcast::Receiver<RemoteNotice> }` with `pub struct RemoteNotice { pub env_id: String, pub env_name: String, pub title: String, pub body: String, pub open: serde_json::Value /* Route::view_open() of the server */ }`.
- Behaviour: while an environment is `Connected`, `notices.rs` holds one event stream to it and turns each delivery event the server would show as a native notification into a `RemoteNotice` (first step: read `delivery.rs` and `notifications/mod.rs` and record in a code comment which event name and fields that is). The desktop shows it with the environment's name as the subtitle; clicking focuses a window bound to that environment (opening one if none), then applies `open`. The client's own notification preferences decide whether it is shown; the server's decide whether it is sent. The stream is reopened after each reconnect; events missed while offline are not replayed.
- [ ] **Step 1: Write the failing tests** in `notices.rs`:

```rust
#[tokio::test] async fn a_server_delivery_event_becomes_a_remote_notice_with_the_environment_name()
#[tokio::test] async fn other_events_produce_no_notice()
#[tokio::test] async fn the_stream_is_reopened_after_a_reconnect()
#[tokio::test] async fn no_stream_is_held_for_an_environment_that_was_never_opened()
```

- [ ] **Step 2: Run** `~/.cargo/bin/cargo test -p mini-host --lib environments::notices` — expected: FAIL to compile.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected: 4 passed; `~/.cargo/bin/cargo build -p mini` builds.
- [ ] **Step 5: Commit** `Environments: the server's notifications are raised natively on the client`.
- [ ] **Step 6: Phase gate.** `pnpm typecheck && pnpm lint && tools/gate.sh --fast`; then by hand: two profiles on this machine (`MINI_HOME=/tmp/mini-a`, `MINI_HOME=/tmp/mini-b`), Relay on in A, add A in B by calling `POST /api/v1/environments` from B's devtools console (`fetch` with B's shell token), send `environment.switch` from the same console, confirm the remote shell loads. Stop for approval.

---

# Phase D: the shell, the terminal, the proof

### Task 12: Environment state in the shell

**Files:**
- Create: `ui/shell/src/state/mini.ts`
- Create: `ui/shell/src/state/environments.ts`
- Create: `ui/shell/src/state/environments.test.ts`
- Modify: `ui/shell/src/api/client.ts`

**Interfaces:**
- Produces:

```ts
// mini.ts — the one typed view of window.__MINI__ (existing inline casts are left alone)
export type MiniEnvironment = { id: string; name: string; kind: "local" | "remote" };
export type MiniGlobal = { token: string; hostUrl: string; desktop?: boolean; platform?: string; windowId?: string; runtimeId?: string; environment?: MiniEnvironment };
export const mini = (): MiniGlobal | undefined;
// client.ts
export type LinkState = { state: "connecting" | "connected" | "offline" | "revoked" } | { state: "mismatch"; message: string } | { state: "port-in-use"; port: number };
export type EnvironmentView = { id: string; name: string; kind: "local" | "remote"; address?: string; scope?: "full" | "read-only"; link: LinkState };
api.environments(): Promise<{ environments: EnvironmentView[] }>;
api.addEnvironment(link: string, name: string): Promise<EnvironmentView>;   // rejects with { code, message }
api.removeEnvironment(id: string): Promise<void>;
// environments.ts
export const environments: Signal<EnvironmentView[]>;
export const current: ReadonlySignal<MiniEnvironment>;        // mini()?.environment ?? { id: "local", name: "This Mac", kind: "local" }
export const currentLink: ReadonlySignal<LinkState>;          // the current environment's link, "connected" for local
export const environmentsAvailable: ReadonlySignal<boolean>;  // isDesktop() only; false in a browser over Relay
export function refreshEnvironments(): Promise<void>;          // polls every 5 s while a remote exists or the menu is open; every 2 s while current is not connected
export function switchEnvironment(id: string): Promise<{ ok: true } | { ok: false; code: string; message: string }>;  // postDesktop({type:"environment.switch", id}); resolves from window.__MINI_SHELL__.environmentResult
export function linkLabel(link: LinkState): string;            // "connected" | "connecting…" | "offline" | "pair again" | "update needed" | "port in use"
```

- These calls go through plain HTTP in `client.ts` (`req`), never through `RelayRpc`.
- [ ] **Step 1: Write the failing tests** in `environments.test.ts` (`// @vitest-environment happy-dom`, pattern: `ui/shell/src/pages/relay/indicator.test.ts`):

```ts
test("current is local when __MINI__ has no environment")
test("current reads the environment from __MINI__")
test("currentLink follows the list for a remote and is connected for local")
test("linkLabel maps each state", …)   // the six strings above
test("switchEnvironment posts environment.switch and resolves with the desktop's result")
test("switchEnvironment to the current environment posts nothing")
test("environmentsAvailable is false without the desktop bridge")
test("a failed refresh keeps the last list")
```

- [ ] **Step 2: Run** `pnpm --filter ./ui/shell exec vitest run src/state/environments.test.ts` — expected: FAIL, module not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command and `pnpm typecheck` — expected: 8 passed, no type errors.
- [ ] **Step 5: Commit** `Shell: environment list, current environment and link state as signals`.

### Task 13: The Environment switcher and the remote-window badge

**Files:**
- Create: `ui/shell/src/frame/EnvironmentMenu.tsx` (the list, the Add form, the badge)
- Create: `ui/shell/src/frame/environmentMenu.test.ts`
- Modify: `ui/shell/src/frame/Sidebar.tsx` (`ContextMenu` at line 55; header at 324; rail at 345)
- Modify: `ui/shell/src/sidebar.css`
- Modify: `ui/shell/src/frame/SidebarStatus.tsx:62`

**Interfaces:**
- Consumes: everything Task 12 produces.
- Produces: `export function EnvironmentList({ onClose }: { onClose: () => void })`, `export function EnvironmentBadge({ rail }: { rail?: boolean })`.
- Layout and copy (fixed by the spec's approved switcher):
  - Inside the "Switch workspace" popover, **above** the workspace list and only when `environmentsAvailable`: a group labelled `Environment`; one row per environment as a radio item, with the current one checked and each remote followed by `linkLabel(link)`; then a row `+ Add environment…`.
  - Choosing a row calls `switchEnvironment(id)`; on `{ok:false}` the row shows `message` and the menu stays open.
  - `+ Add environment…` swaps the group for a form: `Name` (required, at most 40 characters), `Pairing link` (required), buttons `Add` and `Cancel`, and the server's error `message` under the field on failure. On success the form closes and the new row is in the list; it is not switched to automatically.
  - Each remote row has a `Remove` action (kit menu item on the row's `…` button) that asks `Remove {name}? This Mini will need to be paired again to reconnect.` with `Remove` / `Cancel`. The current environment cannot be removed (item disabled).
  - `EnvironmentBadge` renders nothing when `current.kind === "local"`. Otherwise, in the sidebar header under the workspace name, and in `SidebarStatus` in rail mode: the environment's name and `linkLabel(currentLink)`, with `data-state` set to the link state for styling. When the state is `revoked` it adds the line `Pair this Mini again to reconnect.`; when `mismatch` it shows `message`.
  - Styling: CSS variables already in `sidebar.css` (`--sb-label3` for the secondary text); no new colours.
- [ ] **Step 1: Write the failing tests** in `environmentMenu.test.ts` (happy-dom; render with Preact's `render`):

```ts
test("the group is absent in a browser over Relay")
test("lists This Mac first, then remotes with their link labels, then Add environment…")
test("the current environment is the checked radio")
test("choosing a remote calls switchEnvironment with its id")
test("a failed switch shows the message and keeps the menu open")
test("Add rejects an empty name and an empty link without calling the API")
test("Add shows the server's message on failure")
test("Remove asks first and is disabled for the current environment")
test("the badge renders nothing for local")
test("the badge shows the name and state, and the re-pair line when revoked")
test("an environment name with markup is rendered as text")
```

- [ ] **Step 2: Run** `pnpm --filter ./ui/shell exec vitest run src/frame/environmentMenu.test.ts` — expected: FAIL, module not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command, `pnpm typecheck`, `pnpm lint` — expected: 11 passed, clean.
- [ ] **Step 5: Commit** `Shell: the Environment switcher above the workspace list and a badge in remote windows`.

### Task 14: The terminal reattaches by itself

**Files:**
- Modify: `apps/terminal/src/ptylink.ts` (`onClose`, lines 54 and 88)
- Modify: `apps/terminal/src/live.ts` (`LiveSession.bind`, line 343)
- Modify: `apps/terminal/src/App.tsx` (`attach`, line 165)
- Create: `apps/terminal/src/reattach.test.ts`
- Modify: `packages/dev.mini.terminal.minipkg` and `packages/catalog.json` (repacked by the project's pack command; this is the one task that commits `catalog.json`)

**Interfaces:**
- Produces: `LiveSession.reattach(link: PtyLink): void`; `PtyLink` reports `onClose(reason: "exit" | "lost")`, where `exit` means the server sent an `exit` message first.
- Behaviour: on `lost`, the session keeps its screen, shows a one-line `Reconnecting…` notice, and opens a new `PtyLink` to the same `/api/v1/ws/pty/{id}` after 250 ms, doubling to a 4 s cap, for as long as the tab is open. On attach the host replays scrollback: the session clears its screen before applying the replay so nothing is doubled, then removes the notice. If the new socket's first message is `exit`, or the upgrade is answered `404`, it stops and shows `This session ended while disconnected.` Keys typed while disconnected are dropped, not queued. `exit` never triggers a reattach.
- [ ] **Step 1: Write the failing tests** in `reattach.test.ts` with a fake `WebSocket` and fake timers:

```ts
test("a lost socket opens a new one to the same session id after 250 ms")
test("retries back off 250, 500, 1000, 2000, 4000, 4000 ms")
test("the replay replaces the screen instead of appending to it")
test("an exit message does not trigger a reattach")
test("a 404 on reattach shows the ended notice and stops retrying")
test("keys typed while disconnected are not sent after reattach")
test("closing the tab cancels the pending retry")
```

- [ ] **Step 2: Run** `pnpm --filter ./apps/terminal exec vitest run src/reattach.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement**, then repack the terminal package and the catalog with the command the last "Repack the catalog" commit used (`git show 99890eb8 --stat` and the progress log name it).
- [ ] **Step 4: Run** the test command, `pnpm typecheck`, `pnpm lint` — expected: 7 passed, clean.
- [ ] **Step 5: Commit** `Terminal: reattach to the session after the connection is lost`.

### Task 15: What a remote window must not offer

**Files:**
- Modify: `ui/shell/src/pages/library/drop.ts` (`readDrop`)
- Modify: `ui/shell/src/pages/library/FileDialog.tsx`
- Modify: `ui/shell/src/pages/settings/Workspaces.tsx`
- Create: `ui/shell/src/pages/library/drop.remote.test.ts`

**Interfaces:**
- Consumes: `current` from Task 12.
- Produces: `DropResult` gains `{ kind: "remote-unsupported" }`.
- Behaviour: in a remote window, dropping a file from the client's disk returns `remote-unsupported` and the Library shows `Installing from this computer isn't available in a remote environment. Type a path on {environment name} instead.` A typed path dropped as text still works (it is a server path). `FileDialog` and the workspace folder field show the helper line `Path on {environment name}` in a remote window. Local windows are unchanged.
- [ ] **Step 1: Write the failing tests**:

```ts
test("a dropped file in a remote window is remote-unsupported")
test("a file:// uri-list in a remote window is remote-unsupported")
test("a typed path dropped as text is still accepted in a remote window")
test("a dropped file in a local window behaves as before")
```

- [ ] **Step 2: Run** `pnpm --filter ./ui/shell exec vitest run src/pages/library/drop.remote.test.ts` — expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test command, `pnpm typecheck`, `pnpm lint` — expected: 4 passed, clean.
- [ ] **Step 5: Commit** `Shell: a remote window says paths are the server's and refuses a drop from this computer`.

### Task 16: End-to-end proof and the measurement repeat

**Files:**
- Create: `tools/spike/client-transport/real.mjs` (drives the real desktop pair instead of the mock)
- Modify: `tools/spike/client-transport/results/SUMMARY.md` (add a "Built transport" section)
- Modify: `docs/superpowers/specs/2026-11-24-remote-environments-design.md` (close the "left to the builder" items with what was found)

- [ ] **Step 1: Run the walk-through** on two profiles through a real Cloudflare tunnel, and record pass/fail for each line in `SUMMARY.md`:
  1. Add the environment by pairing link; the server's Relay › Devices lists this client.
  2. Switch a window to it; a second window stays on local; both work side by side.
  3. Open Notes, Files, Terminal and Agent; type in the terminal; run an agent turn.
  4. Cut the network for 5 s: the badge goes `offline` then `connected`; the terminal reattaches by itself.
  5. Quit and relaunch the client: the remote window comes back on the same environment with its shell `localStorage` intact (sidebar layout unchanged).
  6. Revoke the device on the server: the badge says `pair again` within 15 s.
  7. Read-only pairing: a write is refused with the server's message.
  8. A server-side notification appears natively on the client.
  9. `files.pick` and `host.webview` from an app in a remote window: record what happens today (spec section 5 expects the Relay fallback; if a native dialog opens on the server machine instead, write it up as a defect and stop for a decision; do not patch it in this task).
  10. A profile that never added an environment: `environments.json` does not exist, no port in 7430–7499 is bound, start-up time unchanged within noise.
- [ ] **Step 2: Repeat the spike's measurements** (home and poor link, two runs each) with the built transport; add the columns to `SUMMARY.md` beside the spike's "Proxy + local shell" column. Apply the decision rule: if "data down, whole session" is more than 15% above the spike's 1.3 MB, report it and propose zstd.
- [ ] **Step 3: Record** in the spec's "left to the builder" list what was decided for each item (stable origin, module reuse, frame layout and compression, file picking, native bridge with a newer server shell, build id, cache limits) and the two still-open questions (app opening slower with the combination; the Agent's 12 s first text on the poor link) with any new numbers.
- [ ] **Step 4: Final gate.** `pnpm typecheck && pnpm lint && pnpm test && tools/gate.sh --fast` — expected: all pass.
- [ ] **Step 5: Commit** `Remote environments: walk-through results and the transport re-measured on a real tunnel`. Stop for approval; do not merge.
