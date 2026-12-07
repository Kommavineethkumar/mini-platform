# Mini browser performance: combined plan (2026-12-05)

Sources: reports 01–06 in this folder. All six audits are code reading only. No profiling was done, so every ms/MB figure below is an estimate until Phase 0 measures it.

## Benchmarks

### Speedometer 3 (user-supplied baseline)
- **Mini baseline: 30.85 ± 2.24** (10 iterations, raw JSON in `bench/speedometer3-baseline.json`).
- Slowest suites (mean ms): TodoMVC-jQuery 89.8, React-Stockcharts-SVG 64.8, NewsSite-Next 56.8, NewsSite-Nuxt 51.7, Editor-TipTap 42.8.
- **What Speedometer can and cannot see.** It runs inside one page, so it mostly measures the system WebKit/JavaScriptCore engine. It can't see shell UI re-renders, overlay snapshots, tab switching, IPC or memory. Mini can only lower the score by adding work inside the page or by starving or throttling the WebContent process. Levers that do reach it:
  1. **Page hooks (F4, report 01).** A 9.9 KB script is injected at document start into *every frame* (`native.rs` ~3717, `with_initialization_script_for_main_only(hooks, false)`). It wraps `console`, `fetch` and XHR. Each event becomes a JSON `ipc.postMessage` that is parsed on the host main thread. Speedometer runs its suites in an iframe, so the hooks wrap every console call and network request in the run.
  2. **Host main-thread contention.** Polls and per-event re-serialisation (reports 02/04/06) compete for CPU with the WebContent process on smaller machines.
  3. **Occlusion/visibility throttling.** If the page is ever marked hidden or occluded (`occlusion.rs`), WebKit throttles timers and rAF.
- **Required control:** run Speedometer 3 in Safari on the same Mac, power state and window size. Safari's score is the ceiling for a WKWebView browser. Any gap between Mini and Safari is overhead Mini adds, and only that gap can be closed. If Mini is already within noise of Safari, raising the score needs an engine change (Chromium path), not shell fixes.

### Mini-specific benchmarks (Phase 0 harness)
Speedometer won't show most of the user-visible wins, so the harness also measures:
| Metric | How |
|---|---|
| Cold start to interactive | `startup` trace in `app.rs` + `performance.mark("interactive")` in `Main.tsx` |
| Tab switch p50/p95 | Scripted `nextTab` over 20 loaded tabs, command → first paint of the new view |
| Overlay open latency | Command palette open → painted, with 1–4 visible pages |
| Shell renders per page load | React Profiler count during one navigation |
| Memory at 5/10/20/50 tabs | `host.metrics` RSS + per-WebContent RSS |
| Idle CPU wakeups | `powermetrics --samplers tasks` (idle wakeups), 60 s, window visible and hidden |

Rule: every phase ships with before/after numbers (median of 10 runs). Speedometer gets re-run after phases that touch the page, which are Phase 1 and Phase 4.

## Ranked bottlenecks (impact on what users feel)
| # | Bottleneck | Report | Fix | Effort |
|---|---|---|---|---|
| 1 | Hooks in every frame, wrapping console/fetch/XHR with IPC per event | 01 F4 | Main-frame only. Inject console/network hooks lazily, only while an agent or devtools is attached. Keep a bounded in-page ring buffer that is replayed on attach. Rate-limit and batch IPC. | S–M |
| 2 | Overlays take full-viewport PNG snapshots, base64 into the shell (80–300 ms) | 01 F2 | Draw menus, palette and dialogs in a child overlay webview/NSWindow above pages. No snapshots. | M–L |
| 3 | `pages` replaced on every host event; Main and TabStrip re-render on each progress tick (`setPage`, `pages.ts:112-119`, `:1927`; confirmed by 01 follow-up N3) | 02, 01 N3 | First a no-op guard in `setPage` (skip when nothing changed) plus a `progress` throttle (small, low risk). Then coalesce per rAF and move to per-tab signals and leaf components. Measure how often `progress` fires first, since no native emitter has been found. | S then M |
| 4 | Sidebar publish rebuilds and serialises up to 500 entries + thumbnails per change; O(n²) find | 02 | Diff publish, Map lookups, publish structural changes only | S |
| 5 | Host emits each progress/title event uncoalesced to every app's socket | 04 | 16 ms coalescer in `HostState::emit`, topic subscription | S–M |
| 6 | No tab lifecycle: eager restore of all tabs, no discard under memory pressure | 01 F1, 06 | Lazy restore (active tab only). `TabManager` with Live/Frozen/Discarded, driven by `memoryPressure` and an LRU budget. | M |
| 7 | ~~setBounds storms~~ **Downgraded by 01 follow-up:** 0 calls when idle, ≤1 per frame during a resize, deduped by `sentBounds`, and no SQLite write for user actors. Only the overlay `evaluate_script` per move remains, and Phase 5 removes it. | 01 F3 | No separate work | — |
| 15 | `glassBridge.flush` forces layout and `JSON.stringify` of every panel on each frame during animations/drags | 01 N2 | Dirty-panel diff, rects read from `ResizeObserver` instead of forced layout | S–M |
| 8 | Polling: 2.5 s loading poll, 3.5–5 s sweeps, 5 s/60 s timers | 03, 06 | Host-pushed events plus one slow backstop poll. Pause when the window is hidden. | M |
| 9 | Tab persistence writes full state on activate/title; history is one KV array re-sorted per visit | 02 | Debounced, per-tab patches. History via host SQLite queries. | M |
| 10 | Chromium engine: base64 JPEG frames over a text WS, forced 2× scale, no warm pool | 03 | Binary WS frames, per-tab DPR capped to the visible box, pre-warmed browser | M |
| 11 | Release build `opt-level="z"` for host/desktop | 06 | `opt-level=3` (or `s`) + `lto="thin"` for host/desktop. Measure binary size against speed. | S |
| 13 | `agent_script` inlines the 64.8 KB page-agent bundle into every automation call, though it is already installed at document start | 03 follow-up F1 | Call `__miniAutomation` directly; send the bundle only if it is missing | S |
| 14 | `recordGen` map never cleared in `closeOwnedPage` (the only confirmed map leak; the wider leak claim was refuted) | 03 follow-up | One-line delete | S |
| 12 | History url/title are sealed, so suggest must scan and decrypt rows | 04 | Keyed blind-index / in-memory decrypted trigram index built at unlock | M |

## Phases (≤5 files each, verified, wait for approval between phases)
- **Phase 0: Measure.** Benchmark harness script, `performance.mark`s, Safari Speedometer control, baseline table committed here. No behaviour change.
- **Phase 1: In-page overhead (Speedometer lever).** #1 page hooks + #11 opt-level. Re-run Speedometer and compare against baseline and Safari.
- **Phase 1b: Agent automation path.** #13, #14, and the 400 ms `wait_for` poll becoming event-driven.
- **Phase 2: Shell render storm.** #3, #4 (`pages.ts`, `Main.tsx`, `TabStrip`, `sidebar.ts`, `core/sidebar.ts`).
- **Phase 3: Host event path + glass.** #5, #8 host side, #15 (`state.rs`/`ws.rs`, `pages.ts` polls, `glassBridge`).
- Notes from 01 follow-up: the 500 ms app tick doesn't wake an idle app (refuted), F5 (JSON IPC) is down to low-medium, and hook logs are ring-capped at 500 but still cross IPC, so Phase 1 still applies. Still unverified, needs a profiler: the number of WebContent processes, implicit CALayer animations in `ChildContainer::place`, and `windows_json` push coalescing.
- **Phase 4: Tab lifecycle + memory.** #6 lazy restore, TabManager, pressure-driven discard. Re-run Speedometer with 20 background tabs open.
- **Phase 5: Overlays without snapshots.** #2 (largest change, its own design note first).
- **Phase 6: Storage + Chromium engine.** #9, #10, #12.
- Aside 2.0 feature gaps (report 05) are a separate track after perf. Top items: context-awareness index, MRU tab switcher (B30), background ask (B6b), drag-to-split (B4).

## Open questions
1. What Speedometer score does Safari get on the same machine? This decides how much of the score Mini can move.
2. Was the baseline taken with the WKWebView engine or the Chromium engine, and with the agent panel open?
3. Is losing early console logs acceptable when no agent is attached, given the ring buffer replays the last N on attach?
