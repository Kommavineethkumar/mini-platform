# 02a. CEF baseline numbers

This is the record of the numbers taken **before** any phase tries to make CEF faster (plan phase C3). A phase that
claims a speed or memory gain (C5, C13, C27, C28, C29) quotes its "before" figure from this file.

**Status (2026-12-14): the instruments are built; no figure has been recorded yet.** Every row below is empty on
purpose. A row is filled in only by someone who ran the command on a real machine with CEF installed and read the
number. Nothing here is an estimate.

## How to take a number

1. Start the app with the switch on: `MINI_CEF_STATS=1` in the environment of the process that starts Mini. The helper
   reads it once at start; with it unset the counters stay at zero, no clock is read and the stats op answers `{}`.
2. Open 20 CEF tabs. Do the action once. Read the numbers. Repeat for 10 runs and record the **median** (and the p95
   where the table says so), the machine, the date and the exact command.
3. Read the helper's numbers from stderr. With the switch on, the host logs one `mini-cef-stats {...}` line every
   5 seconds, and the helper writes one last line when told to quit (before its tabs close, so nothing is lost). The
   same JSON is what `CefRuntime::helper_stats` returns. Each figure is in nanoseconds unless it is a count.
   `startup` marks are measured from the moment the helper process began. `uptimeNs` is the helper's clock on that
   same scale, and each tab's `firstFrameNs` and `lastFrameNs` are on it too, so delivered frames per second =
   `frames / ((lastFrameNs - firstFrameNs) / 1e9)`. A closed tab's counters go with it, so read before closing.
4. For the app-side marks, open the Performance panel in the web inspector and read the `mini:tab-switch` and
   `mini:slide` measures (User Timing). Only the latest of each stays in the buffer, so take the reading right after
   each action, or collect all of them with a `PerformanceObserver` on `measure`. `mini:tab-switch` is recorded only for
   a switch to a CEF tab and carries `detail.engine`.
5. Run once more **without** the switch and confirm the stats op answers `{}` and the page behaves as before.

## What each instrument reads

| Id | Reads | Where it comes from |
|---|---|---|
| F1 | frames handed to the host, and delivered fps | `stats` op, `tabs.<id>.frames`, `firstFrameNs`, `lastFrameNs` |
| F2 | `mach_msg` time-outs (the 5 ms stall), other errors, last error code, time in `mach_msg` | `machTimeouts`, `machErrors`, `machLastError`, `machNsTotal`, `machNsMax`; `noPort` counts frames dropped with no Mach port |
| R1 | `was_resized` calls (both the binary and the JSON resize op); slide duration | `resizes`; the `mini:slide` measure in `sidebarSlide.ts` |
| E1 | scripts handed to the page by the eval op | `evals` |
| T1 | tab switch: show to first new frame; click to shown | `showCount`, `showNsTotal`, `showNsLast`, `showNsMax` (only a tab that was hidden starts the timer); the `mini:tab-switch` measure in `pages.ts` |
| S1 | startup: connected, initialized, ready, first create, first browser, first frame, first load | `startup.*` (nanoseconds after the helper began) and `createdToFirstFrameNs`, `createdToLoadedNs` per tab; signposts appear in Instruments under Points of Interest |

Rows that need a later phase and are filled in by it: **E2** (eval round trip, C5), **S2** (helper start failure, C2),
**X1** (quit to exit and cookies kept, C2), **T2** (revive time of a hibernated tab). Each points back to this file.

## Recorded numbers

Machine: _not recorded_. Command: _not recorded_. Date: _not recorded_.

| Id | Median of 10 runs, 20 tabs | p95 | Date | Notes |
|---|---|---|---|---|
| F1 | | | | |
| F2 | | | | |
| R1 | | | | |
| E1 | | | | |
| T1 | | | | |
| T2 | | | | needs a later phase |
| S1 | | | | |
| E2, S2, X1 | | | | filled in by C5 and C2 |
