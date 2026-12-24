import { describe, expect, it } from "vitest";
import { NO_START_SITES, START_KEPT_MAX, keepSite, putSiteBack, readStartSites, startTiles, takeSiteOff } from "./startSites";

const site = (n: string) => ({ url: `https://${n}.test/`, title: n });
const history = ["f", "e", "d", "c", "b", "a"].map((n, i) => ({ ...site(n), visitedAt: i, by: "you" as const }));
const names = (list: { title: string }[]) => list.map((x) => x.title).join("");

describe("startTiles", () => {
  it("keeps one row, and adds a second once kept sites fill the first", () => {
    expect(names(startTiles(history, NO_START_SITES))).toBe("abcd");
    const four = ["w", "x", "y", "z"].reduce((s, n) => keepSite(s, site(n)), NO_START_SITES);
    expect(names(startTiles(history, four))).toBe("wxyzabcd");
  });

  it("treats www. as the same site", () => {
    const s = takeSiteOff(NO_START_SITES, "https://www.a.test/page");
    expect(names(startTiles(history, s))).toBe("bcde");
  });
});

describe("start sites", () => {
  it("holds a limited number, each site once", () => {
    const full = Array.from({ length: START_KEPT_MAX }, (_, i) => site(`s${i}`)).reduce(keepSite, NO_START_SITES);
    expect(keepSite(full, site("more"))).toBe(full);
    expect(keepSite(full, { url: "https://www.s1.test/other", title: "" })).toBe(full);
  });

  it("puts a kept site back in its place, beside what was chosen since", () => {
    const was = ["a", "b", "c"].reduce((s, n) => keepSite(s, site(n)), NO_START_SITES);
    const since = keepSite(takeSiteOff(was, site("b").url), site("d"));
    expect(names(putSiteBack(since, site("b").url, was).kept)).toBe("abcd");
    expect(putSiteBack(since, site("b").url, was).off).toEqual([]);
  });

  it("reads whatever storage holds without trusting it", () => {
    expect(readStartSites(undefined)).toEqual(NO_START_SITES);
    expect(readStartSites({ kept: [site("a"), site("a"), { url: "javascript:1" }, null, "x"], off: ["b.test", 3, "", "b.test"] })).toEqual({ kept: [site("a")], off: ["b.test"] });
  });
});
