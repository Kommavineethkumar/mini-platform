// @vitest-environment happy-dom
// Apps that grow, the shell's side (state/growStore.ts): nothing is noted with the lab off, opens and focus time are noted on this
// device while on (never while locked or with app use counting off), turning the lab back on never counts the gap as unused, and
// "Start over" deletes the record.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { GROW_KEY } from "./grow";
import { __resetGrowForTests, forgetGrow, growPreview, growState, growStep, growTiles, snoozeGrowNudge, wireGrow } from "./growStore";
import { labGrow } from "./labs";
import { protection } from "./lock";
import type { ShellLayout } from "./layout";
import { apps, focusedId, layout } from "./store";
import { recordOpen, recordWidgetUse, usageInfo } from "./usage";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 9, 10, 0).getTime();
const app = (id: string, name: string, views = 1) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: Array.from({ length: views }, () => ({ id: "main", title: name, slots: ["pane"] })) } }) as never;
const stored = () => { const s = localStorage.getItem(GROW_KEY); return s ? JSON.parse(s) : null; };
const focusOn = (appId: string) => {
  const l: ShellLayout = { mode: 1, items: [{ id: "p1", appId, viewId: "main", slot: "pane" }] };
  layout.value = l;
  focusedId.value = "p1";
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  localStorage.clear();
  vi.spyOn(api, "usageRecord").mockResolvedValue({ recorded: true });
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.sync", "Sync", 0)];
  layout.value = { mode: 1, items: [] };
  focusedId.value = null;
  usageInfo.value = { enabled: true, proactive: true, windowDays: 7, apps: [] };
  protection.value = null;
  labGrow.value = false;
  __resetGrowForTests();
});
afterEach(() => { __resetGrowForTests(); labGrow.value = false; vi.restoreAllMocks(); vi.useRealTimers(); });

describe("noting use", () => {
  it("notes nothing and shows no tiles while the lab is off", () => {
    wireGrow();
    recordOpen("dev.mini.notes");
    focusOn("dev.mini.notes");
    growStep(NOW + 30_000, true);
    expect(localStorage.getItem(GROW_KEY)).toBeNull();
    expect(growTiles.value.size).toBe(0);
  });

  it("notes opens and focus time on this device while on, and the tile says so", () => {
    labGrow.value = true;
    wireGrow();
    expect(stored()?.known).toEqual(["dev.mini.files", "dev.mini.notes", "dev.mini.sync"]);
    for (let i = 0; i < 4; i++) recordOpen("dev.mini.notes");
    focusOn("dev.mini.notes");
    growStep(NOW, true);
    for (let m = 1; m <= 10; m++) growStep(NOW + m * 60_000, true);
    const rec = stored()?.apps["dev.mini.notes"];
    expect(rec.days[0][1]).toBe(4);
    expect(rec.days[0][2]).toBe(600);
    expect(growTiles.value.get("dev.mini.notes")?.sentence).toBe("Medium because you opened it 4 times and used it for about 10 minutes in the last 30 days.");
    expect(growTiles.value.get("dev.mini.files")?.size).toBe(1);
    expect(growTiles.value.get("dev.mini.sync")?.stage).toBe("still");
    // The record holds ids and numbers only.
    expect(JSON.stringify(stored())).not.toContain("Notes");
  });

  it("notes nothing while Mini is locked, with app use counting off, or while the window is in the background", () => {
    labGrow.value = true;
    wireGrow();
    focusOn("dev.mini.notes");
    growStep(NOW, false);
    growStep(NOW + 60_000, false);
    expect(stored()?.apps["dev.mini.notes"].days).toEqual([]);
    protection.value = { state: "locked" } as never;
    recordOpen("dev.mini.notes");
    growStep(NOW + 70_000, true);
    growStep(NOW + 100_000, true);
    expect(stored()?.apps["dev.mini.notes"].days).toEqual([]);
    protection.value = null;
    usageInfo.value = { enabled: false, proactive: true, windowDays: 7, apps: [] };
    recordOpen("dev.mini.notes");
    growStep(NOW + 120_000, true);
    growStep(NOW + 180_000, true);
    expect(stored()?.apps["dev.mini.notes"].days).toEqual([]);
  });

  it("starts watching when the lab is first turned on, not when Mini started", () => {
    wireGrow();
    vi.setSystemTime(NOW + 3 * DAY);
    labGrow.value = true;
    expect(stored()?.since).toBe(NOW + 3 * DAY);
    expect(stored()?.apps["dev.mini.notes"].seen).toBe(NOW + 3 * DAY);
  });

  it("turning the lab off and on later never counts the gap as unused", () => {
    labGrow.value = true;
    wireGrow();
    labGrow.value = false;
    vi.setSystemTime(NOW + 60 * DAY);
    labGrow.value = true;
    expect(stored()?.since).toBe(NOW + 60 * DAY);
    expect(growTiles.value.get("dev.mini.notes")?.stage).toBe("growing");
  });

  it("runs no timers and no focus or visibility listeners with the lab off, and stops them again when it goes off", () => {
    const added = vi.spyOn(window, "addEventListener");
    wireGrow();
    expect(vi.getTimerCount()).toBe(0);
    expect(added.mock.calls.some(([t]) => t === "focus" || t === "blur")).toBe(false);
    labGrow.value = true;
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    expect(added.mock.calls.some(([t]) => t === "focus")).toBe(true);
    const removed = vi.spyOn(window, "removeEventListener");
    labGrow.value = false;
    expect(vi.getTimerCount()).toBe(0);
    expect(removed.mock.calls.some(([t]) => t === "focus")).toBe(true);
    // Going on again after off watches again, once.
    labGrow.value = true;
    labGrow.value = false;
    labGrow.value = true;
    const on = vi.getTimerCount();
    labGrow.value = false;
    expect(on).toBeGreaterThan(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("Not now quiets a wilted app's nudge, and Start over deletes the record", () => {
    labGrow.value = true;
    wireGrow();
    vi.setSystemTime(NOW + 50 * DAY);
    __resetGrowForTests();
    wireGrow();
    expect(growTiles.value.get("dev.mini.notes")).toMatchObject({ stage: "wilted", nudge: true });
    snoozeGrowNudge("dev.mini.notes");
    expect(growTiles.value.get("dev.mini.notes")?.nudge).toBe(false);
    expect(growTiles.value.get("dev.mini.files")?.nudge).toBe(true);
    forgetGrow();
    expect(growState.value.since).toBe(NOW + 50 * DAY);
    expect(growTiles.value.get("dev.mini.files")?.stage).toBe("growing");
    // Nothing was removed, turned off or hidden.
    expect(apps.value.map((a) => a.id)).toEqual(["dev.mini.notes", "dev.mini.files", "dev.mini.sync"]);
    expect(apps.value.every((a) => a.enabled)).toBe(true);
  });

  it("counts a widget used toward its app while on, and nothing with the lab off, while locked or with counting off", () => {
    wireGrow();
    recordWidgetUse("dev.mini.notes");
    expect(localStorage.getItem(GROW_KEY)).toBeNull();
    labGrow.value = true;
    for (let i = 0; i < 12; i++) recordWidgetUse("dev.mini.notes");
    expect(stored()?.apps["dev.mini.notes"].days).toEqual([[new Date(NOW).setHours(0, 0, 0, 0), 0, 0, 12]]);
    expect(growTiles.value.get("dev.mini.notes")?.sentence).toBe("Medium because you used its widgets 12 times in the last 30 days.");
    protection.value = { state: "locked" } as never;
    recordWidgetUse("dev.mini.notes");
    protection.value = null;
    usageInfo.value = { enabled: false, proactive: true, windowDays: 7, apps: [] };
    recordWidgetUse("dev.mini.notes");
    expect(stored()?.apps["dev.mini.notes"].days[0][3]).toBe(12);
    // Nothing about a widget goes to the host: it keeps no widget counter.
    expect(api.usageRecord).not.toHaveBeenCalled();
  });

  it("previews the tiles weeks ahead without noting or storing anything", () => {
    labGrow.value = true;
    wireGrow();
    for (let i = 0; i < 4; i++) recordOpen("dev.mini.notes");
    const before = localStorage.getItem(GROW_KEY);
    expect(growPreview(0)).toBe(growTiles.value);
    const ahead = growPreview(8);
    expect(ahead.get("dev.mini.files")).toMatchObject({ stage: "wilted", nudge: false });
    expect(ahead.get("dev.mini.files")?.sentence).toBe("Would be small and wilted in 8 weeks if it stays unopened: unused for 8 weeks by then.");
    expect(ahead.get("dev.mini.notes")?.stage).toBe("growing");
    expect(localStorage.getItem(GROW_KEY)).toBe(before);
    expect(growTiles.value.get("dev.mini.files")?.stage).toBe("growing");
    labGrow.value = false;
    expect(growPreview(4).size).toBe(0);
  });
});
