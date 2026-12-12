# Pinned tabs may be discarded; cheaper Chromium frames while scrolling

Two follow-ups to 06-startup-memory.md and 07-engine-perf-phase.md ("Not done: lowering quality during scroll").

## 1. Pinned tabs are discardable for every reason

Decision: pinned means the tab stays in the strip and is easy to reopen. It does not keep the page alive.

- `apps/browser/src/tabManager.ts`: `discardable()` applies the same rules for every reason (idle, budget, warning,
  critical). The `reason` argument stays so callers don't change. The header comment says pinned tabs are not exempt.
  The rules that still keep a page are unchanged: the active tab, agent tabs, audible tabs, and protected tabs (a
  modal, typed-in form fields).
- What a discarded pinned tab keeps: discarding only sets `sleeping` (core/tabs.ts `sleep`). `pinned`, `title` and
  `url` stay on the record, and `sections()` still puts it in the pinned group. The favicon isn't stored on the tab.
  It comes from the cache keyed by site (`browser.icons`), so discarding doesn't touch it. Activating the tab clears
  `sleeping`, and pages.ts loads the address again, the same path as any discarded tab.
- `tabManager.test.ts`: the "keeps pinned tabs" assertions now expect `true`. `overBudget` and `forPressure`
  now count pinned tabs. A new test ("keeps its pinned slot, title and address, and wakes on activation") discards a
  pinned tab, checks the record, then activates it and checks it wakes.

## 2. Lower screencast quality during scroll

### Wire (backward compatible)

`host.webview` `input` takes an optional `scroll: "start" | "end"` field. Without it, behaviour is the same as before.
An `input` with `events: []` and only `scroll` is valid (that's how the end is sent). Passing anything other than
`"start"` or `"end"` is rejected as `invalid`.

### Browser (`apps/browser/src/engines/input.ts`, `offscreen.ts`, `webview.ts`)

- `ScrollGesture`: the first wheel step starts a gesture. Every later step pushes the end back by `SCROLL_END_MS`
  (150 ms). One start and one end per gesture, however many steps it has.
- `InputQueue` sends the marks with the requests it already makes, so a scroll adds no extra IPC apart from one
  empty `end` request. The `start` goes with the request that carries the first step. The `end` goes once nothing
  is left in the queue, so it never goes before its start, even if a request is slow.
- Unbinding the canvas sends the `end` at once. Closing the surface drops the gesture, and the host's lease ends it.
- Synthetic momentum steps (touch coasting) go through `send(wheelEvent)` too, so a fling counts as one gesture.

### Host (`crates/mini-host/src/engines/chromium/scroll.rs`, `chromium.rs`, `interaction.rs`, `mod.rs`)

- `Scroll` (per tab) is the gesture state. `start` begins it, `end` stops it, and wheel steps renew it but never start
  one. A 2 s lease (`SCROLL_LEASE`) ends a gesture whose `end` never arrives. A watcher task per tab does this, and is
  replaced when the gesture is renewed. Hiding the page resets the gesture.
- `StreamSpec { width, height, quality }` replaces the old `(width, height)` stream size. While scrolling, the stream
  uses quality `min(page quality, SCROLL_QUALITY = 50)` and scale `min(scale, SCROLL_MAX_SCALE = 1.0)`. A 2x display
  sends a quarter of the pixels while the page is moving. When the gesture starts or ends, `sync_stream` restarts the
  screencast only if the spec changed (`start_screencast` compares the whole spec). Adoption and visibility use the
  same spec.

### Tests

- TS `engines/input.test.ts` "scroll gesture signals": gesture timing, one start and one end over 60 steps, other
  input left unmarked, end never before start with a slow host, and end-on-unbind vs forget-on-close.
- Rust `scroll.rs` (6 unit tests): reading the `scroll` field, one stream change per gesture, steps without a start,
  lease expiry, hiding, and `StreamSpec` sizes and quality. `lifecycle_tests.rs`
  `a_scroll_gesture_restarts_the_stream_cheaper_and_its_end_restores_it` runs it end to end against the mock CDP.

### Not measured

The restart cost against frame savings on real pages is unmeasured. A restart drops the frame in flight, so the first
cheaper frame comes one frame later. If restarts turn out visible, the next step is to keep the size and change only
the quality (Chrome needs a restart for either).

## Verification

- `apps/browser`: `npx tsc -p tsconfig.json --noEmit`: clean. `npx vitest run`: 88 files, 1293 passed, 1 skipped.
- `cargo check -p mini-host`: clean, no warnings. `cargo test -p mini-host --lib engines`: 153 passed.
