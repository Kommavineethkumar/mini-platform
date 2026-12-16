# Mini performance pass — 17 November 2026

This pass covers the host, relay, SDK, shell and all 21 active apps. Retired
`voice-island` is excluded. Changes are in the working tree; no commit or release
has been published. The measurements below describe their stated workloads,
not a general speedup for every app or proof that no memory leak exists.

## Changes

| Area | Result |
| --- | --- |
| Agent | Run history and search reads are limited to eight concurrently; inactive prior-chat records are pruned while active records are protected. Search preserves ranking and reads no more candidates than the remaining hit limit. Unchanged historical Markdown skips parsing. |
| Browser | Hidden canvas backing stores are released and hidden frames skip decoding. Frames use an owner-only shared channel instead of the global event bus. A lagging socket receives the latest frames again; only viewer acknowledgements free its flow-control windows. |
| Reader | PDF engine and worker code load on the first PDF open. Long-document extraction publishes about 50 progress steps instead of one notification per page. |
| Notes | Stable list rows avoid work on each keystroke. Search results remain visible during same-query autosave refreshes. Return refreshes coalesce, reject stale responses and recover from a stalled prior request. |
| Builder | CSS colour line-number lookup is linear. Preview dependencies no longer stringify every source file per keystroke. Interrupted canvas pans release listeners. |
| Editor | Concurrent directory reads and external-change probes share work. Background reloads preserve typing that occurs while a read is pending. |
| Portal | Main/island entry points and sections load on demand, with role gating and retry after a section chunk failure. |
| Recipes / Files | Recipe and routine/history reads use batches of at most eight storage requests in flight. Routine creation-time ordering and ten-record history limits are preserved. File previews reject stale responses and clear the prior preview while loading. |
| Remote / Terminal / Focus / Chromium manager | Hidden views suspend avoidable periodic work and refresh on return. Terminal PTY connections remain attached. |
| Teamboard | Active badges share the run-list cache and suspend periodic refreshes while hidden. Explicit run-change notifications still refresh them. |
| Voice | An absent Agent is detected before requesting its conversation action. |
| Shell | Resize cancellation and teardown release resources; disposed frame layers cannot recreate hosts. Handshakes publish current visibility. Trusted navigation places and focuses the selected iframe before child visibility handling, restoring Terminal typing without a second click. Sidebar previews coalesce per animation frame. Topbar Relay status has one poller, hidden widgets release refresh interest, and unobserved widget retention is bounded. A hidden frame pauses every CSS animation in it (`:root[data-frame-hidden] *` in `ui/kit/src/tokens.css`), kit or app, and each resumes where it stopped. |
| Host / relay / SDK | Live token checks cache successful checks against deletion revision, relay epoch and expiry, retaining periodic database validation. Disabled relay ticks avoid database reads and log copies. RPC serialization avoids a redundant body parse. Unix server SIGTERM and SIGINT use graceful shutdown, releasing engine processes. |

Capital, Checkin, Dashboard, Island, Sysmon and Vault were audited and exercised
without a new app-local performance fix. Their shared shell, SDK and host paths
benefit from the corresponding changes above.

## Measured work reductions

These are deterministic test counts or bundle measurements. They are not
production CPU, FPS or latency comparisons.

| Workload | Before | After |
| --- | ---: | ---: |
| Agent: concurrent reads for a 24-run conversation | 24 | 8 |
| Agent: historical Markdown parses across 80 updates and 30 prior replies | 2,430 | 30 |
| Browser: hidden-frame decodes for five frames | 5 | 0 |
| Reader: startup JavaScript bytes | 1,820,765 | 188,546 |
| Reader: subscriber notifications for 300-page extraction | 302 | 53 |
| Notes: list preview calculations across ten keystrokes, 20 notes | 200 | 0 |
| Remote: state requests during 60 seconds with a healthy stream | 17 | 2 |
| Terminal: list requests over three hidden poll ticks | 3 | 0 |

The Reader engine is deferred, not removed: its lazy chunk is approximately
1.63 MB. Opening the first PDF pays that one-time load. Portal island startup
JS+CSS fell from 490.8 KiB to 241.2 KiB in the bundle comparison.
Remote reconciles snapshots every 30 seconds while its stream is healthy. A
silently missed event can therefore remain stale until that reconciliation;
showing a hidden view still refreshes immediately.

## Runtime verification

The real Rust host, built shell and separately packed current apps were run in
disposable profiles. All 21 main app views loaded without uncaught page errors.
Agent's optional slash-command lookup returned a Files error for the absent
`.mini/commands` directory in the empty profile; that response is retained in
the evidence rather than counted as successful work.

The final full-process workload installed all 21 packages and exercised Sysmon,
Dashboard, Teamboard, Browser, Agent, Notes, Terminal and Editor for 14 rounds
after warm-up, with three seconds per view and a final 30-second settle period.
App actions had to succeed. Every round's Terminal command produced a standalone
echo result, the local animated Browser page kept polling, and all eight app
documents, the Terminal session and the Browser tab survived. There were zero
workload failures and no uncaught shell page errors.

| Process group | Round 1 RSS (MiB) | Round 14 | After settle |
| --- | ---: | ---: | ---: |
| Host | 56.2 | 44.0 | 44.0 |
| Engine Chromium | 410.7 | 360.3 | 360.9 |
| PTY / other host children | 5.5 | 3.7 | 3.7 |
| Shell Chrome | 603.1 | 532.0 | 520.9 |
| Sum | 1,075.5 | 940.0 | 929.5 |

The empty host measured 17.3 MiB; with packages installed, before the interactive
workload, it measured 28.8 MiB. The shell page heap ranged from 24 to 27 MiB in
the sustained rounds. These are one workload's resident samples, not before/after
optimization results or proof of no leaks everywhere. Shared pages can be
counted repeatedly, macOS compression affects RSS, and the workload intentionally
adds notes and tasks. The [interactive plot](performance/2026-11-17/memory.html)
and [raw data](performance/2026-11-17/tree-memory.json) preserve every sample.

The current release also passed 18 protocol and 16 real-UI Browser frame checks.
Two 400×300 animated pages each delivered about 60 frames and canvas draw calls
per second in the UI probe. Stalling one TCP reader overflowed the frame ring;
after draining it, the viewer received the same newest sequence and generation,
acknowledged that replay and resumed. The other viewer never lagged. Frames are
app-scoped: views of the same app still receive each other's images and
acknowledge their own pages. These are local synthetic-page checks, not internet
site, relay bandwidth or native compositor benchmarks.

That investigation reproduced a shutdown leak: SIGTERM left six tracked engine
processes alive. The fix registers Unix signal listeners before startup and uses
the existing graceful shutdown handle for SIGINT and SIGTERM. Both real-engine
checks then removed the runtime file and left zero tracked children alive before
harness cleanup. The CLI suite passed all 34 tests. Windows retains its existing
Ctrl-C branch; Windows runtime behavior was not tested here.

The representative switching workload completed 216 switches without iframe
reloads and preserved Terminal's document and scrollback. A live relay run
passed all 15 pairing, idle, action, reconnection, read-only, revocation and RPC
checks. The synthetic microphone/signal bridge check passed. Physical microphone
capture is not established by that synthetic check.

The direct Terminal focus regression was reproduced before its fix. Afterward,
exact standalone echo results reached the PTY following a single trusted sidebar
click in full-shell, repeat-switch, rail, launcher-strip and sidebar-sheet cases.
Local and paired public relay runs passed, as did Find/Escape routing and typed
input afterward. The final relay run recorded no focus-policy diagnostics. The
local run retained one cold-start diagnostic before the tested return clicks;
that startup diagnostic is not claimed fixed.
The final local regression also passed a cold open with no setup iframe click.
A later relay rerun timed out while pairing, before any focus probe; the earlier
successful public-relay result remains separately recorded.

Predictive app preloading is omitted. Observed warm reopening was already about
37–40 ms, and this pass established no additional gain that would justify extra
RAM, CPU or network use. Existing keep-alive reuse and deferred module loading
remain the resource-conscious loading policy.

The first native attempt stayed hidden and computer-use capture failed with
ScreenCaptureKit `-3811`. A retry activated the native window through Mini's
existing IPC and completed first-run onboarding in the disposable profile.
WKWebView then reported a visible, focused 1770×1091 viewport at 2× scale.

The native component probe, before the server-only signal fix, recorded a two-second synthetic sidebar drag
with 119 callback intervals (p95 19 ms, maximum 26 ms); resize mode cleared on
release. Five synthetic Controls toggles changed the expanded state and reached
two animation callbacks in 23, 27, 27, 31 and 29 ms. Five synthetic returns from
Settings to the retained Terminal reached a visible iframe in 8, 9, 8, 6 and
6 ms. Those are callback/visible-embedding measurements in one native run,
without a before/after baseline. Terminal figures describe warm reuse, not its
PTY startup or a fully painted terminal.

After macOS granted both permissions, the native WKWebView run used trusted
CoreGraphics input and timestamped ScreenCaptureKit frames of the Mini window.
Five trials per action measured median input-to-captured-change times of 78.6 ms
to open Controls, 24.6 ms to dismiss it, 70.8 ms to return to Terminal, and
44.2 ms from the first drag move to visible sidebar movement. Every Terminal
return accepted native keyboard input without a second click, and all five drags
cleared resize mode. The capture contained 1,938 complete frames with no stream
or encoder append errors. The [per-trial results](performance/2026-11-17/native-trusted-timing.json)
include frame timing, pixel checks, and trusted-event counts.

These measurements include capture sampling and instrumentation overhead.
Physical input-to-photon latency and display scanout were outside the measurement.
The run used the same release binary as the sustained memory and Browser frame
checks, with a disposable profile and an instrumented copy of the built shell.

## Reproduction and evidence

Use package-scoped checks from the repository root. There is no configured
ESLint script or configuration. Changed TypeScript packages and the full
workspace typecheck/test scripts have been run; final checks must follow any
subsequent source edits.

```sh
pnpm typecheck
pnpm test
pnpm --filter @mini/sdk exec node --test ../../tools/focus-policy.test.mjs ../../tools/frames-rss.test.mjs
cargo test -p mini-store
cargo test -p mini-host
cargo clippy -p mini-host --all-targets
cargo check -p mini --all-targets
cargo test -p mini
cargo clippy -p mini --all-targets --no-deps
```

Current runtime builds use a separate package catalogue so the shipped
`packages/` files are not overwritten:

```sh
pnpm -r --filter './apps/**' build
pnpm --filter @mini/shell build
pnpm --filter @mini/sdk exec node ../../tools/pack-apps.mjs --out /tmp/mini-performance-packages --quiet
MINI_LOCAL_PACKAGES=/tmp/mini-performance-packages cargo build --release -p mini --locked
```

The catalogue embedded in the binary must match the installed packages exactly
for first-party shell sessions. Install the scratch packages into a disposable
profile; do not infer successful current-source testing from an older catalogue.

The reusable [runtime harnesses](../tools/performance/README.md) require an
existing Chromium executable and an explicitly selected matching catalogue.
Their JavaScript modules have no configured typecheck; syntax checks and real
workload runs passed. The UI/protocol scripts return nonzero on failed checks or
setup errors. A deliberately missing catalogue verified the failure exit path.

Preserved repository evidence:

- [Full process-tree memory](performance/2026-11-17/tree-memory.json) and [interactive chart](performance/2026-11-17/memory.html): final 14-round run, zero failures.
- [Browser protocol](performance/2026-11-17/browser-frame-protocol.json) and [real UI](performance/2026-11-17/browser-frame-ui.json): 18 and 16 checks passed on the signal-fixed release and current built shell.
- [Server signals](performance/2026-11-17/serve-signals.json): the reproduced orphan and verified SIGTERM/SIGINT cleanup.
- [Native component probe](performance/2026-11-17/native-component-probe.json): synthetic events and explicit permission limits.
- [Binary/package budgets](performance/2026-11-17/size-budget.json): all limits passed, all 21 package payloads found embedded.

Local evidence from this session:

- `/tmp/mini-all-app-runtime.json`: final matching-catalogue real-host startup smoke; 21 of 21 main views loaded, zero uncaught page errors; short idle observation, not feature-complete app coverage. The optional missing slash-command-directory response is retained.
- `/tmp/mini-performance-final-build-manifest.json`: binary, catalogue and shell-entry hashes plus changed source/test/tool hashes for the final checks.
- `/tmp/mini-performance-final-typecheck.log` and `/tmp/mini-performance-final-tests.log`: final workspace checks, including 1,799 shell and 1,420 Agent tests.
- `/tmp/mini-recipes-routines-typecheck.log`, `/tmp/mini-recipes-routines-tests.log` and `/tmp/mini-recipes-routines-build.log`: Recipes follow-up checks; 126 tests passed. The new routine test keeps all 41 reads for 20 saved routines and one missing record, with at most eight in flight; ordering and history truncation are asserted.
- `/tmp/mini-recipes-packed-routines.json`: real packed worker on the Rust host created 20 disabled routines and returned the complete ordered set through both list aliases; no routine was run. The matching-catalogue release was rebuilt afterward and the check repeated.
- `/tmp/mini-sigterm-tests.log` and `/tmp/mini-sigterm-clippy.log`: final CLI checks, 34 tests passed; the signal-fixed release was rebuilt with the matching catalogue.
- `/tmp/mini-performance-final-frames.json`: final integrated switching, resize, focus and keep-alive run; all checks passed.
- `/tmp/mini-shell-focus-final-local.json`: cold open and five return-click cases delivered PTY echo results without an iframe click.
- `/tmp/mini-shell-focus-e2e-relay.json`: successful public-relay return-focus cases; `/tmp/mini-shell-focus-final-relay.log` retains the later pairing timeout.
- `/tmp/mini-performance-final-harness-tests.log`: 12 focus-policy/RSS parser tests passed.
- `/tmp/mini-performance-relay-final/summary.txt`: current Rust relay checks, 15 passed.
- `/tmp/mini-performance-drag-memory.json`: representative 12-round, 216-switch workload; Chrome RSS only, excludes host memory.
- `/tmp/mini-performance-signal-final.json`: synthetic signal bridge workload.
- `/tmp/mini-performance-final-size.json`: binary and package budgets passed; binary 19,324,864 bytes against 26,214,400, catalogue 5,102,300 against 8,388,608; all 21 current packages found embedded.
- `/tmp/mini-native-perf/results.jsonl`: unsuccessful native instrumentation attempt, retained as a limitation.
- `/tmp/mini-native-retry/summary.json`: visible native WKWebView component measurements, binary hash, raw rows and permission limits; probe script is in `/tmp/mini-native-retry/ui/assets/probe.js`. Native test processes were stopped.

The dedicated temporary Chromium download was removed after all jobs completed
and a process audit found no test browser still using it. The receipt is
`/tmp/mini-performance-cleanup.json`; shipped packages and the installed Chrome
application were not replaced.

The trusted native input and window capture run closes the remaining runtime
verification item for this performance pass.

## App frame open marks (in-page)

Each app frame leaves one `mini:frame-open` measure on the shell's performance timeline, with marks for when the frame was asked for, first shown, its document `load`, and the finished handshake (`ui/shell/src/state/frameTiming.ts`). Open the shell with `?perf=1` and run `__miniFrameOpens()` in the console for the last 30 opens as JSON. These are shell-clock marks; first paint inside the app is still measured by the native probe. `?perf=1` also draws a small table of the latest eight opens over the shell (`ui/shell/src/frame/FrameOpensOverlay.tsx`); its Hide button removes it (`ui/shell/src/frame/frameOpensOverlay.browser.mjs` draws it in Chrome from the real component and CSS and checks it stays in the window, shows the click-based columns and hides). The timeline keeps just the latest measure; the JSON hook holds the last 30. An open that is unmounted or refused before it is ready is recorded with `ok: false`. A frame kept warm that was ready before it was shown records a shown-to-ready time of 0. `readyMs` and `loadMs` count from when the frame element was created. `askToShownMs` and `askToReadyMs` count from the click or key that asked for the app (`openView` and `focusView` note it); they are null when no ask was seen in the 3 seconds before, and a warm switch to a frame that was already ready reports the click-to-shown time for both. `tools/performance/frame-opens.mjs` measures opens in the real shell and fails over budget; see the next section.

## App open times (baseline 2026-12-16)

`tools/performance/frame-opens.mjs` starts a fresh host, profile and browser context per run, opens notes, editor, files, reader and dashboard through `views/open` (the same `openView` a click uses), then opens a second instance of each, and reads the shell's own `mini:frame-open` records. Five runs on an Apple-silicon Mac with the release host and headless Chromium, in milliseconds:

| Kind | Opens | Ask to shown, median / p95 | Ask to ready, median / p95 | Budget p95 (shown / ready) |
| --- | ---: | ---: | ---: | ---: |
| First open, kept warm | 20 | 15 / 37 | 34 / 70 | 100 / 200 |
| Second instance (warm) | 25 | 15 / 29 | 28 / 39 | 100 / 150 |
| First open, cold | 0 | – | – | 500 / 1000 |

The shell keeps every dock app's frame warm in the background, so no first open of these apps was cold; the dashboard is shown by the shell before it is asked for and only its second instance counts. The cold budget is a ceiling for apps outside the dock until a cold baseline exists. The notes app is the slowest first open (57–70 ms to ready). The probe fails when a p95 is over budget; `BUDGET_SCALE=2` stretches the budgets on a slower machine.
