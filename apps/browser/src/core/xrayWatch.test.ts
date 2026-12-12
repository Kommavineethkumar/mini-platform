// X-ray (Labs), Watch: each new read of the page's counts is compared with the read taken at the press.
import { describe, expect, it } from "vitest";
import { grewFor, watchBase, watchDelta, watchHeard, watchLine } from "./xrayWatch";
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
});
