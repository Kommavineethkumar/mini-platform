# Relay transport and request efficiency

The full Mini shell uses the same application interfaces locally and through
Relay. Remote JSON requests can share a WebSocket instead of opening another
HTTP request for every operation. Poll elimination also reduces the number of
operations the host executes.

## Transport

`/_relay/rpc` exists only on the Relay listener. Its upgrade and every operation
pass through `gateway::guard`; operations enter the existing host router. The
socket fixes its credential and origin at connection time. App tokens retain
their capability, surface, instance, expiry, parent-token and read-only checks.
Session revocation closes the connection.

The server starts with `{type:"hello",protocol:1,maxInFlight:16,maxBody:1048576}`.
A request is `{id,method,path,body?,instance?}`; its response is `{id,status,body}`.
Responses can arrive out of order. `status:0,code:"use_http"` means the operation
was refused before dispatch and can safely use HTTP. Other failures never permit
automatic write replay. A response deadline leaves the dispatched operation
running and holding its concurrency permit until execution completes.

The shell and SDK use the same `RelayRpc` client for JSON requests on remote
HTTPS browser origins. Local HTTP, raw fetches, streaming, file transfers,
long model/process operations, and fetch overrides retain HTTP behavior. A
connecting, unavailable, incompatible or saturated socket uses HTTP immediately.
Sent writes report an unknown outcome if the response is lost. Token renewal
retires the old connection. Socket retries happen on demand with backoff and a
circuit breaker; no periodic connection poll is added.

Sidebar refreshes and remote shell-state writes use the shared request client.
`GET /api/v1/sidebar?context=current`, `GET /api/v1/data-protection/status` and
`PUT /api/v1/remote/shell-state` therefore use RPC once its hello has arrived.
The latter two are exact method/path exceptions to HTTP-only route families;
neighboring remote-control and data-protection operations keep their existing
transport restrictions. Shell-state writes retain their Relay session binding.

## Avoided work

- Successful KV writes emit `storage.changed` with the app, workspace and key,
  without stored values. Failed compare-and-swap operations and reads emit no
  invalidation. Existing app event visibility restricts delivery.
- Browser coalesces tab invalidations and schedules snoozes by their deadlines.
  It retains focus-presence and fenced page-ownership heartbeats. A slow fallback
  and reconnect reconciliation cover old hosts and missed notifications.
- Focus renders its countdown locally from the host's relative remaining time,
  so clock differences between devices do not change the display. Storage events,
  reconnect, visibility, completion and a slow fallback reconcile host state.
- Shell settings refreshes target the apps named by an event burst. Concurrent
  reads share one request, and repeated iframe initialization shares its result.
- The lock watcher follows host events and uses a slow visible safety check;
  local idle/sleep detection continues at its original cadence.
- Successful static code assets retain the upstream cache lifetime in a private
  browser cache. Credentials, HTML, API responses, development assets and errors
  retain `no-store`.

## End-to-end verification

Run `pnpm build` from the repository root, then rebuild the host with
`cargo build --release -p mini --locked`. The binary embeds the shell and catalog,
so using an old binary does not test the new build.

```sh
CHROME="/path/to/Chrome for Testing" node tools/e2e/relay-efficiency.e2e.mjs \
  --binary target/release/mini --expect-rpc \
  --idle-ms 30000 --out /tmp/mini-relay-verification
```

The harness starts a disposable profile, real host, public Quick Tunnel and fresh
browser contexts. It installs packaged apps, pairs through the actual page,
loads the full shell, exercises Focus start/pause/resume/cancel and Notes
create/read, disconnects and reconnects, checks read-only and derived-token
denials, revokes one session, and verifies other sessions remain usable. It
cleans up its own browser, host and connector. `--packages-dir` selects a matching
package set when comparing preserved builds.

With `--expect-rpc`, an additional regression phase waits for the shell's RPC
hello, creates a pinned note to trigger a sidebar refresh, dispatches window
focus to refresh data-protection status, and switches apps to push shell state.
It requires successful correlated RPC replies for all three routes, no pending
requests, no errors or HTTP fallbacks, and zero matching HTTP requests during
that phase. An open socket alone does not satisfy the check.

Artifacts include checks, per-phase request/response counts, WebSocket frame
counts and payload sizes, and scrubbed logs. Credentials and request bodies are
not persisted. HTTP header sizes were unavailable in the browser used for the
recorded runs; WebSocket payload sizes also omit wire framing. They must not be
presented as total network bandwidth.

## Recorded verification — 2026-11-17

The baseline preserves the preexisting persistent-link and remembered-device
changes. Both builds used Chrome for Testing 156 and passed all 14 real-browser
checks. The system Chrome 157 exited after roughly 31 seconds even on a blank
page, so its interrupted run was excluded from comparison.

In one matched functional run per build:

| Fixed idle window | Baseline HTTP API requests | Optimized HTTP API requests | Optimized outbound WebSocket messages |
| --- | ---: | ---: | ---: |
| Browser open, 30 seconds | 120 | 0 | 62 |
| After app interactions, 30 seconds | 69 | 0 | 36 |

Neither idle window had failed HTTP API requests. WebSocket updates remained
active. These observations establish the exercised behavior and request counts;
they are not CPU, latency or general bandwidth benchmarks.

The live public tunnel test separately passed pairing, shell assets, API/events,
read-only denial, metadata redaction and individual revocation. Host tests passed
381 cases with five opt-in cases ignored; capability tests passed 158 cases.
Workspace typechecking and builds passed. The complete JavaScript workspace suite
passed with `pnpm -r --workspace-concurrency=1 test`, including SDK 815, Browser
900, Focus 35 and shell 1728 tests. No ESLint configuration is present.

One existing Browser handoff test missed its fixed 40 ms completion assertion
under the parallel workspace run. It passed alone and in the complete serial
run. The release build also reported the local toolchain's unavailable LLVM
library during optional debug stripping; compilation and executable startup
succeeded. No optimization source produced a compiler error.

Review used Opus 5.5, Sonnet 5.5, GPT 6.1 Terra and GPT 6.1 Sol. The strict quality
review preceded the simplicity review. Fixes cover long snooze timer overflow,
HTTP-only URL compatibility, clock skew, operation survival after transport
deadlines, and bounded socket writes. Existing permission and resource limits
were retained during simplification.

The shell-route follow-up passed all 15 public Relay browser checks using a
freshly rebuilt host and Chrome for Testing 156. Its dedicated regression phase
recorded one successful sidebar read, two successful protection-status reads,
and one successful shell-state write over RPC. Every request had a successful
correlated reply, with zero matching HTTP requests, HTTP fallbacks, errors or
pending responses in that phase. Reconnect, read-only denial and session
revocation also passed. The socket test verifies that a shell-state write is
isolated from a second paired session and that neighboring routes remain
HTTP-only.

Follow-up checks passed workspace typechecking, workspace Rust checking, the
release build, all 1731 shell tests, all 62 SDK transport tests and all 382 host
tests (five opt-in tests ignored). Both follow-up reviews found no required
changes. Initial connection and recovery can still use HTTP until RPC is ready;
the rebuilt host and a reloaded remote page are required to use the new code.

The original Relay work remains uncommitted alongside this change because the
features share the gateway and session paths. No existing work was discarded or
pushed independently.
