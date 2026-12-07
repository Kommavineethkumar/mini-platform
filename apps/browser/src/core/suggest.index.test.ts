// The history grouping behind omnibox suggestions is patched per visit instead of regrouped (perf phase 6). The
// patched grouping must equal a fresh one after every change the Browser makes to its list.
import { describe, expect, it } from "vitest";
import { recordVisit, removeHistory, updateTitle } from "./history";
import { historyPages, historyPagesFresh, type Page } from "./suggest";
import type { HistoryEntry } from "./types";

const shape = (pages: Page[]) => pages.map((p) => ({ h: p.h, n: p.n, key: p.a.key, t: p.t }));

/** Deterministic pseudo-random sequence (no flaky seeds). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

describe("incremental history grouping", () => {
  it("matches a fresh grouping after visits, merged revisits, late titles, the cap and deletes", () => {
    const rand = rng(7);
    const urls = Array.from({ length: 40 }, (_, i) => `https://site${i % 13}.example/p/${i % 17}`);
    const pick = () => urls[Math.floor(rand() * urls.length)] ?? "https://site0.example/";
    let list: HistoryEntry[] = [];
    let at = 1_000_000;
    let changed = 0;
    for (let step = 0; step < 1500; step++) {
      const r = rand();
      const before = list;
      if (r < 0.7) {
        at += rand() < 0.3 ? 60_000 : 31 * 60_000; // some revisits fall in the merge window
        list = recordVisit(list, { url: pick(), title: `T${step}`, at }, { cap: 300, by: rand() < 0.2 ? "agent" : "you" });
      } else if (r < 0.95) {
        const target = list[Math.max(0, list.length - 1 - Math.floor(rand() * 5))];
        if (target) list = updateTitle(list, target.url, `Late ${step}`);
      } else {
        const victim = pick();
        list = removeHistory(list, (h) => h.url === victim);
      }
      expect(shape(historyPages(list)), `step ${step}`).toEqual(shape(historyPagesFresh(list)));
      if (list !== before) changed++;
    }
    expect(changed).toBeGreaterThan(1000);
  });

  it("reuses the grouping for the same list and patches rather than regroups for a new visit", () => {
    let list: HistoryEntry[] = [];
    for (let i = 0; i < 50; i++) list = recordVisit(list, { url: `https://a${i % 7}.example/`, title: `A${i}`, at: i * 3_600_000 });
    const first = historyPages(list);
    expect(historyPages(list)).toBe(first);
    const pageObjects = new Set(first);
    const visitsBefore = first.find((p) => p.h.url === "https://a3.example/")?.n ?? 0;
    list = recordVisit(list, { url: "https://a3.example/", title: "Again", at: 51 * 3_600_000 });
    const next = historyPages(list);
    expect(visitsBefore).toBeGreaterThan(1);
    expect(next[0]?.h.title).toBe("Again");
    expect(next[0]?.n).toBe(visitsBefore + 1);
    // The same page objects, patched: no regroup.
    expect(next.every((p) => pageObjects.has(p))).toBe(true);
  });

  it("windows the grouping to the newest HISTORY_SCAN_MAX visits", () => {
    const list: HistoryEntry[] = Array.from({ length: 5200 }, (_, i) => ({ url: `https://w${i}.example/`, title: "", visitedAt: i, by: "you" }));
    const pages = historyPages(list);
    expect(pages.length).toBe(5000);
    const more = [...list.slice(1), { url: "https://w0.example/", title: "back", visitedAt: 9999, by: "you" as const }];
    expect(shape(historyPages(more))).toEqual(shape(historyPagesFresh(more)));
  });
});
