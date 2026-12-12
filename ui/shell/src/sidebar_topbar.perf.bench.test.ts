import { describe, expect, it } from "vitest";
import { parseToolbarState, placeItems, type ToolbarState } from "@mini/types/toolbar";
import { buildArc, buildDay, buildSites, pilesOf, tree, type SbEntry } from "./state/sidebarModel";
import { buildLensStacks, buildLensTabs, buildThread, NO_CONTEXT } from "./state/threadModel";

function makeEntries(n: number, now: number): SbEntry[] {
  const out: SbEntry[] = [];
  for (let i = 0; i < n; i++) {
    const inGroup = i % 5 !== 0;
    const gIdx = i % 3; // 3 large groups -> realistic heavy tab stacks
    out.push({
      appId: i % 20 === 0 ? "dev.mini.agent" : "dev.mini.browser",
      id: `e_${i}`,
      kind: i % 20 === 0 ? "chat" : "tab",
      title: `Tab or Chat Entry ${i} — Mini Platform`,
      url: i % 20 === 0 ? undefined : `https://docs${i % 40}.example.com/section-${i % 10}/page-${i}`,
      group: i % 20 !== 0 && inGroup ? { id: `g_${gIdx}`, title: `Work Stack ${gIdx}`, color: "blue" } : undefined,
      parentId: i > 0 && i % 4 === 0 ? `e_${i - 1}` : undefined,
      pinned: i < 6,
      openedAt: now - (n - i) * 30_000,
      lastActiveAt: now - (n - i) * 15_000,
      order: i,
      state: { active: i === 10, loading: i === 11 },
    });
  }
  return out;
}

function makeRawToolbarState(i: number): Record<string, unknown> {
  return {
    v: 1,
    tabId: `t_${i % 20}`,
    url: `https://docs.example.com/guide/page-${i}`,
    text: `docs.example.com/guide/page-${i}`,
    security: "https",
    web: true,
    private: false,
    agent: false,
    canBack: true,
    canForward: i % 2 === 0,
    loading: i % 3 === 0,
    tabs: 42,
    items: [
      { id: "identity", name: "Profile", title: "Profile: Work", icon: "folder", default: "band", text: "Work", shortcut: "Mod+Alt+P" },
      { id: "menu:newTab", name: "New tab", title: "New tab", icon: "plus", default: "menu", shortcut: "Mod+T" },
      { id: "closeTab", name: "Close tab", title: "Close tab", icon: "x", default: "menu", shortcut: "Mod+W" },
      { id: "bookmark", name: "Bookmark", title: "Bookmark this page", icon: "star", default: "band", active: i % 4 === 0, shortcut: "Mod+D" },
      { id: "downloads", name: "Downloads", title: "Downloads", icon: "download", default: "band" },
      { id: "reader", name: "Reader mode", title: "Reader mode", icon: "reader", default: "menu", shortcut: "Mod+Shift+R" },
      { id: "readerSettings", name: "Reader settings", title: "Reader settings", icon: "reader", default: "band", text: "Reader", live: false },
      { id: "zoom", name: "Zoom", title: "Zoom 100 percent. Reset zoom", icon: "search", default: "band", text: "100%", live: false },
      { id: "engine", name: "Engine options", title: "Engine options", icon: "cpu", default: "menu", text: "Chromium" },
    ],
    menu: Array.from({ length: 24 }, (_, m) => ({
      id: `menu:item_${m}`,
      label: `Action ${m}`,
      icon: "star",
    })),
  };
}

describe("shell sidebar & topbar perf benchmark", () => {
  it("benchmarks sidebar models (buildArc, buildThread, buildLensTabs, buildLensStacks, buildDay, buildSites, tree) at 500 entries", () => {
    const now = 1_734_020_000_000;
    const entries = makeEntries(500, now);
    const appName = (a: string) => (a === "dev.mini.browser" ? "Browser" : "Agent");

    // Warmup
    buildThread(entries, now, appName, NO_CONTEXT);

    const iters = 30;
    const tThread0 = performance.now();
    let beadsTotal = 0;
    for (let i = 0; i < iters; i++) beadsTotal += buildThread(entries, now, appName, NO_CONTEXT).beads.length;
    const threadMs = performance.now() - tThread0;

    const tLens0 = performance.now();
    let rowsTotal = 0;
    for (let i = 0; i < iters; i++) rowsTotal += buildLensTabs(entries, now, appName, NO_CONTEXT).rows.length;
    const lensTabsMs = performance.now() - tLens0;

    const tArc0 = performance.now();
    let pinsTotal = 0;
    for (let i = 0; i < iters; i++) pinsTotal += buildArc(entries, now, appName).pins.length;
    const arcMs = performance.now() - tArc0;

    const tDay0 = performance.now();
    for (let i = 0; i < iters; i++) buildDay(entries, now);
    const dayMs = performance.now() - tDay0;

    const tSites0 = performance.now();
    for (let i = 0; i < iters; i++) buildSites(entries, now);
    const sitesMs = performance.now() - tSites0;

    const tTree0 = performance.now();
    for (let i = 0; i < iters; i++) tree(entries);
    const treeMs = performance.now() - tTree0;

    const tStacks0 = performance.now();
    for (let i = 0; i < iters; i++) buildLensStacks(entries, now, appName, NO_CONTEXT);
    const stacksMs = performance.now() - tStacks0;

    const tPiles0 = performance.now();
    for (let i = 0; i < iters; i++) pilesOf(entries, appName);
    const pilesMs = performance.now() - tPiles0;

    console.log(JSON.stringify({
      bench: "shell.sidebar_models_500x30",
      iters,
      threadMs: +threadMs.toFixed(2),
      lensTabsMs: +lensTabsMs.toFixed(2),
      arcMs: +arcMs.toFixed(2),
      dayMs: +dayMs.toFixed(2),
      sitesMs: +sitesMs.toFixed(2),
      treeMs: +treeMs.toFixed(2),
      stacksMs: +stacksMs.toFixed(2),
      pilesMs: +pilesMs.toFixed(2),
      totalMs: +(threadMs + lensTabsMs + arcMs + dayMs + sitesMs + treeMs + stacksMs).toFixed(2),
      beadsTotal,
      rowsTotal,
      pinsTotal,
    }));
    expect(rowsTotal).toBeGreaterThan(0);
    expect(pinsTotal).toBe(iters * 5);
  });

  it("benchmarks topbar parseToolbarState + placeItems across 500 updates", () => {
    const rawList = Array.from({ length: 500 }, (_, i) => makeRawToolbarState(i));
    let parsedCount = 0;
    const t0 = performance.now();
    for (let i = 0; i < rawList.length; i++) {
      const s: ToolbarState | null = parseToolbarState(rawList[i]);
      if (s) {
        const placed = placeItems(s.items, undefined);
        parsedCount += placed.band.length + placed.menu.length;
      }
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "shell.topbar_parse_place_500",
      updates: rawList.length,
      totalMs: +elapsedMs.toFixed(2),
      usPerUpdate: +((elapsedMs * 1000) / rawList.length).toFixed(1),
      parsedCount,
    }));
    expect(parsedCount).toBeGreaterThan(0);
  });
});
