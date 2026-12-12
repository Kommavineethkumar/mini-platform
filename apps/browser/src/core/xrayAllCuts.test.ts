// X-ray (Labs, BRW-20): every cut in one place. From any page, what holds on every other page site and the every-site
// cuts this page doesn't list; a private tab also sees what private tabs hold, and marks what was saved from a regular one.
import { describe, expect, it } from "vitest";
import { allCutsCount, allCutsDone, allCutsLead, allCutsOf, otherSiteDetail, uncutAllTitle, type AllCutsInput } from "./xrayAllCuts";

const base: AllCutsInput = { here: "news.test", isPrivate: false, cuts: {}, privateCuts: {}, letThrough: {}, privateLetThrough: {}, paused: [], privatePaused: [], everywhere: [], privateEverywhere: [], shownAbove: [] };

describe("X-ray, cuts on other sites", () => {
  it("lists every other page site's cuts by name, leaving out this page's own, which the cut part shows", () => {
    const a = allCutsOf({ ...base, cuts: { "news.test": ["ads.test"], "zoo.test": ["px.test"], "shop.test": ["ads.test", "px.test"] }, paused: ["zoo.test"] });
    expect(a.sites.map((r) => r.page)).toEqual(["shop.test", "zoo.test"]);
    expect(a.sites[1]).toEqual({ page: "zoo.test", cut: ["px.test"], cutOutside: [], letThrough: [], letThroughOutside: [], paused: true });
    expect(otherSiteDetail(a.sites[0])).toBe("2 sites cut: ads.test and px.test");
    expect(otherSiteDetail(a.sites[1])).toBe("1 site cut: px.test, paused");
    expect(allCutsCount(a)).toBe(2);
  });

  it("lists let-throughs only while their every-site cut holds, and every-site cuts this page doesn't show", () => {
    const a = allCutsOf({ ...base, everywhere: ["doubleclick.net", "news.test", "tracker.test"], letThrough: { "maps.test": ["doubleclick.net", "gone.test"] }, shownAbove: ["tracker.test"] });
    expect(a.sites).toEqual([{ page: "maps.test", cut: [], cutOutside: [], letThrough: ["doubleclick.net"], letThroughOutside: [], paused: false }]);
    expect(otherSiteDetail(a.sites[0])).toBe("let through: doubleclick.net");
    expect(a.everywhere).toEqual([{ site: "doubleclick.net", outside: false }, { site: "news.test", outside: false }]);
    expect(allCutsLead(a, false)).toBe("1 other site has cuts of its own, and 2 sites cut on every site aren't listed above.");
  });

  it("keeps private tabs' cuts out of a regular tab, and in a private tab marks what a regular tab saved", () => {
    const input: AllCutsInput = { ...base, cuts: { "shop.test": ["ads.test"] }, privateCuts: { "shop.test": ["ads.test", "px.test"], "bank.test": ["cdn.test"] }, everywhere: ["doubleclick.net"], privateEverywhere: ["pixel.test"], privatePaused: ["bank.test"] };
    const regular = allCutsOf(input);
    expect(regular.sites.map((r) => r.page)).toEqual(["shop.test"]);
    expect(regular.everywhere.map((e) => e.site)).toEqual(["doubleclick.net"]);
    const priv = allCutsOf({ ...input, isPrivate: true });
    expect(priv.sites).toEqual([
      { page: "bank.test", cut: ["cdn.test"], cutOutside: [], letThrough: [], letThroughOutside: [], paused: true },
      { page: "shop.test", cut: ["px.test"], cutOutside: ["ads.test"], letThrough: [], letThroughOutside: [], paused: false },
    ]);
    expect(priv.everywhere).toEqual([{ site: "doubleclick.net", outside: true }, { site: "pixel.test", outside: false }]);
    expect(allCutsLead(priv, true)).toContain("Cuts made in private tabs last until the Browser closes.");
  });

  it("says plainly what each press does and did", () => {
    expect(uncutAllTitle("shop.test", ["a.test", "b.test", "c.test"])).toBe("Let pages of shop.test load from a.test, b.test and c.test again");
    expect(allCutsDone("uncut", "shop.test", 2)).toBe("Uncut 2 sites on shop.test. Open pages of shop.test show it when they reload.");
    expect(allCutsDone("cutAgain", "maps.test", 1)).toBe("Cut 1 site on maps.test again. Open pages of maps.test show it when they reload.");
    expect(allCutsDone("everywhere", "doubleclick.net", 1)).toBe("Every site can load from doubleclick.net again.");
    expect(allCutsLead({ sites: [], everywhere: [] }, false)).toBe("No cuts on other sites.");
  });
});
