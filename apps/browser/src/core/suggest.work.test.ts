// Work per keystroke in the address bar and per history push: URL parses counted with a counting `URL`.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeHistory } from "./hostHistory";
import { addressSuggestions, enterPick, resolveCommit } from "./omnibox";
import { suggest } from "./suggest";
import type { HistoryEntry } from "./types";

const NOW = Date.parse("2026-11-07T12:00:00Z");
const RealURL = globalThis.URL;
let parses = 0;
beforeEach(() => {
  parses = 0;
  globalThis.URL = class extends RealURL { constructor(u: string | URL, b?: string | URL) { super(u, b); parses++; } } as typeof URL;
});
afterEach(() => { globalThis.URL = RealURL; });

const hosts = ["github.com", "docs.rs", "news.ycombinator.com", "www.example.com", "developer.mozilla.org", "tauri.app"];
/** `n` visits over `pages` distinct pages, oldest first. */
function history(n: number, pages = 1500): HistoryEntry[] {
  return Array.from({ length: n }, (_, i) => {
    const p = (i * 7919) % pages;
    return { url: `https://${hosts[p % hosts.length]}/p/${p}?q=${p % 11}`, title: `Page ${p} about ${p % 3 ? "rust" : "git"} things`, visitedAt: NOW - (n - i) * 60_000, by: i % 5 ? "you" : "agent" };
  });
}
const input = (h: HistoryEntry[]) => ({ tabs: [], bookmarks: [], history: h, engine: "duckduckgo" as const, now: NOW });

describe("address bar work", () => {
  it("ranks an exact title above newer partial URL matches outside the first eight tabs", () => {
    const tabs = Array.from({ length: 5000 }, (_, i) => ({
      id: String(i), title: `Fixture ${i}`, url: `https://host1.example/${i}`, lastActive: NOW + i, private: false, pinned: false, agent: false,
    }));
    const source = { ...input([]), tabs };
    const rows = addressSuggestions("@tabs Fixture 1", null, source);
    expect(rows).toHaveLength(8);
    expect(rows[0]?.tabId).toBe("1");
    expect(parses).toBeLessThanOrEqual(8);
    expect(addressSuggestions("@tabs", null, source)[0]?.tabId).toBe("4999");
  });

  it("searches open tabs by title and URL within the current profile, retaining duplicate pages", () => {
    const current = { id: "here", url: "https://docs.example/", title: "Design", pinned: false, private: false, agent: false, lastActive: NOW };
    const tabs = [current, { ...current, id: "old", lastActive: NOW - 1 }, { ...current, id: "new" },
      { ...current, id: "hidden", private: true }, { ...current, id: "project", profile: "other" },
      { ...current, id: "agent", agent: true }, { ...current, id: "later", snoozedUntil: NOW + 1000 }, { ...current, id: "peek", peek: true as const }];
    const source = { ...input(history(5000)), tabs };
    const query = "@TABS docs des";
    const rows = addressSuggestions(query, current, source);
    expect(rows.map(r => r.tabId)).toEqual(["new", "old"]);
    expect(enterPick(query, rows, 1, false, source.engine)).toBe(rows[0]);
    expect(enterPick(query, rows, 1, true, source.engine)).toBe(rows[1]);
    expect(resolveCommit(query, rows[0], {}, source.engine)).toEqual({ kind: "switch", tabId: "new" });
    expect(addressSuggestions("@tabs missing", current, source)).toEqual([]);
    expect(resolveCommit("@tabs missing", undefined, { meta: true }, source.engine)).toBeNull();
    expect(parses).toBeLessThanOrEqual(4);
    expect(addressSuggestions("@tabspace", current, source).some(r => r.kind === "search")).toBe(true);
  });

  it.each(["renewals", "quarterly budget", "expense-sheet"] as const)(
    "finds and displays the exact custom-labeled tab in @tabs using %s", term => {
      const plain = { id: "here", url: "https://home.example/", title: "Home", pinned: false, private: false, agent: false, lastActive: NOW };
      const named = { ...plain, id: "named", url: "https://docs.example/expense-sheet", title: "Quarterly budget", name: "Renewals" };
      const source = { ...input([]), tabs: [plain, named] };
      const query = `@tabs ${term}`;
      const rows = addressSuggestions(query, plain, source);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ tabId: "named", title: "Renewals", url: named.url });
      expect(resolveCommit(query, rows[0], {}, source.engine, plain.id)).toEqual({ kind: "switch", tabId: "named" });
      expect(addressSuggestions("renewals", plain, source).some(row => row.kind === "tab")).toBe(false);
    },
  );

  it("finds the tabs of a group by the group's name, and says which group a tab is in", () => {
    const here = { id: "here", url: "https://home.example/", title: "Home", group: null, pinned: false, private: false, agent: false, lastActive: NOW };
    const tabs = [here, { ...here, id: "bed", url: "https://beds.example/", title: "Hotel Mira", group: "g", lastActive: NOW - 2 }, { ...here, id: "train", url: "https://rail.example/", title: "Timetable", group: "g", lastActive: NOW - 1 },
      { ...here, id: "post", url: "https://blog.example/", title: "A trip to Lisbon", lastActive: NOW - 9 }, { ...here, id: "bare", url: "https://bare.example/", title: "Bare", group: "nameless" }];
    const source = { ...input([]), tabs, groups: [{ id: "g", name: " Trip ", color: "#3b82f6", collapsed: false }, { id: "nameless", name: "", color: "#3b82f6", collapsed: false }] };
    // A page that says the word itself comes first, then the group's tabs, the last used first.
    expect(addressSuggestions("@tabs trip", here, source).map(r => [r.tabId, r.sub])).toEqual([["post", "blog.example"], ["train", "Trip · rail.example"], ["bed", "Trip · beds.example"]]);
    expect(addressSuggestions("@tabs trip hotel", here, source).map(r => r.tabId)).toEqual(["bed"]);
    expect(addressSuggestions("@tabs bare", here, source)[0]?.sub).toBe("bare.example");
  });

  it("keeps case-sensitive paths and queries visible when focusing an existing page", () => {
    const current = { id: "here", url: "https://docs.example/Plan?id=A", title: "Plan", pinned: false, private: false, agent: false, lastActive: NOW };
    const visits = ["plan?id=A", "Plan?id=a", "Plan?id=A#summary"].map(path => ({
      url: `https://docs.example/${path}`, title: "Plan", by: "you" as const, visitedAt: NOW,
    }));
    const rows = addressSuggestions("", current, input(visits));
    expect(rows.map(row => row.url)).toEqual(["https://docs.example/Plan?id=a", "https://docs.example/plan?id=A"]);
    expect(rows.map(row => row.sub)).toEqual(["docs.example/Plan?id=a", "docs.example/plan?id=A"]);
    const fallback = addressSuggestions("", current, input(visits.map(v => ({ ...v, title: "docs.example" }))));
    expect(fallback.map(row => row.title)).toEqual(rows.map(row => row.sub));
    expect(fallback.every(row => !row.sub)).toBe(true);
  });

  it("skips repeat URLs on focus while still finding the older distinct page", () => {
    const h = history(5000).map((entry, i) => ({ ...entry, by: "you" as const, url: i ? "https://repeat.example/" : "https://older.example/" }));
    const rows = addressSuggestions("", null, input(h));
    expect(rows.map(r => r.url)).toEqual(["https://repeat.example/", "https://older.example/"]);
    expect(parses).toBeLessThanOrEqual(6);
  });

  it("does not format thousands of lower-ranked fallback titles on each keystroke", () => {
    const h = history(5000).map((entry, i) => ({ ...entry, title: "", url: `https://alpha.example/${i}` }));
    suggest("a", input(h));
    parses = 0;
    const rows = suggest("alpha", input(h));
    expect(rows.filter(r => r.kind === "history").map(r => r.url)).toEqual(h.slice(-6).reverse().map(e => e.url));
    expect(parses).toBeLessThanOrEqual(16);
  });

  it("remembers exact URLs outside the visible rows and preserves stable ties", () => {
    const h = history(50).map((entry, i) => ({ ...entry, title: "Match", url: `https://alpha.example/${i || ""}`, visitedAt: i ? NOW : NOW - 86400000 }));
    const rows = suggest("alpha.example", input(h));
    expect(rows.some(r => r.kind === "url")).toBe(false);
    expect(rows.filter(r => r.kind === "history").map(r => r.url)).toEqual(h.slice(-6).reverse().map(e => e.url));
  });

  it("parses each history page once across keystrokes, not on every key", () => {
    const h = history(5000);
    const per: number[] = [];
    let out = "";
    for (const q of ["g", "gi", "git", "gith", "githu", "github"]) {
      parses = 0;
      out += `${JSON.stringify(suggest(q, input(h))).length},`;
      per.push(parses);
    }
    console.log(`[measure] URL parses per keystroke over 5000 visits: ${per.join(", ")} (rows ${out})`);
    // Two parses (urlKey, hostOf) per distinct page on the first key; none after.
    expect(per[0]).toBeLessThanOrEqual(2 * 1500 + 10);
    for (const n of per.slice(1)) expect(n).toBeLessThanOrEqual(10);
  });

  it("ranks exactly as before the parse cache (fingerprint of many queries)", async () => {
    const h = history(3000, 900).map((e, i) => (i % 97 ? e : { ...e, url: `https://www.github.com/tauri-apps/p${i}/`, title: "" }));
    const tabs = [{ id: "t1", url: "https://github.com/tauri-apps/wry", title: "WRY", pinned: false, private: false, agent: false, lastActive: NOW }];
    const bookmarks = [{ id: "b1", url: "https://docs.rs/p/3?q=3", title: "Docs three", folder: null, addedAt: NOW }];
    let all = "";
    for (const q of ["g", "git", "github.com/tauri", "rust things", "docs.rs/p/3", "page 12", "news", "www.example.com/p/", "zzz", "tauri p1"]) {
      const rows = suggest(q, { tabs, bookmarks, history: h, engine: "duckduckgo", now: NOW, currentTab: "t1" });
      // The search row now names its engine. The fingerprint is about order and scores, so it reads the
      // row with the words it had when the fingerprint was recorded; suggest.test.ts checks the new words.
      all += JSON.stringify(rows.map((r) => (r.kind === "search" && r.label === "Search DuckDuckGo" ? { ...r, label: "Search the web" } : r)));
    }
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(all))).toString("hex").slice(0, 16);
    console.log(`[measure] ranking fingerprint ${digest} (${all.length} chars)`);
    // Recorded with at most half of the rows from one site (mixSites); change it only with a deliberate ranking change.
    expect(digest).toBe("81ec23d1bb05be76");
  });

  it("scans at most the newest 5000 entries", () => {
    const h = history(8000);
    const old = { url: "https://only-old.example/x", title: "zzqx", visitedAt: NOW - 9e9, by: "you" as const };
    expect(suggest("zzqx", input([old, ...h])).some((r) => r.url === old.url)).toBe(false);
    expect(suggest("zzqx", input([...h, { ...old, visitedAt: NOW }])).some((r) => r.url === old.url)).toBe(true);
  });

  it("re-merges host history after a push without re-parsing every entry", () => {
    const local = history(5000);
    const remote = history(400, 300).map((e, i) => ({ ...e, id: `h${i}`, visitedAt: e.visitedAt + 1 }));
    parses = 0;
    const first = mergeHistory(local, remote);
    const firstParses = parses;
    parses = 0;
    const pushed = [...local.slice(1), { url: "https://new.example/a", title: "New", visitedAt: NOW, by: "you" as const }];
    const second = mergeHistory(pushed, remote);
    console.log(`[measure] mergeHistory parses: first=${firstParses} after one push=${parses}`);
    expect(first.length).toBeGreaterThan(400);
    expect(second.at(-1)?.url).toBe("https://new.example/a");
    expect(parses).toBeLessThanOrEqual(2);
  });
});

it("Return opens a page typed or completed without its www. at the address it was visited at", () => {
  const visits: HistoryEntry[] = [
    { url: "https://www.uni.example/courses/", title: "Courses", visitedAt: NOW - 3, by: "you" },
    { url: "https://www.uni.example/other#part", title: "Other", visitedAt: NOW - 2, by: "you" },
    { url: "http://www.old.example/", title: "Old", visitedAt: NOW - 1, by: "you" },
  ];
  const opens = (text: string) => {
    const c = resolveCommit(text, enterPick(text, addressSuggestions(text, null, input(visits)), 0, false, "duckduckgo"), {}, "duckduckgo");
    return c?.kind === "open" ? c.url : c?.kind;
  };
  expect(opens("uni.example/courses")).toBe("https://www.uni.example/courses/");
  // Said in full, or not that very page, or only seen without a secure connection: the address as typed.
  expect(opens("https://uni.example/courses")).toBe("https://uni.example/courses");
  expect(opens("uni.example")).toBe("https://uni.example/");
  expect(opens("uni.example/other")).toBe("https://uni.example/other");
  expect(opens("old.example")).toBe("https://old.example/");
});
