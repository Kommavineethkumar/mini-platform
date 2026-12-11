// X-ray (Labs), what the cuts stopped: the failed requests to the hosts a page was told to block, per cut site, from the
// engine's per-document counts. Counts only; nothing else is read.
import { describe, expect, it } from "vitest";
import { NO_STOPPED, stoppedLine, stoppedMarkPart, stoppedOf, stoppedTitle } from "./xrayStopped";

const r = (origins: { origin: string; count: number; failed: number }[]) => ({ top: "https://news.test", other: 0, since: 1, complete: true, origins: origins.map((o) => ({ ...o, kinds: ["script"] })) });

describe("X-ray, what the cuts stopped", () => {
  it("adds up failed requests to the cut hosts and hosts under them, per cut site, most first", () => {
    const s = stoppedOf(r([
      { origin: "https://doubleclick.net", count: 3, failed: 3 },
      { origin: "https://ad.doubleclick.net:8443", count: 4, failed: 4 },
      { origin: "https://px.test", count: 2, failed: 1 },
      { origin: "https://notpx.test", count: 9, failed: 9 },
      { origin: "https://cdn.example", count: 5, failed: 2 },
      { origin: "wss://live.px.test", count: 1, failed: 1 },
    ]), ["doubleclick.net", "px.test"]);
    expect(s).toEqual({ total: 9, sites: [{ site: "doubleclick.net", count: 7 }, { site: "px.test", count: 2 }], trackers: 7 });
  });

  it("counts nothing with no cuts, no counts, or only requests that went through", () => {
    expect(stoppedOf(null, ["px.test"])).toBe(NO_STOPPED);
    expect(stoppedOf(r([{ origin: "https://px.test", count: 4, failed: 4 }]), [])).toBe(NO_STOPPED);
    expect(stoppedOf(r([{ origin: "https://px.test", count: 4, failed: 0 }, { origin: "not a url", count: 1, failed: 1 }]), ["px.test"]).total).toBe(0);
  });

  it("matches the longest cut host when one sits under another", () => {
    const s = stoppedOf(r([{ origin: "https://a.b.test", count: 2, failed: 2 }]), ["b.test", "a.b.test"]);
    expect(s.sites).toEqual([{ site: "a.b.test", count: 2 }]);
  });

  it("says it plainly, never as blocked", () => {
    expect(stoppedLine(NO_STOPPED)).toBe("");
    expect(stoppedLine({ total: 1, sites: [{ site: "px.test", count: 1 }], trackers: 0 })).toBe("1 request to a cut site didn't go through on this page.");
    expect(stoppedLine({ total: 9, sites: [{ site: "doubleclick.net", count: 7 }, { site: "px.test", count: 2 }], trackers: 7 })).toBe("9 requests to cut sites didn't go through on this page, 7 of them to sites Mini knows as trackers.");
    expect(stoppedLine({ total: 7, sites: [{ site: "doubleclick.net", count: 7 }], trackers: 7 })).toBe("7 requests to a cut site didn't go through on this page, to a site Mini knows as a tracker.");
    expect(stoppedLine({ total: 5, sites: [{ site: "doubleclick.net", count: 3 }, { site: "hotjar.com", count: 2 }], trackers: 5 })).toBe("5 requests to cut sites didn't go through on this page, all to sites Mini knows as trackers.");
    expect(stoppedTitle("px.test", 1)).toBe("1 request to px.test didn't go through on this page");
    expect(stoppedMarkPart(0)).toBe("");
    expect(stoppedMarkPart(14)).toBe(", 14 requests to them didn't go through on this page");
    for (const t of [stoppedLine({ total: 9, sites: [{ site: "a.test", count: 9 }], trackers: 0 }), stoppedMarkPart(3)]) expect(t).not.toMatch(/blocked|—/i);
  });
});
