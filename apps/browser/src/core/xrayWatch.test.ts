// X-ray (Labs), Watch: each new read of the page's counts is compared with the read taken at the press.
import { describe, expect, it } from "vitest";
import { afterWords, firstSeenOf, grewFor, keptFits, keptWatchOf, noteFirstSeen, watchBase, watchClock, watchDelta, watchHeard, watchLine, watchMarkOf, watchReportLines, watchedLine } from "./xrayWatch";
import type { Xray } from "./xray";

const x = (sites: [string, number][]): Xray => ({ sites: sites.map(([site, count]) => ({ site, count, failed: 0, kinds: ["script"], origins: [] })), requests: sites.reduce((n, [, c]) => n + c, 0), more: 0, complete: true });

describe("X-ray watch", () => {
  it("finds sites reached since the press and how many more requests each got", () => {
    const base = watchBase(x([["ads.test", 3], ["cdn.test", 5]]), 10);
    expect(base).toEqual({ since: 10, counts: { "ads.test": 3, "cdn.test": 5 } });
    const d = watchDelta(base, x([["ads.test", 9], ["hotjar.com", 2], ["cdn.test", 5]]));
    expect(d).toEqual({ fresh: ["hotjar.com"], grew: { "ads.test": 6, "hotjar.com": 2 }, added: 8 });
    expect(grewFor(d, ["ads.test", "cdn.test"])).toBe(6);
    expect(grewFor(null, ["ads.test"])).toBe(0);
  });

  it("says what changed in plain words", () => {
    const base = watchBase(x([["ads.test", 3]]), 1);
    expect(watchLine(watchDelta(base, x([["ads.test", 3]])))).toBe("Watching: nothing new since you started.");
    expect(watchLine(watchDelta(base, x([["ads.test", 4]])))).toBe("Watching: 1 more request since you started.");
    expect(watchLine(watchDelta(base, x([["ads.test", 5], ["a.test", 1], ["b.test", 1]])))).toBe("Watching: 2 new sites and 4 more requests since you started.");
  });

  it("speaks only when a new site turns up, naming at most three", () => {
    const base = watchBase(x([]), 1);
    expect(watchHeard(null)).toBe("");
    expect(watchHeard(watchDelta(watchBase(x([["a.test", 1]]), 1), x([["a.test", 4]])))).toBe("");
    expect(watchHeard(watchDelta(base, x([["a.test", 2], ["b.test", 1]])))).toBe("New since you started watching: a.test and b.test.");
    expect(watchHeard(watchDelta(base, x([["a.test", 5], ["b.test", 4], ["c.test", 3], ["d.test", 2], ["e.test", 1]])))).toBe("New since you started watching: a.test, b.test, c.test and 2 more.");
  });

  it("notes when each new site first turned up, once, and keeps the same object when nothing is new", () => {
    const base = watchBase(x([["a.test", 1]]), 1);
    const s0 = {};
    const s1 = noteFirstSeen(s0, watchDelta(base, x([["a.test", 1], ["b.test", 2]])), 4000);
    expect(s1).toEqual({ "b.test": 4000 });
    const s2 = noteFirstSeen(s1, watchDelta(base, x([["a.test", 1], ["b.test", 5], ["c.test", 1]])), 6000);
    expect(s2).toEqual({ "b.test": 4000, "c.test": 6000 });
    expect(noteFirstSeen(s2, watchDelta(base, x([["a.test", 3], ["b.test", 5], ["c.test", 1]])), 8000)).toBe(s2);
    expect(firstSeenOf(s2, ["c.test", "b.test"])).toBe(4000);
    expect(firstSeenOf(s2, ["a.test"])).toBeUndefined();
  });

  it("says how long in plain words and as a short clock", () => {
    expect(afterWords(1000)).toBe("1 second");
    expect(afterWords(4200)).toBe("4 seconds");
    expect(afterWords(60_000)).toBe("1 minute");
    expect(afterWords(72_000)).toBe("1 minute 12 seconds");
    expect(afterWords(125_000)).toBe("2 minutes 5 seconds");
    expect(watchClock(4000)).toBe("0:04");
    expect(watchClock(72_400)).toBe("1:12");
    expect(watchClock(-5)).toBe("0:00");
  });

  it("marks a new row with when it turned up, a busier one with +N, and nothing else", () => {
    const base = watchBase(x([["a.test", 1]]), 1);
    const d = watchDelta(base, x([["a.test", 4], ["b.test", 2]]));
    const seen = { "b.test": 4000 };
    expect(watchMarkOf(null, seen, ["b.test"])).toBeNull();
    expect(watchMarkOf(d, seen, ["b.test"])).toEqual({ kind: "new", text: "new 0:04", title: "First reached about 4 seconds after you started watching", heard: "new, first reached about 4 seconds after you started watching" });
    expect(watchMarkOf(d, {}, ["b.test"])?.text).toBe("new");
    expect(watchMarkOf(d, seen, ["a.test"])).toEqual({ kind: "grew", text: "+3", title: "3 more requests since you started watching", heard: "3 more requests since you started watching" });
    expect(watchMarkOf(d, seen, ["a.test", "b.test"])?.text).toBe("+5");
    expect(watchMarkOf(watchDelta(base, x([["a.test", 1]])), seen, ["a.test"])).toBeNull();
  });

  it("gives the report's part: how long, what changed, new sites in the order they turned up, then busier ones", () => {
    const base = watchBase(x([["doubleclick.net", 3], ["cdn.test", 1]]), 1);
    const d = watchDelta(base, x([["doubleclick.net", 9], ["late.test", 1], ["hotjar.com", 4], ["cdn.test", 1]]));
    const lines = watchReportLines({ forMs: 80_000, delta: d, seen: { "late.test": 30_000, "hotjar.com": 4000 }, restarted: false });
    expect(lines[0]).toBe("Watching, for 1 minute 20 seconds");
    expect(lines[1]).toBe("2 new sites and 11 more requests while watching.");
    expect(lines[2]).toBe("New sites, in the order they turned up:");
    expect(lines[3]).toMatch(/^- hotjar\.com \(Hotjar, [a-z ]+\): about 4 seconds in, 4 requests$/);
    expect(lines[4]).toBe("- late.test: about 30 seconds in, 1 request");
    expect(lines.slice(5)).toEqual(["More requests to sites it had already reached:", "- doubleclick.net (Google, ads): 6 more"]);
    const quiet = watchReportLines({ forMs: 2000, delta: watchDelta(base, x([["doubleclick.net", 3]])), seen: {}, restarted: true });
    expect(quiet).toEqual(["Watching, for 2 seconds since the page loaded again", "Nothing new while watching."]);
  });

  it("keeps a stopped watch's summary for the same page view and document, and says how long it watched", () => {
    const base = watchBase(x([["ads.test", 3]]), 7);
    const d = watchDelta(base, x([["ads.test", 9], ["hotjar.com", 2]]));
    const k = keptWatchOf({ wvId: "w1", since: 7, forMs: 192_000, delta: d, seen: { "hotjar.com": 4000 }, restarted: false });
    expect(k).toEqual({ wvId: "w1", since: 7, forMs: 192_000, delta: d, seen: { "hotjar.com": 4000 }, restarted: false, stopped: true });
    expect(keptWatchOf({ wvId: "w1", since: 7, forMs: -5, delta: d, seen: {}, restarted: false }).forMs, "never negative").toBe(0);
    expect(watchedLine(k)).toBe("Watched for 3 minutes 12 seconds: 1 new site and 8 more requests.");
    expect(watchedLine({ forMs: 1000, delta: watchDelta(base, x([["ads.test", 4]])) })).toBe("Watched for 1 second: 1 more request.");
    expect(watchedLine({ forMs: 40_000, delta: watchDelta(base, x([["ads.test", 3]])) })).toBe("Watched for 40 seconds: nothing new.");
    expect(keptFits(k, "w1", 7)).toBe(true);
    expect(keptFits(k, "w1", 8), "a new page load").toBe(false);
    expect(keptFits(k, "w2", 7), "another page view").toBe(false);
    expect(keptFits(k, "w1", undefined), "not read yet").toBe(false);
    expect(keptFits(undefined, "w1", 7)).toBe(false);
    const lines = watchReportLines(k);
    expect(lines[0]).toBe("Watched, for 3 minutes 12 seconds, then stopped");
    expect(lines[1]).toBe("1 new site and 8 more requests while watching.");
    expect(watchReportLines({ ...k, restarted: true })[0]).toBe("Watched, for 3 minutes 12 seconds since the page loaded again, then stopped");
  });
});
