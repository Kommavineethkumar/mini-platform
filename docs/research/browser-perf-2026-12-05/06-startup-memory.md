# 06 — Startup, memory and resource lifecycle (browser)

Read-only static audit. Nothing was measured, built or run. Every cost below is an estimate from reading the code, not a number. The benchmark harness at the end is how to turn the estimates into numbers. The working tree is dirty, so line numbers are from the tree as of 2026-12-05 and may drift.

## Executive summary

1. Release profile is `opt-level = "z"` (size) with fat LTO, `codegen-units = 1` and `panic = "abort"` (Cargo.toml:67-72). Only the crypto, flate2 and runtime crates are bumped to opt-level 3. The host and desktop crates run size-optimised.
2. Session restore is eager. When the active tab's page is created, every other non-sleeping web tab is also created (`pages.ts:1053`). There is no lazy-restore path.
3. Memory pressure reaches only the palette and menubar popovers (`app.rs:1139` → `native.rs:2044`). The OS signal is broadcast as a `memoryPressure` host event, but nothing in `apps/browser/src` consumes it, so tabs are never discarded under pressure.
4. Tab sleep is idle-time only. The default is `sleepAfterMinutes: 30` (`types.ts:79`), checked every 60 s in `Main.tsx:258`. There is no per-tab or total memory budget and no cap on live tabs.
5. Sleep does release the page. `sleepTab` calls `closePage` (`pages.ts:1145-1148`), which should close the webview and let the WebContent process exit. This needs confirming per platform with the harness. Agent, snoozed and inspected tabs and the active tab are exempt (`tabs.ts:232`).
6. Idle wakeups in the host are mostly event-driven and cheap. Housekeeping sleeps until the next deadline or about 10 minutes. bgwork heartbeats every 300 s. Janitor runs every 300 s. Memory sampling runs every 30 s (`app.rs:42`), which costs a `spawn_blocking` and a read of `/proc` (Linux) or the macOS equivalent each time.
7. The browser UI is the main source of idle wakeups. `Main.tsx` has several `setInterval`s (5 s heartbeat, 60 s fallback, 60 s sleep check, 30 s elsewhere), and `pages.ts:1296-1332` adds 3.5-5 s timers. They are gated by visibility (`whileShown`) but run while the window is visible and idle.
8. Startup runs synchronously before the window: SQLite open, keystore, token cleanup, `refresh_bundled_installs`. The refresh has a fast path with no hashing when stored SHA-256 and `.sha256` marker match, but it is still one marker file read per first-party app per launch (`apps.rs:941`).
9. `host.metrics` (`metrics.rs`) already reports per-process CPU and memory for the host, WebContent processes and helpers, with a 150-point history. It is on-demand only. It is a good measurement source for memory per tab and idle CPU.
10. The desktop app already logs `startup: …` milestones at debug level (`app.rs:376`), and has a startup benchmark in tests (`app.rs:1451-1455`). There is no end-to-end "interactive" marker from the browser shell.

## Findings, ranked by impact

### 1. Eager restore of every non-sleeping tab

- Evidence: `apps/browser/src/pages.ts:1053`
  `for (const t of tabs.value.tabs) if (t.id !== tab.id && !t.sleeping && !t.snoozedUntil && isWebUrl(t.url)) void ensurePage(t);`
  The effect at `pages.ts:1379` (`if (!t.sleeping) void ensurePage(t)`) only covers the active tab.
- Cost: N tabs at launch means N webviews and N WebContent processes plus N network loads, in parallel, competing with the active tab for CPU, network and disk. Estimate: roughly 50-150 MB per live tab depending on the site. Time to the active page's first paint grows with N.
- Fix: restore only the active tab. Mark the others as sleeping or parked, create their page on first activation, and keep their title and favicon from the stored tab record. Optionally warm 1-2 most recently used tabs after the active page has loaded, with a small delay.
- Effort: medium. Risk: medium. Agent tabs, audio tabs, pinned tabs and cross-device ownership (`ownersChannel`) assume a live page, so they need a policy.

### 2. Memory pressure does not discard tabs, and there is no memory budget

- Evidence: `crates/mini-desktop/src/app.rs:1139` `Event::UserEvent(UserEvent::MemoryPressure(level)) => native.release_hidden_aux_now(level)`. `native.rs:2044-2062` releases only `PALETTE_WINDOW` and `MENUBAR_WINDOW`. `grep memoryPressure apps/browser/src` found no non-test consumer.
- Cost: under Warning or Critical pressure (available under 15% or 7%, `memory_pressure.rs`) the browser keeps every live tab until the 30-minute idle timer. This is where the OS starts swapping.
- Fix: have the browser subscribe to the `memoryPressure` event and sleep the least recently used eligible background tabs (the same eligibility as `tabsToSleep`, ignoring the idle time) in steps: Warning → half of them, Critical → all of them. Add a settings cap such as `maxLiveTabs` that triggers the same path when exceeded.
- Effort: small to medium. Risk: low to medium. Tabs with unsaved form input lose it. Reuse the snapshot and scroll restore that wake already does.

### 3. Sleep timer is coarse and conservative

- Evidence: `Main.tsx:258-264` runs every 60 s and skips when there is one tab. `tabs.ts:232-238` requires idle for `sleepAfterMinutes` (default 30, `types.ts:79`) and not agent, snoozed or active.
- Cost: a background tab keeps its process for at least 30 minutes after the last use, even with many tabs open.
- Fix: scale the threshold with the number of live tabs (for example 30 min under 5 tabs, 10 min at 10+, 3 min at 20+), and shorten it for tabs that are not audible and have no pending form state. Expose it in settings.
- Effort: small. Risk: low.

### 4. Release profile favours size over speed for the host and desktop crates

- Evidence: `Cargo.toml:68` `opt-level = "z"`, `:69` `lto = true`, `:70` `codegen-units = 1`, `:72` `panic = "abort"`. Overrides at `:79-83` set `codegen-units = 8` for `mini-host` and `mini-desktop`, but with `opt-level` still `z`. `[profile.dev] debug = 1` (`:114-115`), with dependencies at opt-level 1. `debug-assertions` is off in release by default; no override found.
- Cost: not measured. Size-optimised code can be 10-30% slower on hot paths such as JSON, SQLite glue and the IPC bridge. The comment in Cargo.toml says only the listed crates were bumped to 3 for a measured gain.
- Fix: try `opt-level = 2` or `3` for `mini-host`, `mini-desktop` and `mini-store` (already 3), and compare binary size against the 25 MB budget that the comment mentions, plus cold start and IPC latency from the harness. Keep `panic = "abort"` and `strip`.
- Effort: small. Risk: low (binary size, longer build).

### 5. Synchronous work before the first window

- Evidence (read from `crates/mini-host/src/lib.rs` `Host::build`): open the store, open the keystore, protection setup, `tokens_delete_expired`, adapter registration, `refresh_bundled_installs` (`apps.rs:921`), then `serve`. `app.rs` starts the host on its own thread while the window is created hidden and shown when the shell URL is ready.
- Cost: not measured. Disk reads at launch: the DB file, keystore, one `.sha256` marker per installed first-party app (`apps.rs:941`), and the profile lock. No network call was found on the path to the first window. The first portal refresh runs from housekeeping (`housekeeping.rs:57-58`), after startup, and per account it can wait on the network, but it is not on the critical path as far as I traced.
- Fix: time each step with the existing `startup:` tracing (`app.rs:376`). If `refresh_bundled_installs` shows up, move it after the first window is shown, or keep a single manifest file listing all markers.
- Effort: small. Risk: low. Not confirmed as a bottleneck.

### 6. Idle timers in the browser UI

- Evidence: `Main.tsx:241` (60 s fallback), `:246` (5 s heartbeat), `:258` (60 s sleep check), `:750`; `pages.ts:1296-1332` (timers at 4000, 3500, 5000 and 5000 ms); `elementPop.ts:156` (400 ms, only while a pop is open); `LoadBar.tsx:14` (150 ms, only while loading); `orgPolicy.ts:63` (5 min); `pageLoads.ts:42` (100 ms poll while a load is awaited).
- Cost: with the window visible and nothing happening, about 1-2 wakeups per second in total from the 3.5-5 s timers plus the heartbeat. When the window is hidden, `whileShown` stops most of them.
- Fix: merge the 3-5 s timers into one scheduler tick, and replace polling with events where the host already emits them. Measure first with the wakeups harness.
- Effort: medium. Risk: low.

### 7. Host-side periodic work (for completeness: low impact)

- `housekeeping.rs:46-86`: event-driven, one wake per request expiry or about 10 minutes (`refresh_period`, 550-650 s). Each loop runs a `spawn_blocking` store query (`request_list`, up to 1000 rows).
- `bgwork.rs:59`: heartbeat 300 s. `schedule.rs`: sleeps to the earliest due run, nothing when empty. `updates.rs`: auto-safe updates one pass after one minute, then every 30 minutes (per `lib.rs` comment). `app.rs:42` memory sample every 30 s (5 s while the level moves). `app.rs:JANITOR_EVERY` 300 s.
- Total idle host wakeups: about 0.05-0.1 per second. Not worth optimising before the browser UI timers.
- Possible small win: have memory sampling back off to 60-120 s while the window is hidden.

### 8. Thumbnails and favicons

- Evidence: `core/types.ts:103` stores thumbs under the KV key `browser.thumbs` ("Tiny page thumbnails by tab (Stacks piles)"). I did not trace favicon storage or whether either is loaded lazily at startup.
- Cost: unknown. Check the size of the KV value and whether it is read and parsed before first paint.
- Fix: load thumbs lazily when the Stacks view opens.
- Effort: small. Risk: low. Unverified.

## What I did not verify

- Any timing or memory number. All costs are estimates.
- That `closePage` terminates the WebContent process on each platform (WKWebView on macOS, WebView2 on Windows, WebKitGTK). The harness below checks this directly.
- The Vite build settings: `apps/browser/vite.config.ts` delegates to `defineMiniApp` from `@mini/sdk/vite`, and I did not read that file, so minify and target are unknown.
- The full order of work in `Host::build`, in `serve`, and in the shell webview load. I read the main parts, not every branch.
- Favicon cache behaviour (finding 8).

## Benchmark harness proposal

Goal: one script that runs the metrics below on a fixed profile and prints a table, so a change can be compared before and after. Use a fresh copy of a seeded profile (the `--seed-demo` flag exists in `mini-desktop` main) and a release build.

| Metric | How to measure | Existing hook |
|---|---|---|
| Cold start to interactive | Launch with the OS file cache dropped (macOS `purge`). Time from process start to the shell posting a `shell-ready` mark. | Add `performance.mark("interactive")` in `main.tsx` after the first render and send it through `Log`. Use the `startup:` tracing at `app.rs:376` for the host half. |
| Warm start | Same, without dropping caches. | Same. |
| Tab switch p50/p95 | Drive 200 switches among 10 loaded tabs through the browser's own `runCommand("nextTab")` path. Record time from command to the `wv.show` call resolving. | Wrap `sync()` in `pages.ts:1153` with `performance.now()` and collect into an array. |
| New tab to first paint | Open a tab to a local static page, record time from `newTab` to the page's first `loadStart`/`loaded` event. | `pageLoads.ts` already tracks loads. |
| Memory per idle tab | Open 1, 5, 10, 20 tabs of a local page, wait 30 s, read `host.metrics` snapshot. Report the host's total plus WebContent total, divided by tab count. Repeat after sleeping tabs to confirm the process is released. | `host.metrics` `snapshot` (`metrics.rs`, poll hint 2 s, min sample 1 s). |
| Idle CPU wakeups per second | 60 s idle with window visible and 60 s hidden. Linux: `perf stat -e sched:sched_switch -p <pid>` or `pidstat -w`. macOS: `sudo powermetrics --samplers tasks` (idle wakeups column) or Activity Monitor's "Idle Wake Ups". | `host.metrics` CPU history for coarse load. |
| Session restore | Profile with 20 tabs. Time to the active page's first paint, and live process count after 10 s. | Compare before and after finding 1. |

Practical notes: run each measurement at least 10 times and report median and p95. Pin the same display scale and window size. Record the git sha, build profile and OS. Keep the harness in `scripts/` or `tools/` and have it write JSON, so results can be diffed in CI. A first version can be a shell script around `host.metrics` over the local HTTP API plus the three browser marks above.

## Suggested order

1. Add the marks and run the harness for a baseline (nothing else can be judged without it).
2. Findings 2 and 3 together (pressure-driven and count-scaled sleep): smallest change for the biggest memory win.
3. Finding 1 (lazy restore) once the baseline shows launch time grows with tab count.
4. Finding 4 profile experiment, then finding 6 timer merge.
