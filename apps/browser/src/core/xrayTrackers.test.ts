// X-ray (Labs), cut known trackers in one press: of the other sites a page reached, those Mini's bundled list knows as
// ads, analytics, session recording or marketing, never the page's own company, a site already cut or one let through. Pure.
import { describe, expect, it } from "vitest";
import { xrayOf } from "./xray";
import { trackersButton, trackersDone, trackersLine, trackersOf, trackersTitle } from "./xrayTrackers";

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
});
