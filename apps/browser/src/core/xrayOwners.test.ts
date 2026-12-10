// X-ray (Labs), grouped by company: other sites folded under the company Mini's own list says runs them, with what each
// is for; sites it doesn't know stand alone; the page's own company goes last. Pure.
import { describe, expect, it } from "vitest";
import { xrayOf } from "./xray";
import { ownerDetail, ownerNote, ownerOf, ownersLine, ownersOf } from "./xrayOwners";

const o = (origin: string, count: number, failed = 0) => ({ origin, count, failed, kinds: ["script"] });
const x = (top: string, ...origins: ReturnType<typeof o>[]) => xrayOf({ top, other: 0, since: 1, complete: true, origins });

describe("X-ray owners", () => {
  it("knows a few well-known sites and nothing else", () => {
    expect(ownerOf("doubleclick.net")).toEqual({ company: "Google", purpose: "ads" });
    expect(ownerOf("Google-Analytics.com")).toEqual({ company: "Google", purpose: "analytics" });
    expect(ownerOf("ads.test")).toBeNull();
    expect(ownerNote("hotjar.com")).toBe("Hotjar, session recording");
    expect(ownerNote("ads.test")).toBe("");
  });

  it("folds a company's sites into one row with what they are for, and keeps unknown sites alone", () => {
    const rows = ownersOf(x("https://news.test",
      o("https://stats.g.doubleclick.net", 4), o("https://www.google-analytics.com", 3, 1), o("https://www.googletagmanager.com", 1),
      o("https://px.ads.test", 6), o("https://connect.facebook.net", 2)), "news.test");
    expect(rows.map((r) => [r.name, r.known, r.count, r.sites.map((s) => s.site)])).toEqual([
      ["Google", true, 8, ["doubleclick.net", "google-analytics.com", "googletagmanager.com"]],
      ["ads.test", false, 6, ["ads.test"]],
      ["Meta", true, 2, ["facebook.net"]],
    ]);
    expect(ownerDetail(rows[0])).toBe("ads, analytics and more, 3 sites, 1 failed");
    expect(ownerDetail(rows[2])).toBe("ads");
    expect(ownersLine(rows)).toBe("From 2 companies Mini knows, and 1 other site.");
  });

  it("puts the page's own company last and marks it, since cutting it may break the page", () => {
    const rows = ownersOf(x("https://www.youtube.com", o("https://i.ytimg.com", 40), o("https://www.gstatic.com", 5), o("https://ads.test", 1)), "youtube.com");
    expect(rows.map((r) => [r.name, r.sameOwner])).toEqual([["ads.test", false], ["Google", true]]);
    expect(ownerDetail(rows[1])).toBe("video and files and code, 2 sites");
  });

  it("says nothing extra when no site is one Mini knows", () => {
    const rows = ownersOf(x("https://news.test", o("https://a.test", 1), o("https://b.test", 2)), "news.test");
    expect(rows.map((r) => r.name)).toEqual(["b.test", "a.test"]);
    expect(ownersLine(rows)).toBe("");
    expect(ownersLine(ownersOf(x("https://news.test", o("https://hotjar.com", 1)), "news.test"))).toBe("From 1 company Mini knows.");
  });
});
