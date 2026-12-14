# CEF integration: performance (2026-12-14)

Scope: the Browser app's embedded Chromium (CEF, the Chromium Embedded Framework), macOS only, out of process in `MiniCefHelper.app`.

How this note was made: code reading only. Nothing was built, run or measured. A code-reading audit produced 226 findings (188 gaps, 38 present). **Every cost below is an estimate from reading code.** No number here has been measured. The audit found no CEF measurements anywhere in the repo. The CEF tests and benches in `crates/mini-host/src/engines/cef.rs` (`handles_600_tabs_on_1gb_ram…` near line 1684, `CEF_COALESCE_BENCH` near line 1753) time only Rust bookkeeping and coalescing. They never start a helper. Comments such as "~1 µs per swap" are claims, not results.

Line numbers are for the working tree at the time of writing. The owner's eight files have uncommitted edits: `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `scripts/package-macos.sh` and `scripts/run-demo.sh`. Other files were also dirty when this was written (2026-12-14, from `git status`): `apps/browser/src/ui/Main.tsx` and `apps/browser/src/agentActions.ts` are two of them and appear in phase file lists, so check with their author before those phases (C22, C36, C39 and C60 edit `Main.tsx`; C30 and C50 edit `agentActions.ts`). Re-run `git status` before starting any phase. Re-check lines before acting.

Words used here:

- **ask**: the agent chat panel.
- **kin**: the people and sharing layer.
- **stain**: the per-site page-colour tint of the Browser chrome. It is read from the page with `readPageColor`.
- **xray**: the page-inspection overlay.
- **lookAgain**: the "revisit this page" memory. `noteLoaded` feeds it.
- **island**: the floating toolbar island over the page.
- **OSR**: off-screen rendering. CEF draws into a GPU surface that Mini places in its own window instead of owning a native window.
- **IOSurface**: a macOS GPU-shareable image buffer.

## 0. What the earlier plan covers, and what it does not

`docs/research/browser-perf-2026-12-05/00-PLAN.md` and `07-engine-perf-phase.md` cover the WKWebView and CDP screencast engines. Landed or planned there: page-hook injection, a 16 ms event coalescer, TabManager Live/Frozen/Discarded, binary WebSocket frames, a `stream_scale` cap, thumbnail `shrinkSource`, Chromium `prewarm` and `set_foreground`. None of that touches the CEF path, except the TabManager policy in `apps/browser/src/tabManager.ts`, which also runs for CEF tabs. This note reuses that plan's rules: Phase 0 is measure, before and after numbers are the median of 10 runs, each phase touches at most 5 files and waits for approval.

## 1. Summary

1. The frame path copies no pixels. It sends one Mach message per frame and sets `CALayer.contents`. Its likely cost is small. Its main risk is correctness, not speed: Mini holds the IOSurface after the callback returns, and the CEF header says not to.
2. The likely largest real costs are not in the frame path. They are: JS evals that run and discard their result, a sequential 5 s audio poll that wakes every background renderer, background tabs created visible at full frame rate, and a `was_resized` per sidebar-slide frame.
3. Two hangs and losses are reliability bugs that look like speed bugs: a blocking `accept()` with no timeout (`perf-14`) and SIGKILL 20 ms after `quit` (`perf-22`).
4. No CEF measurement exists. Phase 0 builds the instruments first (C3 in `00-PLAN.md`, results in `02a-baseline.md`). Any change whose gain is uncertain waits for those numbers.

## 2. Paths as they are today

Each section: what the code does, estimated cost, proposed change, risk. Estimates are marked **(est.)**.

### 2.1 Message loop pumping

**Code.** `cef_helper_mac.m` `main` (1640–1718) calls `cef_initialize(&main_args,&settings,NULL,NULL)` with no `cef_app_t`, then `cef_run_message_loop(); cef_shutdown();` (1709–1710). There is no `external_message_pump`, no `multi_threaded_message_loop`, no timers. Control packets arrive on `ctl_reader_thread`, go through a 4096-slot single-producer ring (`g_bin_ring`) and are drained by one static task posted with `cef_post_task(TID_UI)` (`schedule_bin_drain`, `push_bin_cmd`, 1491–1520). A `g_bin_wake_pending` flag stops duplicate posts. When the ring is full the reader sleeps `usleep(200)` up to 50 times (1514), about 10 ms at most.

**Cost (est.).** `cef_run_message_loop` on the main thread is the standard macOS mode and is cheap. Idle wakeups come from Chromium's own timers, not from Mini. The 10 ms ring-full stall needs 4096 queued packets, which the Rust-side coalescing (`push_coalesced_bin`, 32768-byte batches) should make rare. Nothing here is likely to be a first-order cost.

**Change.** None now. Measure first (idle wakeups, section 4). If the helper shows high idle wakeups, the candidate is `settings.external_message_pump` with `CefBrowserProcessHandler::OnScheduleMessagePumpWork`. That needs a `cef_app_t`, which does not exist yet, and a `cef_app_t` is also needed for `on_before_command_line_processing`. Do not do it speculatively.

**Risk.** An external pump is easy to get wrong on macOS (nested loops during menus and drags). Keep `cef_run_message_loop` until a number says otherwise.

### 2.2 Frame path: compositor to screen

**Code.**

- `rh_on_accelerated_paint` (`cef_helper_mac.m:525–581`) returns early if the atomic `hidden` flag is set. Otherwise it calls `IOSurfaceCreateMachPort`, fills a `MiniCefFrameMsg` (`page_key`, `width`, `height`, `scale_x100`, `surface_id`, `content_rect`) and sends it with `mach_msg(MACH_SEND_MSG|MACH_SEND_TIMEOUT, …, 5)` (line 571). The 5 ms timeout is spent on the CEF UI thread. On failure it deallocates the port and drops the frame.
- `rh_on_paint` (508–523) logs once and ignores the buffer.
- The desktop receiver thread `mini-cef-mach-rx` (`crates/mini-desktop/src/cef_surface.rs:446–500`) calls `IOSurfaceLookupFromMachPort` and keeps only the latest frame per `page_key` in `LATEST_FRAMES`.
- One `dispatch_async_f` to the main queue, guarded by `WAKE_PENDING` (`drain_frames_on_main_queue`, 374–428), sets `CALayer.contents`, `contentsRect` (a crop from `content_rect`) and `contentsScale` inside `CATransaction.setDisableActions(true)`.
- `wi.shared_texture_enabled=1` at `cef_helper_mac.m:1012`. `shared_texture_enabled` and `external_begin_frame_enabled` are fields of `cef_window_info_t` (`include/internal/cef_types_mac.h`), set per browser at creation. They are not `cef_settings_t` fields. The header comment for `shared_texture_enabled` reads "Currently only supported on Windows (D3D11)", so the F1 instrument also records which callback delivers frames on this build (`on_accelerated_paint` or `on_paint`) before anything else relies on it. There is no ack, backpressure or fence.

**Cost (est.).** No pixel copy. Per frame: one Mach port create and send in the helper, one lookup and a mutex insert in the receiver, and at most one main-queue hop per display tick. At 60 fps this is likely well under 1 ms of CPU per frame across both processes **(est.)**. The 5 ms send timeout is a UI-thread stall only if the receiver stops draining. A stall would drop frames silently.

**Correctness risk, not just speed.** The `on_accelerated_paint` header in CEF 156.0.34 says frames come from a pool, the handle "cannot be cached and cannot be accessed outside of this callback", and the contents "should be copied to a texture owned by the client" before the callback returns. Mini does the opposite: it sends the IOSurface to another process and keeps it as `CALayer.contents`. If Chromium reuses a pooled surface while Mini still displays it, the page can tear or show a stale frame. The practical effect is unmeasured. The audit raised this as `perf-3` (possible tearing). The headers also disagree about whether macOS shared textures work: `cef_types_mac.h` says "Currently only supported on Windows (D3D11)" on `shared_texture_enabled`, while `capi/cef_render_handler_capi.h` documents an IOSurface on macOS. Test on target hardware.

**Frame rate.** `bs.windowless_frame_rate = visible ? fps : 1` (1019). The header documents `windowless_frame_rate` as the maximum rate for `OnPaint`, minimum 1, default 30, and names no maximum. It says nothing about `OnAcceleratedPaint`. A 120 Hz target (Balanced and Performance tiers) is unproven. `wi.external_begin_frame_enabled` is never set, so Chromium's own timer paces frames and display latency can be up to one frame interval **(est.)**.

**Proposed change.**

- Measure first: delivered fps per tab, `mach_msg` return codes, stall count, and a tearing test (section 4, F1–F3).
- If tearing is seen: have the helper blit each frame into a client-owned IOSurface ring (a small GPU copy, for example `MTLBlitCommandEncoder`) and send that surface instead. Keep a ring of 3.
- If 120 Hz is wanted and the number shows the cap holds at 60: try `wi.external_begin_frame_enabled = 1` (a `cef_window_info_t` field, set when each browser is created) with the browser host's `send_external_begin_frame` driven from a `CVDisplayLink` in the helper. The helper, not the Rust host, must drive it, because the host has no display link for the helper's browsers. That is a larger change. First check on this build that frames are still delivered with the flag set (the header says shared textures are Windows only, so a macOS prerequisite check comes before any design), and do it only if Phase 0 shows pacing is the bottleneck.

**Risk.** A blit adds a copy and some GPU time per frame **(est.)** and needs fence handling. `send_external_begin_frame` is valid only when `wi.external_begin_frame_enabled` is set, and Mini must then drive every frame, including hidden tabs. Work items: `frame-pipeline-resize-scale` (`perf-3`, `perf-25`, `perf-5`, `page-22`, `x4-26`). `perf-25` (a stall in the send) is judged rare.

### 2.3 Input latency

**Code.** The Rust side (`cef.rs`) packs 32-byte binary packets (`CEF_BIN_*`) and `push_coalesced_bin` merges consecutive mouse-move, wheel and resize packets into batches of up to 32768 bytes for the `mini-cef-tx` thread. The helper's reader feeds the ring (2.1) and the UI-thread drain calls the CEF host functions (`send_mouse_move_event` and similar).

**Cost (est.).** Two thread hops plus one UI-thread task per batch. Input to the helper probably adds under 1 ms **(est.)**. The larger part is the next display frame (2.2): input is applied, Chromium paints on its next begin-frame, then the Mach hop and main-queue hop follow. A full input-to-photon figure is probably one to two frame intervals **(est.)**.

**Change.** None until measured (section 4, I1). Related gaps that are correctness rather than speed (`perf-26`, `native-input-ime`, `popup-widgets-osr`): no `on_cursor_change`, `on_popup_show` or IME handling. They are tracked in the feature matrix, not here.

**Risk.** Coalescing mouse-moves is already in place. Do not coalesce clicks, key events or wheel phases across a begin/end boundary.

### 2.4 Resize and sidebar-slide sync

**Code.** `ui/shell/src/frame/sidebarSlide.ts` runs a rAF `step` (lines ~233/236) that calls `applyWidth`, then `syncSidebarLayout()` (~193). That posts a message to wry IPC `ShellIpc::WebviewBounds` (`crates/mini-desktop/src/app.rs` ~999) and reaches `cef_views.set_bounds_from_ipc` (`cef_surface.rs:880–893`). That function sends `CEF_BIN_RESIZE` on every integer width or height change. The helper's op 7 (`cef_helper_mac.m:1276–1292`) calls `was_resized` each time and `notify_screen_info_changed` only when the scale changed. Frames at the old size are cropped with `content_rect`. `app.rs` ~1422 hardcodes window `"main"` for `CefUiCmd::SetBounds`. The native slide animates only `self.children`, not `cef_views` (`native/pages.rs:338–351`).

**Cost (est.).** A 250 ms slide at 60 fps is about 15 resizes, each making Chromium re-layout and raster at a new size. This is the likely cause of a stuttering slide **(est.)**. CEF also always renders at a default 2.0 scale (the app passes a scale only for offscreen engines), so a 1x display wastes GPU on pixels it cannot show. `rh_get_screen_info` (495–506) reports the view size as the screen rect, and there is no `get_screen_point` or `get_root_screen_rect`. `viewDidChangeBackingProperties` is not handled.

**Change.**

- During a slide, hold the helper's size and let the layer scale or crop, then send one final `CEF_BIN_RESIZE` at the end. This is a change in `set_bounds_from_ipc` (debounce by gesture, with an end marker from `sidebarSlide.ts`).
- Report the real screen in `rh_get_screen_info` and the real backing scale. Call `notify_screen_info_changed` and `was_resized` on `viewDidChangeBackingProperties`.

**Risk.** Holding the size shows a stretched or cropped page for a few frames. Check it looks right before shipping. The recent commit `947ea01fc` (synchronise sidebar, browser bounds, toolbar and island during slides) is the baseline to compare against.

### 2.5 Tab switch and show/hide

**Code (working tree).** `pages.ts` `sync()` (~1437–1490). For a CEF tab with `sentVis.get(id) !== true` it runs `beforeCefShow`: `measure(true)`, then `await refreshRect()` (a round trip), then `place(…, beforeCefShow=true)`, which bypasses `sameSent` and `fastSetBounds` and awaits `wv.setBounds`, then `wv.show`. Previous tabs hide in parallel through `hideView`. In Rust, `set_visible` calls `revive_if_hibernated` when the tab is hibernated and otherwise sends `CEF_BIN_VISIBILITY`. In the helper, show is `set_windowless_frame_rate(target)`, `was_hidden(0)`, `set_focus(1)`, `invalidate(PET_VIEW)`. Hide is `set_focus(0)`, `was_hidden(1)`, `set_windowless_frame_rate(1)` (`cef_helper_mac.m:1072–1092`). I did not trace whether `mini.cap("host.webview",…)` goes over HTTP or shell IPC.

**Cost (est.).** Three serial awaits before the new tab appears: rect refresh, bounds, show. Each is at least one IPC round trip. A switch to a live tab is probably several frames **(est.)**. A switch to a hibernated tab is a full browser creation plus a URL reload and loses history, scroll and form state (2.6).

**Change.**

- Overlap `refreshRect` with `setBounds` where the rect has not changed, or reuse the last rect when the window has not resized.
- Prefer `invalidate` before the first frame so the first visible frame is not stale.
- Measure first (section 4, T1).

**Risk.** Skipping the rect refresh can show the page at the wrong size after a window resize. Keep the refresh when the window changed.

### 2.6 Background tabs, throttling and hibernation

**Code.**

- Creation: `pages.ts:1135` sets `startVisible = target.id !== "cef" && …` and line 1142 omits `visible` for CEF. `mod.rs:1939` defaults `visible` to true. A background CEF tab is therefore created visible at the full target fps until a later hide. Visible tabs are not eviction candidates. Agent actions can create pages on non-active tabs (`agentActions.ts:50`, `agentGuard.ts:86`).
- Throttling: hidden tabs use `was_hidden(1)` and 1 fps, and `rh_on_accelerated_paint` returns early. No background-throttling-disabling flag is set, and a test asserts that (`cef.rs` ~1643).
- Host LRU: `enforce_live_budget` (`cef.rs:1066–1118`) orders by `last_active_seq`, skips visible and inspected tabs, and closes the rest with `CEF_BIN_CLOSE`. It does not check audio, form state or agent use. `max_live_tabs` by tier is 2 / 4 / 8 / 16. The working tree changes the Performance tier to `(bytes/512MiB).clamp(16,48)`: 16 on 8 GB, 32 on 16 GB.
- Revival: `materialize_tab` and `revive_if_hibernated` (1136–1195) create a new browser and reload the URL. History, scroll and form state are lost (`nav-6`, `nav-10`, work item `tab-history-page-state`).
- `register_tab_in_pool` (1199+) makes hidden creates past budget start Hibernated, with no renderer.
- Memory pressure: `memory_pressure.rs` polls `kern.memorystatus_vm_pressure_level` every 30 s (5 s while changing) with a 10 s settle. It is not a `DISPATCH_SOURCE_TYPE_MEMORYPRESSURE` source. In the working tree "warning" now sends only `MEM_TRIM(1)`, and "critical" still calls `enforce_live_budget(0,None)`, which closes every hidden uninspected tab with no audio or form check. `MEM_TRIM` at level 2 or above clamps visible tabs to 60 fps, and the clamp persists until the next VISIBILITY op.
- App policy: `tabManager.ts` has a second policy with the thresholds 1536/3072 MiB duplicated, `LIFECYCLE_CHECK_MS` 60 s, `BUDGET_SETTLE_MS` 1500 and `FORM_CHECK_MS` 800. It skips active, audible, agent and form-dirty tabs. On CEF the form-dirty eval returns null (2.9), so `keepForForm` keeps the tab. CEF tabs are therefore never discarded by the app policy. That fails safe but means the host LRU is the only reclaimer.

**Cost (est.).** Creating a background tab at full fps costs GPU and CPU until the first hide; how long that is depends on the caller. A hidden renderer is the main memory cost (a typical page is on the order of 100 MB or more **(est.)**; measure with `footprint`). The 600-tab test shows the bookkeeping scales, not that Chromium does.

**Change.**

1. Pass `visible:false` for every CEF create that is not the active tab (`pages.ts:1135/1142`). Small. Fixes `perf-8` and `robust-22`. It ships in C29 of `00-PLAN.md`, with the other background-tab work, because it changes first-frame timing and so needs the B1 and B2 baseline from C3.
2. Make the critical-pressure sweep skip audible tabs and form-dirty tabs. This needs the eval channel (2.9) for form state and an audio signal. CEF has no audio handler today, so no tab is ever in `authoritativeAudio`. Add `CefAudioHandler` (`on_audio_stream_started` / `on_audio_stream_stopped`) as part of `playback-policy-keys` (`media-10`, `media-13`). The risk is Medium, not Low. `get_audio_parameters` decides whether capture happens: returning 0 cancels capture, so no stream events would fire, and returning 1 may redirect the audio stream away from the normal output path. First check, before anything else is built: on a CEF tab that plays audio, return 1 with the stock parameters and confirm that the sound still comes out and that `on_audio_stream_started` fires. Fallback if it does not: the DevTools `Media` domain over the `cdp` op, or the Chromium audible state. Keep the C4 skip of the hidden-tab audio poll until the check passes.
3. Keep history and scroll across hibernation (`tab-history-page-state`) so a revive is not a lossy reload.
4. Replace the 30 s poll with a `DISPATCH_SOURCE_TYPE_MEMORYPRESSURE` source (`perf-10`, `perf-12`). There is no CEF API to post a memory purge to renderers (verifier note on `perf-12`), so the only levers are `was_hidden`, frame-rate drop and closing the browser.
5. Idle power: `NSProcessInfo beginActivityWithOptions` and App Nap behaviour are speculative (`perf-9`, `perf-21`). Test before building.
6. Remove the duplicated threshold constants from `tabManager.ts`; the host should own the budget.

**Risk.** Closing a tab with an active form or audio loses user data or interrupts playback. Never purge those. The `MEM_TRIM` 60 fps clamp persisting after the pressure ends is a small bug to fix in the same pass.

### 2.7 Startup and first page

**Code.**

- `engine_warmup.rs`: `PREWARM_AFTER` is 3 s, and prewarm runs only if the window is visible, pressure is Normal and Low Power Mode is off. `prewarm_default` (`mod.rs:1787–1795`) calls `cef.ensure_ready()`, which calls `ensure_helper`.
- `ensure_helper` (`cef.rs:878–1020`) takes a tokio `starting` lock (884) and holds it across `ensure_installed_blocking` (download of an estimated 135–140 MB, not measured, with `ureq`, no timeouts, then tar extract, then a `clang -O3` build at line 542) and then a blocking `listener.accept()` inside `spawn_blocking` (~936–942). There is no accept timeout and no `child.try_wait()`. A helper that dies before it connects hangs every CEF tab on the `starting` lock. The helper connects to the socket before `cef_initialize` (`main`), which narrows the window but does not close it. If Mach `bootstrap_look_up` fails, the helper only prints and carries on with `g_mach_tx` NULL, so the app waits for frames that never come.
- A rebuild with `clang` runs whenever `helper.rev` differs from `HELPER_BUILD_REV` (`"11"`, `cef.rs:454`).
- Prewarm creates a helper but no browser. The GPU and renderer processes are cold at the first page, so the first navigation pays process launch plus first-frame latency (`perf-6`, `perf-13`).
- The working tree APFS-clones the framework (`cp -cR`) into the helper bundle and codesigns it ad hoc with `codesign --verify --strict --deep`.
- No archive hash or pin is checked (`perf-24`, `archive-verify-pin`).
- Download progress in `mod.rs:788–826` uses a hardcoded 140,000,000 total, which is an estimate of the archive size and not a measured one.

**Cost (est.).** First ever use: minutes (download plus compile, network-bound). Later launches: helper process start plus `cef_initialize`, probably on the order of a few hundred ms **(est.)**, then browser creation, GPU process and renderer launch for the first page, probably several hundred ms more **(est.)**. This may exceed the project budget of 1,000 ms startup to ready for the first CEF page. Measure before concluding.

**Change.**

1. `helper-listener-handshake` (`perf-14`, `net-29`, `robust-4`, `x4-29`, `x2-11`): replace the blocking `accept()` with a non-blocking accept loop with a deadline (for example 15 s), poll `child.try_wait()` each tick, and fail the `starting` lock with a typed error. Small, high value, P0.
2. `latency-prewarm-timing` (`perf-6`, `perf-13`, `perf-15`): after the handshake fix, create one hidden `about:blank` browser at prewarm to bring up the GPU and renderer processes. Record the timestamps `on_load_start` and `on_load_end` and the create-to-first-frame time. It depends on `cef-create-preconditions`.
3. `install-progress-cancel` (`x3-1`, `x3-2`, `x3-3`, `x3-10`): use `ureq` 3.5.1 `timeout_per_read` (not `timeout_recv_body`), a real content-length for progress, and a cancel path.
4. `archive-verify-pin` (`perf-24`, `net-24`, `x3-11`, `robust-15`, `x3-7`): pin the CEF version and a SHA-256, and verify before extract.
5. Do not preconnect (`perf-17`, not planned). The address bar is Mini's own HTML, so there is no Chromium omnibox predictor. Revisit only if the timing work shows connection setup dominates first-navigation latency.

**Risk.** A prewarmed browser holds a renderer (memory). Keep the existing gating (Normal pressure, window visible, Low Power Mode off). A hash pin means a version bump is a deliberate change.

### 2.8 Shutdown and orphaned helpers

**Code.** `CefRuntime::shutdown` (`cef.rs` ~1590) sends `{op:'quit'}`, sets `alive=false`, sleeps 20 ms on a tokio worker, then drops the `HelperProc`. `HelperProc::drop` (656–670) runs `child.kill()`, `wait()` and `kill_group(SIGKILL)`. The helper's `cef_quit_message_loop` and `cef_shutdown` cannot finish in 20 ms, and there is no cookie-store flush (`flush_store`). `persist_session_cookies=1`. The helper also quits on socket EOF (`ctl_reader_thread`, `cef_helper_mac.m:1589`), which is the guard against orphaned helpers. The `mod.rs` shutdown path has a 4 s timeout for `chromium.stop_all`, then `cef.shutdown()`.

**Cost (est.).** Shutdown is fast and rough. The cost is the lost data: recent cookies and any unflushed cache state (`perf-22`, judged a narrow edge case). It is not a speed cost.

**Change.** `helper-shutdown-ordering` (`perf-22`, `robust-5`): call the cookie manager's `flush_store` and wait for its completion callback (with a 2 s cap, a named constant, the same figure `00-PLAN.md` C2 uses), send `quit`, then `waitpid` with a deadline before SIGKILL. Keep `kill_group` and the quit-on-EOF path: `process_group(0)` at spawn and `kill_group` already exist, and this change only adds the wait before them.

**Risk.** A longer shutdown is visible to the person. Cap it and still kill on the deadline. Keep the EOF quit as the orphan guard.

### 2.9 Cost of JS eval round trips

**Code.** `execute_java_script` is fire and forget. In `mod.rs`, the CEF automation match (~2060–2112) answers `eval` with `eval_fire` plus `{result:null}` (2097–2100) and `find` with a fake `{found, count:0, index:0}` (2091–2095). `capture`, `input` and `frameAck` fall through to `UnsupportedRole` (~2109). Callers still run scripts and wait on results that never come:

- `afterLoad` (`pages.ts` ~2450) starts `readPageColor` (up to 2 evals, 1.2 s apart, 4 s deadline each, for stain), `fetchIcon`, `noteLoaded` (lookAgain), `notePlaceLoaded` and `scheduleThumb`.
- `pollPageAudio` (`pageAudio.ts:305`) awaits one `audibleScript` eval per non-loading tab, one after another, every `AUDIO_POLL_MS` = 5000 ms (`pages.ts:1575`, gated by `needsAudioPoll` ~1664–1675). It includes hidden CEF tabs, so each poll wakes every background renderer. The results are discarded.
- `readScroll` (`pages.ts:1983`) and `formDirty` (`pages.ts:1706`) get null.
- Other timers: `BOUNDS_BACKSTOP_MS` 30000 (`:1571`) and `OWNERSHIP_BEAT_MS` 3500 (`:1573`).
- `thumbs.ts` marks the host unsupported after a no-op code, so thumbnails stop quickly.

**Cost (est.).** The audio poll is likely the largest avoidable idle cost: with N CEF tabs it wakes N renderers every 5 s for nothing **(est.)**. This conflicts with the project rule "do not poll… back off and stop when the view is hidden" and the idle CPU budget (about 0, at most 1%). A real round trip, once added, would be one socket hop, one `Runtime.evaluate` in the renderer and one reply, probably a few ms **(est.)**.

**Change.** `eval-result-channel` (`page-27`, `x4-3`, `x1-2`, `perf-19`, `x1-17`).

- Step 1 (small, do first): on CEF, skip the audio poll for hidden tabs and skip evals whose result is known to be null, until the channel exists. Gate by an `evalReturnsValues` capability flag from the engine (`features.page.evalReturnsValues`, false for CEF, in `pageAudio.ts` and `pages.ts`) so other engines are untouched. This step is C4 in `00-PLAN.md`, and it lands before favicons and audible polling are enabled on CEF tabs.
- Step 2 (C5): implement a real result with `Runtime.evaluate` sent through `send_dev_tools_message` (with `returnByValue:true`) and a `CefDevToolsMessageObserver::OnDevToolsMethodResult` observer that routes the result back by message id. The helper keeps a map from message id to request id with a timeout. The message router (`cefQuery`, `include/wrapper/cef_message_router.h`) is C++ only and is not available to the C API helper, so it is not an option. Use `send_dev_tools_message` with JSON text; `execute_dev_tools_method` takes a dictionary instead, and a `message_id` of 0 is assigned by CEF, so the helper picks its own non-zero ids per tab. The `add_dev_tools_message_observer` call returns a `cef_registration_t`; keep it in the per-tab record and release it when the browser closes.
- Step 3: replace the audio poll by `CefAudioHandler` events (2.6).

**Risk.** Dev-tools methods run in the page's context and can be slow on a busy renderer; keep the timeout. `perf-19` is rated broken P1, but the verifier notes the damage is favicons, reader mode, find count, stain and the audio poll, not data loss. Form-dirty fails safe.

### 2.10 Chromium switches and GPU settings

**Code.** `build_cef_chromium_args` (`cef.rs` ~284–343). Tier by RAM: up to 1.5 GB UltraLow, up to 3 GB Low, up to 6 GB Balanced, above that Performance. Target fps 60 / 60 / 120 / 120. `MINI_MEMORY_TIER` and `MINI_MEMORY_MB` override it. `MINI_CEF_NATIVE=0` disables CEF.

Always on: `--use-mock-keychain`, `--password-store=basic`, `--enable-gpu-rasterization`, `--enable-zero-copy`, `--enable-native-gpu-memory-buffers`, `--enable-quic`, `--enable-parallel-downloading`, `--enable-smooth-scrolling`, `--v8-cache-options=code`, `--renderer-process-limit=N`, `--disk-cache-size`, `--media-cache-size`, `--disable-component-update`, `--disable-background-networking`, `--disable-sync`, `--no-first-run`, `--no-default-browser-check`, `--disable-breakpad`, `--disable-domain-reliability`, `--mini-fps=N`. `--enable-features=` lists `UseSkiaRenderer`, `CanvasOopRasterization`, `BackForwardCache`, `AsyncDns`, `EarlyHintsPreloadForNavigation`, `QuickIntensiveWakeUpThrottlingAfterLoading`, `MemorySaverMode`, plus `Metal` on macOS. `--disable-features=CalculateNativeWinOcclusion,Translate,OptimizationHints`; `CalculateNativeWinOcclusion` is Windows-only, so it does nothing on macOS. Only on UltraLow (`low_end_device_mode`): `--enable-low-end-device-mode`, `--disable-site-isolation-trials`, `--disable-dev-shm-usage`, feature `NetworkServiceInProcess`. `--process-per-site` on UltraLow and Low. `--js-flags=--max-old-space-size=N` when N is above 0 (plus `--optimize-for-size` on low-end). There is no `--disable-gpu`, `--in-process-gpu`, `--single-process` or `--autoplay-policy`. The CDP Chromium path sets `--autoplay-policy=no-user-gesture-required` (`chromium.rs:2512`). Settings: `no_sandbox=1`, `log_severity=LOGSEVERITY_FATAL`, `persist_session_cookies=1`.

**Cost (est.).** Real Apple-silicon Macs are Balanced or Performance tier, so the low-end flags rarely apply. Several flags may be inert on current Chromium, because Chromium removes or defaults features over time: `--enable-zero-copy`, `--enable-native-gpu-memory-buffers`, `UseSkiaRenderer`, `CanvasOopRasterization`. Their effect is unproven (`perf-1`, `perf-4`, `perf-7`, `perf-11`, `perf-16`, `perf-20`, `perf-23` are all rated "present", low priority). `--disable-site-isolation-trials` is UltraLow only (verifier correction to `perf-11`). The GPU path and VideoToolbox decode are Chromium defaults (`media-17`, `media-18`), so those need an acceptance smoke test (`chrome://gpu`, `chrome://media-internals`), not code. There is no `on_gpu_process_crashed` in the CEF API (`robust-2`), so GPU crash recovery must come from the renderer-terminated handler and frame liveness (`helper-crash-liveness`).

**Change.**

- No flag changes before Phase 0. Add a one-time dump of `chrome://gpu` (through the inspect op) to the measurement harness so the flags can be judged on real output.
- After that, prune flags that `chrome://gpu` or `chrome://version` show as inert, so the command line is honest. Treat pruning as a cleanup, not a speed change.
- `cef-settings-preferences` (`net-20`, `page-16`, `page-23`, `net-6`, `net-14`) and `proprietary-codecs` (`media-14`) are feature work. They are not performance changes.

**Risk.** Each flag was probably added for a reason that is not recorded. Do not remove one without a measured before and after. See section 6.

### 2.11 Caching

**Code.** `root_cache_path` is `<profile>/engines/cef/cache`, one shared cache for all stores (about 297 MB, an estimate from `du -sh` of `engines/cef/cache` on one machine on 2026-12-14; C3 measures it at 20 tabs). `--disk-cache-size` and `--media-cache-size` are set by tier (256 MB and 64 MB at Performance). `--v8-cache-options=code` is on. `BackForwardCache` is enabled. `CefRequestContext` is NULL at browser creation (`cef_helper_mac.m:1025`), so every tab shares the global context.

**Cost (est.).** A shared cache is the fastest for repeat visits. The disk cost is bounded by the flags. The real issue is isolation, not speed: one shared context means no per-store separation (`request-context-per-store`: `net-9`, `net-10`, `x2-7`, `robust-10`). Per-store contexts would split the cache and cost more disk and cold starts.

**Change.** None for speed. If per-store contexts are built for correctness, give each its own `cache_path` under `root_cache_path` and measure the disk and first-load cost. Reconsider the cache cap only after measuring the real size at 20 tabs.

**Risk.** Splitting the cache lowers the hit rate. Never share one `cache_path` between two live request contexts with different settings.

## 3. Estimated cost summary

| Path | Likely cost today (all est.) | Confidence | Biggest unknown |
|---|---|---|---|
| Message loop | Low | Medium | Idle wakeups |
| Frame path | Low CPU per frame | Medium | Tearing from pool reuse; 120 Hz |
| Input | 1–2 frames to photon | Low | Real number |
| Resize and slide | About 15 relayouts per slide | Medium | Visible stutter |
| Tab switch | Several frames; reload if hibernated | Medium | Capability transport cost |
| Background tabs | Full fps until hidden; idle renderer wakeups | Medium | RSS per tab |
| Startup | Several hundred ms to first page after helper start | Low | Cold GPU and renderer |
| Shutdown | Fast, lossy | Medium | Cookie loss rate |
| Eval | N renderer wakeups every 5 s | High | None; it is a code fact |
| Flags and GPU | Unknown | Low | Which flags are inert |
| Cache | Fine | Medium | Disk growth |

## 4. How to measure (Phase 0)

Phase 0 is C3 in `00-PLAN.md`. It changes no behaviour. It adds instruments and records numbers in `02a-baseline.md`. Follow the earlier plan's method: median of 10 runs, 20 tabs, before and after numbers attached to every performance change (`CONVENTIONS.md`: "Measure before you optimise"). Targets below are hypotheses, not findings.

| ID | Path | Metric | Instrument to add or tool | Good number (hypothesis) |
|---|---|---|---|---|
| M1 | Message loop | Idle wakeups per second, helper and children | `powermetrics --samplers tasks` for 60 s, tab visible and hidden | Hidden tab near 0; idle CPU at most 1% |
| F1 | Frame | Delivered fps per tab | Per-tab counter in `rh_on_accelerated_paint`, reported on the stats op | At least 55 at a 60 target |
| F2 | Frame | `mach_msg` return codes, stall count, time in the call | Counters around `cef_helper_mac.m:571` | Stalls near 0 |
| F3 | Frame | Tearing or stale frames | Animated test page (a frame counter drawn in the page) plus CALayer capture, compare counter order | No out-of-order or half-updated frames |
| F4 | Frame | Whether 120 Hz is reached | F1 on a 120 Hz panel at the Performance tier | Report the cap; accept what is real |
| I1 | Input | Input to photon | Timestamp at packet send in Rust, `os_signpost` at the paint, and a page that paints on `mousemove` | Within 2 frame intervals |
| R1 | Resize | `was_resized` count and dropped frames during a slide | Counter in op 7, `sidebarSlide.ts` marks, Instruments Metal System Trace | At most a few per slide |
| T1 | Tab switch | Click to first new-tab frame, p50 and p95 over 20 tabs | `performance.mark` in `pages.ts` sync, `os_signpost` on first frame after show | Within 1–2 frames for live tabs |
| T2 | Tab switch | Revive time of a hibernated tab | Mark at `revive_if_hibernated` start and first frame | Report; no hypothesis |
| B1 | Background | Footprint per hidden tab and total at 5/10/20/50 tabs | `footprint` on helper and children, `CefStats` | At most 60 MB per extra tab (project budget) |
| B2 | Background | Energy of idle tabs | Instruments Energy Log, `powermetrics` | Idle near 0 |
| S1 | Startup | App start to helper connected, to browser created, to first frame, to `on_load_end` | `os_signpost` at each step, helper timestamps on the handshake | Whole path under the 1,000 ms budget; report the real figure |
| S2 | Startup | Helper start failure behaviour | Test hook that makes the helper exit before it connects | Fails in the deadline with a typed error |
| X1 | Shutdown | Quit to exit, and cookies kept | Set a cookie, quit, relaunch | Cookie present |
| E1 | Eval | Evals per minute per tab, idle | Counter in `eval_fire` | 0 for hidden tabs |
| E2 | Eval | Round-trip time once the channel exists | Timestamp at send and reply | A few ms |
| G1 | Flags | Real GPU state | `chrome://gpu` and `chrome://media-internals` through the inspect op, saved to a file | Hardware raster and video decode on |
| K1 | Cache | Cache size after 20 tabs, hit rate on reload | `du` on `root_cache_path`, `chrome://net-export` | Under the tier caps |

Tools: `powermetrics --samplers tasks`, Activity Monitor and `footprint`, Instruments (Time Profiler, Metal System Trace, Energy Log), and an `os_signpost` / `performance.mark` harness. Put new instrumentation behind a `MINI_CEF_STATS` switch that is off by default, and keep it out of release hot paths when off.

## 5. Ranked changes

Ranked by expected gain per unit of work, using the audit's own priorities where it had them. Effort: S is under a day, M is a few days, L is a week or more. "Gain" is an estimate. Gain marked "measure first" waits on Phase 0.

| Rank | Change | Work item key | Finding ids | Effort | Gain (est.) | Gate |
|---|---|---|---|---|---|---|
| 1 | Phase 0 instruments and numbers (section 4) | `diagnostics-logging` (partly) | `perf-15`, `robust-16`, `net-22` | S–M | Makes every later row decidable | None |
| 2 | Accept deadline, `try_wait`, typed start failure | `helper-listener-handshake` | `net-29`, `perf-14`, `robust-4`, `x4-29`, `x2-11` | S | Removes a hang of every CEF tab | None; P0. In `00-PLAN.md` this is C2, directly after the channel (C1), because the fake-helper tests it adds are used by every later phase |
| 3 | Create non-active CEF tabs hidden (`visible:false`) | `background-tab-power-memory` (step 1) | `perf-8`, `robust-22` | S | Cuts GPU and CPU for background creates | Ranked 3 by effort and gain, but `00-PLAN.md` ships it in C29 with the rest of the background-tab work, after the B1 and B2 baseline, because it touches `pages.ts` and changes first-frame timing |
| 4 | Stop wasted evals and the hidden-tab audio poll on CEF | `eval-result-channel` (step 1) | `perf-19`, `x1-17` | S | Removes idle renderer wakeups | None |
| 5 | Verify and pin the CEF archive | `archive-verify-pin` | `perf-24`, `net-24`, `x3-11`, `robust-15`, `x3-7` | M | Correctness and supply chain; no speed gain | None; P0 |
| 6 | Cookie flush and waited shutdown | `helper-shutdown-ordering` | `perf-22`, `robust-5` | S | Prevents cookie loss | None |
| 7 | Real eval results with `Runtime.evaluate` | `eval-result-channel` (steps 2–3) | `page-27`, `x4-3`, `x1-2`, `perf-19`, `x1-17` | L | Restores favicons, stain, find, reader | After rank 4 |
| 8 | Install timeouts, progress, cancel | `install-progress-cancel` | `x3-1`, `x3-2`, `x3-3`, `x3-10` | M | First-run reliability | None |
| 9 | Prewarm a hidden browser, and timing marks | `latency-prewarm-timing` | `perf-6`, `perf-13`, `perf-15` | M | Lower first-page latency | After `cef-create-preconditions`; measure first |
| 10 | Hold size during slides, true screen info | `frame-pipeline-resize-scale` | `perf-5`, `perf-3`, `perf-25`, `page-22`, `x4-26` | L | Smoother slide, less GPU | Measure first (R1, F3) |
| 11 | Snapshot and capture from the surface | `capture-surface-snapshot` | `perf-18`, `x1-3`, `x1-4`, `x1-5`, `x4-27`, `robust-20`, `x1-6` | L | Thumbnails and capture without an eval | After F-series numbers |
| 12 | History and scroll kept across hibernation | `tab-history-page-state` | `nav-6`, `nav-7`, `nav-8`, `nav-10`, `x2-14` | M | Cheaper, lossless revive | None |
| 13 | Event-driven memory pressure, `beginActivity`, idle fps | `background-tab-power-memory` (rest) | `perf-9`, `perf-10`, `perf-12`, `perf-21` | M | Battery and memory | Measure first (B1, B2) |
| 14 | Helper crash liveness | `helper-crash-liveness` | `robust-1`, `robust-2`, `robust-21`, `perf-2` | M | Recovery rather than a frozen tab | None |
| 15 | Audio handler and media keys | `playback-policy-keys` | `media-10`, `media-13` | L | Correct audio-aware eviction | First manual check in 2.6 (`get_audio_parameters`) |
| 16 | Display events (title, favicon, cursor) | `display-handler-events` | `page-12`, `page-11`, `perf-26`, `x4-16`, `nav-12`, `page-30`, `x1-8`, `x4-11` | L | Mostly function, some cost removal | None |
| 17 | Popup widgets, native input and IME | `popup-widgets-osr`, `native-input-ime` | `page-10`, `robust-19`, `x4-25`, `page-15`, `x4-22`, `robust-17` | L | Function, not speed | None |

Not planned: `perf-17` (preconnect, reason in 2.7) and `net-16` (extensions, reason: see `00-PLAN.md` section 6).

Rows 17 and 16 are on the list because the audit ties them to performance findings (`perf-26`). They are functionality gaps first. Their order here only reflects effort per speed gain, which is low.

### 02 phase to C-phase

Each phase below touches at most 5 files and waits for approval. The C-phases are in `00-PLAN.md` section 3. Paths without a directory are in `crates/mini-host/src/engines/`; every other path is written in full.

| 02 phase | C-phase | Files |
|---|---|---|
| Phase 0: measure | C3 | `cef_helper_mac.m` (counters), `cef.rs` (stats op, `MINI_CEF_STATS`), `apps/browser/src/pages.ts` (marks), `ui/shell/src/frame/sidebarSlide.ts` (marks), `docs/research/cef-integration-2026-12-14/02a-baseline.md` (new, the numbers) |
| Phase 1: hangs and the cheap wins | C2 (handshake deadline, shutdown flush), C4 (skip the audio poll and known-null evals) | C2: `cef_helper_mac.m`, `cef.rs`. C4: `apps/browser/src/pageAudio.ts`, `apps/browser/src/pageAudio.test.ts`, `apps/browser/src/pages.ts`, `apps/browser/src/engines/model.ts`, `crates/mini-host/src/engines/mod.rs`. `visible:false` (rank 3) is in C29 |
| Phase 2: install safety | C17 (pin and verify), C24 (timeouts, progress, cancel), C25 (atomic install, delete action) | C17: `cef.rs`, `mod.rs`. C24: `cef.rs`, `mod.rs`, `ui/shell/src/pages/settings/engine.tsx`, `ui/shell/src/pages/settings/engineLive.ts`. C25: `cef.rs`, `mod.rs`, `ui/shell/src/pages/settings/engine.tsx`, `ui/shell/src/pages/settings/engineLogic.ts`, `ui/shell/src/pages/tests/engines.test.ts` |
| Phase 3: eval channel | C5 | `cef_helper_mac.m` (dev-tools observer), `cef.rs`, `mod.rs`, `apps/browser/src/pages.engines.test.ts` |
| Phase 4: frame path and slide | C28, only after the F1–F3, R1 and F4 numbers from C3 | `crates/mini-desktop/src/cef_surface.rs`, `cef_helper_mac.m`, `cef.rs`, `ui/shell/src/frame/sidebarSlide.ts`, `crates/mini-desktop/src/app.rs` |
| Phase 5: background tabs and power | C29, only after the B1 and B2 numbers from C3 | `cef_helper_mac.m`, `cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts` |

## 6. What NOT to do

- **Do not set `--disable-background-timer-throttling`, `--disable-renderer-backgrounding` or `--disable-backgrounding-occluded-windows`.** They keep hidden tabs running and cost battery. A test in `cef.rs` (~1643) asserts they stay absent.
- **Do not add `--disable-gpu`, `--in-process-gpu` or `--single-process`.** They cut isolation and hurt both speed and crash recovery.
- **Do not set `--disable-site-isolation-trials` outside UltraLow.** It weakens site isolation for a small memory gain.
- **Do not weaken the sandbox or signing for speed.** `no_sandbox=1` is already a gap (`cef-sandbox`: `net-25`, `robust-13`). Do not widen it. Keep ad-hoc signing and `codesign --verify`.
- **Do not skip the archive hash check** to save time on install.
- **Do not drop `kill_group` or the quit-on-EOF in the helper.** They are the orphan guard.
- **Do not raise `windowless_frame_rate` above the current tier values on faith.** The header documents no maximum and says actual fps may be lower. Measure F4 first.
- **Do not remove `was_hidden` or the 1 fps floor for hidden tabs.**
- **Do not shorten the 5 ms Mach send timeout to 0, or make it block,** without an ack design. A blocked send stalls the CEF UI thread; a zero timeout drops frames silently.
- **Do not hold the IOSurface longer, or cache more of them, than the current design,** and do not remove a copy that a fix adds. The documented contract is a copy. See 2.2.
- **Do not rely on `--enable-zero-copy` or `--enable-native-gpu-memory-buffers` as proof of zero copy.** Check `chrome://gpu`.
- **Do not purge by closing audible or form-dirty tabs.** The critical-pressure sweep must not run until there is an audio signal and a form signal.
- **Do not add the hidden-frame preconnect hack** (`perf-17`). The omnibox predictor it imitates does not exist here.
- **Do not change `opt-level` for the helper or host** on a guess. The release profile is `opt-level = "s"` with thin LTO; the helper is already built with `-O3`.
- **Do not turn off `MemorySaverMode`, or add other unconfirmed flags, as a speed fix.** Judge from `chrome://gpu` and numbers.
- **Do not build new UI for any of this.** Performance controls, if ever needed, go behind "More" or "Advanced" (`docs/dev/SIMPLE_FIRST.md`), in plain words with no codenames, and stay reachable by search, route and shortcut. A "Sleeping tab" state shown to people needs a plain-language label and must not add a toolbar control.

## 7. Open questions

1. Does `OnAcceleratedPaint` deliver an IOSurface on macOS at all times in CEF 156, given the header disagreement? F3 and F4 answer it.
2. Does the tab-switch capability call (`mini.cap("host.webview",…)`) go over HTTP or shell IPC? It decides whether T1 needs a transport fix.
3. How often is the 5 ms Mach send timeout hit under real load?
4. Which of the always-on switches are inert in Chromium 156? G1 answers it.
5. Does the pressure-critical sweep ever fire in normal use? Add a counter in Phase 0.
