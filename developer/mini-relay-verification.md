# Mini Relay implementation and verification

Validated on the development Mac on November 14–15, 2026. Changes are confined to the
dedicated worktree. [Usage and client protocol](mini-relay.md) document the
public behavior; this record separates executed checks from remaining limits.

## Stage 2 enhancements — November 15, 2026

This section supersedes the stage-1 limitations below concerning memory-only
named tokens, full-only pairing, per-device management, CLI and endpoint
probing. The later sections retain the historical first-stage evidence.

Implemented capabilities:

- Locally encoded inline SVG QR using pinned `uqr`; independent `jsqr` tests
  decode the rendered SVG back to the exact invitation. Browser URL, native
  `mini://pair?url=...&token=...&expiresAt=...&scope=...`, and JSON copy helpers.
  No QR service, image URL or remote QR request; invitation expiry clears it.
- One-use scoped invitations (`full` / `read-only`) and non-secret per-device
  metadata: random ID, bounded safe label, created/last-seen/expiry timestamps,
  scope. GET `/api/v1/relay/sessions`; DELETE `/sessions/:id` revokes one device.
  Server-side route restrictions follow derived app credentials even on loopback.
  Read-only is a conservative allowlist, not arbitrary capability filtering.
- Revocation signals existing events/PTY/service sockets and invalidates descendant
  tokens and package asset grants. Other sessions stay connected. Transient
  connector reconnects preserve sessions; named retry at an unchanged origin
  preserves them. Stop, security-sensitive connection/token changes, and new
  Quick Tunnel origins revoke them. Full host restarts invalidate session tokens.
  Bulk revocation advances a host-owned generation before database cleanup;
  stale rows cannot revive if deletion fails. Permanent agent enrollment and
  approval require local authorization, preventing unlinked persistent tokens
  from being minted by a paired relay caller.
- Shell chrome indicator links to Mini Relay and reports state/session count.
  Auto-start runs after host listen. Preference-only updates preserve devices.
  Keep-awake owns `caffeinate -i -w <mini_pid>` and releases it when disabled,
  stopped, failed or the process exits; no power preferences are changed.
- Named token persistence reuses Mini's platform keystore through a shared backend
  with data protection. macOS uses Security.framework without secret command-line
  arguments. Profile paths namespace credential references; token values stay out
  of SQLite settings/API responses. Replacement creates a new item before retiring
  the old item. A copied profile can replace its token without deleting the source
  profile's item. Tests use the existing in-memory backend; weak key-file backends
  are rejected. Production signing identity still determines Keychain ACL strength.
- `mini relay status|start|stop|pair|test|sessions|revoke` uses the selected profile's
  local runtime/CLI bearer. `pair --scope read-only`, `--profile DIR`, `MINI_HOME`,
  and JSON output are supported. Proxy discovery/redirects are disabled and API
  errors do not echo response bodies or credentials.
- Native POST `/api/v1/relay/warp/test` diagnoses the documented outside-tunnel
  WARP check endpoint on TCP/UDP 443; it does not implement authenticated WARP
  traffic routing. Management routes remain unavailable through the public gateway;
  generic settings omit/reject reserved `relay.*` keys.

Implementation additions: `relay/credentials.rs`, `power.rs`, `lifecycle_tests.rs`,
`warp.rs`, `warp_tests.rs`, CLI `src/relay.rs` / `tests/relay.rs`, relay UI pairing,
SVG QR, session list, status hook and indicator components/tests. Stage-1 host,
authentication, gateway and shell integration were extended in place. `uqr` is a
runtime dependency; `jsqr` is test-only. Axum's `original-uri` feature preserves
the route prefix for scope checks in nested routers.

### WARP evidence and exact boundary

Artifacts are under `target/relay-stage2/`, including the detailed
`warp-investigation.md`, source URLs/hashes, static binary metadata and corrected
DYLD experiment output. No native binary, daemon configuration or credential was
modified. The installed cloudflared 2026.10.0 arm64 binary is ad-hoc signed without
hardened runtime. Version-matched Go 1.27.1 wrappers use libc trampolines; an owned
loopback readiness request successfully logged `connect` interception and exited
zero. This is narrow runtime evidence, not proof of a production edge socket
router. The first experimental passthrough shim recursed and crashed its own child;
the corrected experiment succeeded. No shim is shipped or loaded by Mini.

Stock cloudflared creates direct TCP/UDP edge sockets on port 7844; proxy variables
do not configure these dialers. Reliable routing would need correct nonblocking
TCP, UDP ancillary data, QUIC, IPv6, reconnect and supported-build behavior plus an
authenticated user-space WARP backend. None was established end-to-end. The
installed WARP daemon is hardened and is not used by this implementation.

The bounded official consumer documentation search found CLI registration but no
supported raw consumer registration API/schema. No registration or credentials
were created/reused. WireGuard (including BoringTun) requires keys/peer config and
packet/network-stack integration. MASQUE requires authenticated extended CONNECT,
IP datagrams/capsules and configuration. A TLS/h3 handshake alone supplies none.
Sources: [consumer setup](https://developers.cloudflare.com/warp-client/get-started/linux/),
[Cloudflare MASQUE design](https://blog.cloudflare.com/masque-building-a-new-protocol-into-cloudflare-warp/),
[BoringTun](https://github.com/cloudflare/boringtun),
[CONNECT-IP RFC 9484](https://www.rfc-editor.org/rfc/rfc9484.html),
[cloudflared TCP](https://github.com/cloudflare/cloudflared/blob/2026.10.0/edgediscovery/dial.go),
[cloudflared QUIC](https://github.com/cloudflare/cloudflared/blob/2026.10.0/connection/quic.go),
[Darwin wrappers](https://github.com/golang/go/blob/go1.27.1/src/syscall/zsyscall_darwin_arm64.go).

The integrated native diagnostic reached `162.159.197.3:443` with verified TLS
for `engage.cloudflareclient.com`: HTTPS returned **403 in 161 ms**. QUIC failed
with peer cryptographic-handshake error 40 in **30 ms**; the reason for rejection
is not established. It is not evidence that UDP was blocked. The explicit live
test passed because it checks truthful results, not because both transports
succeeded. `scope=endpointConnectivityOnly`, `authenticatedTunnel=false`, and
`cloudflaredRouted=false` are invariant. See `warp-integrated-live.log` and the
[official endpoint description](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/firewall/#connectivity-checks).
The probe uses existing routing; an active system VPN may carry its sockets.
No WARP-disabled or blocked-7844 bypass success is claimed.

### Stage 2 verification

All stage-2 logs below are in this worktree's `target/relay-stage2/`.
Interim failures remain there; the final logs identify the verified result.

| Command/check | Final result | Evidence |
|---|---|---|
| `pnpm typecheck` | Passed workspace TypeScript checks | `typecheck-final.log` |
| `pnpm build` | Passed frontend/package builds | `build-final.log` |
| `pnpm test` | 4,226 passed, including 1,080 shell tests | `js-tests-final.log` |
| `cargo check --workspace --locked` | Passed | `workspace-check-final.log` |
| `cargo test -p mini --locked` | 31 passed, including six relay CLI tests | `cli-tests-final.log` |
| `cargo test -p mini-host --lib relay:: --locked` | 50 passed; three network tests ignored in ordinary run and run separately below | `relay-tests-final.log` |
| `cargo test -p mini-host --test service --locked` | Four passed, including parent-token revocation with another socket still usable | `service-tests-final.log` |
| Live `cloudflare_live_all_protocols` | Passed UDP, TCP, HTTP/2, HTTP/3 and Auto | `dns-live.log` |
| Live `public_quick_tunnel_ui_api_and_websocket` | Passed in 23.03 seconds | `public-quick-final.log` |
| Live `live_warp_endpoint_connectivity` | Passed truthful-result assertions; HTTPS reachable, QUIC handshake failed as detailed above | `warp-integrated-live.log` |
| `cargo build -p mini --locked` | Debug binary rebuilt after frontend build | `native-debug.log` |
| `cargo build -p mini --release --locked` | Release binary rebuilt after frontend build | `native-release.log` |
| Both rebuilt binaries serving disposable local profiles | CLI status, sessions and stop passed; both hosts shut down cleanly | `native-binary-smoke.log` |
| `git diff --check` | Passed | Final working-tree check |

ESLint is not configured in this workspace. Focused UI tests also decoded actual
SVG QR output and exercised expiry, indicator polling and cancelling deferred
start/restart requests. The live public test verified anonymous denial, pairing,
HTML/JavaScript assets, authenticated API/events, read-only action/terminal denial,
metadata redaction, and individual revoke closing events while preserving a
second device. Auto transport fell back from QUIC timeouts to HTTP/2 on 7844;
this was not WARP overlay traffic.

The broader `cargo test -p mini-host --locked` reproduced the previously recorded
`schedule_catchup::catch_up_true_and_false_override_the_default_and_survive_an_update`
failure (`left: 1`, `right: 0`). No scheduler source was changed. Repeating with
only that test excluded passed **478 tests**, with five ignored and one filtered
out (`host-tests.log`, `host-tests-excluding-known-failure.log`). The unfiltered
host suite is therefore not reported as fully passing.

The correctness review preceded the simplification review. All applicable
findings were fixed: service socket lifetime, remote permanent-agent enrollment,
fail-closed bulk revocation, slow-start cancellation, indicator test timing/types,
and copied-profile credential replacement. See `backend-review.md`,
`ui-cli-review.md`, and `final-review-resolution.md`. Tests model a failed token
DELETE by restoring a stale row; no physical disk fault was injected.

The before/after snapshots compare byte-for-byte equal:

| Read-only OS command | Bytes | SHA-256 of both snapshots |
|---|---:|---|
| `scutil --dns` | 1,668 | `356865c342e54013a559be8da77c8d92ef6c5215b7e541d35fecb7b9173763cd` |
| `networksetup -listallnetworkservices` | 129 | `bfca92748aa0078f3d0c2601f25d2ae4880e3e4d89c8c5c5390e713009949204` |

Files: `dns-before.txt`, `dns-after.txt`, `services-before.txt`, `services-after.txt`.
No OS networking, system power preference or installed WARP configuration was
changed. The keep-awake lifecycle/reap tests exercised only owned assertions.

The launcher stamp `target/release/.mini-built-from` equals the source fingerprint
captured before and after successful native builds:
`b35795873a35c997f628a511409931dfb9b4b337c8191953373b9ca1c85d3a3a`.
`final-artifacts.txt` records sizes and SHA-256 for both deliverables:

- `target/debug/mini`: `197ba9290d861b1b7bd0d8c21884027c95cb93352ccc6fa7aed854317f9a0532`
- `target/release/mini`: `314fdb8070f78d5944f0517771fd00114c1186eda9036df05b39bae9b468c388`

Remaining verification limits: no live named-tunnel account/reconnect test,
production Keychain item/ACL test, physical mobile scan or visual browser QA.
Named retry continuity and secure persistence use deterministic lifecycle and
in-memory-keystore tests; binary smoke profiles use isolated weak key-file stores
and do not save named tokens. Native links/JSON are exports for future clients,
not OS protocol registration. Authenticated WARP tunneling and cloudflared routing
remain unsupported, as explained above.

## Architecture and changed files

All relay implementation paths below are relative to `crates/mini-host/src/relay/`.

| New file | Responsibility |
|---|---|
| `mod.rs` | Host-owned service, lifecycle, persisted non-secret configuration, management routes, cancellation |
| `config.rs` | Validated configuration and defaults |
| `gateway.rs` | Same host router behind pairing/authentication; Host/Origin checks, streaming, sandbox asset grants |
| `sessions.rs` | One-use pairing, expiring sessions, package-scoped asset credentials, revocation |
| `sandbox.rs` | macOS named-connector network sandbox; fail closed elsewhere |
| `dns.rs` | Native UDP, TCP, DoH HTTP/2 and HTTP/3; explicit-mode and fallback semantics |
| `dns_tests.rs` | DNS validation, failure/fallback, CNAME and live protocol tests |
| `tunnel.rs` | Owned connector process, logs, readiness, protocol selection, stop/reap |
| `bootstrap.rs` | Native official binary discovery/download with pinned SHA-256 verification |
| `provisioning.rs` | Bounded localhost Quick Tunnel provisioning through scoped-DNS HTTPS |
| `tunnel_tests.rs` | Process lifecycle, arguments, logs, bootstrap regressions |
| `tests.rs` | Management, pairing, full gateway routing, sandbox module assets, SSE and WebSockets |
| `session_tests.rs` | Events/PTY expiry and startup abort/Stop cancellation |
| `live_tests.rs` | Disposable-profile public Quick Tunnel test |
| `TUNNEL.md` | Investigated connector constraints and official source references |

Other new files:

- `ui/shell/src/pages/relay/index.tsx`: shared trusted shell panel, status polling,
  configuration, DNS test, pairing and diagnostics.
- `ui/shell/src/pages/relay/model.ts`: shared UI contract and validation.
- `ui/shell/src/pages/relay/relay.test.ts`: 11 UI regression tests.
- `developer/mini-relay.md` and this file: usage, client protocol and evidence.

Modified files:

- `Cargo.lock`, `crates/mini-host/Cargo.toml`: native DNS/HTTP3, provisioning and
  archive dependencies. `pnpm-lock.yaml` is unchanged.
- `crates/mini-host/src/lib.rs`, `state.rs`: service ownership, full host-router
  registration and shutdown cleanup.
- `crates/mini-host/src/auth.rs`, `api.rs`, `ws.rs`: app credentials inherit the
  issuing shell session's expiry/revocation; established sockets revalidate.
- `ui/shell/src/api/client.ts`: existing authenticated shell request methods.
- `ui/shell/src/pages/index.ts`: palette-launchable core `relay` page.
- `ui/shell/src/pages/settings/index.tsx`, `search.ts`, `search.ui.test.ts`:
  Settings section and search/navigation integration.

## Executed checks

Logs are local validation artifacts under `/tmp`; they are not committed.

| Check | Result | Evidence |
|---|---|---|
| `pnpm typecheck` | Passed across workspace | `/tmp/mini-relay-typecheck-final.log` |
| `pnpm build` | Passed; bundle-size/mixed-import warnings | `/tmp/mini-relay-build-final.log` |
| `pnpm test` | 4,202 tests passed, including 1,056 shell tests | `/tmp/mini-relay-js-final.log` |
| `cargo check --workspace --locked` | Passed | `/tmp/mini-relay-workspace-check.log` |
| `cargo build -p mini --locked` | Passed, including native desktop dependencies | `/tmp/mini-relay-native-build.log` |
| `cargo test -p mini-host relay:: --lib --locked` | 30 passed; two opt-in network tests ignored | `/tmp/mini-relay-final-regressions.log` |
| Host suite excluding the known schedule failure below | 457 passed; network/doc tests ignored | `/tmp/mini-relay-host-final.log` |
| Native live DNS test | UDP, TCP, HTTP/2, HTTP/3 and Auto passed | `/tmp/mini-dns-validation-live.log` |
| Public Quick Tunnel, HTTP/2 connector + HTTP/3 DNS | Passed | `/tmp/mini-relay-public-propagation.log` |
| Public Quick Tunnel, Auto connector + HTTP/3 DNS | Passed | `/tmp/mini-relay-public-auto.log` |
| Clippy, mini-host all targets, `--no-deps` | Completed; existing warnings remain; none in relay files/new auth code | `/tmp/mini-relay-clippy-final.log` |
| New Rust module formatting and `git diff --check` | Passed | Executed locally |

No ESLint configuration was found. Strict Clippy with `-D warnings` is not clean:
existing `mini-contract` warnings block it. The unfiltered host suite is also not
green: `schedule_catchup::catch_up_true_and_false_override_the_default_and_survive_an_update`
fails at its zero-total-runs assertion (one run is observed). It reproduced in
isolation, and no schedule implementation/test files were modified. See
`/tmp/mini-relay-schedule-recheck.log`. The 457-test run used
`--skip catch_up_true_and_false_override_the_default_and_survive_an_update`.
The final cancellation-only change was then checked by the relay regression run.

One provisioning shutdown assertion failed once because a new TCP connection
succeeded immediately after shutdown. Its isolated rerun and subsequent full
relay runs passed; Axum's source drops the listener before shutdown completes.
The single failure's cause was not established. No claim of a fully flake-free
test suite is made.

The public test traversed Cloudflare HTTPS with valid certificates, denied an
anonymous API request, exchanged a pairing code, fetched shell HTML/JavaScript,
retrieved only the paired bootstrap token, called the authenticated status API,
and completed a WebSocket upgrade/hello. It used a disposable profile and stopped
the owned connector afterward. Public hostname propagation was awaited using
the native DNS engine. These are transport/API checks, not visual browser tests.

The local gateway test also streams SSE without buffering and loads an opaque
app's HTML, module and imported chunk without cookies/API credentials, while
rejecting other-package assets. Separate tests exercise real macOS sandbox
denial of other localhost ports, short-lived events/PTY sessions, app-token
revocation, child reaping, and cancellation during preparation or while queued.

Both required reviews were applied in order: thermo-nuclear code-quality review,
then ponytail-review. Four blocking findings were addressed: remote named-ingress
bypass, opaque module authentication, established socket expiry, and cancellation
state/lifecycle. Redundant pairing cleanup was removed. A final review added
parent-session linkage for app credentials and closed the queued-Stop race.

## System configuration and remaining limits

Before/after snapshots were byte-identical:

- `scutil --dns`: SHA-256
  `356865c342e54013a559be8da77c8d92ef6c5215b7e541d35fecb7b9173763cd`.
- `networksetup -listallnetworkservices`: SHA-256
  `bfca92748aa0078f3d0c2601f25d2ae4880e3e4d89c8c5c5390e713009949204`.

Evidence: `/tmp/mini-relay-dns-{before,after}.txt` and
`/tmp/mini-relay-services-{before,after}.txt`. No system DNS/network/WARP settings
were changed. Installed WARP was connected during live tests, so these results
do not establish success with WARP disabled or on an IP-blocked network.

The implementation provides scoped DNS, scoped provisioning, and encrypted
Cloudflare Tunnel traffic. It does **not** provide a native WARP/WireGuard/MASQUE
traffic overlay or blanket routing for every Mini app. Ancillary cloudflared
lookups and binary bootstrap can still use system DNS. IPv6 resolver selection
is implemented but not separately validated against a live IPv6-only network.

Named-mode account/domain credentials were not supplied, so no real named tunnel
or public SSE session was exercised. Named mode currently requires macOS's
process sandbox and a dashboard ingress targeting Mini's dedicated gateway;
other platforms fail closed. Quick Tunnels cannot supply Cloudflare SSE support.
Named tokens are memory-only and need re-entry after restart. No phone browser,
visual UI, Android or iOS application was exercised; the documented pairing and
transport conventions are ready for those clients to integrate.

## Follow-up: reported Quick Tunnel failure, November 14 evening

Investigation and build artifacts for this follow-up are under
`target/relay-investigation/` in the dedicated worktree (ignored by Git).

The user's saved configuration was Quick, scoped HTTP/3 DNS, Auto tunnel
transport. The release executable was built at 23:01:58 IST, after the shell
assets at 23:00:14; its launch was logged at 23:01:59. The original persistent
Mini log contains no relay errors: connector diagnostics were held only in
memory and disappeared on exit. Consequently the exact error from that user
session cannot be recovered, and stale artifacts are not established as the
cause of that session.

Reproduction with that executable and configuration successfully provisioned a
hostname, then repeatedly logged `Failed to dial a quic connection: failed to
dial to edge with quic: timeout: no recent network activity`. Explicit HTTP/2
connected; Auto eventually recovered to HTTP/2 as well. The connector's default
eight edge-address retries delay protocol fallback independently of `--retries`.
Mini now supplies `--max-edge-addr-retries 1`, allowing a second edge attempt
before falling back. Explicit QUIC remains explicit. Optional prechecks are
disabled through the child environment; their repetitive messages no longer
evict useful diagnostics. Scrubbed connector messages and preparation failures
now reach Mini's rotating persistent log, and preparation errors retain their
cause chain after scrubbing.

The old launcher stamp combined HEAD with a count of modified tracked files.
It missed further edits to dirty files and newly added relay sources. The new
`scripts/build-fingerprint.mjs` hashes source inputs including untracked files
and deletions, excluding generated outputs. The launcher honors
`CARGO_TARGET_DIR` and writes the stamp only after a successful build. Fixture
checks covered unchanged inputs, same-count edits, untracked additions and
deletions, generated files, custom target paths, and failed builds.

Current checks passed: workspace `pnpm typecheck`, `pnpm build`, all 1,056 shell
tests, `cargo check --workspace --locked`, debug and release native builds, and
30 relay regression tests (two opt-in live tests ignored in that run). No
ESLint configuration exists. Both required review passes were applied in order
to the follow-up changes; no further actionable findings remained.

Public transport tests passed with scoped HTTP/3 DNS + Auto (19.3 seconds to
registration, after two QUIC timeouts and HTTP/2 fallback), scoped HTTP/3 DNS +
HTTP/2 (7.8 seconds), and system-DNS connector startup + Auto (6.1 seconds).
Each checked anonymous API denial, pairing, shell HTML/JavaScript, session
bootstrap, authenticated API access, and WebSocket hello. Their public client
uses scoped DNS; see `desktop-e2e.log` for the separate ordinary system-DNS
client check against the rebuilt desktop release. The official 2026.11.0 arm64
archive was also downloaded, matched the pinned SHA-256, and its extracted
binary executed successfully. Existing Homebrew cloudflared 2026.10.0 was used
by Mini; there was no bootstrap or quarantine failure in reproduction.

Cloudflare WARP remained Connected/healthy. Its actual daemon log at
`/Library/Application Support/Cloudflare/cfwarp_service_log.txt` shows healthy
DNS throughout 17:25–17:38 UTC (22:55–23:08 IST); connection statistics show a
continuous HTTP/3 MASQUE session. `~/Library/Logs/warp_preview.log` belongs to
the Warp terminal app, not Cloudflare WARP. Direct-interface socket probes
could reach the DHCP DNS resolver and resolve tunnel SRV/TXT records, but failed
against public DNS and TCP/UDP tunnel ports. WARP filtering remained active,
so these probes do not establish a WARP-disabled or ISP-only result.

The before/after `scutil --dns` and network-service-list snapshots are identical
(the same hashes recorded above). No system DNS, routing, or WARP setting was
changed. **WARP-disabled success and an app-owned WARP/MASQUE/WireGuard overlay
remain unimplemented/unverified.** Stock cloudflared's edge sockets bypass
HTTP/SOCKS proxy environment variables; adding a local proxy alone would not
meet that requirement. The current fixes address the reproduced slow protocol
fallback and diagnostics/launch correctness, not blocked TCP and UDP 7844.
