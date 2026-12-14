import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { tabsReducer, emptyTabs, tabsToSleep } from "./core/tabs";
import { buildEntries, diffEntries, type EntryEnv, type SentEntries } from "./core/sidebar";
import { overBudget, forPressure, idleToDiscard, createTabManager, effectiveMaxLiveTabs, resourceSignalsOf, type LifeView } from "./tabManager";
import { TabStrip } from "./ui/TabStrip";
import { tabs as tabsSignal } from "./state";
import type { Tab, TabsState } from "./core/types";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

function makeManyTabs(n: number): TabsState {
  const groups = Array.from({ length: 12 }, (_, i) => ({
    id: `g_${i}`,
    name: `Group ${i}`,
    color: "#3b82f6",
    collapsed: false,
  }));
  const now = 1_734_020_000_000;
  const tabs: Tab[] = [];
  for (let i = 0; i < n; i++) {
    tabs.push({
      id: `t_${i}`,
      url: `https://site${i % 80}.example.com/articles/section-${i % 15}/page-${i}`,
      title: `Page ${i} — Mini Benchmark`,
      group: i % 4 === 0 ? must(groups[i % groups.length]).id : null,
      pinned: i < 5,
      private: false,
      agent: false,
      muted: i % 17 === 0,
      sleeping: i > 8,
      lastActive: now - i * 1000,
      openedAt: now - i * 5000,
    });
  }
  return { tabs, groups, activeId: "t_0", rev: 1 };
}

describe("500+ tabs performance benchmark (1GB RAM & sub-microsecond hot paths)", () => {
  it("benchmarks opening 600 tabs via tabsReducer", () => {
    const now = 1_734_020_000_000;
    let s = emptyTabs();
    const t0 = performance.now();
    for (let i = 0; i < 600; i++) {
      s = tabsReducer(s, {
        type: "open",
        id: `t_${i}`,
        url: `https://site${i % 60}.example.com/p/${i}`,
        title: `Tab ${i}`,
        activate: i === 599,
        now: now + i,
      });
    }
    const ms = performance.now() - t0;
    console.log(JSON.stringify({ bench: "tabs.open_600", totalMs: +ms.toFixed(2), usPerOp: +((ms * 1000) / 600).toFixed(2) }));
    expect(s.tabs.length).toBe(600);
  });

  it("benchmarks activate, update title (hit + no-op), touch, close+neighbour across 600 tabs", () => {
    let s = makeManyTabs(600);
    const now = 1_734_020_500_000;

    // 1. Activate 500 times
    const tAct = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "activate", id: `t_${(i * 13) % 600}`, now: now + i });
    }
    const actMs = performance.now() - tAct;

    // 2. Update title 500 times (changing) + 500 times (no-op)
    const tUpd = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${i % 600}`, patch: { title: `New Title ${i}` } });
    }
    const updMs = performance.now() - tUpd;

    const tNoop = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${i % 600}`, patch: { title: `New Title ${i}` } });
    }
    const noopMs = performance.now() - tNoop;

    // 3. Close active tab 100 times (exercises neighbour() MRU selection over 500-600 tabs)
    const tClose = performance.now();
    for (let i = 0; i < 100; i++) {
      const id = must(s.activeId);
      s = tabsReducer(s, { type: "close", id });
    }
    const closeMs = performance.now() - tClose;

    console.log(JSON.stringify({
      bench: "tabs.hot_ops_600",
      activateUs: +((actMs * 1000) / 500).toFixed(2),
      updateUs: +((updMs * 1000) / 500).toFixed(2),
      updateNoopUs: +((noopMs * 1000) / 500).toFixed(2),
      closeNeighbourUs: +((closeMs * 1000) / 100).toFixed(2),
    }));
    expect(s.tabs.length).toBe(500);
  });

  it("benchmarks tabManager overBudget, forPressure, idleToDiscard, and decide over 600 tabs", async () => {
    const now = 1_734_021_000_000;
    const base = makeManyTabs(600);
    // Simulate 100 open live pages out of 600 tabs
    const livePages = new Set<string>();
    for (let i = 0; i < 100; i++) {
      must(base.tabs[i]).sleeping = false;
      livePages.add(`t_${i}`);
    }
    const view: LifeView = {
      tabs: base,
      hasPage: (id) => livePages.has(id),
      audible: new Set(),
      protect: () => false,
    };

    const tBudget = performance.now();
    for (let i = 0; i < 200; i++) {
      overBudget(view, 2, false);
    }
    const budgetUs = ((performance.now() - tBudget) * 1000) / 200;

    const tPress = performance.now();
    for (let i = 0; i < 200; i++) {
      forPressure(view, "warning");
      forPressure(view, "critical");
    }
    const pressUs = ((performance.now() - tPress) * 1000) / 400;

    const tIdle = performance.now();
    for (let i = 0; i < 200; i++) {
      idleToDiscard(view, now, 5);
    }
    const idleUs = ((performance.now() - tIdle) * 1000) / 200;

    // Benchmark full decide("critical") discarding 99 pages from 600 tabs
    const liveCopy = new Set(livePages);
    let state = { ...base, tabs: base.tabs.map((t) => ({ ...t })) };
    const tm = createTabManager({
      view: () => ({
        tabs: state,
        hasPage: (id) => liveCopy.has(id),
        audible: new Set(),
        protect: () => false,
      }),
      settings: () => ({ sleepAfterMinutes: 5, maxLiveTabs: 2 }),
      discard: async (id) => {
        liveCopy.delete(id);
        state = tabsReducer(state, { type: "sleep", id });
      },
      now: () => now,
    });
    const tDecide = performance.now();
    const discarded = await tm.run("critical");
    const decideMs = performance.now() - tDecide;
    tm.stop();

    console.log(JSON.stringify({
      bench: "tabManager.600tabs",
      overBudgetUs: +budgetUs.toFixed(2),
      forPressureUs: +pressUs.toFixed(2),
      idleToDiscardUs: +idleUs.toFixed(2),
      decideCritical99Ms: +decideMs.toFixed(2),
      discardedCount: discarded.length,
    }));
    expect(discarded.length).toBe(99);
    expect(liveCopy.size).toBe(1);
  });

  it("benchmarks sidebar buildEntries + diffEntries at 600 tabs (50 single-tab updates)", () => {
    let state = makeManyTabs(600);
    const now = 1_734_020_000_000;
    const thumbs: Record<string, string> = {};
    for (let i = 0; i < 20; i++) thumbs[`t_${i}`] = `data:image/jpeg;base64,${"A".repeat(8_000)}`;
    const enginesList: NonNullable<EntryEnv["engines"]>["engines"] = [
      { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true },
      { id: "cef", label: "CEF (120Hz)", family: "chromium", builtIn: false, installed: true, downloaded: true, available: true },
    ];
    const rules = {};
    const makeEnv = (): EntryEnv => ({
      now,
      activeId: "t_0",
      thumbs,
      owners: { t_0: { instance: "v1", engine: "cef", loading: false, audible: false } },
      engines: { engines: enginesList, current: "cef", rules, effective: () => "cef" },
    });

    let sent: SentEntries = new Map();
    sent = diffEntries(sent, buildEntries(state, makeEnv())).json;

    const iters = 50;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      state = tabsReducer(state, { type: "update", id: "t_3", patch: { title: `Updated ${i}` } });
      const next = buildEntries(state, makeEnv());
      const diff = diffEntries(sent, next);
      sent = diff.json;
    }
    const ms = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "sidebar.600tabs_50updates",
      totalMs: +ms.toFixed(2),
      msPerPublish: +(ms / iters).toFixed(3),
    }));
    expect(tabsToSleep(state, now + 600_000, 5).length).toBeGreaterThan(0);
  });

  it("clamps live tabs to 2 on 1GB RAM devices and 4 on 2GB devices", () => {
    const GIB = 1024 * 1024 * 1024;
    expect(effectiveMaxLiveTabs(8, GIB)).toBe(2);
    expect(effectiveMaxLiveTabs(8, 1.5 * GIB)).toBe(2);
    expect(effectiveMaxLiveTabs(1, GIB)).toBe(1);
    expect(effectiveMaxLiveTabs(8, 2 * GIB)).toBe(4);
    expect(effectiveMaxLiveTabs(8, 8 * GIB)).toBe(8);
    expect(effectiveMaxLiveTabs(0, GIB)).toBe(0);
    expect(effectiveMaxLiveTabs(8, undefined)).toBe(8);
  });

  it("virtualizes TabStrip DOM to <=40 mounted chips when 600 tabs are open", async () => {
    const prev = tabsSignal.value;
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      tabsSignal.value = makeManyTabs(600);
      const t0 = performance.now();
      render(h(TabStrip, {}), host);
      const renderMs = performance.now() - t0;
      const mounted = host.querySelectorAll('[role="tab"][data-tab-id]');
      const active = host.querySelector('[role="tab"][aria-selected="true"]');
      console.log(JSON.stringify({
        bench: "tabstrip.virtualized_600tabs",
        totalTabs: 600,
        mountedDomNodes: mounted.length,
        domReductionPct: +((1 - mounted.length / 600) * 100).toFixed(2),
        renderMs: +renderMs.toFixed(2),
      }));
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThanOrEqual(40);
      expect(active?.getAttribute("data-tab-id")).toBe("t_0");

      // Jump active tab to #550: must immediately mount t_550 as aria-selected="true"
      tabsSignal.value = tabsReducer(tabsSignal.value, { type: "activate", id: "t_550", now: Date.now() });
      await Promise.resolve();
      await Promise.resolve();
      const activeAfter = host.querySelector('[role="tab"][aria-selected="true"]');
      expect(activeAfter?.getAttribute("data-tab-id")).toBe("t_550");
      expect(host.querySelectorAll('[role="tab"][data-tab-id]').length).toBeLessThanOrEqual(40);
    } finally {
      render(null, host);
      host.remove();
      tabsSignal.value = prev;
    }
  });
});

describe("5,000 tabs performance benchmark (1GB RAM scale)", () => {
  it("benchmarks opening 5,000 tabs via tabsReducer", () => {
    const now = 1_734_020_000_000;
    let s = emptyTabs();
    const t0 = performance.now();
    for (let i = 0; i < 5000; i++) {
      s = tabsReducer(s, {
        type: "open",
        id: `t_${i}`,
        url: `https://site${i % 120}.example.com/p/${i}`,
        title: `Tab ${i}`,
        activate: i === 4999,
        now: now + i,
      });
    }
    const ms = performance.now() - t0;
    console.log(JSON.stringify({ bench: "tabs.open_5000", totalMs: +ms.toFixed(2), usPerOp: +((ms * 1000) / 5000).toFixed(2) }));
    expect(s.tabs.length).toBe(5000);
  });

  it("benchmarks activate, update title (hit + no-op), close+neighbour across 5,000 tabs", () => {
    let s = makeManyTabs(5000);
    const now = 1_734_020_500_000;

    const tAct = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "activate", id: `t_${(i * 97) % 5000}`, now: now + i });
    }
    const actMs = performance.now() - tAct;

    const tUpd = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${(i * 31) % 5000}`, patch: { title: `New Title ${i}` } });
    }
    const updMs = performance.now() - tUpd;

    const tNoop = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${(i * 31) % 5000}`, patch: { title: `New Title ${i}` } });
    }
    const noopMs = performance.now() - tNoop;

    const tClose = performance.now();
    for (let i = 0; i < 50; i++) {
      const id = must(s.activeId);
      s = tabsReducer(s, { type: "close", id });
    }
    const closeMs = performance.now() - tClose;

    console.log(JSON.stringify({
      bench: "tabs.hot_ops_5000",
      activateUs: +((actMs * 1000) / 500).toFixed(2),
      updateUs: +((updMs * 1000) / 500).toFixed(2),
      updateNoopUs: +((noopMs * 1000) / 500).toFixed(2),
      closeNeighbourUs: +((closeMs * 1000) / 50).toFixed(2),
    }));
    expect(s.tabs.length).toBe(4950);
  });

  it("benchmarks tabManager overBudget, forPressure, idleToDiscard on 5,000 tabs (1GB RAM: 2-4 live pages)", async () => {
    const now = 1_734_021_000_000;
    const base = makeManyTabs(5000);
    // Realistic 1GB RAM device: 4 live pages out of 5,000 tabs (budget = 2 -> evict 2)
    const livePages = new Set<string>(["t_0", "t_1", "t_2", "t_3"]);
    for (const id of livePages) {
      const idx = Number(id.slice(2));
      must(base.tabs[idx]).sleeping = false;
    }
    const view: LifeView = {
      tabs: base,
      hasPage: (id) => livePages.has(id),
      openIds: livePages,
      audible: new Set(),
      protect: () => false,
    };

    const tBudget = performance.now();
    for (let i = 0; i < 200; i++) overBudget(view, 2, false);
    const budgetUs = ((performance.now() - tBudget) * 1000) / 200;

    const tPress = performance.now();
    for (let i = 0; i < 200; i++) {
      forPressure(view, "warning");
      forPressure(view, "critical");
    }
    const pressUs = ((performance.now() - tPress) * 1000) / 400;

    const tIdle = performance.now();
    for (let i = 0; i < 200; i++) idleToDiscard(view, now, 5);
    const idleUs = ((performance.now() - tIdle) * 1000) / 200;

    console.log(JSON.stringify({
      bench: "tabManager.5000tabs_1gb",
      overBudgetUs: +budgetUs.toFixed(2),
      forPressureUs: +pressUs.toFixed(2),
      idleToDiscardUs: +idleUs.toFixed(2),
    }));
    expect(overBudget(view, 2, false).length).toBe(2);
  });

  it("benchmarks sidebar buildEntries + diffEntries at 5,000 tabs (50 single-tab updates + 20 tab switches)", () => {
    let state = makeManyTabs(5000);
    const now = 1_734_020_000_000;
    const thumbs: Record<string, string> = {};
    for (let i = 0; i < 10; i++) thumbs[`t_${i}`] = `data:image/jpeg;base64,${"A".repeat(8_000)}`;
    const enginesList: NonNullable<EntryEnv["engines"]>["engines"] = [
      { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true },
      { id: "cef", label: "CEF (120Hz)", family: "chromium", builtIn: false, installed: true, downloaded: true, available: true },
    ];
    const rules = {};
    const makeEnv = (activeId: string): EntryEnv => ({
      now,
      activeId,
      thumbs,
      owners: { [activeId]: { instance: "v1", engine: "cef", loading: false, audible: false } },
      engines: { engines: enginesList, current: "cef", rules, effective: () => "cef" },
    });

    let sent: SentEntries = new Map();
    sent = diffEntries(sent, buildEntries(state, makeEnv("t_0"))).json;

    const iters = 50;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      state = tabsReducer(state, { type: "update", id: "t_3", patch: { title: `Updated ${i}` } });
      const next = buildEntries(state, makeEnv("t_0"));
      const diff = diffEntries(sent, next);
      sent = diff.json;
    }
    const updMs = performance.now() - t0;

    const switches = 20;
    const tSw = performance.now();
    for (let i = 0; i < switches; i++) {
      const target = `t_${4500 + i}`;
      state = tabsReducer(state, { type: "activate", id: target, now: now + 10_000 + i });
      const next = buildEntries(state, makeEnv(target));
      const diff = diffEntries(sent, next);
      sent = diff.json;
    }
    const swMs = performance.now() - tSw;

    console.log(JSON.stringify({
      bench: "sidebar.5000tabs",
      updateMsPerPub: +(updMs / iters).toFixed(3),
      switchMsPerPub: +(swMs / switches).toFixed(3),
    }));
    expect(sent.size).toBe(500);
  });

  it("virtualizes TabStrip DOM to <=40 mounted chips when 5,000 tabs are open", async () => {
    const prev = tabsSignal.value;
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      tabsSignal.value = makeManyTabs(5000);
      const t0 = performance.now();
      render(h(TabStrip, {}), host);
      const renderMs = performance.now() - t0;
      const mounted = host.querySelectorAll('[role="tab"][data-tab-id]');
      const active = host.querySelector('[role="tab"][aria-selected="true"]');

      // Benchmark switching active tab across 5,000 tabs (tab #0 -> #4900)
      const tJump = performance.now();
      tabsSignal.value = tabsReducer(tabsSignal.value, { type: "activate", id: "t_4900", now: Date.now() });
      await Promise.resolve();
      await Promise.resolve();
      const jumpMs = performance.now() - tJump;

      const activeAfter = host.querySelector('[role="tab"][aria-selected="true"]');
      console.log(JSON.stringify({
        bench: "tabstrip.virtualized_5000tabs",
        totalTabs: 5000,
        mountedDomNodes: mounted.length,
        domReductionPct: +((1 - mounted.length / 5000) * 100).toFixed(2),
        renderMs: +renderMs.toFixed(2),
        jumpTo4900Ms: +jumpMs.toFixed(2),
      }));
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThanOrEqual(40);
      expect(active?.getAttribute("data-tab-id")).toBe("t_0");
      expect(activeAfter?.getAttribute("data-tab-id")).toBe("t_4900");
    } finally {
      render(null, host);
      host.remove();
      tabsSignal.value = prev;
    }
  });
});

describe("10,000 tabs performance benchmark (1GB RAM scale)", () => {
  it("benchmarks opening 10,000 tabs via tabsReducer", () => {
    const now = 1_734_020_000_000;
    let s = emptyTabs();
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) {
      s = tabsReducer(s, {
        type: "open",
        id: `t_${i}`,
        url: `https://site${i % 200}.example.com/p/${i}`,
        title: `Tab ${i}`,
        activate: i === 9999,
        now: now + i,
      });
    }
    const ms = performance.now() - t0;
    console.log(JSON.stringify({ bench: "tabs.open_10000", totalMs: +ms.toFixed(2), usPerOp: +((ms * 1000) / 10_000).toFixed(2) }));
    expect(s.tabs.length).toBe(10_000);

    // Batch openMany (session/group restore) for 10,000 tabs in one allocation
    const items = Array.from({ length: 10_000 }, (_, i) => ({
      id: `b_${i}`,
      url: `https://site${i % 200}.example.com/p/${i}`,
      title: `Tab ${i}`,
      sleeping: i > 1,
      now: now + i,
    }));
    const tBatch = performance.now();
    const sBatch = tabsReducer(emptyTabs(), { type: "openMany", items, activateLast: true });
    const batchMs = performance.now() - tBatch;
    console.log(JSON.stringify({ bench: "tabs.openMany_10000", totalMs: +batchMs.toFixed(2), usPerOp: +((batchMs * 1000) / 10_000).toFixed(2) }));
    expect(sBatch.tabs.length).toBe(10_000);
    expect(sBatch.activeId).toBe("b_9999");
  });

  it("benchmarks activate, update title (hit + no-op), close+neighbour across 10,000 tabs", () => {
    let s = makeManyTabs(10_000);
    const now = 1_734_020_500_000;

    const tAct = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "activate", id: `t_${(i * 197) % 10_000}`, now: now + i });
    }
    const actMs = performance.now() - tAct;

    const tUpd = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${(i * 73) % 10_000}`, patch: { title: `New Title ${i}` } });
    }
    const updMs = performance.now() - tUpd;

    const tNoop = performance.now();
    for (let i = 0; i < 500; i++) {
      s = tabsReducer(s, { type: "update", id: `t_${(i * 73) % 10_000}`, patch: { title: `New Title ${i}` } });
    }
    const noopMs = performance.now() - tNoop;

    const tClose = performance.now();
    for (let i = 0; i < 50; i++) {
      const id = must(s.activeId);
      s = tabsReducer(s, { type: "close", id });
    }
    const closeMs = performance.now() - tClose;

    console.log(JSON.stringify({
      bench: "tabs.hot_ops_10000",
      activateUs: +((actMs * 1000) / 500).toFixed(2),
      updateUs: +((updMs * 1000) / 500).toFixed(2),
      updateNoopUs: +((noopMs * 1000) / 500).toFixed(2),
      closeNeighbourUs: +((closeMs * 1000) / 50).toFixed(2),
    }));
    expect(s.tabs.length).toBe(9950);
  });

  it("benchmarks tabManager overBudget, forPressure, idleToDiscard on 10,000 tabs (1GB RAM: 2-4 live pages)", () => {
    const now = 1_734_021_000_000;
    const base = makeManyTabs(10_000);
    const livePages = new Set<string>(["t_0", "t_1", "t_2", "t_3"]);
    for (const id of livePages) {
      const idx = Number(id.slice(2));
      must(base.tabs[idx]).sleeping = false;
    }
    const view: LifeView = {
      tabs: base,
      hasPage: (id) => livePages.has(id),
      openIds: livePages,
      audible: new Set(),
      protect: () => false,
    };

    // Warm the lazy WeakMap id index once (realistic steady-state after initial tab render)
    overBudget(view, 2, false);

    const tBudget = performance.now();
    for (let i = 0; i < 500; i++) overBudget(view, 2, false);
    const budgetUs = ((performance.now() - tBudget) * 1000) / 500;

    const tPress = performance.now();
    for (let i = 0; i < 500; i++) {
      forPressure(view, "warning");
      forPressure(view, "critical");
    }
    const pressUs = ((performance.now() - tPress) * 1000) / 1000;

    const tIdle = performance.now();
    for (let i = 0; i < 500; i++) idleToDiscard(view, now, 5);
    const idleUs = ((performance.now() - tIdle) * 1000) / 500;

    console.log(JSON.stringify({
      bench: "tabManager.10000tabs_1gb",
      overBudgetUs: +budgetUs.toFixed(2),
      forPressureUs: +pressUs.toFixed(2),
      idleToDiscardUs: +idleUs.toFixed(2),
    }));
    expect(overBudget(view, 2, false).length).toBe(2);
  });

  it("benchmarks sidebar buildEntries + diffEntries at 10,000 tabs (50 single-tab updates + 20 tab switches)", () => {
    let state = makeManyTabs(10_000);
    const now = 1_734_020_000_000;
    const thumbs: Record<string, string> = {};
    for (let i = 0; i < 10; i++) thumbs[`t_${i}`] = `data:image/jpeg;base64,${"A".repeat(8_000)}`;
    const enginesList: NonNullable<EntryEnv["engines"]>["engines"] = [
      { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true },
      { id: "cef", label: "CEF (120Hz)", family: "chromium", builtIn: false, installed: true, downloaded: true, available: true },
    ];
    const rules = {};
    const makeEnv = (activeId: string): EntryEnv => ({
      now,
      activeId,
      thumbs,
      owners: { [activeId]: { instance: "v1", engine: "cef", loading: false, audible: false } },
      engines: { engines: enginesList, current: "cef", rules, effective: () => "cef" },
    });

    let sent: SentEntries = new Map();
    sent = diffEntries(sent, buildEntries(state, makeEnv("t_0"))).json;

    const iters = 50;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      state = tabsReducer(state, { type: "update", id: "t_3", patch: { title: `Updated ${i}` } });
      const next = buildEntries(state, makeEnv("t_0"));
      const diff = diffEntries(sent, next);
      sent = diff.json;
    }
    const updMs = performance.now() - t0;

    const switches = 20;
    const tSw = performance.now();
    for (let i = 0; i < switches; i++) {
      const target = `t_${9500 + i}`;
      state = tabsReducer(state, { type: "activate", id: target, now: now + 10_000 + i });
      const next = buildEntries(state, makeEnv(target));
      const diff = diffEntries(sent, next);
      sent = diff.json;
    }
    const swMs = performance.now() - tSw;

    console.log(JSON.stringify({
      bench: "sidebar.10000tabs",
      updateMsPerPub: +(updMs / iters).toFixed(3),
      switchMsPerPub: +(swMs / switches).toFixed(3),
    }));
    expect(sent.size).toBe(500);
  });

  it("virtualizes TabStrip DOM to <=40 mounted chips when 10,000 tabs are open", async () => {
    const prev = tabsSignal.value;
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      tabsSignal.value = makeManyTabs(10_000);
      const t0 = performance.now();
      render(h(TabStrip, {}), host);
      const renderMs = performance.now() - t0;
      const mounted = host.querySelectorAll('[role="tab"][data-tab-id]');
      const active = host.querySelector('[role="tab"][aria-selected="true"]');

      const tJump = performance.now();
      tabsSignal.value = tabsReducer(tabsSignal.value, { type: "activate", id: "t_9900", now: Date.now() });
      await Promise.resolve();
      await Promise.resolve();
      const jumpMs = performance.now() - tJump;

      const activeAfter = host.querySelector('[role="tab"][aria-selected="true"]');
      console.log(JSON.stringify({
        bench: "tabstrip.virtualized_10000tabs",
        totalTabs: 10_000,
        mountedDomNodes: mounted.length,
        domReductionPct: +((1 - mounted.length / 10_000) * 100).toFixed(2),
        renderMs: +renderMs.toFixed(2),
        jumpTo9900Ms: +jumpMs.toFixed(2),
      }));
      expect(mounted.length).toBeGreaterThan(0);
      expect(mounted.length).toBeLessThanOrEqual(40);
      expect(active?.getAttribute("data-tab-id")).toBe("t_0");
      expect(activeAfter?.getAttribute("data-tab-id")).toBe("t_9900");
    } finally {
      render(null, host);
      host.remove();
      tabsSignal.value = prev;
    }
  });

  it("adapts live tab cap dynamically from live RAM and CPU (not fixed per-tier caps)", () => {
    const mib = 1024 * 1024;
    const gib = 1024 * mib;

    // 1. Calm 1 GB machine with 640 MiB free and 12% CPU expands dynamically above fixed baseline (2 -> 4).
    const calm1Gb = effectiveMaxLiveTabs(8, gib, {
      availableMemoryBytes: 640 * mib,
      memoryUsedPct: 37,
      cpuUsedPct: 12,
    });
    expect(calm1Gb).toBeGreaterThan(2);
    expect(calm1Gb).toBeLessThanOrEqual(8);

    // 2. Same 1 GB machine under RAM pressure (89% used, 110 MiB free) immediately tightens to 1.
    const ramPress1Gb = effectiveMaxLiveTabs(8, gib, {
      availableMemoryBytes: 110 * mib,
      memoryUsedPct: 89,
      cpuUsedPct: 15,
    });
    expect(ramPress1Gb).toBe(1);

    // 3. Even a 16 GB machine with abundant RAM clamps to 1 when CPU saturates (>= 88%).
    const cpuSpike16Gb = effectiveMaxLiveTabs(16, 16 * gib, {
      availableMemoryBytes: 10 * gib,
      memoryUsedPct: 37,
      cpuUsedPct: 92,
    });
    expect(cpuSpike16Gb).toBe(1);

    // 4. Elevated CPU (75%) on a 16 GB machine steps down proportionally without crashing to 1.
    const cpuWarn16Gb = effectiveMaxLiveTabs(16, 16 * gib, {
      availableMemoryBytes: 10 * gib,
      memoryUsedPct: 37,
      cpuUsedPct: 75,
    });
    expect(cpuWarn16Gb).toBe(8);

    // 5. Host governor event payload extraction (`resourceSignalsOf`) feeds dynamic cap directly.
    const sig = resourceSignalsOf({
      payload: {
        level: "normal",
        totalMemoryBytes: gib,
        availableMemoryBytes: 520 * mib,
        memoryUsedPct: 49,
        cpuUsedPct: 18,
        effectiveMaxLiveTabs: 4,
      },
    });
    expect(sig?.effectiveMaxLiveTabs).toBe(4);
    expect(effectiveMaxLiveTabs(8, gib, sig)).toBe(4);
  });
});
