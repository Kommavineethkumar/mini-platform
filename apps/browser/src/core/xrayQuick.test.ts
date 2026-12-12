// X-ray (Labs), the shield's quick view: what the cuts stopped on this page, folded by kind, in plain words.
import { describe, expect, it } from "vitest";
import { changeNote, cutsLine, kindSites, kindWords, quickHead, stoppedKinds, UNKNOWN_KIND } from "./xrayQuick";
import { NO_STOPPED } from "./xrayStopped";

const stops = (sites: [string, number][]) => ({ total: sites.reduce((n, [, c]) => n + c, 0), sites: sites.map(([site, count]) => ({ site, count })), trackers: 0 });

describe("the shield's quick view", () => {
  it("folds the stopped requests by what Mini's list says each site is for, most first, unknown sites last", () => {
    const k = stoppedKinds(stops([["mystery.test", 9], ["doubleclick.net", 4], ["google-analytics.com", 3], ["adnxs.com", 2], ["hotjar.com", 1]]));
    expect(k.map((x) => [x.name, x.count, x.sites])).toEqual([
      ["Ads", 6, ["doubleclick.net", "adnxs.com"]],
      ["Analytics", 3, ["google-analytics.com"]],
      ["Session recording", 1, ["hotjar.com"]],
      [UNKNOWN_KIND, 9, ["mystery.test"]],
    ]);
    expect(stoppedKinds(NO_STOPPED)).toEqual([]);
  });

  it("names two sites, then how many more", () => {
    const k = { name: "Ads", count: 7, sites: ["doubleclick.net", "adnxs.com", "criteo.com", "criteo.net"] };
    expect(kindSites(k)).toBe("doubleclick.net, adnxs.com and 2 more");
    expect(kindWords(k)).toBe("Ads: 7 requests, to doubleclick.net, adnxs.com and 2 more");
    expect(kindWords({ name: "Ads", count: 1, sites: ["doubleclick.net"] })).toBe("Ads: 1 request, to doubleclick.net");
    expect(kindWords({ name: "Ads", count: 3, sites: ["doubleclick.net", "adnxs.com"] })).toBe("Ads: 3 requests, to doubleclick.net and adnxs.com");
  });

  it("says what didn't go through, nothing so far, or that the cuts are off", () => {
    expect(quickHead(stops([["doubleclick.net", 7]]), "news.test", false)).toBe("7 requests to cut sites didn't go through on this page.");
    expect(quickHead(stops([["doubleclick.net", 1]]), "news.test", false)).toBe("1 request to cut sites didn't go through on this page.");
    expect(quickHead(NO_STOPPED, "news.test", false)).toBe("No requests to the cut sites on this page so far.");
    expect(quickHead(stops([["doubleclick.net", 7]]), "news.test", true)).toBe("Cuts are off on news.test, so its pages can load from the cut sites.");
  });

  it("counts the sites cut here, and how many of them on every site", () => {
    expect(cutsLine(1, 0)).toBe("1 site cut here.");
    expect(cutsLine(2, 1)).toBe("3 sites cut here, 1 of them on every site.");
    expect(cutsLine(0, 1)).toBe("1 site cut here, on every site.");
    expect(cutsLine(0, 2)).toBe("2 sites cut here, all on every site.");
  });

  it("says what a press did and that Reload is the person's own", () => {
    expect(changeNote("off")).toContain("Turned off for this site only. Reload");
    expect(changeNote("on")).toContain("Reload");
  });
});
