import { describe, expect, it, vi } from "vitest";
import { completion, matchScore, suggest } from "./suggest";
import { addressSuggestions } from "./omnibox";
import type { Bookmark, HistoryEntry, SearchEngine, Tab } from "./types";

const NOW = Date.parse("2026-11-07T12:00:00Z");
const day = 86_400_000;
const tab = (id: string, url: string, title: string, extra: Partial<Tab> = {}): Tab => ({ id, url, title, pinned: false, private: false, agent: false, lastActive: NOW, ...extra });
const hist = (url: string, title: string, ago = 0, by: "you" | "agent" = "you"): HistoryEntry => ({ url, title, visitedAt: NOW - ago, by });
const bm = (id: string, url: string, title: string): Bookmark => ({ id, url, title, folder: null, addedAt: NOW });

const base = {
  tabs: [tab("t1", "https://v2.tauri.app/start", "Tauri v2 guides"), tab("t2", "https://electronjs.org/docs/process-model", "Electron process model")],
  history: [
    hist("https://blog.example.dev/tauri-vs-electron", "Tauri vs Electron memory benchmarks", day),
    hist("https://v2.tauri.app/start", "Tauri v2 guides", 3600_000),
    hist("https://github.com/tauri-apps/wry", "Rust WRY release notes", 30 * day),
  ],
  bookmarks: [bm("b1", "https://tauri.app/plugins", "Tauri plugin index")],
  engine: "duckduckgo" as const,
  now: NOW,
};

describe("matchScore", () => {
  it("requires every token", () => {
    expect(matchScore("tauri electron", "Tauri vs Electron", "https://x.dev")).toBeGreaterThan(0);
    expect(matchScore("tauri svelte", "Tauri vs Electron", "https://x.dev")).toBe(-1);
  });
  it("prefers host prefix and title prefix", () => {
    const a = matchScore("tauri", "Tauri guides", "https://tauri.app/x");
    const b = matchScore("tauri", "About the framework tauri", "https://example.com/y");
    expect(a).toBeGreaterThan(b);
  });
});

describe("suggest", () => {
  it("reuses a private tab address only while the same tab and URL are current", () => {
    const item = tab("private", "https://private.example/?q=alpha", "Fixture", { private: true });
    const input = { ...base, tabs: [item], bookmarks: [], history: [] };
    let parses = 0;
    vi.stubGlobal("URL", class extends URL {
      constructor(raw: string) {
        super(raw);
        if (raw.startsWith("https://private.example/")) parses++;
      }
    });
    try {
      suggest("fixture", input);
      suggest("fixture", input);
      expect(parses).toBe(1);
      suggest("fixture", { ...input, tabs: [{ ...item }] });
      expect(parses).toBe(2);
      item.url = "https://private.example/?q=bravo";
      expect(suggest("bravo", input).some(row => row.tabId === item.id)).toBe(true);
      expect(suggest("alpha", input).some(row => row.tabId === item.id)).toBe(false);
      expect(parses).toBe(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns nothing for an empty query", () => expect(suggest("  ", base)).toEqual([]));

  it("ranks an open tab for the same page above its history row and de-duplicates", () => {
    const rows = suggest("tauri v2", base);
    const urls = rows.filter((r) => r.url === "https://v2.tauri.app/start");
    expect(urls).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "tab", top: true, tabId: "t1" });
  });

  it("orders tabs > bookmarks > history for equally good matches", () => {
    const rows = suggest("quarterly report", {
      ...base,
      tabs: [tab("q1", "https://a.example/q", "Quarterly report")],
      bookmarks: [bm("q2", "https://b.example/q", "Quarterly report")],
      history: [hist("https://c.example/q", "Quarterly report", 1000)],
    }).filter((r) => r.kind !== "search");
    expect(rows.map((r) => r.kind)).toEqual(["tab", "bookmark", "history"]);
  });

  it("a host-prefix match can outrank a looser title match", () => {
    const rows = suggest("tauri", base);
    expect(rows[0].url).toBe("https://tauri.app/plugins");
  });

  it("prefers recent and frequent history", () => {
    const history = [
      hist("https://old.example/doc", "Doc notes", 200 * day),
      hist("https://new.example/doc", "Doc notes", 3600_000),
      hist("https://freq.example/doc", "Doc notes", 20 * day), hist("https://freq.example/doc", "Doc notes", 19 * day), hist("https://freq.example/doc", "Doc notes", 18 * day), hist("https://freq.example/doc", "Doc notes", 17 * day),
    ];
    const rows = suggest("doc notes", { ...base, tabs: [], bookmarks: [], history });
    expect(rows[0].url).toBe("https://new.example/doc");
    expect(rows.findIndex((r) => r.url.startsWith("https://freq"))).toBeLessThan(rows.findIndex((r) => r.url.startsWith("https://old")));
  });

  it("always ends with a web search row", () => {
    const rows = suggest("tauri webview memory", base);
    expect(rows[rows.length - 1]).toMatchObject({ kind: "search", label: "Search DuckDuckGo" });
    expect(rows[rows.length - 1].url).toContain("duckduckgo.com/?q=tauri+webview+memory");
  });

  it("labels the web search row with the engine name", () => {
    const rows = suggest("tauri webview memory", base);
    expect(rows[rows.length - 1]).toMatchObject({ kind: "search", label: "Search DuckDuckGo" });
  });

  it("names Google and Bing on the web search row", () => {
    const google = suggest("tauri webview memory", { ...base, engine: "google" });
    expect(google[google.length - 1]).toMatchObject({ kind: "search", label: "Search Google" });
    expect(google.at(-1)?.url.startsWith("https://www.google.com/search?q=")).toBe(true);
    const bing = suggest("tauri webview memory", { ...base, engine: "bing" });
    expect(bing[bing.length - 1]).toMatchObject({ kind: "search", label: "Search Bing" });
  });

  it('says "Search the web" when the saved engine is not one we know', () => {
    const rows = suggest("tauri webview memory", { ...base, engine: "web" as unknown as SearchEngine });
    const last = rows.at(-1);
    expect(last?.kind).toBe("search");
    expect(last?.label).toBe("Search the web");
    expect(last?.label).not.toContain("undefined");
  });

  it("does not read an inherited property as an engine name", () => {
    const rows = suggest("tauri webview memory", { ...base, engine: "constructor" as unknown as SearchEngine });
    expect(rows.at(-1)?.label).toBe("Search the web");
  });

  it("a typed URL still leads with Go and keeps the engine-named search row last", () => {
    const rows = suggest("example.org", { ...base, tabs: [], history: [], bookmarks: [], engine: "google" });
    expect(rows[0]).toMatchObject({ kind: "url", label: "Go" });
    expect(rows[rows.length - 1]).toMatchObject({ kind: "search", label: "Search Google" });
  });

  it("offers Go for a typed URL that is not known, and keeps localhost:3000 as a URL", () => {
    const rows = suggest("localhost:3000", { ...base, tabs: [], history: [], bookmarks: [] });
    expect(rows[0]).toMatchObject({ kind: "url", url: "http://localhost:3000/", top: true });
  });

  it("offers the exact typed address when a path or query differs only by letter case", () => {
    const history = [hist("https://repo.example/readme?ref=patch", "Known path")];
    for (const target of ["https://repo.example/README?ref=patch", "https://repo.example/readme?ref=Patch"]) {
      const rows = suggest(target, { ...base, tabs: [], history, bookmarks: [] });
      expect(rows[0]).toMatchObject({ kind: "url", url: target });
    }
  });

  it("keeps separate tab and visit matches for case-sensitive paths", () => {
    const upper = "https://repo.example/README";
    const lower = "https://repo.example/readme";
    const rows = suggest("readme", {
      ...base, tabs: [tab("open", upper, "Readme open")], history: [hist(lower, "Readme visited")], bookmarks: [],
    });
    expect(rows.filter(r => r.kind !== "search").map(r => r.url)).toEqual([upper, lower]);
  });

  it("does not offer Go for prose", () => {
    expect(suggest("how do tabs sleep", base).some((r) => r.kind === "url")).toBe(false);
  });

  it("limits rows", () => {
    const history = Array.from({ length: 30 }, (_, i) => hist(`https://s${i}.example/page`, `Sample page ${i}`, i * 1000));
    const rows = suggest("sample", { ...base, tabs: [], bookmarks: [], history, limit: 5 });
    expect(rows.filter((r) => r.kind === "history")).toHaveLength(5);
  });
});

describe("completion (⇥)", () => {
  it("completes a prefix of the top hit's address", () => {
    const rows = suggest("v2.tauri", base);
    expect(completion("v2.tauri", rows[0])).toBe("v2.tauri.app/start");
  });
  it("does not complete words or search rows", () => {
    expect(completion("tauri guides", suggest("tauri guides", base)[0])).toBeNull();
    expect(completion("x", { kind: "search", title: "x", url: "u", label: "", score: 0 })).toBeNull();
  });
});

describe("international hosts in rows", () => {
  const idn = "https://xn--bcher-kva.de/a";
  const mixed = "https://xn--pple-43d.com/a";
  const only = { tabs: [] as Tab[], bookmarks: [] as Bookmark[], history: [] as HistoryEntry[], engine: "duckduckgo" as const, now: NOW };

  it("shows the Unicode host under a history, bookmark or tab row and keeps the address", () => {
    const history = suggest("bücher", { ...only, history: [hist(idn, "Books")] }).find((r) => r.kind === "history");
    const bookmark = suggest("bücher", { ...only, bookmarks: [bm("b", idn, "Books")] }).find((r) => r.kind === "bookmark");
    const open = suggest("bücher", { ...only, tabs: [tab("t", idn, "Books")] }).find((r) => r.kind === "tab");
    for (const row of [history, bookmark, open]) expect(row, String(row?.kind)).toMatchObject({ sub: "bücher.de", url: idn });
  });

  it("keeps the xn-- host under a mixed-script row", () => {
    const row = suggest("pple", { ...only, history: [hist(mixed, "Fruit")] }).find((r) => r.kind === "history");
    expect(row).toMatchObject({ sub: "xn--pple-43d.com", url: mixed });
  });

  it("shows the Unicode host in a tab search row", () => {
    const rows = addressSuggestions("@tabs", null, { ...only, tabs: [tab("t9", idn, "Books")] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "tab", tabId: "t9", url: idn, sub: "bücher.de" });
  });

  it("never offers an empty new tab, so typing in one does not list itself", () => {
    const here = tab("t9", "mini://newtab", "");
    const rows = addressSuggestions("a", here, { ...only, tabs: [here, tab("t8", "https://example.com/a", "A page")] });
    expect(rows.some((r) => r.url === "mini://newtab")).toBe(false);
    expect(rows.some((r) => r.tabId === "t8")).toBe(true);
  });

  it("finds and names a page by its letters, as they are typed, not by the xn-- and % text the engine reports", () => {
    const road = "https://xn--bcher-kva.example/stra%C3%9Fe/%E9%81%93";
    const input = { ...only, history: [hist(idn, "Books"), hist(road, "")] };
    expect(suggest("bücher", input).some((r) => r.url === idn)).toBe(true);
    expect(suggest("straße", input)[0]).toMatchObject({ url: road, title: "bücher.example/straße/道" });
    expect(completion("bücher.example/str", suggest("bücher.example/str", input)[0])).toBe("bücher.example/straße/道");
    // An address nobody has been to is named as it was typed.
    expect(suggest("例え.jp/道", { ...only, history: [] })[0]).toMatchObject({ kind: "url", title: "例え.jp/道", url: "https://xn--r8jz45g.jp/%E9%81%93" });
    // A space, a slash or anything unseen in the address stays coded.
    expect(suggest("example.com", { ...only, history: [hist("https://example.com/a%2Fb%E2%80%8Bc%20d", "")] }).map((r) => r.title)).toContain("example.com/a%2Fb%E2%80%8Bc%20d");
  });
});

describe("many pages of one site", () => {
  const many = Array.from({ length: 12 }, (_, i) => tab(`m${i}`, `https://travel.example.com/${i}`, `Soup stop ${i}`));
  it("leaves room for the other sites that match", () => {
    const rows = suggest("soup", { ...base, tabs: many, history: [hist("https://recipes.example.org/lentil", "Lentil soup with lemon", day)], bookmarks: [bm("b9", "https://kitchen.example.net/s", "All my soup")] });
    expect(rows.map((r) => r.sub)).toEqual(["travel.example.com", "travel.example.com", "travel.example.com", "travel.example.com", "kitchen.example.net", "recipes.example.org", undefined]);
    expect(rows[0]).toMatchObject({ top: true, kind: "tab" });
  });
  it("fills the list from one site when nothing else matches", () => {
    expect(suggest("soup", { ...base, tabs: many, history: [], bookmarks: [] }).filter((r) => r.kind === "tab")).toHaveLength(6);
  });
  it("finds the other site among many older visits too", () => {
    const visits = [hist("https://recipes.example.org/lentil", "Lentil soup with lemon", 40 * day), ...Array.from({ length: 40 }, (_, i) => hist(`https://travel.example.com/${i}`, `Soup stop ${i}`, (40 - i) * 60_000))];
    const rows = suggest("soup", { ...base, tabs: [], bookmarks: [], history: visits });
    expect(rows.map((r) => r.title)).toContain("Lentil soup with lemon");
    expect(rows.filter((r) => r.kind === "history")).toHaveLength(6);
  });
});
