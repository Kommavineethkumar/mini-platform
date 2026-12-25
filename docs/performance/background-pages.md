# Pages loaded in the background: what they may cost

The Browser can load a page nobody is looking at: a watched page, a page fetched for one fact, a set of pages opened at a time
the person chose. That must never slow the computer down. This page says what such a load may use, why, and how to measure it.

The numbers live in one place, `BACKGROUND_LIMITS` in `apps/browser/src/core/backgroundLimits.ts`. The module is pure, has no
imports and is **not a scheduler**: the [page watcher](../design/page-watch.md) owns the schedule and asks it.

## The rules

1. **Ask plainly first.** A plain request costs a few milliseconds. A page is opened in an engine only when that is not enough.
2. **Load, read, close.** A page kept open costs its memory all the time, and its timers and requests go on at full speed: the
   Chromium engine starts with background throttling off, because its pages are drawn off screen. Only its drawing slows down.
3. **One at a time, with a rest in Chromium.** It lets a closed page's process, with all its memory, go only after about 25 seconds.
   Pages opened one straight after the other therefore pile up although each was closed. The built-in engine lets go at once.

| Limit | Value | Why |
| --- | --- | --- |
| Background pages open at once | 1 | Nobody is waiting for the second one |
| Rest between closing one page and opening the next | 15 s, Chromium only | At most two or three pages' memory is held at a time. Not when the person asked for the check |
| Time for one load | 30 s, then it is closed | A page that never finishes must not stay |
| Time to settle after the load event | 3 s | Pages that draw themselves with a script need a moment before they are read |
| Data for one load | 10 MB | A page with video or endless loading stops here |
| Data for all loads in a day | 500 MB | About 15 GB a month at the very most, also on a phone's connection |
| Closest two checks of one page | 15 min; 60 min on the battery | |
| Checks start on shared 5-minute marks | | The computer wakes once for several pages, not once for each |
| A page that fails | asked for less often the longer it fails, down to eight times a day; once a day when it will not pass by itself | A person hears of news within three hours of a site coming back |
| Free memory needed to start | 600 MB, and no `memoryPressure` warning | Room for a private Chromium and two heavy pages |
| Processor needed to start | under 70% busy | Waits at most 30 min, then goes ahead |
| Computer saving its battery, without any connection, or "Pause background work" | no loads | "Check now" from the person still goes ahead |
| A private Chromium with no pages | stopped after 30 to 60 s (`IDLE_PRIVATE`) | It is a browser of its own. It used to stay for five minutes, which with a check every five minutes is always |

"Check now" is held back only by an open background page, short memory and the day's data.

## Using it

```ts
const computer = await ctx.cap("host.webview", "conditions", {});   // CONTRACT § 3.1.1; an older Mini has no such op: use {}
const verdict = admit(ledger, { dueAt }, Date.now(), computer);
if (!verdict.go) return again(verdict.retryAt);                     // verdict.why is for the person's own words
ledger = started(ledger, id, Date.now());
try {
  // before opening a page: wait restBefore(closedAt, Date.now()), closedAt being that of the last page whose id begins with cr_
  // while it loads: if (overLimit({ startedAt, bytes }, Date.now(), verdict)) stop
} finally {
  // close the page, always
  ledger = finished(ledger, id, Date.now(), bytes);                 // no bytes when the engine cannot tell: it counts as a full load
}
next = nextCheckAt(Date.now(), everyMs, { failures, power: computer.power });
```

A feature that loads pages in the background should go through the watcher, or share its ledger (`browser.watch.ledger`): two features
must not each open "the one" page. `why: "data"` is worth telling the person, because their watches rest until tomorrow; the other
reasons pass by themselves.

## Measured

2026-12-24, a cloud computer with 4 cores and 16 GB, Linux, a release build. Memory is PSS over Mini and its engine, so shared pages
count once; processor is a share of one core. Everything is what comes **on top** of Mini with one page in front.

**One page** (Chromium 157 pack / WebKitGTK, the engine built into the window on Linux)

| Page | Kept open | Just closed | Half a minute later |
| --- | --- | --- | --- |
| Quiet: text only | 21 / 25 MiB, no processor | 16 / 0 MiB | 17 / 1 MiB |
| Busy: draws, changes ten times a second, asks its server every second | 30 / 29 MiB, 1.8 / 0.5% and 60 / 40 requests a minute | 26 / 2 MiB | 14 / 2 MiB |
| Heavy: 20,000 elements, 40 MB of data, two large pictures | 153 / 103 MiB, 0.3 / 0.2% | 137 / 2 MiB | 31 / 2 MiB |
| Six of these together | 370 / 296 MiB, 5.3 / 0.9% and 119 / 99 requests a minute | | |

In Chromium a page's timers and requests run at full speed out of sight; its drawing drops to about one picture a second. A private
Chromium with no page in it holds about 350 MiB.

**One round of 30 watches**, 20 read plainly and 10 opened

| | Chromium | Chromium, no rest | WebKitGTK |
| --- | --- | --- | --- |
| Processor time for the whole round | 7.8 s (0.26 s a watch) | 6.8 s | 3.7 s (0.12 s a watch) |
| Most memory on top | 591 MiB | 1,133 MiB | 61 MiB |
| Memory left after 65 s | 8 MiB | 28 MiB | 3 MiB |
| How long it took | 152 s, in two goes | 18 s | 17 s |

At one round an hour, 30 watches use about 0.2% of one core.

## Measuring again

* `tools/performance/browser-watches.mjs`: the Browser's own watcher with many watches, one round of checks. It fails when more than one
  page is open at a time, when one is left behind, or when a watch does not find what it is for.
* `tools/performance/browser-background.mjs`: three kinds of page, kept open, just closed and half a minute later.

`tools/performance/README.md` says how to run them, in Chromium and in the window's own engine.

## What this does not show

* **Battery.** No laptop was measured. Processor time stands in for it; a Mac's Activity Monitor (Energy) or `powermetrics` would say.
* **macOS and Windows.** WKWebView, WebView2 and the CEF engine were not run. Reading the battery there (`crates/mini-host/src/power.rs`)
  is tested on what those systems answer, not on the systems.
* **Real sites.** The pages are served by the tool on the same computer, so times leave out the network, and real pages can be heavier.
