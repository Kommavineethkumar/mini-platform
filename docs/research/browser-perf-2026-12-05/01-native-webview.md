# 01 — Native tab/webview layer (crates/mini-desktop) — performance audit

Read-only research. No source file was edited and no state-changing git command was run. Static reading only, with no profiler, trace or Activity Monitor. Every ms/MB figure below is a reasoned estimate and is labelled as such.

## Executive summary

1. Every tab is its own `WKWebView` built lazily on open (`native.rs` ~3600–3724) and fully destroyed on close. There is no pool, no prewarm and no spare webview.
2. Nothing sleeps or discards a page. `memory_pressure.rs` feeds only `release_hidden_aux` (palette/menubar helper windows). Page webviews are never evicted.
3. Native pages draw above the shell's HTML. So any overlay (menu, dialog, palette) triggers the snapshot-swap "occlusion" protocol (`occlusion.rs`). It takes a PNG snapshot of each visible page, base64-encodes it, and pushes it into the shell with `evaluate_script`. This is the most likely visible hitch (estimated 80–300 ms at Retina size).
4. Bounds go page-by-page through `Native::place` (3551). While an overlay is up, each move also costs one `evaluate_script` into the shell, with no coalescing.
5. A 9.9 KB hook script (`assets/automation/page-hooks.js`) runs at document start in all frames of every page. It wraps `console`, `fetch` and `XHR`, and every event crosses `window.ipc.postMessage` as JSON and is parsed on the main thread.
6. The shell→Rust IPC is JSON text only, parsed with `serde_json::from_str` (`ipc.rs:876`). Rust→shell is `evaluate_script` with string-built JS. Whole-list pushes such as `windows_json` are rebuilt on every change.
7. macOS glass is always-active: a transparent shell window over an `NSVisualEffectView` with `setState(Active)` (`macos.rs:637`), plus an extra layer-backed `ChildContainer` NSView per page.
8. There are no setBounds storms from polling. The URL poll was already throttled to a 2 s idle cadence and 5 s hot window (`native.rs:583–619`), so it isn't a bottleneck.
9. **Coverage gap, stated plainly:** I read `native.rs` selectively (~1690–2250, 3470–3580, 3560–3840, 3880–4100, 4140–4370 plus targeted greps) and `occlusion.rs` fully. I did NOT read `app.rs`, `geometry.rs`, `background.rs`, `glass.rs`, `titlebar.rs` or the rest of `ipc.rs` in depth. Findings 6–9 are the least certain.
10. Biggest unknown to settle with a measurement before any rewrite: whether the per-page `WKWebView`s share a WebContent process on this macOS build. This is the main memory lever (see F1).

---

## Findings (ranked by user-visible impact)

### F1 — No tab lifecycle management: lazy create, never sleep, never discard
- **Evidence:**
  - `native.rs` ~3644–3724: the per-page builder, `.with_visible(shown)` … `builder.build_as_child(window)` (`:3724`, not re-verified after the grep).
  - `grep -in "discard|suspend|evict|unload"` over `native.rs`, `background.rs` and `memory_pressure.rs` returns no tab-sleep code.
  - `Native::release_hidden_aux(.., PressureLevel)` (~2044) is the only consumer of pressure. It governs the palette/menubar helper windows via `AUX_KEEP_HIDDEN` (60 s).
- **Why it hurts:**
  - First open of any tab pays full WKWebView construction: config, NSView, WebContent process spawn, and a data store lookup. Estimate 60–200 ms to first paint of the container, on the main thread.
  - Hidden tabs keep their heap, JS and DOM. Estimate 50–300 MB per heavy page. A 30-tab session on a 8 GB Mac pushes the OS into compression or swap, which then shows up as scroll jank in *every* tab.
  - Pressure detection exists (`memory_pressure.rs`, with Normal/Warning/Critical and hysteresis) but is wired to the wrong consumer.
- **Fix design:**
  ```rust
  enum TabState { Live, Frozen /* hidden >N min, JS throttled */, Discarded { url, scroll, title, favicon_png } }
  struct TabLife { last_shown: Instant, audible: bool, pinned: bool, form_dirty: bool, loading: bool }
  fn pick_victims(&self, level: PressureLevel, now: Instant) -> Vec<PageId>; // LRU, skip audible/pinned/dirty/active
  ```
  On Warning, discard hidden tabs idle for more than 10 min. On Critical, discard all hidden non-pinned tabs. Discarding drops the `WebView` and keeps the registry entry. The shell shows the entry as sleeping, and the first `SetVisible(true)` recreates the view through the existing build path and `load_url`.
- **Effort:** M. **Risk:** M. Risks are lost in-page state (forms, video position, SPA memory), so skip pages with an input event or an audible state. Also risk of reload storms if thresholds are too eager.

### F2 — Overlay "occlusion" uses full-viewport PNG snapshots through the shell
- **Evidence:**
  - `occlusion.rs` header: native pages are drawn above the shell's HTML, so a menu or dialog needs the page hidden. The shell asks for snapshots, then "paints" them.
  - `occlusion.rs` timing constants: `ACK_TIMEOUT` 1500 ms, `SNAPSHOT_TIMEOUT` 1500 ms, and a lease of 3500 ms (`1500`, `3500`).
  - The macOS snapshot path is in `native.rs` ~4159–4176 (`macos::snapshot(view.webview(), done)` via `takeSnapshotWithConfiguration`).
  - The PNG-only comment at ~4342: "WKWebView's snapshot is the viewport as PNG".
  - Every move while hiding: `self.run_in_shell_of(&win, &scripts::occlusion_move_script(&mv))` (`native.rs:3575`).
- **Why it hurts:**
  - Estimate for a 1440×900 viewport at 2× (2880×1800 ≈ 20 MB RGBA):
    - PNG encode via `NSBitmapImageRep` is about 80–250 ms and runs in the main-thread callback.
    - Base64 adds about 33% (several MB).
    - Pushing it through `evaluate_script` forces a JS string parse and image decode in the shell.
  - Menus and palettes therefore feel late exactly when the user expects them instantly. During the lease the page is a static picture, so video and animation freeze under the overlay.
- **Fix design (cheapest first):**
  1. Request the snapshot at 1× (`WKSnapshotConfiguration.snapshotWidth`) when the overlay only needs a blurred or dimmed backdrop. Use JPEG (q≈0.7) or raw BGRA over a custom protocol rather than a base64 data URL.
  2. Serve snapshots through `with_custom_protocol("mini-snap://…")` so the bytes never become a JS string.
  3. Real fix: stop swapping. Host overlays (palette, menus, dialogs) in a child webview or `NSWindow` ordered above the page views, so the page keeps rendering. This removes the snapshot, the ack/lease state machine and the move-script stream.
- **Effort:** S for (1), S–M for (2), L for (3). **Risk:** (1) and (2) low; (3) high (z-order, focus, accept-first-mouse, Windows/Linux parity).

### F3 — Bounds updates: per-page, synchronous, with a shell round-trip while hiding
- **Evidence:** `Native::place` (`native.rs:3551–3578`). It:
  - looks up `children` twice and `windows` once,
  - clones the window id string,
  - runs `geometry::snap(w.viewport.to_window(bounds), scale)`,
  - calls `c.container.place(&c.view.webview(), target)` on macOS,
  - and, if `hiding`, builds a `json!` and calls `evaluate_script` into the shell.
  - Dispatch is `NativeCmd::SetBounds { id, bounds } => { self.place(&id, bounds)?; Ok(json!({})) }` (`:3476`). Each setBounds is a full command round-trip with a reply.
  - `resize_main` (~1767–1775) re-sets the shell bounds, then re-places every page.
- **Why it hurts:**
  - Per call, the Rust work is small, roughly 10–50 µs, so the issue is call *count*, not cost per call.
  - A drag-resize or sidebar animation driven by a React `ResizeObserver` at 60 Hz sends about 60 setBounds per second per visible page. Each is an IPC hop and a reply promise, plus a CALayer implicit-animation risk (see "to verify").
  - While an overlay is up, add one `evaluate_script` per move. Estimate 0.3–1 ms of main-thread time each.
  - I did not read the React side, so I can't confirm how many setBounds are actually emitted. Another sub-agent should.
- **Fix design:**
  - Coalesce on the Rust side: `pending_bounds: HashMap<PageId, Bounds>` flushed once per event-loop turn (or on `MainEventsCleared`). Make SetBounds fire-and-forget (no reply payload).
  - Skip a call when the snapped rect equals the last applied rect.
  - Batch `occlusion_move_script` into one script per flush.
  - Wrap macOS frame changes in `CATransaction.setDisableActions(true)`.
- **Effort:** S. **Risk:** low.

### F4 — The injected page-hook script runs in every frame and reports over IPC, parsed on the main thread
- **Evidence:**
  - `automation.rs:16`: `PAGE_HOOKS_JS = include_str!("../../../assets/automation/page-hooks.js")`. The file is 9,949 bytes.
  - `native.rs` ~3717–3721: `.with_initialization_script_for_main_only(hooks, false)` and `.with_ipc_handler(move |req| on_hook(req.body()))`. The `false` means all frames.
  - Hooks per the script header and lines 126–190: wraps `console.*`, `fetch`, `XMLHttpRequest` and a pointerdown listener (`:37`).
  - Console hooks are on when `!cfg!(windows)`, so always on macOS. Network hooks are on only when `!NETWORK_COMPLETE` (`:3706`).
  - Handler `on_hook` → `shared.hook(&page, body, &nonce)` runs on the main thread.
- **Why it hurts:**
  - About 10 KB to parse and compile in each frame at document start. Estimate 0.3–1 ms per frame. Ad-heavy pages with 20–50 iframes cost 10–40 ms of load-time CPU spread across WebContent processes.
  - Chatty pages (`console.log` in a loop, dev servers, analytics) send one JSON string per call through `ipc.postMessage`. Each lands on the Rust main thread. This competes with shell input and bounds work.
  - Wrapping `fetch` and `XHR` also changes timing and stack traces for every site, even when no agent is attached.
  - I did not verify whether `shared.hook` rate-limits or drops when nothing is listening. Check this first.
- **Fix design:**
  - Inject lazily: ship a ~300-byte stub that only registers the pointerdown listener (needed for `PagePress`). Install the console/network wrappers only when an agent or devtools-style consumer attaches (`evaluate_script` once, per page).
  - Make it main-frame-only unless a consumer asks for subframes.
  - Add a per-page token bucket (for example 50 msgs/s, 8 KB/msg) in JS before `postMessage`.
- **Effort:** S–M. **Risk:** M. Agent features that rely on events from document start would miss early logs unless the attach step replays a bounded ring buffer kept in the page.

### F5 — Shell IPC: JSON text in both directions, whole-state pushes
- **Evidence:**
  - Shell→Rust: `with_ipc_handler` (`native.rs` ~3929) → `crate::ipc::envelope(...)` → `serde_json::from_str(body)` (`ipc.rs:876`) → typed command. The `ipc.rs` guards (`MAX_WINDOW_PARAMS`, `MAX_TRANSFER_JSON`) call `p.to_string().len()` (`ipc.rs:54`, `:177`). That re-serializes a `Value` just to measure it.
  - Rust→shell: `self.run_in_shell_of(win, &script)` → `main.evaluate_script(script)` with strings from `scripts.rs` (about 40 `*_script` builders, each building JS text).
  - `windows_json` (~1745–1765) rebuilds rows for every window and page (id, appId, viewId, runtimeId, title) and re-pushes the list on any change.
- **Why it hurts:**
  - Every message costs `JSON.stringify` in the shell, a UTF-8 hop through WebKit's IPC, a `serde_json` parse, and the reverse path for the reply. Small messages cost about 50–200 µs each.
  - The bigger risk is the whole-list push: O(windows × pages) JSON per state change, parsed in the shell each time. With 50 tabs that is a few KB per push, which is fine on its own but wasteful during a burst such as session restore.
  - The `to_string().len()` size checks double the serialization work on the large paths (transfers).
- **Fix design:**
  - Measure sizes with a counting writer instead of `to_string()`, or check the incoming `body.len()` before parsing.
  - Send deltas (`{op:"upsert"|"remove", row}`) instead of the full list, with a full resync on shell reload.
  - Coalesce pushes per event-loop turn (the same dirty-flag pattern as F3).
  - Move large payloads (snapshots, transfers) to `with_custom_protocol` URLs.
  - Keep JSON for control messages. A binary format is not worth it at these message sizes.
- **Effort:** M. **Risk:** low–M (shell and host protocol versioning).

### F6 — Glass/vibrancy and per-page layer containers (macOS compositing)
- **Evidence:**
  - Transparent shell and window: `native.rs:3920` `.with_transparent(vibrant)`; `macos.rs:442,465` `win.setOpaque(false)`.
  - `macos.rs:634–637`: `NSVisualEffectView` with `Popover` material, `BehindWindow` blending and `effect.setState(NSVisualEffectState::Active)`.
  - `macos.rs:735–749` (`ChildContainer::attach`): per page, a layer-backed `NSView` with `masksToBounds`. It adds a second NSView for every page, hidden or not.
- **Why it hurts:**
  - A transparent window with behind-window blur makes the window server composite and blur on every frame the window content changes. `Active` keeps it that way when the window is inactive.
  - Estimate: low single-digit % GPU on Apple Silicon. On Intel with an integrated GPU this can be visible during scroll and resize. This is the least certain finding. Measure with Instruments (Core Animation) first.
  - The per-page container is small (tens of KB), but it also makes the NSView tree two levels deeper per tab.
- **Fix design:**
  - Use `NSVisualEffectStateFollowsWindowActiveState`.
  - Fall back to an opaque background when `accessibilityDisplayShouldReduceTransparency` is true or Low Power Mode is on.
  - Create the `ChildContainer` only when the inspector docks (lazy), not at page build.
- **Effort:** S. **Risk:** low (visual).

### F7 — Per-page data stores and private tabs
- **Evidence:** `native.rs` ~4005–4090: `Store::Private => b.with_incognito(true)` per page. On macOS 14+ each project gets a `with_data_store_identifier(project_store_id(...))`.
- **Why it hurts:** Each private tab gets its own ephemeral data store (own network session and caches), and each project store carries its own cache. Memory cost is about 5–20 MB per extra store (estimate). It is not a hot-path issue, and private tabs not sharing cookies may be intentional.
- **Fix design:** Share one non-persistent store across private tabs of the same window, unless isolation is required by design.
- **Effort:** S. **Risk:** M (privacy semantics). Low priority.

### F8 — Minor: sleeping threads for pop-handoffs
- **Evidence:** `native.rs:437` `std::thread::sleep(PopHandoff::ANSWER_DEADLINE)` (1.5 s) and `:448` `std::thread::sleep(PopHandoff::WAIT)`, each in a spawned thread.
- **Why it hurts:** A parked thread per handoff, bounded by `MAX_POP_HANDOFFS`. It is negligible in practice but is a timer in disguise.
- **Fix:** Use the existing event-loop deadline (`next_deadline`) like the other timers.
- **Effort:** S. **Risk:** low.

### Checked and found fine (not findings)
- **URL polling** (`native.rs:583–619`, `tick` at `:3136`): 2 s idle and 5 s hot, only for on-screen pages, and the loop sleeps via `next_deadline` when nothing is due. Cost is a few `WKWebView.URL` reads. It was clearly already optimised (tests assert "was every 500 ms").
- **Occlusion state machine** (`occlusion.rs`): well-bounded, with timeouts and a lease, and it fails open. The cost is in the snapshot payload (F2), not the logic.
- **Memory-pressure sampling** (`memory_pressure.rs`): hysteresis and an adaptive sample interval (`next_sample`). The detector is sound; it is just under-used (F1).
- **Automation capture** (`native.rs` ~4342): PNG-only, full-viewport. It is only an agent path, so it isn't user-visible.

---

## To verify with measurement (I could not settle these by reading)
1. **WebContent process sharing:** the per-page builder calls `WebViewBuilder::new*()` with no process-pool control. wry 0.57's macOS builder surface (as I recall it) does not expose `WKProcessPool`. Check in Activity Monitor whether N tabs means N "Web Content" processes. If so, baseline memory per tab is high and a shared pool needs an objc patch to wry.
2. **CALayer implicit animations** on frame changes in `ChildContainer::place`: confirm with Instruments that bounds changes aren't animating.
3. **How many setBounds the React app emits** during sidebar animation and window resize (F3).
4. **Whether `shared.hook` throttles** (F4).
5. **Time from click to overlay shown** for a menu over a Retina page (F2). A signpost around `takeSnapshot` → `SnapDone` would give the real number.

---

## Rearchitecture proposal

Goal: make tab switching and overlays cost near-zero main-thread time, and make memory proportional to *recently used* tabs rather than *open* tabs.

1. **A `TabManager` owns lifecycle** (new module, extracted from `Native`): `Live → Frozen → Discarded`. Inputs are visibility, audio, pin, form-dirty, `PressureLevel` and an LRU clock. Output is create/destroy calls on a single `WebViewFactory`. This replaces the ad-hoc create-on-open and destroy-on-close paths and gives F1 a home.
2. **A `WebViewFactory` with one spare.** Keep one pre-built hidden webview per data store (built after first idle). Opening a tab then takes the spare, calls `load_url` and refills the spare in the background. This removes about 60–200 ms of construction from the open path. The cost is one extra WebContent process of idle memory, so make it conditional on `PressureLevel::Normal`.
3. **A `LayoutScheduler`.** All bounds, visibility and occlusion changes are queued as intents and applied once per event-loop turn inside a single `CATransaction`/layout pass. SetBounds becomes fire-and-forget. This fixes F3 and removes the per-move shell scripts.
4. **Overlays above, not snapshots under.** Move palette, menus and dialogs into a dedicated overlay surface (child webview or `NSWindow`) ordered above the page views. Delete the snapshot swap, ack and lease machinery in `occlusion.rs` once parity is reached on all three platforms. Keep the snapshot path only as the Linux/Windows fallback until then.
5. **A split IPC plane.** Control messages stay JSON with size checks done up front. Bulk data (snapshots, transfers) goes through custom-protocol URLs. State pushes become deltas with a version counter and one full resync on shell reload.
6. **Lazy page instrumentation.** Ship the tiny pointerdown stub by default. Install console/network hooks on demand, main-frame-only, rate-limited.
7. **Opaque-by-default compositing on macOS,** with glass as an opt-in that follows window activity and Reduce Transparency.

Suggested order (by value per effort): F3 coalescing → F2 step 1–2 (1× JPEG over custom protocol) → F4 lazy hooks → F1 discard → F6 → the factory spare → the overlay-above rewrite. The last item is large and only worth it once the earlier fixes have been measured.

---

## Follow-up (verification pass)

Read-only pass. Nothing measured; every verdict below comes from reading code. **Coverage:** I read, in chunks of 500 lines or fewer, the event-loop and tick code in `app.rs` (the `tao` loop, `TICK`, `MainEventsCleared`/`RedrawEventsCleared` handling, the Moved/Resized/Focused handlers), the `Viewport` and `WindowBuilder` parts of `geometry.rs`, the title-bar builder in `titlebar.rs`, the whole of `background.rs` (pure decisions) plus the `sync_shown`/`sync_dock` callers in `bgrun.rs`, the `GlassLayer::apply`/`set_*`/`point` code in `glass.rs`, the IPC parse path for `glass` in `ipc.rs`, and the occlusion, geometry and `place`/`ChildContainer` code in `native.rs` and `macos.rs`. I did **not** read all of `ipc.rs`, `titlebar.rs` below the builder, or `app.rs` outside the loop. Anything I did not read is marked "not verified".

### Verdict on the earlier "To verify" list

| # | Earlier item | Verdict | Evidence |
|---|---|---|---|
| V1 | Does the 500 ms tick wake an idle app? | **Refuted.** The tick is conditional. | `app.rs:31` `TICK` = 500 ms. The loop only uses `WaitUntil(next_tick)` when `native.needs_tick()` (`native.rs:2013`) or a `next_deadline()` (`native.rs:2034`) says there is work. Work means: an on-screen page whose URL can change without an event, a pending occlusion timer, or the clipboard poll. After an idle stretch `next_tick = now + TICK`, so no backlog of ticks builds up. A hidden or minimized main window with no pending timers sleeps on events. |
| V2 | Clipboard poll runs when it shouldn't. | **Refuted.** It is gated. | Runs only when `allowed` (macOS, unlocked) and (palette shown, or Mini is the active app with a window on screen). `native.rs:2986` `tick_clipboard`. |
| V3 | `sync_shown` / `sync_dock` / `pop_count` per event-loop pass. | **Confirmed, negligible.** | `bgrun.rs:232` `sync_shown` is a `send_if_modified` on a watch channel. `sync_dock` returns early when `dock_shown == shown`. `pop_count` (`native.rs:1433`) filters the windows map: O(windows), a handful. |
| V4 | CALayer implicit animations on `ChildContainer::place`. | **Revised: low risk, not measured.** | `macos.rs` has no `CATransaction` / `setDisableActions` around `ChildContainer::place` (it does two `setFrame` calls). That is a gap in the code, but `ChildContainer` is a layer-backed `NSView`; AppKit disables implicit actions on a view's own backing layer, and only sublayers WebKit adds are exposed. `glass.rs` does wrap its updates in `CATransaction::begin(); setDisableActions(true)` (`glass.rs:~523-525`, `set_active`, `set_wallpaper`), so the pattern exists. Cheap hardening: wrap `place` the same way. Needs Instruments (Core Animation) to know if anything animates. |
| V5 | Does wry share a WebContent process pool across tabs? | **Not verified.** | Cannot settle by reading; `WebViewBuilder::new()` (`native.rs`, builder at ~3696) sets no process pool and I found no `WKProcessPool` use. Check Activity Monitor with N tabs. |
| V6 | Is `shared.hook` rate-limited (F4)? | **Revised.** The log side is bounded; the transport is not. | `autoshared.rs:161` `hook()`: parses the message (nonce check), pushes into per-page ring buffers (`autostate.rs:17` `RING = 500`, `MAX_TEXT = 2000`), and `push_console(e, now)` returns `emit` so error announcements are throttled by time. So memory and the event stream to the app are capped. What is *not* capped: every `console.*` / `fetch` / XHR in every frame still crosses `ipc.postMessage` to the main thread (`native.rs:3710-3721`, `with_ipc_handler`) and is JSON-parsed on the main thread. F4's cost stands; only the "unbounded growth" worry is refuted. `PagePress` notifies per press for visible pages only. |
| V7 | Does `AppFrame` post `rect` every frame during animation? | **Revised.** It *measures* every frame; it only *posts* on change. | `ui/shell/src/frame/AppFrame.tsx` `measure()` reads `getBoundingClientRect` and posts only `if (r && !sameRect(r, lastRect))`. The follow loop re-schedules itself on every `requestAnimationFrame` while a `transition*`/`animation*` is running or `.is-dragging`/`.is-resizing` is set. So a 240 ms sidebar animation is about 15 forced layouts and, if the box really moves every frame, about 15 `rect` posts. |
| V8 | Is `setBounds` deduped before it leaves the browser app? | **Confirmed.** | `apps/browser/src/pages.ts:166-171` `place()`: `boundsKey(b, scale)`; `if (sentBounds.get(id) === k) return;`. Failed sends clear the key so they retry. |

### Counting view-geometry calls from the React Browser app

Call chain for one `setBounds`: `pages.ts` `place()` → `wv.setBounds` (`apps/browser/src/webview.ts`) → SDK `fetch` `POST /api/v1/cap/browser.view/setBounds` (`mini-host` `caps.rs`) → provider in `mini-desktop/src/cap.rs` (`Op::SetBounds`, ~l.700) → `NativeCmd::SetBounds` over the event-loop proxy → `native.rs` handler → `ChildContainer::place`.

| Situation | `setBounds` | Other geometry traffic | Source |
|---|---|---|---|
| Idle, page visible | **0** | One shell round-trip (`refreshRect` → shell `rect`) every **4 s** while shown, native mode and document visible. Paused while parked (`activeInterval`). | `pages.ts:1308-1311` (`whileShown(..., 4000)` calling `applyBounds(true)`), `apps/browser/src/mini.ts:114-123` |
| Window or sidebar resize drag | **At most 1 per animation frame** (`scheduleBounds`, `pages.ts:151-154`, is rAF-coalesced and `place` dedupes). Typically 60/s while the box really changes. | Shell `rect` posts per frame (V7), a `ResizeObserver` on the container (`pages.ts` ~l.160-170, `observeContainer`), and the native `Resized` → `window_changed` / `sync_island` / `resize_main` path on the Rust side. | `pages.ts:151`, `AppFrame.tsx` follow loop |
| Sidebar open or close animation (~240 ms) | **~15** if the container changes size each frame; 0–1 if the page box is not affected. | 15 shell measures. | as above |
| Tab switch | **0–1** for the incoming tab (its key is already in `sentBounds`; `ensurePage`'s adopt path at `pages.ts:~872` calls `applyBounds()` once, which dedupes) | 2 visibility calls (hide old, show new) plus a possible `sync`/`publishOwner` KV exchange. I did not trace the whole tab-switch path. | `pages.ts:~862-872` |
| `setZoom` | **0** | 1 `zoom` call per user zoom action (`pages.ts:1764-1768`, clamped 0.3–3, rounded to 0.01) and 1 per page creation when `tab.zoom !== 1` (`pages.ts:1030`). Never per frame. Keyboard/menu zoom in `ui/Main.tsx` goes through the same function. | |
| Scroll | **0** | Scroll is inside the page; no geometry call. (`ui/shell` `glassBridge` does hook scroll, but only for glass panels, see N2.) | |

Conclusion: the app side is already well-behaved (coalesced, deduped, idle at zero). Total per-call cost on the host is also small: `caps.rs` per-call work is `visible_app` (clones the cached `InstalledApp`, `apps.rs:407-418`), `check_open` (`migrate.rs:188`, reads `state.cached_data_version`, in memory), `grant_constraints` (`dispatch.rs:1055`, `cached_grants_for`, in memory), and one `format!` for the rule id. **No SQLite write on a normal `setBounds`:** the audit write (`caps.rs` ~l.214, `spawn_blocking` → `state.log`) only runs `if actor.is_agentic()`. The cost that remains is the HTTP-shaped round trip itself (~hundreds of µs) times up to 60/s.

### Re-assessment of F5, F6, F7

**F5 (shell IPC JSON in both directions, whole-state pushes): REVISED, down to low-medium.**
- Evidence: `ipc.rs:18-19`/`:878` — `runtime.send` and `glass` are the only kinds allowed past `MAX_BODY`; everything else is size-capped before parse. The `glass` message is the largest regular message and the shell already skips it when unchanged (`glassBridge.ts` `flush`: `key !== lastSent`, one sync per rAF at most). The window list (`windows_json`) is rebuilt on a window change; I saw the dirty-flag pattern on `window_changed` / `push_windows` but did not confirm that pushes are coalesced to one per event-loop turn. **Not verified.**
- Cost: bounded by "how often windows move or resize", not by how many tabs are open. A window drag emits a push per `Moved` event (the OS rate, ~60/s).
- Fix: unchanged from the original (coalesce per turn; send only changed rows). Effort S–M, risk low. Lower priority than before.

**F6 (glass / vibrancy compositing cost): REVISED, split into two findings.**
- *Confirmed part:* `GlassLayer::apply` (`glass.rs:514`) is idempotent. It returns early when host size, viewport, scale and panel list are all unchanged (`glass.rs:515-523`). It runs in one `CATransaction` with actions disabled. So glass CPU cost is only paid when the panel set changes. There is no per-frame timer in `glass.rs`.
- *Confirmed part:* the GPU cost is real and per-panel: each panel is an `NSGlassEffectView` (`glass.rs` ~l.543), each with its own backdrop sample, plus a shadow view when `depth > 0`, plus a `CGPath` "cutout" mask that is rebuilt with `new_copy_by_subtracting_path` for every shadowed panel on every non-idempotent apply (`glass.rs` ~l.575-580: O(panels) path booleans). This is measurable on Intel/integrated GPUs while panels animate (see N2); I have not measured it.
- *New:* a pointer-following sheen (`GlassLayer::point`, `glass.rs:687`) repaints `CAGradientLayer`s for every lit panel on each pointer message. The shell sends at most one per rAF and skips moves under 3 px within 32 ms (`glassBridge.ts` `onPointer`), and only while `reflection.follow` and `motion === "full"`. So the rate is bounded to about 30/s of N-panel gradient repaints; it is off for anyone who turned reflections off.
- Fix: (1) wrap `ChildContainer::place` in a disabled-actions transaction (V4); (2) cache the cutout path by panel-frame hash instead of rebuilding; (3) only run `point` for panels that are within range of the pointer. Effort S each, risk low. Keep the earlier "opaque by default" recommendation as the largest lever.

**F7 (per-page ephemeral data stores): REVISED, low confidence → still unverified.**
- Nothing in this pass changes the evidence. `native.rs:~4005-4090` still builds `with_data_store_identifier` / `with_incognito(true)` per page as the earlier audit said. The "5–20 MB per extra store" figure is still an estimate, not a measurement. Sharing one non-persistent store across private tabs of the same window would trade away session isolation, which the report already notes may be intentional. Keep as "measure first" (use Activity Monitor and `vmmap` on N private tabs).

### New findings from this pass

**N1 — Per-call HTTP-shaped capability dispatch for geometry (low, no change recommended).**
- Evidence: the chain above. Nothing blocks the main thread: the cap runs on tokio and hands `NativeCmd::SetBounds` to the loop via the proxy; `native.rs` / `cap.rs` return a reply through a oneshot (`cap.rs` ~l.700, `Op::SetBounds`).
- Cost: bounded by frame rate during resize/animation (see counts). I found no hidden allocation or SQLite on the path.
- Fix (only if profiling shows it): batch geometry in the app (one `setBounds` per frame is already the cap). Effort M. Risk medium (ordering with visibility). **Skip unless measured.**

**N2 — Shell `glassBridge` forces layout every frame while an animation runs (medium).**
- Evidence: `ui/shell/src/state/glassBridge.ts` `flush()` (l.429-446). Every rAF while `performance.now() < followUntil` or `.is-resizing`/`.is-dragging` exists, it calls `measureFrames(...)` and `measureShell(document, ...)`, which read `getBoundingClientRect` and computed styles for every `[data-glass]` element and every registered frame, and then `JSON.stringify(panels)` for the dedupe key. `onAnim` extends `followUntil` on any `transitionrun`/`animationstart` whose target is or contains `[data-glass]` (l.491-509), and a `MutationObserver` on `document.documentElement` with `subtree: true` plus attribute filter reschedules it (l.510).
- Why it hurts: forced style/layout reads every frame during a pane drag or sidebar animation, on the shell's main thread, which is also the thread that renders the shell chrome around the native page. The `JSON.stringify` of every panel each frame is wasteful when only one rect moved.
- Fix: compare cheap numeric rects before stringifying; skip `measureShell` computed-style reads in the scroll-settle path (the code already has `remeasureShell` for scroll); only follow frames while a glass element is actually in transition. Effort S–M. Risk low (tests in `glassBridge.test.ts` / `glassScroll.test.ts`).

**N3 — `setPage` replaces `pages.value` on every call, so every host `progress` event fans out to every effect that reads `pages.value` (medium, needs a count to size).**
- Evidence: `apps/browser/src/pages.ts:112-119` `setPage` always writes `{ ...pages.value, [tabId]: {...} }`. `pages.ts:1927` calls it for every host `progress` event (`case "progress"`). There are 55 `setPage(` call sites. Effects that read `pages.value` (the `~l.1174` effect, tab-strip rendering) re-run on each write. `publishOwner` writes `at: Date.now()` into the owners KV via a compare-exchange (`pages.ts:230-239`, `writeOwnersIf`), so any path that calls it per page change is a KV write plus a `BroadcastChannel` message (`ownersChannel.postMessage`, l.236).
- Why it hurts: progress events arrive many times per second during a load on a busy page. I could not find a native-side `progress` emitter in `crates/mini-desktop/src` (`grep` for `"progress"` / `estimatedProgress` returned nothing), so how often this fires depends on the engine adapter. **Not verified: how often `progress` is emitted, and whether `publishOwner` is reachable from `setPage` effects.** This is the item I would measure first in the app.
- Fix: in `setPage`, skip the write when the patch changes nothing (shallow compare) and throttle `progress` to ~10/s or to 1% steps. Effort S. Risk low.

**N4 — Glass `NSGlassEffectView` per panel: no cap on panel count except `MAX_PANELS` (low).**
- Evidence: `ipc.rs:3` imports `MAX_PANELS`; `parse_glass` (`ipc.rs:812-833`) rejects more than that and rejects duplicate ids. `GlassLayer::apply` creates one effect view per id. The bound is whatever `MAX_PANELS` is in `glass.rs` (I did not read its value).
- Cost: not measured. Only a concern if the shell ever emits dozens of panels at once.

### Updated priority

1. **N3** (cheap, safe, could be large) — measure `progress` rate first.
2. **N2** (shell main thread, every animation) together with the original **F3** coalescing.
3. **F2** snapshot/occlusion and **F4** hooks remain as in the original ranking.
4. F5/F6/F7 move down: F5 low-medium, F6 split (idempotent apply is fine; per-panel GPU cost needs measuring), F7 unchanged and unmeasured.

### Still unverified (needs a profiler, not more reading)

- Number of "Web Content" processes with N tabs (V5).
- Whether any CALayer action fires on `place` (V4): Instruments, Core Animation.
- GPU time of `NSGlassEffectView` panels during a sidebar animation, on Intel and on Apple Silicon.
- Rate of `progress` events and what they trigger (N3).
- `windows_json` push coalescing (F5), and `titlebar.rs`, rest of `ipc.rs`, rest of `app.rs`.
