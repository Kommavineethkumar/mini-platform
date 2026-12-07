# 03 — Page orchestration and engines (perf audit)

Scope: `apps/browser/src/pages.ts`, `engines/offscreen.ts`, `crates/mini-host/src/engines/chromium.rs`, `crates/mini-host/src/ws.rs`, `state.rs`. Read-only. No source edited.

## Coverage and confidence (read first)

I did **not** finish the area. These files got a line-level read: the pages.ts timer and thumbnail blocks (~1230–1370, 1850–1870), `ownershipBeat` (428+), the offscreen.ts frame pump and decode, the chromium.rs screencast, ack and fingerprint code (~180–240, 1230–1400, 1520–1545, 1730–1790), `browser()` and `probe_drm`, and the `ws.rs` send path. These are **not** reviewed: `automation.ts`, `viewHandoff*`, `handoffClaim.ts`, `pageAudio.ts`, `siteLayout.ts`, `elementPop.ts`, `worker.ts`, `agent.ts`, `chromium/automation.rs`, and the `mini-desktop` automation files (`automation.rs`, `auto_mac.rs`, `autostate.rs`). Nothing was profiled. Every cost below is **estimated from code**, not measured. The map-leak items are grep counts only.

## Executive summary

1. The offscreen frame path is JPEG over CDP screencast. It is base64 in JSON, sent as a WebSocket **text** frame, then `atob` → `Uint8Array` → `Blob` → `createImageBitmap` in JS. It has no zero-copy path and no binary transport.
2. macOS launches Chromium with `--force-device-scale-factor=2`, so every offscreen page renders and encodes 4× the CSS pixels, whatever the display needs.
3. Flow control is a window of 2 unacked frames (`FRAME_WINDOW`), with `everyNthFrame: 1`. That is sound back-pressure, but the cap is on in-flight frames, not frame rate or bytes.
4. Thumbnails come from `canvas.toDataURL("image/png")` on the main thread. This is a lossless PNG of a full-size canvas, scheduled 1.8 s after each load.
5. The UI polls on several `setInterval`s: ownership beat, bounds, audible, loading reconcile (2.5 s), and prompt sweep. Each runs only while the shell is shown. The loading poll is the most clearly replaceable by events.
6. `probe_drm` loops up to 40×150 ms of `Runtime.evaluate` to wait for a secure context. It should wait for a load event. The result is cached on disk, so this is a first-run cost only.
7. There is one Chromium per (pack, store), launched under a global `starting` mutex, with a 300 s idle teardown. I found no warm pool, so the first page after idle pays a cold start.
8. Background rendering is deliberately never throttled (`--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`). That is correct for streaming, but it makes CPU scale with open tabs, not visible tabs.
9. Most tab-keyed maps in pages.ts have matching deletes. `trails`, `pageEpoch` and `recordGen` have more `set`s than `delete`s. That is a candidate leak and needs verification, not a confirmed one.
10. The biggest unknown is where frame time actually goes (encode vs base64 vs JS decode vs paint). Measure before doing the L-effort work.

## Findings, ranked by user-visible impact

### 1. Frames are base64 JSON text, decoded in JS (no binary or zero-copy path)
- Evidence: `ws.rs` sends `Message::Text(frame.text.clone())`. `offscreen.ts:102-107` does `const bin = atob(f.data); const bytes = new Uint8Array(bin.length); … createImageBitmap(new Blob([bytes], …))`. `chromium.rs:1241` has `{"format":"jpeg","quality":t.quality,"maxWidth":…,"everyNthFrame":1}`. `state.rs` fans frames out over `broadcast::Sender<Arc<Frame>>`.
- Cost: base64 inflates payload by ~33%. A JS-side `atob` plus a byte-copy loop runs per frame on the UI thread. The host also does a base64 decode to read the JPEG header (`jpeg_size`, `chromium.rs:1771`). On Retina, frames are large (see #2), so this is likely the dominant per-frame CPU cost. The Rust `Arc<Frame>` avoids a copy per subscriber, but it is the only copy saved.
- Fix: carry frames as WebSocket **binary** messages (header with seq/generation/size/scale, then raw JPEG bytes). CDP gives base64, so the host still does one decode, but it drops the JS `atob`, the loop and the 33% wire overhead. In JS, use `createImageBitmap(new Blob([arrayBuffer]))`. Keep the text path for older clients, since `ws.rs` already sends a protocol hello.
- Effort: M (protocol versioning plus both ends). Risk: medium (older clients, test fixtures that assert `frame.text`).

### 2. `--force-device-scale-factor=2` on macOS makes every page 4× pixels
- Evidence: `chromium.rs` ~1735: `if cfg!(target_os = "macos") { args.push("--force-device-scale-factor=2".into()); }`, with a comment that headless macOS otherwise produces 1x frames.
- Cost: encode time, bytes and decode time all scale with pixel count. A 1280×800 viewport becomes 2560×1600, about 4 MP per frame. The factor is global to the browser process, so it applies to non-Retina displays and to small background tabs too.
- Fix: set the scale per page (`Emulation.setDeviceMetricsOverride` with `deviceScaleFactor` from the actual display, which the host already tracks in `frame_geometry`), and drop the process-wide flag if the 1x-frames problem can be avoided. If that cannot be avoided, at least cap `maxWidth`/`maxHeight` to the on-screen box × DPR. Also lower JPEG `quality` while the page is animating and raise it when it settles.
- Effort: M. Risk: medium (the comment says there was a reason, so test the headless 1x case).

### 3. Thumbnails are full-size PNG `toDataURL` on the main thread
- Evidence: `pages.ts:1861` `surfaceOf(id)?.canvas?.toDataURL("image/png")`. `pages.ts:1852` has `scheduleThumb(tabId, delay = 1800)`. `pages.ts:1361` does `cv.toDataURL("image/png").replace(/^data:image\/png;base64,/, "")`, then crops.
- Cost: PNG encoding a retina-sized canvas synchronously blocks the UI thread for tens of ms (estimate). It runs after every load and again from `scheduleThumb`. It is wasted on private tabs and hidden tabs unless they are guarded (they are partly: `t.private` is checked).
- Fix: draw to a small `OffscreenCanvas` (for example 320 px wide) first, then `convertToBlob({type:"image/jpeg", quality:0.7})` asynchronously. Skip the work if the frame fingerprint has not changed since the last thumb.
- Effort: S. Risk: low.

### 4. Polling timers that should be event-driven
- Evidence: `pages.ts:1265-1266` `LOADING_CHECK_MS = 2500; LOADING_STALE_MS = 4000`. `pages.ts:1314-1331` has a `setInterval` pushing `void ownershipBeat()`, others for `applyBounds` (~4000), `pollAudible`, and `sweepPrompts` (5000), and the loading `reconcileLoading` at `LOADING_CHECK_MS`. They are wrapped in `whileShown`, which skips them when `document.visibilityState === "hidden"` or the view is covered. There is also a `BroadcastChannel("mini.browser.owners")` that triggers `ownershipBeat` on change, so ownership already has an event path.
- Cost: each tick costs little (a bounded `Object.entries` and a host `webviews` call). The real cost is the cross-process call every 2.5 s whenever any tab is loading, and wake-ups that keep the app from idling. Latency is also bounded below by the poll period: a stuck "loading" spinner can persist up to ~6.5 s.
- Fix: have the host push `loaded`/`failed` and use the existing `webview.event` path as the only source. Keep the poll as a long-period safety net (30 s), not the main mechanism. Do the same for audible (host event on audio state change) and prompts (expire with a single `setTimeout` at the earliest expiry).
- Effort: M. Risk: medium (the poll exists because events were missed after hand-off, per the `reconcileLoading` comments, so keep it as a backstop).

### 5. `probe_drm` polls CDP with sleeps
- Evidence: `chromium.rs` ~447-453: `for _ in 0..40 { … Runtime.evaluate "location.protocol === 'chrome:' && isSecureContext" … sleep(150ms) }`.
- Cost: up to 6 s of background churn per pack per engine version, but it is cached (`er1::drm_cache_path`) and runs in a detached `tokio::spawn`, so it does not block the first page. It does open a second target right after launch and contends with the first page for startup CPU.
- Fix: subscribe to `Page.frameStoppedLoading` / `Page.loadEventFired` for that session, or delay the probe until the browser has been idle for a few seconds.
- Effort: S. Risk: low.

### 6. Chromium lifecycle: no warm pool, a global start mutex, 300 s idle
- Evidence: `chromium.rs:44` `IDLE_DEFAULT = 300 s`. `browser()` (396-423) serializes every launch behind `self.starting.lock().await`, and waits for a stopping browser to exit before relaunching. Launch args are at ~1730-1760 (`--headless=new`, `--remote-debugging-port=0`).
- Cost: after 5 idle minutes the next navigation pays a full Chromium launch plus CDP connect. I estimate 0.5–2 s, but I did not measure it. A switch between stores (private vs personal) also launches a second full browser.
- Fix: pre-launch the default (pack, store) browser at app start or shell-ready, in the background. Extend the idle timeout while the app is foreground and any tab exists. Consider reusing one browser with browser contexts (`Target.createBrowserContext`) for the private store, instead of a second process, if the isolation guarantees allow it.
- Effort: M. Risk: medium (the profile lock and the stopping-browser case already need care).

### 7. Hidden tabs keep rendering
- Evidence: `chromium.rs` ~1750-1752: `--disable-background-timer-throttling`, `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`, with a comment that Mac Chrome otherwise pauses pictures.
- Cost: CPU and memory scale with open tabs, not visible ones. I did not check per-tab renderer counts. Chromium defaults to site isolation (a renderer process per site), so per-tab process count is probably ≥1 and unbounded.
- Fix: when a tab is not `visible`, stop its screencast (the code does this) and also throttle it with `Emulation.setCPUThrottlingRate` or `Page.setWebLifecycleState({state:"frozen"})` for long-hidden tabs. Check that freezing does not break audio tabs.
- Effort: M. Risk: medium-high (media playback, downloads).

### 8. Frame fingerprinting and settle windows add per-frame work
- Evidence: `chromium.rs:223-226` `frame_fingerprint` builds a `DefaultHasher` over the frame params. `SHOT_BUDGET = 1500 ms`, `SHOT_SETTLE = 300 ms` (218-220), used to ignore transient frames after `Page.captureScreenshot`.
- Cost: unclear without a profile. If the hash covers the full base64 payload, it is O(bytes) per frame in addition to the base64 decode for the header. Hashing only the `metadata` plus the first/last N bytes would do.
- Fix: confirm what is hashed. If it is the whole payload, hash a prefix + length.
- Effort: S. Risk: low.

### 9. Possible tab-keyed map leaks in pages.ts (verify, not confirmed)
- Evidence (grep counts of `.set` vs `.delete/.clear`): `trails` 2 vs 1, `pageEpoch` 2 vs 1, `recordGen` 6 vs 2, `reclaimBackoff` 1 vs 1, `commitWaiters` 1 vs 1, `thumbTimers` 1 vs 1. `earlyEvents` is capped (`size < 128`, and the per-id list is capped to 64 at `pages.ts:1888`), so it is bounded.
- Cost: each entry is small, so this is a slow leak at most, over very long sessions with many tabs opened and closed. The count check does not prove a leak, because a single `delete` can sit in a shared cleanup path.
- Fix: audit `closePage`/`forgetPageAudio`-style cleanup for `trails`, `pageEpoch` and `recordGen`, and add a test that opens and closes N tabs and asserts all tab-keyed maps are empty.
- Effort: S. Risk: low.

### 10. Per-frame serial work in the host under a lock
- Evidence: `chromium.rs:369` comment: a `webview.frame` is sent "under the page table's lock, as every frame is sent". The ack is posted at `chromium.rs:1389` and `1542`.
- Cost: lock hold time grows with frame size, since cloning and sending run under the lock. Probably minor at 2 frames in flight, but it will show at many tabs.
- Fix: take the decision under the lock, then send after releasing it.
- Effort: S-M. Risk: medium (ordering guarantees are documented in the code, so keep them).

## What I'd not spend time on
- `FRAME_WINDOW = 2` back-pressure. This is the right design.
- The ownership/hand-off protocol (`CommitUncertainError`, fencing). It is complex, but I did not read enough to say it is slow. The ownership beat already has an event path through `BroadcastChannel`.

## Rearchitecture proposal

1. **Binary frame transport.** Define a `webview.frame.bin` WebSocket binary message (a fixed header with app/tab/seq/generation/width/height/scale, then JPEG bytes). The host keeps a single base64 decode from CDP. The UI uses `createImageBitmap` straight from the `ArrayBuffer`. Later, if the browser and host share a machine and the shell supports it, move to shared memory with a ring buffer and one fd per tab, with the WebSocket carrying only seq numbers.
2. **Pixel budget per tab.** Make the host decide scale, `maxWidth` and quality per tab from visible box × DPR and activity (animating vs at rest), instead of a global 2× flag.
3. **Event-first state.** Treat loading, audio and prompt expiry as host-pushed state with one reconcile poll at low frequency as a safety net.
4. **Warm engine.** Pre-launch the default browser, keep it while the app is foreground, and use browser contexts for the private store where isolation allows.
5. **Lifecycle table.** Replace the ~20 loose `Map<string, …>` tab-keyed maps in pages.ts with one `Map<tabId, TabRuntime>` whose disposal is a single function. This removes the leak class from #9 and shortens `pages.ts` (2073 LOC).
6. **Measure first.** Add timing spans for screencast → ack, base64 decode, `createImageBitmap`, paint and thumbnail encode, plus a frames/s and bytes/s counter per tab. The ranking above is from code reading and needs those numbers to be trusted.

## Follow-up (verification pass)

Scope and honesty note: this pass was read-only. I read `apps/browser/src/automation.ts`, `handoffClaim.ts`, `viewHandoff.ts`, `pageAudio.ts`, `siteLayout.ts`, `elementPop.ts` and `worker.ts` in chunks, and `pages.ts` around every tab-keyed map. For the Rust files (`crates/mini-host/src/engines/chromium/automation.rs`, `crates/mini-desktop/src/automation.rs`, `auto_mac.rs`, `autostate.rs`, `autoshared.rs`) I read the hot paths found by grep, not every line. Nothing below was measured. Line numbers are from the working tree as it was during this pass, which has uncommitted changes from others.

### Verdict on finding #9 (tab-keyed map leaks)

Finding #9 is **mostly refuted, with one real small leak**. I traced `.set`/`.add` against `.delete`/`.clear` for every tab- or webview-keyed Map or Set in `pages.ts`, `overlay.ts` and `automation.ts`.

Cleaned on tab close (`closeOwnedPage`, `pages.ts:1105-1140`), on detach, or by a reconcile effect:
- `wvToTab`, `loadVersion`, `pendingLoads`, `sentBounds`, `sentVis`: deleted in `closeOwnedPage` (~1121/1133) and `detachPage` (698).
- `pageEpoch` and `trails`: swept by the effect at `pages.ts:1388-1397` whenever `tabs` changes.
- `scrollRestore` (1137), `inspectedTabs` (1114), `closing` (1107, in `.finally`), `frames` (the ref callback, 127), `thumbTimers` (1856, fires within 1.8 s and deletes itself).
- `earlyEvents` (873, 892, 1016, 1067) is also capped: `earlyEvents.size < 128` and 64 events per id at `pages.ts:1888`.
- `refs` in `automation.ts` is capped by `MAX_CACHED = 24` (96) and removed by `forgetTarget` (426). The overlay maps are removed by `forgetOverlay` (`overlay.ts:61`).

**Real leak: `recordGen`** (`pages.ts:293`).
- Evidence: it is set at `pages.ts:526, 548, 606, 683, 775, 863` and deleted only at `695` (`detachPage`) and in the no-txn branch at `863`. `closeOwnedPage` never deletes it, and neither does `forgetTab` (`pages.ts:1138`).
- Cost: one `string → number` entry per tab that ever got a record, kept until reload. Only a few bytes per tab, so it is not a perf problem on its own. It is stale state: `ownerSummary` (497) and `pages.ts:998` read `recordGen.get(id)`. A reused id would stamp an old epoch.
- Fix: add `recordGen.delete(tabId)` next to `inspectedTabs.delete(tabId)` in `closeOwnedPage`.
- Effort: XS. Risk: low.

**Not proven either way (not confirmed):** `adoptFencing`, `uncommitted`, `liveAdoptions`, `pendingTransferOwners` and `settled` (`pages.ts:539`) are cleaned on their own code paths (lines 278/282, 773-796, 797/841, 879/1589). I did not trace every early-return path in those functions. Recommendation #5 (one `TabRuntime` record with a single dispose) is still reasonable as hygiene, but the leak it was justified by is one entry, not a class.

### New findings

**F1. Page-agent bundle (≈65 KB) is re-sent on every automation call.**
- Evidence: `crates/mini-desktop/src/automation.rs:938-943` (`agent_script`) formats `PAGE_AGENT_JS` into the script string, from `assets/automation/page-agent.js` (64,835 bytes). `native.rs:3252` and `3259` run it for each action. `auto_mac.rs:55-66` already installs the same file as a `WKUserScript` at document start in the agent world, and `auto_win.rs:135` does the same with `addScriptToEvaluateOnNewDocument`.
- Cost: each click, snapshot or `frames` call serializes, copies and has the engine parse ≈65 KB of JS. This happens on the main thread for WKWebView (`auto_mac.rs:99`). It is per call, so a snapshot → click → snapshot loop pays it three times.
- Fix: call `__miniAutomation.<func>(...)` directly. Inline the bundle only as a fallback when `typeof globalThis.__miniAutomation === "undefined"`. The "installed on first use" comment suggests the inline path exists for engines or frames where the document-start script did not run.
- Effort: S. Risk: medium (frames or documents where injection is skipped need the fallback).

**F2. `unwrap_agent` can decode JSON twice.**
- Evidence: `automation.rs:952-955` parses the answer, and if it is a string it parses again. The script has already done `JSON.stringify` (line 942).
- Cost: a second parse of the whole result for engines that double-encode. For a large snapshot this is a few extra ms per call. It is not a hot spot unless snapshots are large.
- Fix: normalize once per engine, in the adapter. Avoid the second parse where the engine is known not to double-encode.
- Effort: S. Risk: low.

**F3. Agent wait loop polls the page every 400 ms.**
- Evidence: `apps/browser/src/automation.ts:27` (`tuning.pollMs: 400`) and `automation.ts:317` (`sleep(Math.min(tuning.pollMs, …))`), used by `browser.wait_for.v1` (`text`, `textGone`, `navigation`, `networkIdle`). Each tick runs an `evalIn` of `hasTextScript` or a network-log read over the host bridge.
- Cost: up to 2.5 round trips per second per waiting agent, each a script evaluation in the page. It is bounded by the timeout, so it is waste rather than a leak.
- Fix: push the condition into the page (a MutationObserver or a one-shot promise that the host awaits), or back off the poll (400 → 800 → 1600 ms).
- Effort: M. Risk: medium (the "settled" semantics rely on the current cadence).

**F4. Element pop-out polls twice: a 400 ms in-page timer and a 150 ms host poll.**
- Evidence: `elementPop.ts:156` (`st.timer = setInterval(tick, 400)`) and `elementPop.ts:22, 204-212` (`PICK_POLL_MS = 150`, `await sleep(opts.pollMs ?? PICK_POLL_MS)` around a script evaluation).
- Cost: only while a pick is active, with a 15 s cap (`PICK_TIMEOUT_MS`), so it is small. It is still ~7 script evaluations a second on the page being picked.
- Fix: have the page `postMessage`/emit the pick once, and drop the host poll. The existing `PICK_CANCEL_SCRIPT` path can stay.
- Effort: M. Risk: low.

**F5. Several fixed-interval polls in `pages.ts` (confirms #7's "event-first" direction).**
- Evidence: `pages.ts:1265` (`LOADING_CHECK_MS = 2500`) and the `setInterval` timers at `1314`, `1318`, `1329`, registered in one `timers` array (1296-1303). I did not read what each timer body does. `pageAudio.ts` has its own audible poll (`pollPageAudio`, which evaluates `audibleScript` in each page).
- Cost: constant wakeups with open tabs, plus one script evaluation per tab per audio tick. This is the same class as #7 in the earlier audit. I did not measure any of them.
- Fix: as in recommendation #3, drive these from host events and keep one slow safety-net poll. For audio, only poll tabs that reported media.
- Effort: M. Risk: medium.

**F6. Main-thread and event-loop blocking in Rust: no confirmed problem.**
- Evidence: `crates/mini-host/src/engines/chromium/automation.rs:265-285` (`arm_expiry`) waits with `tokio::time::sleep` on a spawned task and re-checks the deadline in a loop, so it is not a sync wait. In `crates/mini-desktop/src/{auto_mac,automation,autostate,autoshared}.rs` I found no `thread::sleep`, no blocking `recv()` (only `try_recv` in tests) and no `block_on` outside tests. The `std::sync::Mutex` locks in `mini-host/.../automation.rs` (41-101) are short `get`/`insert`/clone sections.
- Cost: none found on the tao event loop. The closest risk is the WKWebView `evaluateJavaScript` (`auto_mac.rs:99`), which is async with a completion handler, so it does not block either.
- Caveat: I only grepped for the blocking primitives. I did not read `native.rs` (the dispatch side), which is where `eval_agent` runs.
- Effort: n/a. Risk: n/a.

**F7. Repeated JSON in the host.**
- Evidence: `autostate.rs:424` and `491` read and rewrite the whole permissions file as `serde_json::Value`. `automation.rs:60` does a small `to_value` conversion for error codes.
- Cost: negligible: the file is small and these run on user decisions, not per frame. I list it only because it was on the checklist.
- Fix: none needed now.
- Effort: n/a. Risk: n/a.

### Checked, nothing found

- `handoffClaim.ts` / `viewHandoff.ts`: the retry loops are bounded by `maxRounds` and a 250 ms jittered sleep (`handoffClaim.ts:266-281`). The `preemptedBy` and `running` maps are cleared in the `finally` of each transition.
- `siteLayout.ts`: the relay drain poll backs off after `IDLE_AFTER` empty drains and stops after `FAILURES_MAX`.
- `worker.ts` files: small, with no timers found by grep.
- `agent.ts`: not read in full. No `setInterval` or Map was found by grep.

### Top items to act on

1. F1: stop re-sending the 65 KB page-agent bundle on each call.
2. Recommendation #1 from the earlier audit still stands as the largest user-visible cost. This pass did not touch it.
3. F3 and F5: replace fixed polls with push or back-off.
4. `recordGen` leak: one-line fix in `closeOwnedPage`.
5. Downgrade finding #9 from "leak class" to "one stale map".
