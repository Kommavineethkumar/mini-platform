// X-ray (Labs), what a cut saved: a load is noted from one read of the engine's log as sites, counts and sizes; a later
// load of the same page with sites newly cut is compared with the last load before the cut, and nothing else is.
import { describe, expect, it } from "vitest";
import { addressKey, loadFigures, loadShotOf, newlyCut, savedLess, savedLine, savedOf, savedReportLines, stepLoads, wholeLine, type LoadShot } from "./xrayBefore";
import type { NetworkEntry } from "../webview";

let seq = 0;
const e = (url: string, bytes?: number, ts = 100, failed = false): NetworkEntry => ({ seq: ++seq, url, ts, type: "script", ...(bytes != null ? { bytes } : {}), ...(failed ? { failed } : {}) });
const KB = 1024;
const shot = (entries: NetworkEntry[], since: number, blocked: string[] = [], address = "https://news.test/a"): LoadShot =>
  loadShotOf(entries, { page: "news.test", address, since, blocked });

const loadBefore = () => shot([
  e("https://news.test/app.js", 60 * KB, 5),
  e("https://news.test/app.js", 60 * KB),
  e("https://securepubads.g.doubleclick.net/t.js", 300 * KB),
  e("https://securepubads.g.doubleclick.net/p.gif", 10 * KB),
  e("https://c.amazon-adsystem.com/a.js", 100 * KB),
  e("https://cdn.example.org/lib.js", 30 * KB),
], 50);
const loadAfter = () => shot([
  e("https://news.test/app.js", 60 * KB, 210),
  e("https://securepubads.g.doubleclick.net/t.js", undefined, 220, true),
  e("https://cdn.example.org/lib.js", 30 * KB, 230),
], 200, ["amazon-adsystem.com", "doubleclick.net"]);

describe("X-ray, what a cut saved", () => {
  it("notes a load as sites, counts and sizes since it began, leaving out failed requests and older loads", () => {
    const s = loadBefore();
    expect(s.all).toEqual({ requests: 5, bytes: 500 * KB, unsized: 0 });
    expect(s.sites).toEqual({
      "doubleclick.net": { requests: 2, bytes: 310 * KB, unsized: 0 },
      "amazon-adsystem.com": { requests: 1, bytes: 100 * KB, unsized: 0 },
      "example.org": { requests: 1, bytes: 30 * KB, unsized: 0 },
    });
    expect(JSON.stringify(s), "no paths or file names").not.toContain("t.js");
    expect(loadAfter().sites["doubleclick.net"], "a cut request that failed is not counted").toBeUndefined();
  });

  it("keys the address without its fragment and only for web pages", () => {
    expect(addressKey("https://news.test/a?b=1#top")).toBe("https://news.test/a?b=1");
    expect(addressKey("mini://newtab")).toBe("");
    expect(addressKey(undefined)).toBe("");
    expect(newlyCut(["a.test"], ["a.test", "b.test"])).toEqual(["b.test"]);
  });

  it("compares a later load with sites newly cut against the last load before the cut", () => {
    const b = loadBefore();
    const a = loadAfter();
    const step = stepLoads(b, a);
    expect(step).toEqual({ base: b, compare: true });
    const s = savedOf(b, a);
    expect(s?.sites.map((x) => x.site)).toEqual(["doubleclick.net", "amazon-adsystem.com"]);
    if (!s) throw new Error("no comparison");
    expect(s.before).toEqual({ requests: 3, bytes: 410 * KB, unsized: 0 });
    expect(s.now).toEqual({ requests: 0, bytes: 0, unsized: 0 });
    expect(savedLine(s)).toBe("doubleclick.net and amazon-adsystem.com sent 3 requests, 410 kB on the load before your cut. This time they sent nothing.");
    expect(savedLess(s)).toBe("That's 410 kB less from them.");
    expect(wholeLine(s)).toBe("Whole page: 5 requests, 500 kB before; 2 requests, 90 kB now.");
    expect(savedReportLines(s)).toContain("- doubleclick.net: 2 requests, 310 kB before; nothing now");
  });

  it("says over when some requests had no size, and gives no saving it can't know", () => {
    const b = shot([e("https://px.ads.test/a.js", 4 * KB), e("https://px.ads.test/b.js")], 50);
    const a = shot([], 200, ["ads.test"]);
    const s = savedOf(b, a);
    if (!s) throw new Error("no comparison");
    expect(loadFigures(s.before)).toBe("2 requests, over 4 kB");
    expect(savedLine(s)).toBe("ads.test sent 2 requests, over 4 kB on the load before your cut. This time it sent nothing.");
    expect(savedLess(s)).toBe("");
  });

  it("names many sites by count", () => {
    const sites = ["a.test", "b.test", "c.test", "d.test"];
    const b = shot(sites.map((s) => e(`https://${s}/x.js`, KB)), 50);
    const s = savedOf(b, shot([], 200, sites));
    expect(s && savedLine(s)).toBe("The 4 sites you cut sent 4 requests, 4 kB on the load before your cut. This time they sent nothing.");
  });

  it("compares nothing for a first read, another page, the same load, no new cuts or cut sites that sent nothing", () => {
    const b = loadBefore();
    expect(stepLoads(null, b)).toEqual({ base: b, compare: false });
    const other = shot([], 200, ["doubleclick.net"], "https://news.test/b");
    expect(stepLoads(b, other)).toEqual({ base: other, compare: false });
    expect(savedOf(b, other)).toBeNull();
    const sameLoad = shot([], 50, ["doubleclick.net"]);
    const kept = stepLoads(b, sameLoad);
    expect(kept.compare).toBe(false);
    expect(kept.base.blocked, "a cut made while a load is open did not shape it").toEqual([]);
    const noNew = shot([], 200, []);
    expect(stepLoads(b, noNew)).toEqual({ base: noNew, compare: false });
    expect(savedOf(b, shot([], 200, ["nothing.test"])), "the cut site sent nothing before").toBeNull();
    expect(stepLoads(b, shot([], 200, [], "")).compare, "no address, no comparison").toBe(false);
  });

  it("says when either read may have missed the start of its load", () => {
    const full = Array.from({ length: 500 }, (_, i) => e("https://ads.test/x.js", 10, 60 + i));
    const b = shot(full, 50);
    expect(b.partial).toBe(true);
    const s = savedOf(b, shot([], 2000, ["ads.test"]));
    expect(s?.partial).toBe(true);
    expect(s && savedReportLines(s).at(-1)).toContain("may be missing");
  });
});
