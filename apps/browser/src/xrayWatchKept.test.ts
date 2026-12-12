// X-ray (Labs), Watch: what a stopped watch saw is kept per tab, in memory only, and forgotten on its own key, for tabs
// that close, for a tab now showing another page view, and all at once when the switch goes off.
import { beforeEach, describe, expect, it } from "vitest";
import { keptWatchOf, watchBase, watchDelta } from "./core/xrayWatch";
import type { Xray } from "./core/xray";
import { keepWatch, pruneWatchKept, watchKept } from "./xrayWatchKept";

const x = (sites: [string, number][]): Xray => ({ sites: sites.map(([site, count]) => ({ site, count, failed: 0, kinds: ["script"], origins: [] })), requests: sites.reduce((n, [, c]) => n + c, 0), more: 0, complete: true });
const kept = (wvId: string) => keptWatchOf({ wvId, since: 1, forMs: 4000, delta: watchDelta(watchBase(x([["ads.test", 1]]), 1), x([["ads.test", 2]])), seen: {}, restarted: false });

beforeEach(() => { watchKept.value = {}; });

describe("X-ray watch, kept after it stops", () => {
  it("keeps one summary per tab and forgets it on its own key", () => {
    keepWatch("t1", kept("w1"));
    keepWatch("t2", kept("w2"));
    expect(Object.keys(watchKept.value)).toEqual(["t1", "t2"]);
    keepWatch("t1", null);
    expect(Object.keys(watchKept.value)).toEqual(["t2"]);
    const same = watchKept.value;
    keepWatch("t9", null);
    expect(watchKept.value, "nothing to forget, no change").toBe(same);
  });

  it("forgets closed tabs, a tab now on another page view, and everything when the switch goes off", () => {
    keepWatch("t1", kept("w1"));
    keepWatch("t2", kept("w2"));
    keepWatch("t3", kept("w3"));
    keepWatch("w4", kept("w4"));
    const all = { t1: { wvId: "w1" }, t2: { wvId: "w2b" }, t4: { wvId: "w4" } };
    pruneWatchKept(true, all);
    expect(Object.keys(watchKept.value).sort(), "t2 moved to another view, t3 closed, w4 is still a page view").toEqual(["t1", "w4"]);
    const same = watchKept.value;
    pruneWatchKept(true, all);
    expect(watchKept.value, "nothing closed, no change").toBe(same);
    pruneWatchKept(false, all);
    expect(watchKept.value).toEqual({});
  });
});
