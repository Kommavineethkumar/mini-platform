// X-ray cuts (Labs, BRW-20): per page site, the other sites its pages load nothing from. Pure.
import { describe, expect, it } from "vitest";
import { cutsFor, MAX_CUTS, MAX_PAUSED, pageSiteOf, readCuts, readPaused, withCut, withPaused } from "./cuts";

describe("X-ray cuts", () => {
  it("keeps only well-formed sites when reading the saved map, never a page's own site", () => {
    expect(readCuts(null)).toEqual({});
    expect(readCuts([["a"]])).toEqual({});
    expect(readCuts({ "news.test": ["ads.test", "ads.test", "news.test", "Bad Site", 3, "px.tracker.test"], "x y": ["ads.test"], "empty.test": [] })).toEqual({ "news.test": ["ads.test", "px.tracker.test"] });
  });

  it("names a page's site from its address, and nothing for pages that are not on the web", () => {
    expect(pageSiteOf("https://www.news.test/a?b")).toBe("news.test");
    expect(pageSiteOf("http://Shop.Example.co.uk/")).toBe("example.co.uk");
    expect(pageSiteOf("about:blank")).toBe("");
    expect(pageSiteOf("mini://browser")).toBe("");
    expect(pageSiteOf(undefined)).toBe("");
  });

  it("cuts a site once per page site, lifts it, and forgets a page site with nothing cut", () => {
    let m = withCut({}, "news.test", "ads.test", true);
    m = withCut(m, "news.test", "ads.test", true);
    m = withCut(m, "news.test", "px.test", true);
    expect(cutsFor(m, "news.test")).toEqual(["ads.test", "px.test"]);
    expect(cutsFor(m, "other.test")).toEqual([]);
    expect(withCut(m, "news.test", "news.test", true), "a page is never cut off from itself").toBe(m);
    m = withCut(m, "news.test", "ads.test", false);
    m = withCut(m, "news.test", "px.test", false);
    expect(m).toEqual({});
    let many = {};
    for (let i = 0; i < MAX_CUTS + 2; i++) many = withCut(many, "news.test", `s${i}.test`, true);
    expect(cutsFor(many, "news.test")).toHaveLength(MAX_CUTS);
    expect(cutsFor(many, "news.test")[0], "the oldest go first").toBe("s2.test");
  });

  it("reads and changes the list of page sites whose cuts are paused", () => {
    expect(readPaused(null)).toEqual([]);
    expect(readPaused({ "news.test": true })).toEqual([]);
    expect(readPaused(["news.test", "news.test", "Bad Site", 3, "shop.test"])).toEqual(["news.test", "shop.test"]);
    expect(withPaused(["shop.test"], "news.test", true)).toEqual(["shop.test", "news.test"]);
    expect(withPaused(["shop.test", "news.test"], "news.test", true), "once").toEqual(["shop.test", "news.test"]);
    expect(withPaused(["shop.test", "news.test"], "shop.test", false)).toEqual(["news.test"]);
    expect(withPaused(["shop.test"], "not a site", true)).toEqual(["shop.test"]);
    let many: string[] = [];
    for (let i = 0; i < MAX_PAUSED + 1; i++) many = withPaused(many, `s${i}.test`, true);
    expect(many).toHaveLength(MAX_PAUSED);
    expect(many[0], "the oldest go first").toBe("s1.test");
  });
});
