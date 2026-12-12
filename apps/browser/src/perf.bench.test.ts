import { describe, expect, it } from "vitest";
import { findBookmark } from "./core/bookmarks";
import { buildEntries, diffEntries, type EntryEnv, type SentEntries } from "./core/sidebar";
import { historyPages, suggest } from "./core/suggest";
import type { BookmarksState, HistoryEntry, Tab, TabsState } from "./core/types";

function makeTabs(n: number): TabsState {
  const tabs: Tab[] = [];
  const groups = Array.from({ length: 10 }, (_, i) => ({ id: `g_${i}`, name: `Group ${i}`, color: "#3b82f6", collapsed: false }));
  const now = 1_700_000_000_000;
  for (let i = 0; i < n; i++) {
    tabs.push({
      id: `t_${i}`,
      url: `https://site${i % 50}.example.com/docs/section-${i % 10}/page-${i}?q=test`,
      title: `Documentation Page ${i} — Mini Platform`,
      group: i % 3 === 0 ? groups[i % groups.length]!.id : null,
      pinned: i < 5,
      private: false,
      agent: false,
      muted: i % 11 === 0,
      sleeping: i > 20,
      lastActive: now - i * 1000,
      openedAt: now - i * 5000,
    });
  }
  return { tabs, groups, activeId: "t_0", rev: 1 };
}

function makeBookmarks(n: number): BookmarksState {
  const folders = Array.from({ length: 20 }, (_, i) => ({ id: `f_${i}`, name: `Folder ${i}` }));
  const items = Array.from({ length: n }, (_, i) => ({
    id: `b_${i}`,
    url: `https://www.site${i % 80}.example.com/articles/item-${i}/`,
    title: `Saved Article ${i}`,
    folder: folders[i % folders.length]!.id,
    addedAt: 1_700_000_000_000 - i * 1000,
  }));
  return { folders, items };
}

function makeHistory(n: number): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const base = 1_700_000_000_000;
  for (let i = 0; i < n; i++) {
    out.push({
      url: `https://docs${i % 120}.example.org/guide/topic-${i % 400}`,
      title: `Guide Topic ${i % 400} — Reference ${i}`,
      visitedAt: base + i * 1000,
      by: "you",
    });
  }
  return out;
}

describe("browser perf regression guard", () => {
  it("benchmarks sidebar buildEntries + diffEntries at 300 tabs", () => {
    let state = makeTabs(300);
    const thumbs: Record<string, string> = {};
    for (let i = 0; i < 40; i++) thumbs[`t_${i}`] = "data:image/jpeg;base64," + "A".repeat(12_000);
    const env: EntryEnv = { now: 1_700_000_000_000, activeId: "t_0", thumbs };
    let sent: SentEntries = new Map();
    const initial = buildEntries(state, env);
    sent = diffEntries(sent, initial).json;

    const iterations = 50;
    const t0 = performance.now();
    let totalUpserts = 0;
    for (let i = 0; i < iterations; i++) {
      // Mutate 1 tab title out of 300
      const tabs = state.tabs.slice();
      tabs[5] = { ...tabs[5]!, title: `Updated Title ${i}` };
      state = { ...state, tabs };
      const next = buildEntries(state, env);
      const diff = diffEntries(sent, next);
      sent = diff.json;
      totalUpserts += diff.upsert.length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.sidebar_publish_300tabs",
      iterations,
      totalMs: +elapsedMs.toFixed(2),
      msPerPublish: +(elapsedMs / iterations).toFixed(3),
      totalUpserts,
    }));
    expect(totalUpserts).toBe(iterations);
  });

  it("benchmarks findBookmark at 1000 bookmarks", () => {
    const bm = makeBookmarks(1000);
    const queries = [
      "https://site79.example.com/articles/item-999",
      "https://site40.example.com/articles/item-520",
      "https://unbookmarked.example.com/nope",
    ];
    const iterations = 400;
    const t0 = performance.now();
    let hits = 0;
    for (let i = 0; i < iterations; i++) {
      for (const q of queries) if (findBookmark(bm, q)) hits++;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.find_bookmark_1000",
      lookups: iterations * queries.length,
      totalMs: +elapsedMs.toFixed(2),
      usPerLookup: +((elapsedMs * 1000) / (iterations * queries.length)).toFixed(2),
      hits,
    }));
    expect(hits).toBe(iterations);
  });

  it("benchmarks historyPages + suggest with 5000 entries across visits", () => {
    let hist = makeHistory(5000);
    const tabs = makeTabs(30).tabs;
    const bookmarks = makeBookmarks(200).items;
    historyPages(hist); // prime

    const iterations = 25;
    let totalSuggestions = 0;
    let suggestOnlyMs = 0;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      // Simulate fresh parsed array as state.ts produces after kv.get
      hist = JSON.parse(JSON.stringify([...hist.slice(1), {
        url: `https://newsite${i}.example.com/page`,
        title: `New Visit ${i}`,
        visitedAt: 1_700_010_000_000 + i * 1000,
        by: "you",
      }])) as HistoryEntry[];
      const ts = performance.now();
      const res = suggest("topic 42", { tabs, history: hist, bookmarks, engine: "duckduckgo", now: 1_700_010_050_000 });
      suggestOnlyMs += performance.now() - ts;
      totalSuggestions += res.length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.history_suggest_5000",
      iterations,
      totalMs: +elapsedMs.toFixed(2),
      suggestOnlyMs: +suggestOnlyMs.toFixed(2),
      msPerSuggest: +(suggestOnlyMs / iterations).toFixed(3),
      totalSuggestions,
    }));
    expect(totalSuggestions).toBeGreaterThan(0);
  });
});
