# Phase 5 (overlays) + wiring: what landed (2026-12-05)

Scope: `crates/mini-desktop` (macos.rs, native.rs, scripts.rs, app.rs, new engine_warmup.rs), `crates/mini-host/src/lib.rs`
(one accessor), `apps/browser/src/automation.ts`. Nothing in ui/shell, pages.ts, Main.tsx, state.rs, ws.rs or sdk/js changed.

## 1. Overlay snapshots (#2): the fallback path, not the native overlay

The shell's occlusion protocol (`ui/shell/src/state/occlusion.ts`, `Overlays.tsx`) is owned by another agent and builds
`data:image/png;base64,…` itself, so the "no snapshot" design (a transparent overlay webview/NSWindow above the
pages, or z-ordering the shell above `ChildContainer`) needs shell changes and is **not done**. What landed is the
fallback the plan allows, keeping the message API unchanged:

- **Downscaled capture** (macos.rs `snapshot`): `WKSnapshotConfiguration.snapshotWidth = bounds.width / backingScale`, so
  WebKit renders one pixel per point (a quarter of the pixels on Retina). The shell stretches it over the page's bounds.
- **Encoding off the main thread** (macos.rs `encode_elsewhere`): the `CGImage` (or TIFF) goes to a `mini-snapshot`
  thread for PNG + base64; the result comes back to the main thread by ticket. The main thread only pays the capture
  callback. If the thread cannot be spawned the snapshot fails and occlusion falls back to its existing timeout path.
- **Still PNG, not JPEG**: the shell hard-codes `image/png` in the data URL. Switching to JPEG (q≈0.7) is a two-line
  follow-up once ui/shell accepts a `format` field (`occlusion.ts` `parseOcclusionMsg`, `Overlays.tsx` `<img src>`).
- Linux/Windows snapshot paths are unchanged.

## 2. Moves under an overlay: one script per shell per loop pass

`Native::place` no longer runs `evaluate_script` per move while an overlay holds occlusion. It records the latest
bounds per page (`occlusion_moves`, by window then page); `Native::flush_occlusion_moves` (called once per event-loop
pass in app.rs, before the timers) sends one `occlusion_moves_script` per window that calls the shell's existing
`occlusionMove` for each page. The shell already drops moves from an older `seq`. With no overlay, `place` never touched
the shell, so idle/normal resizes run zero scripts. `setBounds` itself was already deduped (`sentBounds`) and rAF-batched
on the browser side (follow-up pass), so no further coalescing was added.

## 3. Engine wiring

- `RunningHost::engines()` (mini-host lib.rs) exposes the `WebviewRouter` the host already holds.
- **Foreground**: `engine_warmup::Foreground` tracks Mini-window focus; app.rs settles it on `MainEventsCleared`, so a
  focus move between two Mini windows (blur + focus in one batch) is not reported as going to the background. A
  settled change calls `engines.set_foreground(bool)` (synchronous, cheap). Engines start in the background, as before.
- **Prewarm**: on the shell's ready message, if the main window is visible, a task on the host runtime sleeps
  `PREWARM_AFTER` (a few seconds), then re-checks memory pressure (`memory_pressure::sample`) and macOS Low Power Mode
  (`NSProcessInfo.isLowPowerModeEnabled`, `respondsToSelector` guarded) and calls `prewarm_default()`; errors are
  logged at debug. Never on the startup path; skipped for background launches.

## 4. `browser.wait_for` is event-driven

`until` now wakes on any change to the tab's `pages` record (load start/end, URL, title, progress) via a signal
subscription, and otherwise backs off from `tuning.pollMinMs` (50 ms) doubling to `tuning.pollMs` (400 ms). New test:
"checks again as soon as the page changes, without waiting out the poll". Text/ref probes that change without any page
event (pure DOM updates) still rely on the backoff poll; a DOM `MutationObserver` push would need a page-side hook.

## Verification

- `cargo build -p mini-desktop`; `cargo test -p mini-desktop --lib` 422 passed; `cargo test -p mini-host --lib engines`
  146 passed; clippy: no new warnings in touched code.
- `apps/browser`: `npx tsc --noEmit` clean; `vitest src/automation.test.ts` 67 passed. No ESLint config in the repo.
- Not measured: snapshot latency on a Retina display before/after (needs the Phase 0 harness on a real window).

## Follow-ups

1. ui/shell: accept `format: "jpeg"` in occlusion messages, then encode JPEG in `encode_elsewhere`.
2. The real fix: a transparent overlay webview/NSWindow above the pages (or shell above `ChildContainer` with
   hit-testing pass-through) so menus/palette/dialogs never need a snapshot. Needs shell + native work together.
