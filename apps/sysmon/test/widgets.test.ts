import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import { groupsWidget, summaryWidget } from "../src/core/widgets";
import { snapshot } from "./fixtures";

const hist = (n: number) => ({ intervalMs: 2000, capacity: 150, samples: Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000_000 + i * 2000, cpu: i % 7, rssBytes: 1e8, g: {} })) });

describe("Dashboard widgets", () => {
  it("System use is a valid area chart of the last 60 samples with the totals in the subtitle", () => {
    const w = summaryWidget(snapshot(), hist(100));
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "chart", chart: "area", title: "System use" });
    expect(w.series![0].points).toHaveLength(60);
    expect(w.subtitle).toBe("Running smoothly · 640 MB memory · 2.29 GB on disk");
    expect(w).toMatchObject({ value: 12.4, unit: "%", caption: "Running smoothly" });
  });
  it("System use draws the last minutes only, not the hours before them when nobody looked", () => {
    const s = snapshot(), old = Array.from({ length: 40 }, (_, i) => ({ t: s.t - (5 * 3600 - i * 60) * 1000, cpu: 90, rssBytes: 1e8, g: {} })), now = [30, 0].map((ago) => ({ t: s.t - ago * 1000, cpu: 3, rssBytes: 1e8, g: {} }));
    const w = summaryWidget(s, { ...hist(0), samples: [...old, ...now] });
    expect(w.series![0].points).toEqual([["30 s ago", 3], ["now", 3]]);
  });
  it("System use carries a glance for the top bar: short, with the CPU figure", () => {
    const w = summaryWidget(snapshot(), hist(10));
    expect(w.glance).toEqual({ text: "CPU 12%", icon: "cpu" });
    expect(w.glance!.text!.length).toBeLessThanOrEqual(24);
  });
  it("System use says in words when Mini is busy, and why", () => {
    const s = snapshot();
    const w = summaryWidget({ ...s, totals: { ...s.totals, cpu: 92 } }, hist(10));
    expect(checkWidgetData(w)).toBeNull();
    expect(w.glance).toEqual({ text: "Busy, CPU 92%", icon: "cpu", tint: "warn" });
    expect(w.caption).toBe("The processor is working hard.");
    expect(w.subtitle).toMatch(/^Busy · /);
  });
  it("System use opens Diagnostics on the caches once they are worth clearing, and never clears them itself", () => {
    const s = snapshot();
    const at = (clearableBytes: number, scannedAt: number | null = 1) => summaryWidget({ ...s, disk: { ...s.disk, scannedAt, categories: s.disk.categories.map((c) => (c.id === "caches" ? { ...c, clearableBytes } : c)) } }, hist(5));
    const free = at(380 * 1024 * 1024);
    expect(free.footer).toEqual({ text: "Free up 380 MB of disk", open: { app: "dev.mini.sysmon", view: "diagnostics", params: { show: "caches" } } });
    for (const w of [at(20 * 1024 * 1024), at(380 * 1024 * 1024, null)]) expect(w.footer).toEqual({ text: "Open diagnostics", open: { app: "dev.mini.sysmon", view: "diagnostics" } });
    expect(JSON.stringify([free, manifest.widgets])).not.toContain("sysmon.cache.clear");
    for (const w of manifest.widgets) expect(checkWidgetData(w.preview)).toBeNull();
  });
  it("still draws something valid with no history, and says when the disk is not counted", () => {
    const s = snapshot();
    s.disk = { ...s.disk, scannedAt: null, totalBytes: 0, categories: [] };
    const w = summaryWidget(s, hist(0));
    expect(checkWidgetData(w)).toBeNull();
    expect(w.series![0].points.length).toBeGreaterThanOrEqual(2);
    expect(w.subtitle).toContain("disk measuring");
  });
  it("Memory use lists at most five parts, largest memory first, each opening the diagnostics", () => {
    const s = snapshot();
    for (let i = 0; i < 4; i++) s.groups.push({ ...s.groups[0], id: `service:dev.x/${i}`, kind: "service", label: `s${i}`, appId: "dev.x", rssBytes: (i + 1) * 1024 * 1024 });
    const w = groupsWidget(s);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items).toHaveLength(5);
    expect(w.items![0]).toMatchObject({ id: "engine:dev.mini.engine.chromium", title: "Chromium engine", badge: "350 MB" });
    expect(w.items!.map((i) => i.badge)).toEqual(["350 MB", "180 MB", "60 MB", "50 MB", "4 MB"]);
    expect(w.items![0].open).toEqual({ app: "dev.mini.sysmon", view: "diagnostics" });
    expect(w.items![0].subtitle).toBe("2.8% processor");
  });
});
