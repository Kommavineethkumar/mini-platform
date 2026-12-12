// X-ray (Labs), cut known trackers in one press: of the other sites a page reached, those Mini's bundled list knows as
// ads, analytics, session recording or marketing, never the page's own company, a site already cut or one let through. Pure.
import { describe, expect, it } from "vitest";
import { xrayOf } from "./xray";
import { TRACKERS_EVERYWHERE, trackersButton, trackersDone, trackersDoneEverywhere, trackersEverywhereTitle, trackersLine, trackersNote, trackersOf, trackersTitle } from "./xrayTrackers";

const o = (origin: string, count: number) => ({ origin, count, failed: 0, kinds: ["script"] });
const x = (top: string, ...origins: ReturnType<typeof o>[]) => xrayOf({ top, other: 0, since: 1, complete: true, origins });

describe("X-ray known trackers", () => {
  it("gathers ads, analytics, recording and marketing sites, busiest first, and leaves files, fonts, video, payments and tags", () => {
    const t = trackersOf(x("https://news.test",
      o("https://www.google-analytics.com", 3), o("https://securepubads.doubleclick.net", 9), o("https://static.hotjar.com", 2),
      o("https://fonts.gstatic.com", 20), o("https://js.stripe.com", 4), o("https://www.googletagmanager.com", 5),
      o("https://i.ytimg.com", 6), o("https://ads.test", 7), o("https://js.hs-scripts.com", 1)), "news.test", []);
    expect(t.sites).toEqual(["doubleclick.net", "google-analytics.com", "hotjar.com", "hs-scripts.com"]);
    expect(t.purposes).toEqual(["ads", "analytics", "recording", "marketing"]);
    expect(trackersLine(t)).toBe("Mini knows 4 of these sites as ads, analytics, session recording or marketing.");
    expect(trackersButton(t)).toBe("Cut these 4");
    expect(trackersTitle(t, "news.test")).toBe("Pages of news.test load nothing more from doubleclick.net, google-analytics.com, hotjar.com and hs-scripts.com.");
  });

  it("never offers the page's own company, a site already cut, or one the person let through here", () => {
    const page = x("https://www.youtube.com", o("https://doubleclick.net", 9), o("https://criteo.com", 3), o("https://hotjar.com", 2), o("https://taboola.com", 1));
    const t = trackersOf(page, "youtube.com", ["criteo.com"], ["taboola.com"]);
    expect(t.sites, "Google runs youtube.com, so doubleclick.net is spared").toEqual(["hotjar.com"]);
    expect(trackersLine(t)).toBe("Mini knows 1 of these sites as session recording.");
    expect(trackersButton(t)).toBe("Cut it");
    expect(trackersOf(page, "youtube.com", ["criteo.com", "hotjar.com"], ["taboola.com"]).sites).toEqual([]);
    expect(trackersLine({ sites: [], purposes: [] })).toBe("");
  });

  it("says what the press did", () => {
    expect(trackersDone(3, "news.test")).toBe("Cut 3 sites on news.test. Reload to see this page without them.");
    expect(trackersDone(1, "news.test")).toBe("Cut 1 site on news.test. Reload to see this page without it.");
  });
  it("words the same press on every site, and in a private tab says it holds there until the Browser closes", () => {
    const t = { sites: ["doubleclick.net", "hotjar.com"], purposes: ["ads", "recording"] as const };
    expect(TRACKERS_EVERYWHERE).toBe("Cut everywhere");
    expect(trackersEverywhereTitle({ ...t, purposes: [...t.purposes] }, false)).toBe("Pages of every site load nothing more from doubleclick.net and hotjar.com, except pages the same company runs.");
    expect(trackersEverywhereTitle({ sites: ["hotjar.com"], purposes: ["recording"] }, true)).toBe("Pages in private tabs load nothing more from hotjar.com, until the Browser closes, except pages the same company runs.");
    expect(trackersDoneEverywhere(2, false)).toBe("Cut 2 sites on every site. Reload to see this page without them.");
    expect(trackersDoneEverywhere(1, true)).toBe("Cut 1 site on every site in private tabs. Reload to see this page without it.");
    expect(trackersNote("news.test")).toBe("From Mini's own list, on news.test or on every site. Files, fonts, video, payments and chat stay.");
  });
});
