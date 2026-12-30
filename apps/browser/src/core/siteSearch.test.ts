import { describe, expect, it, vi } from "vitest";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import { BUILT_IN_SITES, LEARN_AFTER, SITE_LIMITS, dropSite, freeWord, learnSites, putSite, readSiteSearches, restoreSite, siteForTab, siteHome, siteProblems, siteRows, siteSearchUrl, siteSuggestions, siteTarget, siteTemplate, startingList, templateFromResults, templateFromTyped, withLearned, wordsOfVisit, type SiteSearch } from "./siteSearch";
import type { HistoryEntry } from "./types";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const visit = (url: string, over: Partial<HistoryEntry> = {}): HistoryEntry => ({ url, title: "", visitedAt: NOW, by: "you", ...over });
const shop: SiteSearch = { id: "shop", name: "Paper shop", word: "paper", template: "https://shop.example/search?cat=all&q=%s" };
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const wiki = need(BUILT_IN_SITES[2]);

describe("the search address", () => {
  it.each([
    ["https://shop.example/search?q=%s", "https://shop.example/search?q=%s"],
    ["http://help.internal/find/%s", "http://help.internal/find/%s"],
    ["HTTPS://Shop.Example/s?q=%s", "https://shop.example/s?q=%s"],
    ["http://127.0.0.1:8080/?s=%s", "http://127.0.0.1:8080/?s=%s"],
    ["https://wiki/?q=%s", "https://wiki/?q=%s"],
  ])("keeps %s", (given, kept) => { expect(siteTemplate(given)).toBe(kept); });

  it.each([
    "https://shop.example/search?q=", "https://shop.example/%s?q=%s", "https://%s.example/", "https://a%s@shop.example/", "https://me:pw@shop.example/?q=%s",
    "javascript:alert(%s)", "data:text/html,%s", "ftp://shop.example/%s", "file:///%s", "https://shop.example/#q=%s", "https://shop.example/a b?q=%s", "https://no..host/?q=%s",
    "%s", "", null, 7, `https://shop.example/${"a".repeat(600)}?q=%s`,
  ])("refuses %s", (given) => { expect(siteTemplate(given)).toBeNull(); });

  it("encodes the words, so they can add nothing to the address", () => {
    expect(siteSearchUrl(shop, " a&b=c#d/../é$& ")).toBe("https://shop.example/search?cat=all&q=a%26b%3Dc%23d%2F..%2F%C3%A9%24%26");
    expect(siteHome(shop)).toBe("https://shop.example/");
    expect(siteTarget("  ", shop)).toBe("https://shop.example/");
    expect(siteTarget("ink", shop)).toBe("https://shop.example/search?cat=all&q=ink");
  });

  it("finds the words in a results page and leaves out what belonged to that visit", () => {
    expect(templateFromResults("https://shop.example/search?q=red+shoes&cat=all&page=2&utm_source=mail&sessionid=9&sort=")).toBe("https://shop.example/search?q=%s&cat=all&sort=");
    expect(templateFromResults("https://blog.example/?s=tea")).toBe("https://blog.example/?s=%s");
    expect(templateFromResults("https://big.example/s?k=lamp")).toBe("https://big.example/s?k=%s");
    // A short name on a page that is not a results page could be anything.
    expect(templateFromResults("https://video.example/watch?s=tea")).toBeNull();
    expect(templateFromResults("https://shop.example/item?id=9")).toBeNull();
    expect(templateFromResults("https://shop.example/search?q=")).toBeNull();
    expect(templateFromTyped("https://shop.example/find/%s")).toBe("https://shop.example/find/%s");
    expect(templateFromTyped("shop.example")).toBeNull();
  });
});

describe("learned from visits", () => {
  const searches = (host: string, words: string[], extra = "") => words.map((w) => visit(`https://${host}/search?q=${encodeURIComponent(w)}${extra}`));
  const none = new Set<string>();

  it("offers a site after a few different searches, with the parts they shared", () => {
    const two = searches("shop.example", ["ink", "pens"], "&cat=all");
    expect(learnSites(two, none)).toEqual([]);
    // The same search again, or a second page of it, is not another search.
    expect(learnSites([...two, ...two, visit("https://shop.example/search?q=ink&cat=all&page=2")], none)).toEqual([]);
    const three = [...two, visit("https://shop.example/search?q=paper%20clips&cat=all&page=3")];
    expect(three).toHaveLength(LEARN_AFTER);
    expect(learnSites(three, none)).toEqual([{ id: "h:shop.example", name: "shop.example", template: "https://shop.example/search?q=%s&cat=all", learned: true }]);
  });

  it("learns nothing from an agent's visits, numbers, the person's own search engine or addresses with sign-in data", () => {
    expect(learnSites(searches("shop.example", ["ink", "pens", "clips"]).map((h) => ({ ...h, by: "agent" as const })), none)).toEqual([]);
    expect(learnSites(searches("shop.example", ["1", "22", "333"]), none)).toEqual([]);
    expect(learnSites(searches("duckduckgo.com", ["ink", "pens", "clips"]), new Set(["duckduckgo.com"]))).toEqual([]);
    const [one] = learnSites(searches("shop.example", ["ink", "pens", "clips"], "&auth_token=abc"), none);
    expect(one?.template).toBe("https://shop.example/search?q=%s");
  });

  it("keeps one address per site and a bounded number of sites", () => {
    const many = Array.from({ length: 30 }, (_, i) => searches(`shop${i}.example`, ["a", "b", "c"])).flat();
    expect(learnSites(many, none)).toHaveLength(SITE_LIMITS.learned);
    const mixed = [...searches("shop.example", ["a", "b", "c", "d"]), ...["x", "y", "z"].map((w) => visit(`https://shop.example/find?query=${w}`))];
    expect(learnSites(mixed, none).map((s) => s.template)).toEqual(["https://shop.example/search?q=%s"]);
  });

  it("joins the list behind the person's own, with a word nobody else has, and never for a site already there or taken off", () => {
    const learned = learnSites([...searches("en.wikipedia.org", ["a", "b", "c"]), ...searches("paper.example", ["a", "b", "c"]), ...searches("gone.example", ["a", "b", "c"])], none);
    const list = { ...startingList(), items: [...startingList().items, shop], gone: ["gone.example"] };
    const all = withLearned(list, learned);
    expect(all.map((s) => [s.word, !!s.learned])).toEqual([["gh", false], ["mdn", false], ["wiki", false], ["paper", false], ["paper2", true]]);
  });

  it("gives a site a plain word", () => {
    expect(freeWord("www.shop.co.uk", new Set())).toBe("shop");
    expect(freeWord("docs.shop.example", new Set(["shop"]))).toBe("docs");
    expect(freeWord("127.0.0.1:9000", new Set())).toBe("site");
    expect(freeWord("127.0.0.1:9000", new Set(["site"]))).toBe("site2");
    expect(freeWord("127.0.0.1:9000", new Set(), "Paper shop")).toBe("paper");
  });
});

it("looks through a full history quickly, and reads only the sites it shows on a key press", () => {
  const visits = Array.from({ length: 5000 }, (_, i) => visit(i % 3 ? `https://site${i % 400}.example/p/${i}` : `https://shop${i % 60}.example/search?q=word${i}`));
  const t = performance.now();
  const learned = learnSites(visits, new Set());
  console.log(`[measure] sites learned from 5000 visits in ${(performance.now() - t).toFixed(1)} ms`);
  const sites = withLearned(startingList(), learned), Real = globalThis.URL;
  siteRows("shop", sites, false);
  let parses = 0;
  globalThis.URL = class extends Real { constructor(u: string | URL, b?: string | URL) { super(u, b); parses++; } } as typeof URL;
  try { for (const q of ["zebra", "x", "github.com/a", "sh"]) siteRows(q, sites, false); } finally { globalThis.URL = Real; }
  expect(learned).toHaveLength(SITE_LIMITS.learned);
  // Only for the two rows shown, however many sites there are.
  expect(parses).toBeLessThanOrEqual(6);
});

describe("the stored list", () => {
  it("starts with the built-in sites and reads back only what is sound", () => {
    expect(readSiteSearches(undefined)).toEqual(startingList());
    expect(readSiteSearches("nonsense")).toBeNull();
    expect(readSiteSearches({ items: "x" })).toBeNull();
    const read = readSiteSearches({ items: [
      shop, { ...shop, id: "same word" }, { ...shop, id: "b", word: "b", template: "javascript:%s" }, { ...shop, id: "c", word: "two words" }, { ...shop, id: "d", word: "PAPER" },
      { ...shop, id: "e", word: "Ink", name: "  In\u202ek\n shop ", off: true, learned: true, extra: 1 }, null, 4,
    ], gone: ["shop.example", 3, "no spaces"] });
    expect(read).toEqual({ v: 1, items: [shop, { ...shop, id: "e", word: "ink", name: "Ink shop", off: true }], gone: ["shop.example"] });
    expect(readSiteSearches({ items: Array.from({ length: 80 }, (_, i) => ({ ...shop, id: `s${i}`, word: `w${i}` })) })?.items).toHaveLength(SITE_LIMITS.items);
  });

  it("adds, changes, takes off and brings back", () => {
    const added = need(putSite(startingList(), { ...shop, learned: true }));
    expect(added.items.at(-1)).toEqual(shop);
    expect(need(putSite(added, { ...shop, name: "Shop" })).items.map((s) => s.name)).toEqual(["GitHub", "MDN", "Wikipedia", "Shop"]);
    const off = dropSite(added, wiki);
    expect(off.items.map((s) => s.id)).toEqual(["github", "mdn", "shop"]);
    expect(off.gone).toEqual(["en.wikipedia.org"]);
    expect(restoreSite(off, wiki, 2)).toEqual(added);
    const full = { ...startingList(), items: Array.from({ length: SITE_LIMITS.items }, (_, i) => ({ ...shop, id: `s${i}`, word: `w${i}` })) };
    expect(putSite(full, shop)).toBeNull();
  });

  it("says what is wrong with a site in plain words", () => {
    expect(siteProblems({ name: "", word: "two words", template: null }, [])).toEqual({ name: expect.any(String), word: expect.stringContaining("one word"), template: expect.stringContaining("%s") });
    expect(siteProblems({ name: "Shop", word: "WIKI", template: shop.template }, BUILT_IN_SITES)).toEqual({ word: "Wikipedia already uses that word." });
    expect(siteProblems({ name: "Shop", word: "shop", template: shop.template }, BUILT_IN_SITES)).toEqual({});
  });
});

describe("the address field", () => {
  const sites = [...BUILT_IN_SITES, shop];
  const source = { tabs: [], bookmarks: [], history: [visit("https://wiki.example/start", { title: "Wiki start" }), visit("https://github.com/mini", { title: "Mini" })], engine: "duckduckgo" as const };
  const rows = (text: string) => addressSuggestions(text, null, { ...source, sites });
  const offered = (text: string) => rows(text).filter((r) => r.kind === "site").map((r) => [r.title, r.label, r.site?.text]);

  it("offers a site by its word, its name and what begins them, and only the exact word or name takes Tab", () => {
    expect(offered("wiki")).toEqual([["Search Wikipedia", "Press Tab", undefined]]);
    expect(offered(" WIKIPEDIA ")).toEqual([["Search Wikipedia", "Press Tab", undefined]]);
    expect(offered("paper sh")).toEqual([["Search Paper shop", "Search this site", undefined]]);
    expect(offered("wikip")).toEqual([["Search Wikipedia", "Search this site", undefined]]);
    expect(offered("wiki Red pandas")).toEqual([["Search Wikipedia", "Search this site", "Red pandas"]]);
    for (const text of ["w", "", "zebra", "@tabs wiki", "my wiki", "?"]) expect(offered(text), text).toEqual([]);
    expect(addressSuggestions("wiki", null, { ...source, sites: [{ ...wiki, off: true }] }).some((r) => r.kind === "site")).toBe(false);
  });

  it("never changes the rows above it, or what Enter does with a word, a word and a space, or an address", () => {
    // A visit counts for less as it ages, so two lists made a moment apart differ in the last digits of a score.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    for (const text of ["wiki", "wiki ", "wiki red pandas", "github", "github.com", "gh", "en.wikipedia.org"]) {
      const plain = addressSuggestions(text, null, source), now = rows(text);
      expect(now.slice(0, plain.length), text).toEqual(plain);
      const go = (list: typeof now) => resolveCommit(text, enterPick(text, list, 0, false, "duckduckgo"), {}, "duckduckgo");
      expect(go(now), text).toEqual(go(plain));
    }
    clock.mockRestore();
    expect(resolveCommit("wiki red", enterPick("wiki red", rows("wiki red"), 0, false, "duckduckgo"), {}, "duckduckgo")).toEqual({ kind: "open", url: "https://duckduckgo.com/?q=wiki+red", beside: false });
  });

  it("leaves Tab to finish an address when there is one to finish", () => {
    // "github.com" can become "github.com/mini", as before; an address with nothing to finish starts the site's search.
    expect(siteForTab(rows("github.com"), 0, false)).toBeUndefined();
    expect(siteForTab(rows("en.wikipedia.org"), 0, false)).toMatchObject({ id: "wikipedia" });
    const list = rows("wikip"), at = list.findIndex((r) => r.kind === "site");
    expect(siteForTab(list, at, false)).toBeUndefined();
    expect(siteForTab(list, at, true)).toMatchObject({ id: "wikipedia" });
  });

  it("lists the words, then what was searched there before, newest first and once each", () => {
    const visits = [
      visit("https://shop.example/search?cat=all&q=blue+ink"), visit("https://shop.example/search?q=Blue%20ink&cat=old"), visit("https://shop.example/search?cat=all&q=green%20ink&page=2"),
      visit("https://shop.example/search?cat=all&q=agent+ink", { by: "agent" }), visit("https://shop.example/item?q=not+a+search"), visit("https://other.example/search?q=ink"), visit("https://shop.example/search?cat=all&q=%E0%A4%A"),
    ];
    expect(siteSuggestions("", shop, visits).map((r) => r.title)).toEqual(["green ink", "Blue ink"]);
    const typed = siteSuggestions("green", shop, visits);
    expect(typed.map((r) => [r.kind, r.title, r.url])).toEqual([
      ["search", "green", "https://shop.example/search?cat=all&q=green"], ["history", "green ink", "https://shop.example/search?cat=all&q=green%20ink"],
    ]);
    expect(siteSuggestions("zzz", shop, []).map((r) => r.label)).toEqual(["Search Paper shop"]);
    expect(wordsOfVisit("https://help.example/find/red%20shoes?x=1", "https://help.example/find/%s")).toBe("red shoes");
  });
});
