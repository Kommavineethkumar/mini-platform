# Debugging

Tools and habits for finding out what Mini is doing, and a table of the failures you will meet most.

## First, the quick questions

| Question | Look at |
| --- | --- |
| Is a host running, and where? | `<profile>/runtime.json` (`port`, `pid`, `shellToken`, `cliToken`) and `GET /api/v1/status` |
| Who called what, and was it allowed? | **Activity** in Mini, or `GET /api/v1/activity` |
| Is something waiting for a decision? | **Requests** in Mini, or `GET /api/v1/requests` |
| What did a worker log? | The host's log, target `mini_worker` (`RUST_LOG`) |
| What is the shell or an app frame printing? | `MINI_WEBVIEW_CONSOLE=1` (desktop), or the browser's developer tools (`mini serve`) |
| Which build am I running? | `mini --version`, and the `version` in `/api/v1/status` |

## `RUST_LOG`: the host's own log

The host, portal and desktop use `tracing`. The filter is `RUST_LOG`; with nothing set the host logs `info` (and the CLI commands `warn`).

```sh
RUST_LOG=debug target/debug/mini serve --dev                          # everything
RUST_LOG=info,mini_host=debug target/debug/mini serve --dev           # one crate
RUST_LOG=info,mini_worker=debug target/debug/mini serve --dev         # what apps' ctx.log and workers print
RUST_LOG=info,mini_host::dispatch=trace target/debug/mini serve --dev # one module
```

Workers log through the target `mini_worker` with the app id attached, at the level they chose (`ctx.log` is `info`). Lines are truncated at 4 KB. Never log a token, a secret or the contents of a person's files; log ids, counts and codes.

For the desktop app, run it from a terminal so you see the output. On Windows, a release build has no console unless `MINI_KEEP_CONSOLE` is set.

## `MINI_WEBVIEW_CONSOLE=1`: the console of the window

In the desktop app the shell and every app frame run in a WebKit or WebView2 view, where you cannot just open a console. Set `MINI_WEBVIEW_CONSOLE=1` and the desktop prints their `console.*` output, including security refusals (blocked by the CSP, sandbox violations), to **stdout**:

```sh
MINI_WEBVIEW_CONSOLE=1 target/debug/mini 2>&1 | grep -i "refused\|blocked\|error"
```

`tools/desktop-check.sh` relies on the same stream and fails when it sees a console error. Under `mini serve` you open the shell in a browser and use its developer tools instead. Remember an app frame is a separate frame: choose its context in the console's frame selector.

## `--dev`: development endpoints

`mini serve --dev` (and `mini --dev`) turns on two endpoints that are off otherwise:

* `GET /api/v1/dev/shell-token` returns `{hostUrl, token}`. In the desktop app the shell's token is injected into the window; in a browser the shell fetches it from here. That is why a `--dev` host must only listen on `127.0.0.1`.
* `POST /api/v1/dev/link {path}` links an app's built folder (`dist/`) for hot reload: the host serves the files straight from disk, so rebuilding and reopening the view shows the change. A linked app is granted every capability it declares without a review, so it is a shortcut for the inner loop, not a test of the install path.

## The dev shell token and calling the API by hand

Everything the shell does is an HTTP call. You can make the same calls:

```sh
PROFILE=/tmp/mini-dev
target/debug/mini serve --dev --port 7410 --profile $PROFILE &
TOKEN=$(node -p "require('$PROFILE/runtime.json').shellToken")
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:7410/api/v1/apps | head -c 400
curl -s http://127.0.0.1:7410/api/v1/dev/shell-token     # {"hostUrl": "...", "token": "..."} (--dev only)
```

Use `shellToken` to act as the person and `cliToken` to act as the CLI (also the person, unless `--as-agent`). Both are in `runtime.json`; treat them as passwords. They change every time the host starts, and `runtime.json` is created with mode `0600`. **Never paste a token into an issue.** A `shellToken` can do everything the shell can, including approving requests.

## `runtime.json`

`<profile>/runtime.json` is how the CLI, `mini mcp` and tools find a running host:

```json
{ "port": 7410, "pid": 7504, "shellToken": "...", "cliToken": "..." }
```

The profile is `--profile DIR`, else `$MINI_HOME`, else `~/Library/Application Support/Mini` (macOS) or `~/.local/share/mini` (Linux). Problems it explains:

* `mini call` says it cannot find a host: the profile differs from the host's. Pass the same `--profile`, or set `MINI_HOME`.
* A stale file from a crashed host: the `pid` is not running. Start the host again; it rewrites the file.
* The port is not 7410: 7410 was taken, so the host took the next free one. The file has the truth.

## `MINI_*` environment variables you will want

| Variable | Effect |
| --- | --- |
| `MINI_HOME` | The profile directory |
| `MINI_DEV_UI=1` (or a path) | Serve the shell from `ui/shell/dist` (or that folder) instead of the embedded copy, so a `pnpm build` of the shell shows without recompiling Rust |
| `MINI_HOST` | Where `pnpm --filter @mini/shell dev` proxies its API calls (default `http://127.0.0.1:7410`) |
| `MINI_WEBVIEW_CONSOLE=1` | Print the window's console to stdout (desktop) |
| `MINI_KEEP_CONSOLE` | Keep the console window on Windows release builds |
| `MINI_WINDOWS_BACKDROP` | `none` (default), `mica` or `acrylic`: an opt-in window material on Windows; unset it when debugging rendering |
| `MINI_ENGINE_LOCAL_<ID>=/path/to/chrome` | Use a browser already on this machine as the engine pack's artifact (the pack counts as downloaded) |
| `MINI_ENGINE_ARTIFACT_<ID>=file:///... or https://...` | Download the engine from here instead of the manifest's URL (its `sha256` and `size` are still enforced) |
| `MINI_ENGINE_IDLE_MS` | How long an engine helper may sit idle before it stops (default 300000) |
| `MINI_ENGINE_NO_SANDBOX=1` | Pass `--no-sandbox` to the engine's Chromium (done automatically only when running as root) |
| `CHROME` | Chrome for the browser checks in `tools/` |
| `SHOTS`, `KEEP=1`, `STRICT=1` | Screenshot folder, keep the temp dir, fail on findings (various `tools/` scripts) |

`<ID>` is the engine pack's app id in upper case with every character that is not a letter or digit turned into `_`: `dev.mini.engine.chromium` becomes `DEV_MINI_ENGINE_CHROMIUM`. For example, to run the Chromium engine from your system Chrome:

```sh
MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM=/usr/bin/google-chrome target/debug/mini
```

## Debugging an app

1. **Read Activity.** Filter by the app. Every call shows the actor, the capability or action, the result and which rule or request applied.
2. **Call it by hand:** `mini call <action> '<json>'` runs the same path as an agent. Add `--as-agent NAME --no-wait` to see what Ask mode does.
3. **Check the token.** An app that is not in Mini (a browser tab pointing at the app URL) fails `mini.ready()` with `not_in_mini`.
4. **Link, don't reinstall,** while iterating (`/api/v1/dev/link`), then install the package once before you call it done.
5. **Use the dev host** (`tools/dev-host`) when the host is not needed; it shows the bridge and CSP exactly as an app sees them.
6. For app developers, `developer/testing.md` explains the same flow from the app's side.

## Common failures

| You see | Usually means | Fix |
| --- | --- | --- |
| `unauthenticated` | No or wrong bearer token; a token from a previous host run | Re-read `runtime.json`; check `Authorization: Bearer ...` |
| `forbidden` | The token's actor may not do that (an app calling a shell-only route, a path outside the roots, another app's service) | Check who the caller is; the message names the problem |
| `capability_not_declared` | The app's manifest does not list it | Add it to `capabilities`, rebuild, reinstall (or relink) |
| `capability_not_granted` | The person declined, or revoked it | Re-run the install review, or grant it in the app's page |
| `denied_by_rule` | A local rule, org policy or agent mode (Read) said no; the message says which | Look at **Rules** in Settings; org rules are locked |
| `request_expired` / `request_denied` | Nobody answered a request in time, or a person denied it | Answer in **Requests**; do not retry in a loop |
| `invalid_input` | The input does not fit the action's schema, an undeclared key, a bad path | Compare with the manifest; the message names the field |
| `unsupported_role` | The capability needs a window (`host.webview`, native pages) but the host is headless | Use the desktop, or the iframe fallback |
| `conflict` with `app_id_taken` / `action_id_taken` | Another publisher owns the id, or another app declares the action | Choose different ids, or confirm replacing |
| `worker_error` | The worker threw; the message is the thrown `Error` | Read the message; run it with `RUST_LOG=mini_worker=debug` |
| `timeout` | A worker took longer than its limit (30 s default), or a UI action found no view to answer | Split the work; see the app docs on `handler: "ui"` |
| `upstream_error` | A provider, the portal or a website failed | Check the network; for a portal, the account may be `offline` |
| Blank app frame in the window | The CSP or sandbox refused something (a remote script, a `connect-src` host) | `MINI_WEBVIEW_CONSOLE=1` and look for "refused" |
| Pages from `host.webview` hidden behind a menu | A popup that did not call `occlude` | Use kit `Popover`/`Dialog`/`Sheet`, or `mini.ui.occlude(true)` |
| Native page drawn in the wrong place | Shell CSS `y=0` is not the window's top edge (title bar inset) | Check the `viewport` IPC; see `crates/mini-desktop/README.md` |
| Stale UI after pulling | The shell and apps are embedded at compile time | `pnpm build`, then `cargo build -p mini` |
| `mini call` hangs | An approval is waiting | Open Requests, or pass `--no-wait` |
| The Chromium engine does not start | Missing artifact, running as root without sandbox flag | Set `MINI_ENGINE_LOCAL_<ID>`; set `MINI_ENGINE_NO_SANDBOX=1` in containers |

## When you file a bug

Include: `mini --version`; OS and version; how you ran it (desktop, `serve`, which flags); the steps; the **Activity** lines for the failing call; and the host log with `RUST_LOG=debug` around it. Remove tokens, secrets and personal data first.

## Timing a workspace switch

Every workspace switch leaves a `mini:context-switch` measure on the shell's performance timeline, with the time the host took to resolve the target, activate it and refresh the shell as `mini:context-switch:resolve`, `:activate` and `:refresh`, plus `:paint` (to the second frame after the refresh). A switch that never reached the host leaves the previous measure alone. In the shell's DevTools, run `performance.getEntriesByName("mini:context-switch")` after a switch; `detail` carries `ok` and the three durations in milliseconds. Only the latest switch is kept. Read these numbers before adding any warm-up or cache to the switch path.

**Measured (2026-12-11, debug host over loopback, headless Chrome, three empty local workspaces, 12 switches with Next workspace):** a whole switch took a median of 11 ms (5.9 to 20 ms); resolve 6.4 ms (1.2 to 15), activate 1.2 ms, refresh 3.6 ms, and paint to the second frame 28 ms, which is two frames at 60 Hz. So the host's share is about a third of a frame to one frame. A hover prefetch of the next workspace's layout could save at most the activate and refresh phases, about 5 ms, and would add a stale-tree risk, since the bootstrap reads depend on the active context. The no-win conclusion holds only for the prefetch. Capping parked frames and keeping thumbnails are untested: the workspaces were empty, so there were no parked frames to cap, and neither was built. Headless Chrome may not run at a real vsync, so read the paint figure as a relative number, not as a frame count on a display. Re-measure with workspaces that hold many open apps before reopening the question: only the paint phase can grow with parked frames.

To reproduce: build the shell (`pnpm --filter @mini/shell build`), start `mini serve --dev` with `MINI_DEV_UI=1` and an isolated data directory, open the shell in a browser with three local workspaces, run the Next workspace command 12 times, and after each switch read `performance.getEntriesByName("mini:context-switch")[0].detail` and `.duration`.
