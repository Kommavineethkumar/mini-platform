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
      group: i % 3 === 0 ? groups[i % groups.length].id : null,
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
    folder: folders[i % folders.length].id,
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
    for (let i = 0; i < 40; i++) thumbs[`t_${i}`] = `data:image/jpeg;base64,${"A".repeat(12_000)}`;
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
      tabs[5] = { ...tabs[5], title: `Updated Title ${i}` };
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

  it("benchmarks historyWindow WeakMap byte sizing on 5000 entries x 50 updates", async () => {
    const { historyWindow } = await import("./core/history");
    let hist = makeHistory(5000);
    historyWindow(hist); // prime WeakMap cache
    const iters = 50;
    const t0 = performance.now();
    let keptTotal = 0;
    for (let i = 0; i < iters; i++) {
      hist = [...hist.slice(1), {
        url: `https://fresh${i}.example.com/article/${i}`,
        title: `Fresh Article ${i}`,
        visitedAt: 1_700_020_000_000 + i * 1000,
        by: "you",
      }];
      keptTotal += historyWindow(hist).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.history_window_5000_cached",
      iterations: iters,
      totalMs: +elapsedMs.toFixed(2),
      msPerCall: +(elapsedMs / iters).toFixed(3),
      keptTotal,
    }));
    expect(keptTotal).toBe(iters * 5000);
  });

  it("benchmarks Look Again indexed forgetSite and expireStored with 500 snapshots (zero snapshot reads)", async () => {
    const { createSnapshotStore, LOOK_KV } = await import("./core/lookAgain");
    const map = new Map<string, unknown>();
    let pageGets = 0;
    const kv = {
      async get<T>(key: string): Promise<T | undefined> {
        if (key.startsWith(LOOK_KV.page(""))) pageGets++;
        return map.get(key) as T | undefined;
      },
      async set(key: string, value: unknown) { map.set(key, value); },
      async delete(key: string) { map.delete(key); },
      async deleteMany(keys: string[]) { for (const k of keys) map.delete(k); },
      async list(prefix = "") { return [...map.keys()].filter((k) => k.startsWith(prefix)); },
      async compareExchange(key: string, expected: unknown, replacement: unknown) {
        if (map.get(key) !== expected) return false;
        map.set(key, replacement);
        return true;
      },
    };
    const now = 1_700_000_000_000;
    const store = createSnapshotStore({ kv, enabled: () => true, now: () => now });
    const body = "This is a substantive paragraph with enough words to pass Look Again capture thresholds.\n\n".repeat(12);
    for (let i = 0; i < 500; i++) {
      await store.record({ url: `https://site${i % 50}.example.com/post/${i}`, text: `${body}Post ${i}` });
    }
    pageGets = 0;
    const t0 = performance.now();
    const removed = await store.forgetSite("site0.example.com");
    const expired = await store.expireStored();
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.lookAgain_forgetSite_expire_500",
      totalMs: +elapsedMs.toFixed(2),
      snapshotKvGets: pageGets,
      removed,
      expired,
    }));
    expect(removed).toBe(10);
    expect(expired).toBe(0);
    expect(pageGets).toBe(0);
  });

  it("benchmarks highlights echoesFor WeakMap cache and tabs.sections single-pass", async () => {
    const { echoesFor, termsOf } = await import("./core/highlights");
    const { sections } = await import("./core/tabs");
    const store: Record<string, { url: string; title: string; updatedAt: number; items: { id: string; color: "yellow"; at: number; parts: { block: number; start: number; end: number; text: string }[] }[] }> = {};
    for (let p = 0; p < 200; p++) {
      store[`https://notes${p}.example.com/a`] = {
        url: `https://notes${p}.example.com/a`,
        title: `Research Note ${p}`,
        updatedAt: 1_700_000_000_000 + p,
        items: Array.from({ length: 3 }, (_, j) => {
          const text = `Distributed consensus protocol latency reduction architecture section ${p} benchmark ${j}`;
          return {
            id: `h_${p}_${j}`,
            color: "yellow" as const,
            at: 1_700_000_000_000 + p * 10 + j,
            parts: [{ block: j, start: 0, end: text.length, text }],
          };
        }),
      };
    }
    const qTerms = termsOf("Distributed consensus protocol latency reduction architecture benchmark analysis");
    echoesFor(store, "https://current.example.com/doc", qTerms); // prime
    const t0 = performance.now();
    let totalEchoes = 0;
    for (let i = 0; i < 20; i++) totalEchoes += echoesFor(store, "https://current.example.com/doc", qTerms).length;
    const echoesMs = performance.now() - t0;

    const tabState = makeTabs(300);
    const t1 = performance.now();
    let totalPinned = 0;
    for (let i = 0; i < 500; i++) totalPinned += sections(tabState).pinned.length;
    const secMs = performance.now() - t1;
    console.log(JSON.stringify({
      bench: "browser.highlights_echoes_200p_x20",
      totalMs: +echoesMs.toFixed(2),
      msPerQuery: +(echoesMs / 20).toFixed(3),
      totalEchoes,
    }));
    console.log(JSON.stringify({
      bench: "browser.tabs_sections_300x500",
      totalMs: +secMs.toFixed(2),
      usPerCall: +((secMs * 1000) / 500).toFixed(2),
      totalPinned,
    }));
    expect(totalEchoes).toBe(60);
    expect(totalPinned).toBe(2500);
  });
});
