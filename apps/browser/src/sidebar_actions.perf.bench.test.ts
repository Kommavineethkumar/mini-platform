import { describe, expect, it } from "vitest";
import { buildEntries, diffEntries, type EntryEnv, type SentEntries } from "./core/sidebar";
import { toolbarState, type ToolbarInput } from "./core/toolbar";
import type { Tab, TabsState } from "./core/types";

function makeTabs(n: number): TabsState {
  const groups = Array.from({ length: 8 }, (_, i) => ({ id: `g_${i}`, name: `Group ${i}`, color: "#3b82f6", collapsed: false }));
  const now = 1_734_020_000_000;
  const tabs: Tab[] = [];
  for (let i = 0; i < n; i++) {
    tabs.push({
      id: `t_${i}`,
      url: `https://site${i % 50}.example.com/docs/section-${i % 10}/page-${i}?q=test`,
      title: `Documentation Page ${i} — Mini Platform`,
      group: i % 3 === 0 ? groups[i % groups.length]?.id ?? null : null,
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

describe("browser sidebar & topbar publisher benchmark", () => {
  it("benchmarks sidebar buildEntries + diffEntries with realistic fresh local owner & menuCtx objects (300 tabs x 50 updates)", () => {
    let state = makeTabs(300);
    const now = 1_734_020_000_000;
    const thumbs: Record<string, string> = {};
    for (let i = 0; i < 40; i++) thumbs[`t_${i}`] = `data:image/jpeg;base64,${"A".repeat(12_000)}`;
    const enginesList: NonNullable<EntryEnv["engines"]>["engines"] = [
      { id: "system", label: "Built-in", family: "webkit", builtIn: true, installed: true, downloaded: true, available: true },
      { id: "chromium", label: "Chromium", family: "chromium", builtIn: false, installed: true, downloaded: true, available: true },
    ];
    const rules = {};
    const makeEnv = (): EntryEnv => {
      // Simulate apps/browser/src/sidebar.ts creating fresh owner + menuCtx objects on each publish
      const owners: Record<string, { instance: string; engine?: string; loading?: boolean; audible?: boolean }> = {};
      for (let i = 0; i < 20; i++) owners[`t_${i}`] = { instance: "view_1", engine: "chromium", loading: false, audible: false };
      return {
        now,
        activeId: "t_0",
        thumbs,
        owners,
        engines: { engines: enginesList, current: "chromium", rules, effective: () => "chromium" },
      };
    };

    let sent: SentEntries = new Map();
    sent = diffEntries(sent, buildEntries(state, makeEnv())).json;

    const iterations = 50;
    const t0 = performance.now();
    let totalUpserts = 0;
    for (let i = 0; i < iterations; i++) {
      const tabs = state.tabs.slice();
      const tab = tabs[5];
      if (!tab) throw new Error("Expected a sixth tab");
      tabs[5] = { ...tab, title: `Updated Title ${i}` };
      state = { ...state, tabs, rev: state.rev + 1 };
      const next = buildEntries(state, makeEnv());
      const diff = diffEntries(sent, next);
      sent = diff.json;
      totalUpserts += diff.upsert.length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.sidebar_realistic_300tabs_50",
      iterations,
      totalMs: +elapsedMs.toFixed(2),
      msPerPublish: +(elapsedMs / iterations).toFixed(3),
      totalUpserts,
    }));
    expect(totalUpserts).toBe(iterations);
  });

  it("benchmarks toolbarState() generation across 500 updates", () => {
    const base: ToolbarInput = {
      tabId: "t_1",
      url: "https://docs.example.com/guide/performance",
      title: "Performance Guide",
      web: true,
      isPrivate: false,
      agentHeld: false,
      agentDriving: false,
      canBack: true,
      canForward: false,
      loading: false,
      tabCount: 42,
      bookmarked: true,
      reader: "off",
      zoom: 1,
      engineName: "Chromium",
      downloadsBusy: 0,
      downloadsUnseen: 0,
      closedCount: 4,
      inspectable: true,
      standalone: false,
      canShare: true,
      walkthroughOn: false,
      designPick: true,
      lassoRegion: true,
      canSnooze: true,
      snoozed: [
        { id: "s1", title: "Release Notes", until: "Tomorrow" },
        { id: "s2", title: "Benchmark Report", until: "Next week" },
      ],
      hasPrivateTabs: true,
      hosted: true,
      hostedTabs: true,
      tabStrip: "auto",
      identity: { label: "Work", detail: "Work profile", kind: "project" },
    };

    const iters = 500;
    const t0 = performance.now();
    let totalItems = 0;
    for (let i = 0; i < iters; i++) {
      const s = toolbarState({ ...base, loading: i % 2 === 0, url: `https://docs.example.com/guide/p-${i}` });
      totalItems += s.items.length + s.menu.length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(JSON.stringify({
      bench: "browser.toolbar_state_500",
      iters,
      totalMs: +elapsedMs.toFixed(2),
      usPerCall: +((elapsedMs * 1000) / iters).toFixed(1),
      totalItems,
    }));
    expect(totalItems).toBeGreaterThan(0);
  });
});
