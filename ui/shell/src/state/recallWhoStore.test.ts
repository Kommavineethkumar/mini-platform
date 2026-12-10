// @vitest-environment happy-dom
// Half-remembered, who, the shell's side (state/layoutRecallStore.ts): a layout that stands is recorded with who put each
// view on screen, from the host's intent stamp only, and an entry recorded now marks the rest as the person's own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { emptyHistory } from "./layoutHistory";
import { RECALL_DWELL_MS, RECALL_KEY } from "./layoutRecall";
import { __resetRecallForTests, wireLayoutRecall } from "./layoutRecallStore";
import { labRecall } from "./labs";
import { apps, layout, layoutHistory, toasts, winW } from "./store";

const v = (id: string, appId: string, params?: unknown): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const stored = () => { const s = localStorage.getItem(RECALL_KEY); return s ? JSON.parse(s).entries as { who?: boolean; panes: { appId: string; by?: string }[] }[] : null; };
const stand = (l: ShellLayout) => { layout.value = l; vi.advanceTimersByTime(RECALL_DWELL_MS + 10); };
const NOW = new Date(2026, 11, 9, 15, 0).getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("dev.mini.agent", "Agent")];
  layout.value = { mode: 1, items: [] };
  layoutHistory.value = emptyHistory;
  __resetRecallForTests();
});
afterEach(() => { __resetRecallForTests(); labRecall.value = false; apps.value = []; vi.useRealTimers(); });

describe("who, recorded", () => {
  it("keeps the intent's sender and nothing for the person's own view; nothing at all with the lab off", () => {
    wireLayoutRecall();
    const l: ShellLayout = { mode: 2, items: [v("w", "browser", { url: "https://atlas.example.com/", intent: "open.url", from: "dev.mini.agent", data: { url: "x" } }), v("n", "notes")] };
    stand(l);
    expect(stored()).toBeNull();
    labRecall.value = true;
    wireLayoutRecall();
    stand({ mode: 1, items: [] });
    stand(l);
    const e = stored();
    expect(e).toHaveLength(1);
    expect(e?.[0]?.who).toBe(true);
    expect(e?.[0]?.panes.map((p) => p.by)).toEqual(["dev.mini.agent", undefined]);
  });
});
