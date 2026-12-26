# Closing the tab in front: when does the next tab show?

**Finding.** Switching tabs was already measured (`mini:tab-switch`). Closing was not, and it was the slow path: `closeTabOutcome`
waited for the closing page's scroll read (up to 300 ms, so a frozen page made the next tab appear up to a third of a second late,
with a blank pane in between) before it dispatched close and activate together.

**Change.** The next tab is activated first; the close and the history write finish after the read. The history slot is still
reserved before the read, so a same-turn reopen still queues behind the close, and the closing tab is still hidden at once.
If the person moves on during the read, the closing tab is no longer in front and only closes. No setting, no new screen.

**Measuring.** `mini:tab-close` (User Timing, `apps/browser/src/closeTiming.ts`) runs from the press to the moment the next tab was
handed the screen; `detail.next` is `"activated"` or `"none"`. Read it right after a close, or collect every one with a
`PerformanceObserver` on "measure".

**Not measured here.** Real desktop p50/p95 needs the app running. The unit test proves the order (next tab before the read ends),
not the milliseconds. Left out: a batched host call and early activation in `closeBatch` (rare, unmeasured).

**Known oddity.** The closing tab's row stays in the sidebar until the read ends (at most 300 ms) while the next tab is already shown.
