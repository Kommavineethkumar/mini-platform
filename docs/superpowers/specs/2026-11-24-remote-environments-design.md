# Remote environments — design

Status: draft, awaiting Vinny's approval. Transport choice is backed by a measured spike (branch
`spike/mini-client-transport`, `tools/spike/client-transport/`, results in `results/SUMMARY.md`).

Code paths below come from this session's survey of the repo. Treat them as pointers and confirm line-level detail
when planning.

## Intent

A Mini desktop can act as the **client** of another Mini that does the real work (the **server**). The person adds
the server as an **environment**, and switches between environments: the local one, and any number of remote ones.
While a remote environment is open, the window shows that server's workspaces, apps, files, terminals and agents, and
everything runs on the server. The client is the screen, keyboard and speakers.

Why: one powerful or always-on machine does the work; a laptop or a second desk uses it with the feel of the native
app instead of a browser tab, on links that are not always good.

Decided by Vinny in conversation:

- Environments are separate and switchable, local included, several remotes allowed.
- What the client shows must match the server **inside that environment only, while connected**. The local
  environment is never changed by a remote one.
- Exact parity of patches and customisations is **not** required; the product may say some may not be synced.
- Pick the transport by measurement: performance, bandwidth, latency.

## Goals, non-goals, anti-goals

Goals

1. Add, name, switch and remove environments from the desktop app.
2. A remote environment feels like local Mini on a home link and stays usable on a poor one.
3. Low bandwidth and few connections; quick, predictable recovery after a drop.
4. The server stays the single owner of data, permissions and app versions.

Non-goals (this version)

- Copying a server's apps, settings, rules or patches into the local environment, or the reverse.
- Working on a remote environment while offline.
- A direct same-network path that skips the Relay tunnel. Proposed as a later phase (my call, not yet confirmed).
- Installing a `.minipkg` from the client's disk into a remote environment by drag and drop (it passes a local
  `file://` path today, `ui/shell/src/pages/library/drop.ts`). My call; say so if this must be in.
- Mobile clients. They keep using the Relay browser path.

Anti-goals

- A second copy of the server's data on the client.
- A loopback port on the client that any local process can use to reach the server.
- Two behaviours for apps (local and remote). Apps must not need to know.

## What exists today

- One process hosts everything: `mini-desktop` starts the host in-process and opens a native webview on
  `http://127.0.0.1:{port}/` (`crates/mini-desktop/src/app.rs`, `crates/mini-host/src/lib.rs`). The shell learns its
  host from `window.__MINI__ = { token, hostUrl, desktop, platform, windowId, runtimeId }`.
- The shell and SDK already work against a non-loopback host: all traffic is HTTP, SSE and WebSocket
  (`ui/shell/src/api/client.ts`, `sdk/js/src/http.ts`).
- **Mini Relay** already publishes a server through a Cloudflare tunnel to a browser: pairing codes, sessions with
  `full` / `read-only` scope, remembered devices, a gateway that checks the public host and rewrites the CSP, and a
  `/_relay/rpc` WebSocket that multiplexes small JSON calls (`crates/mini-host/src/relay/`, `sdk/js/src/relayRpc.ts`).
- There is no notion of "environment", no client mode in the desktop, and no way to point the desktop window at
  another host.
- The shell is compiled into the binary (`crates/mini-host/src/assets.rs`). Apps are stored per profile under
  `packages/{id}/{version}/` with a recorded SHA-256.
- Some state lives only in the shell's `localStorage`, which is tied to the origin the shell was loaded from.

## Approaches, and what the spike measured

Three ways for the client to talk to the server were prototyped and run through one scripted session (load the shell,
open Notes, Files, Terminal and Agent, type in a terminal, a 60 KB terminal burst, a streamed agent reply, idle, a
5 s link cut, a reload). Each ran twice over three simulated links: fast (5 ms), home (40 ms, 20 Mbit/s) and poor
(150 ms, 2 Mbit/s, 1% loss). A fourth run combined the first with a locally served shell.

1. **Server's shell loaded directly** (what a Relay browser does). Least work. Most data, most connections.
2. **Local proxy, one multiplexed compressed connection.** Most new code. One place to add compression, caching and
   reconnection.
3. **Local shell, everything else straight to the server.** Fast first load. Many connections, little saved.
4. **2 + local shell files** (the combination).

Home / poor link, mean of two runs:

| Measure | 1 direct | 2 proxy | 3 local shell | 4 proxy + local shell |
|---|---:|---:|---:|---:|
| First shell load | 1.6 s / 6.1 s | 1.6 s / 5.7 s | 1.2 s / 3.1 s | 1.1 s / 2.3 s |
| Open four apps | 1.4 s / 8.8 s | 1.5 s / 7.7 s | 2.1 s / 9.7 s | 1.8 s / 9.2 s |
| Terminal key echo, median | 53 / 170 ms | 55 / 169 ms | 54 / 170 ms | 55 / 170 ms |
| Agent reply, first text | 3.5 s / 12.3 s | 3.2 s / 11.9 s | 3.3 s / 12.3 s | 3.4 s / 12.3 s |
| Down, whole session | 2.7 / 2.7 MB | 1.8 / 1.8 MB | 2.2 / 2.3 MB | 1.3 / 1.3 MB |
| Up, whole session | 269 / 299 KB | 194 / 220 KB | 265 / 292 KB | 192 / 218 KB |
| Connections opened | 20 / 23 | 2 / 2 | 19 / 20 | 2 / 2 |
| Reachable after a drop | 139 / 470 ms | 234 / 567 ms | 135 / 470 ms | 237 / 727 ms |

Reading

- **Latency is a tie.** Key echo follows the link's delay. No transport changes it.
- **Bandwidth: 4 is lowest**, about half of 1 on the way down and about 27% less on the way up, over one connection.
- **First load: 4 is fastest** on slow links.
- **Opening apps is 0.3 s (home) to 1.5 s (poor) slower in 4 than in 2.** Cause not established. Two runs per cell is
  too few to rule out noise, and the app files are the part a persistent cache (below) removes.
- **Recovery after a drop costs the proxy about 100 to 250 ms more.**

**Picked: 4**, the local proxy with the shell served locally when it matches.

Limits of the evidence: two runs per cell; a simulated link with no Cloudflare in the path; raw TLS rather than a
WebSocket; a mock model; Chrome for Testing rather than the desktop's webview; in-memory caching only (it recorded no
hits, so the saving is from compression, not caching). The poor-link idle figure in the summary is not a true idle
reading and is not used here.

## Design

### 1. Environments (client)

- An environment is `{ id, name, kind: local | remote, address, scope, lastConnectedAt }`. Local always exists and
  cannot be removed. Remote ones are stored in the client's profile; the device credential is kept in the OS keystore
  through `mini-seal`, never in the database or in `localStorage`.
- Adding one: the person pastes the server's Relay link or pairing code (the same thing a browser would use). The
  client redeems it as a **remembered device**, so the server lists it under Relay → Devices and can revoke it there.
  Scope (`full` / `read-only`) is whatever the server granted.
- Each open window is bound to one environment. Switching changes the current window; other windows keep theirs.
  (My call. The alternative, one environment for the whole app, makes side-by-side local and remote impossible.)
- Local is built in and special-cased: it loads from the in-process host exactly as today and needs no record or
  migration. Someone who never adds a remote environment sees no change. (My call.)

Switcher, proposed (not yet seen by Vinny):

```
┌ Environment ──────────────────┐
│ ● This Mac                    │
│ ○ Studio Mini      connected  │
│ ○ Build box        offline    │
│ ───────────────────────────── │
│ + Add environment…            │
└───────────────────────────────┘
```

It sits above the existing workspace switcher in the sidebar, because an environment contains workspaces. A remote
window shows the environment's name and link state at all times, so it is never mistaken for the local one.

### 2. Local endpoint (client)

- For each connected remote environment the client host opens a loopback listener and the window loads the shell
  from it, exactly as it loads the local shell. `window.__MINI__.hostUrl` is that address. The shell and apps are
  unchanged and do not know the server is remote.
- No other local process may use the listener to act on the server (my call on the mechanism):
  - The client host, in Rust, holds the device credential and asks the server for the session's shell token over the
    link. The desktop puts that token into its own window through `window.__MINI__`, the way the local token arrives
    today. The listener has **no** route that hands a token to a caller.
  - Every API call, stream and socket needs a bearer token the server accepts, as it does locally. The only things
    served without one are immutable shell and app files. The builder confirms this route by route and adds a test.
  - The long-lived device credential never enters the webview. The short-lived shell token does, as it does today.
- The origin must be stable for an environment across restarts, because `localStorage` is per origin. A changing
  fallback port would silently reset that state.
- Headers that name the server's loopback address (the app CSP in `crates/mini-host/src/assets.rs`) are rewritten to
  the local endpoint, the way the Relay gateway rewrites them to the public origin today.

### 3. The link (client ⇄ server)

- One long-lived connection per environment, opened by the client to the server's Relay public address, as a
  WebSocket on a new gateway path (proposed `/_relay/link`), so it passes through the existing tunnel and its TLS.
  Certificates are verified normally. `/_relay/rpc` stays as it is for browsers.
- It carries every request, stream and socket as multiplexed frames: request, response head, data, end, reset, ping.
  One streaming compression context per direction covers headers and bodies. Senders are fair across streams so a
  large download cannot stall a keystroke, and back-pressure is per stream.
- The first frame is a hello with the link protocol version, the host API version (`HOST_API_VERSION`), the host
  version and the shell build id. A mismatch in protocol ends with a plain message to the person, not a hang.
- On the server, requests arriving on the link are handled as a Relay session of that device: same scope rules, same
  gateway restrictions (for example `/api/v1/relay*` stays forbidden), same revocation.
- Keep-alive pings; a link silent for too long is closed and redialled with backoff. Requests made while the link is
  down wait for a short bounded time (the spike used 10 s), then fail. Streams that were open are ended, not silently
  resumed.

Settled after review (my calls):

- **New protocol, new path.** The link is its own module and endpoint. `/_relay/rpc` and `relayRpc.ts` are not
  changed, so browsers on Relay are not at risk.
- **One protocol version, no fallback.** The hello names version 1. A server that does not speak it answers with the
  versions it does, and the client tells the person which side needs updating. A differing shell build is not a
  mismatch: the client then uses the server's shell (section 4).
- **Existing sessions and devices are reused as they are.** The client exchanges its device credential for a session
  the way a remembered browser does, then opens the link inside that session. No new server-side records are
  expected; the builder confirms against `relay/sessions.rs` and `relay/devices.rs`. Sessions are short-lived, so the
  client renews them itself. The existing rule that a remembered device lapses after 30 days without use is kept,
  which means an environment unused for that long must be paired again.
- **Nothing is replayed.** A request that had not been sent waits for the link, as above. A request already sent
  fails when the link drops, whatever its method. The shell's own retry behaviour is what the person sees.

### 4. What is served locally

- **Shell files:** if the server's shell build id equals the client's, serve the client's embedded shell. If not,
  fetch the server's shell over the link and keep it on disk keyed by build id. Either way the person sees the
  server's shell version, which is what "match the server" means here.
- **App files:** always the server's versions, fetched over the link and kept on disk keyed by
  `(app id, version, sha256)`. Never served from the client's own installed apps unless all three match.
- Nothing else is stored on the client: no KV data, no files, no history.
- Both caches are on disk in the client's profile and exist only to save bandwidth. They are used while the link is
  up; they do not make a remote environment usable offline.

### 5. Things tied to the machine

| Thing | In a remote environment |
|---|---|
| `host.fs`, `host.git`, `host.pty`, `host.process` | Run on the server. This is the point. |
| Native notifications | Raised on the client from events that arrive over the link. |
| Opening external links | Opens on the client, where the person is. |
| File picker | Must browse the server's disk; paths always mean server paths. |
| `host.webview` | Uses the existing non-native fallback that `mini serve` and Relay use. |
| Microphone | Captured in the client window, sent to the server as today. |
| Clipboard, global shortcuts, tray, island | Stay client features, as they are window features today. |

### 6. Reconnection in apps

The spike found the terminal does not come back by itself after a 5 s cut in any transport; it needed a reload. On a
remote link drops are routine, so the terminal must reattach to its session on its own (the host already replays
scrollback on attach). Other apps holding sockets need the same check.

## Constraints

- Server authority: permissions, policy and app versions are the server's. The client enforces nothing on its
  behalf and caches only immutable files.
- No credential in the webview's storage; no unauthenticated loopback path to the server.
- A client and server on different Mini versions must either work or say clearly why not.
- Each build phase touches at most five files and is verified (type-check, lint, tests) before the next starts.

## Left to the builder

What was decided, as built (recorded after the walk-through and the measurements, Task 16):

- **Stable origin.** Each environment gets a fixed port from 7430 to 7499 when it is added, stored in its record in
  `environments.json` (`environments/store.rs`); its window's origin is `http://127.0.0.1:<port>` on every launch.
  `localStorage` survives a relaunch (walk-through line 5). The pane layout does too: it is kept on this device under
  the environment, not the per-launch Relay session (defect D5, fixed in 928a9dae and 17f58808; line 5 PASS in run 4).
- **Module reuse.** The link is a new module, `relay/link/` (`frame.rs`, `mux.rs`, `server.rs`); the server end runs
  each stream through the same guarded router as the tunnel and reuses `relay/rpc.rs`'s socket caller for dispatch.
- **Frame layout and compression.** A 9-byte header (`u8` type, `u32` stream, `u32` length) then the payload; one
  link message is one binary WebSocket message of frames through raw deflate (level 6) with a sync flush, one context
  per direction for the whole link. Measured through a real Cloudflare tunnel, a whole session moves 1413 KB down on
  home and 1416 KB on poor against the spike's combination at 1320 / 1319 KB (about 7% more, and the built figure
  has no TLS bytes in it). That is under the 15% line, so zstd is not proposed.
- **File picking.** A remote window says paths are the server's and refuses a drop from this computer. `files.pick`
  is internal to the server's hosts (the Chromium pack's file chooser), and a headless server reports `host.webview`
  unavailable (`headless`), as it does to a Relay browser session. Walk-through line 9 (run 4): `host.webview` PASS on
  a headless server, pages opening in the shell's embedded frame ("Preview mode"); the file chooser NOT RUN, as it
  needs a desktop server with `browser-chromium`.
- **Native bridge with a newer server shell.** The desktop answers a message type it does not know with an error
  ("Unknown message type.", `mini-desktop/src/ipc.rs`) rather than dropping or crashing; a host API version mismatch
  ends the link in a final `Mismatch` state that says which side to update.
- **Build id.** The SHA-256 of the embedded shell, computed by `build.rs` (`assets::shell_build_id`), exposed as
  `shellBuild` in `/api/v1/status` and in the link's hello. An equal build is served from the client's own embedded
  shell; another build is fetched over the link and cached.
- **Cache limits.** Per environment under `<profile>/remote/<env id>/`: at most 512 MiB (least recently used entries
  dropped first), the 2 most recently used shell builds, app entries dropped after 30 days unused, files over 32 MiB
  never cached. Only complete `200`s that are not `no-store` / `no-cache` are written.
- **The repeat through a real tunnel.** Done for the measurements (`tools/spike/client-transport/real.mjs`, the
  "built" column in `results/SUMMARY.md`), with Chrome in the place of the desktop window; the desktop window itself
  was used for the walk-through, not timed.

Still open, with the built numbers:

- **Opening apps is slower than the direct path.** Opening the four apps took 2434 ms on home and 9788 ms on poor with
  the built transport, against 1798 / 9210 ms for the spike's combination and 1367 / 8820 ms for direct. The built
  numbers include the real internet path to Cloudflare, so how much is the transport is not separated.
- **The Agent's first text on the poor link.** 15.5 to 17.5 s with the built transport (5.6 to 5.8 s on home), against
  about 12 s in every spike transport. Part of the rise is the real path (terminal echo rose from 170 to about 213 ms
  median); the 65 to 80 round trips before the first text are still not traced.

## Known limits at merge

- A null-origin page (an app's sandboxed frame) can read a server's app files through the client endpoint without
  a token. Open: the decision is pending with the owner.
- A remote server's shell runs in a desktop window with the full desktop bridge, as the local shell does.
- Walk-through line 8 (a server notification raised natively on the client) needs `notifications.enabled` on a
  headless server; it is off by default.
