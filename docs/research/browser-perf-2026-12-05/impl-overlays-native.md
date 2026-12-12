# Overlays above live pages (bottleneck #2, F2 follow-up)

Follows `impl-phase5-overlays.md` and the "Rearchitecture proposal" in `01-native-webview.md`. Goal: menus, the
palette, dialogs and toasts drawn over web pages without page snapshots on macOS. Elsewhere, cheaper snapshots.

## What landed

### Phase 1: the shell honours a snapshot format
- `ui/shell/src/state/occlusion.ts`: `parseOcclusionMsg` reads an optional message-level `format`
  (`image/png` | `image/jpeg`). Anything else is refused, and a message without one is PNG (old desktops).
  `SnapshotPage` carries `format` + `data`, and `snapshotSrc()` builds the data URL.
- `ui/shell/src/frame/Overlays.tsx`: `<OcclusionLayer>` uses `snapshotSrc`.

### Phase 2: JPEG snapshots (the fallback path)
- `occlusion.rs`: `SNAPSHOT_FORMAT = "image/jpeg"`, `JPEG_QUALITY = 0.8`. `Effect::Paint` → `paint_message`
  sends `{seq, format, pages}`.
- macOS (`macos.rs`): the `CGImage` / TIFF is encoded as JPEG (`NSBitmapImageFileType::JPEG`, compression factor 0.8)
  on the `mini-snapshot` thread, as the PNG was.
- Linux (`native.rs`): gdk-pixbuf `jpeg` saver, quality 80.
- Windows (`win.rs`): `CapturePreview` with `COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG`.

### Phase 3: lifting the shell (macOS, the primary path)
The shell's webview is moved **above** the page containers while overlays are open. It is masked to the gaps between
pages plus the overlay boxes, and clicks outside those boxes fall through to the pages. The pages are never hidden
and keep painting, scrolling and taking clicks.

- `occlusion.rs`: `Mode { Snapshot, Lift }` and a new `State::Lifted { gen, region }`. `on(visible, lift, now)`
  lifts only when `mode == Lift && lift`. A non-liftable holder joining a lifted hold lowers and snapshots
  (`lifted_to_snapshots`), and `give_up_lifting` switches the window to snapshots for good. The lease
  (`LEASE`) and timers are unchanged: an expired lease lowers just as it un-hides. Also new: `Region` /
  `OverlayBox` / `Rect` (+ `subtract`) and `Effect::{Lift, Lower, Region}`.
- `lift.rs` (new, macOS only):
  - **Restack:** `sortSubviewsUsingFunction:context:` reorders the content view's subviews in place (glass and
    vibrancy first, then the pages, then the shell). The shell is never removed from its superview, so WebKit sees
    no window change, and the first responder stays.
  - **Mask:** a `CALayer` mask on the shell's layer with two `CAShapeLayer`s: the bands outside the pages
    (`subtract`), and the rounded overlay boxes.
  - **Hit-test:** the shell's class is swapped once for a runtime subclass `MiniLifted_<class>` with a `hitTest:`
    override. It returns nil over a page outside every box (unless a backdrop is modal), so AppKit hit-tests the
    page below. `super` is found by walking to our subclass, so a later KVO subclass cannot recurse. A class
    already swapped by KVO is not touched: `lift` returns false and the window falls back to snapshots.
  - **Keyboard:** when the region says `keyboard`, the shell is made first responder and the previous responder is
    remembered. `lower` gives it back if it is still in the window.
  - Page containers are tagged `mini.page` (`ChildContainer::attach`). `restack_parent` keeps a container
    attached while the shell is lifted under the shell.
- `native.rs`: `OCCLUSION_MODE` is `Lift` on macOS and `Snapshot` elsewhere. `apply` handles `Lift` (falls back
  via `give_up_lifting` when `lift::lift` fails), `Lower` and `Region`. `lift_geometry` converts pages and boxes
  to window points (`Viewport::to_window`, radius × zoom). `flush_occlusion_moves` refreshes lifted windows once
  per event-loop pass, and unchanged geometry is a no-op.
- `ipc.rs` / `app.rs`: `{type:"occlude", on, lift?}` and strict `{type:"overlayRects", seq, rects:[{x,y,w,h,r?}],
  modal, keyboard}` (≤ 64 boxes, finite coordinates within `MAX_COORD`).
- Shell (`occlusion.ts`):
  - `LIFTABLE_REASONS` = menu, dialog, sheet, palette, toast. `liftable` is true when every holder is one of these.
    App overlays, layout editing and drags still get snapshots.
  - `createLink.set(held, lift)` re-sends at once when `lift` changes, and the heartbeat carries it.
  - `{seq, lifted:true, pages:[]}` sets `lifted` and resolves readiness at once.
  - While lifted, `measureOverlays` boxes (`.mini-menu, .mini-dialog, .mini-sheet, .palette:not(.standalone),
    .mini-toast, .collab-pop`) and backdrops (`.mini-menu-backdrop, .mini-scrim, .mini-sheet-scrim, .pal-scrim`)
    are reported. Reports go out on DOM mutation, resize, transition/animation end and focus changes, at most once
    a frame and only on change.
  - `html[data-overlays-lifted]` is set while lifted.
- `frame/native.css`: under `data-overlays-lifted`, the overlay surfaces get a stronger material tint (`--pop` at
  94/96/97 %). This is skipped when transparency is reduced or contrast increased, since those are already solid.

## Verification
- `cargo check / test / clippy -p mini-desktop`: 439 tests pass, including new occlusion lift/region/subtract
  tests, `lift::tests` (hit rule), the `overlayRects`/`occlude lift` parse tests and the JPEG encoder tests.
  Clippy shows no warnings in touched code; the remaining warnings were already there.
- `ui/shell`: `tsc --noEmit` is clean. `vitest run`: 2821 passed. New: `occlusionLift.ui.test.ts` (measureOverlays),
  link/liftable/lifted cases in `occlusion.test.ts`, and JPEG/PNG rendering in `frame/occlusionLayer.ui.test.tsx`
  (Phase 1).
- No ESLint config in `ui/shell`.

## Not verified (no one has looked at it running)
Nothing in Phase 3 has been run in the app. All of the following are reasoned from the code only:
- that `sortSubviewsUsingFunction` restacking keeps the WKWebViews painting, and that the CALayer mask clips the
  shell (WKWebView layer-backed hosting) with no flash on lift/lower;
- that the `hitTest:` subclass is honoured for clicks, scroll-wheel and cursor tracking over pages (tracking areas
  may still update the cursor from the shell);
- keyboard hand-off: the shell becoming first responder for the palette/dialogs, and the page getting it back;
- glass/vibrancy ordering under a lifted shell;
- the stronger tint's legibility over real pages;
- JPEG snapshot quality and size on Linux/Windows (built on macOS only: the Windows/Linux code was not compiled
  here).

## Known differences and follow-ups
- Backdrop blur cannot see the live page (accepted; hence the tint). A modal scrim does not dim the page area
  either, because the mask shows only the boxes there.
- Box shadows are clipped at the box edge where an overlay is over a page.
- Between the lift and the first `overlayRects` (one IPC round trip), overlays are not drawn over pages.
- New overlay kinds must join `LIFTABLE_REASONS` **and** `OVERLAY_BOX_SELECTOR`, or they keep using snapshots.
- Measure on a Retina display with Instruments (Core Animation FPS while a menu is open over a scrolling page).
