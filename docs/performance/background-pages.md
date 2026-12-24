# Pages loaded in the background: what they may cost

The Browser can load a page nobody is looking at: a watched page, a page fetched for one fact, a set of pages opened at a time
the person chose. That must never slow the computer down. This page says what such a load may use, why, and how to measure it.

The numbers live in one place, `BACKGROUND_LIMITS` in `apps/browser/src/core/backgroundLimits.ts`. The module is pure, has no
imports (so `worker.js` can use it) and is **not a scheduler**: the page watcher owns the schedule and asks it.

## The rule: load, read, close

A background page is never kept. The Chromium engine starts with `--disable-background-timer-throttling` and
`--disable-renderer-backgrounding` (`launch_args` in `crates/mini-host/src/engines/chromium.rs`), because its pages are drawn off
screen. Hiding a page there stops its picture stream and nothing else: its timers, animations and requests go on at full speed.
Closing it is what gives the memory and the processor back.

| Limit | Value | Why |
| --- | --- | --- |
| Background pages open at once | 1 | A second renderer costs memory, and nobody is waiting for the second page |
| Time for one load | 30 s, then it is closed | A page that never finishes must not stay |
| Time to settle after the load event | 3 s | Pages that draw themselves with a script need a moment before they are read |
| Data for one load | 10 MB | A page with video or endless loading stops here |
| Data for all loads in a day | 500 MB | About 15 GB a month at the very most, also on a phone's connection |
| Closest two checks of one page | 15 min; 60 min on the battery | |
| Checks start on shared 5-minute marks | | The computer wakes once for several pages, not once for each |
| A page that fails | asked for half as often each time, down to once a day | |
| Free memory needed to start | 600 MB, and no `memoryPressure` warning | The person's own tabs come first |
| Processor needed to start | under 70% busy | Waits at most 30 min, then goes ahead |
| Computer saving its battery, or "Pause background work" | no loads | "Check now" from the person still goes ahead |

"Check now" is held back only by an open background page, short memory and the day's data.

## Using it

```ts
const verdict = admit(ledger, { dueAt }, Date.now(), conditions);
if (!verdict.go) return again(verdict.retryAt);        // verdict.why is for the person's own words
ledger = started(ledger, id, Date.now());
try {
  // open the page hidden; while it loads: if (overLimit({ startedAt, bytes }, Date.now(), verdict)) stop
} finally {
  // close the page, always
  ledger = finished(ledger, id, Date.now(), bytes);    // leave bytes out when the engine cannot tell: it counts as a full load
}
next = nextCheckAt(Date.now(), everyMs, { failures, power });
```

* **The ledger** is plain JSON. Keep one for all watches together, in `storage.kv`, written with compare-and-set like the other
  shared Browser keys: two windows must not each open "the one" page.
* **`why: "data"`** is worth telling the person: their watches rest until tomorrow. The other reasons pass by themselves.
* **Conditions** may be left out one by one. `pressure`, `availableMemoryBytes` and `cpuUsedPct` come with the host's
  `memoryPressure` event. No host event says yet whether the computer runs on its battery, so `power` stays out until one does.

## Measuring

`tools/performance/browser-background.mjs` runs the real host and Chromium against three pages it serves itself (a quiet one, one
that never rests, and a heavy one with 20,000 elements, 40 MB of data and two large pictures). It measures memory, processor and
data for each page kept open and after it is closed, for eight kept open together, and for checks run by the limits above. It
fails when more than one background page is open or one is left behind. `tools/performance/README.md` says how to run it.

**The limits above have not been measured yet.** They are set from the engine's code and Mini's existing budgets
(`docs/dev/CONVENTIONS.md`, "Performance budgets"), and are to be checked with the tool before anybody leans on them.

What the tool cannot show: battery use on a real laptop, and the built-in engines (WKWebView, WebView2, WebKitGTK), which slow
hidden pages down by their own rules.
