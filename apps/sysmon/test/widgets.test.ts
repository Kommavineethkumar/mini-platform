import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { groupsWidget, summaryWidget } from "../src/core/widgets";
import { snapshot } from "./fixtures";

const hist = (n: number) => ({ intervalMs: 2000, capacity: 150, samples: Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000_000 + i * 2000, cpu: i % 7, rssBytes: 1e8, g: {} })) });

describe("Dashboard widgets", () => {
  it("System use is a valid area chart of the last 60 samples with the totals in the subtitle", () => {
    const w = summaryWidget(snapshot(), hist(100));
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "chart", chart: "area", title: "System use" });
    expect(w.series![0]!.points).toHaveLength(60);
    expect(w.subtitle).toBe("Mini: 12% CPU · 640 MB memory · 2.29 GB on disk");
    expect(w.footer!.open).toEqual({ app: "dev.mini.sysmon", view: "diagnostics" });
  });
  it("System use carries a glance for the top bar: short, with the CPU figure", () => {
    const w = summaryWidget(snapshot(), hist(10));
    expect(w.glance).toEqual({ text: "CPU 12%", icon: "cpu" });
    expect(w.glance!.text!.length).toBeLessThanOrEqual(24);
  });
  it("still draws something valid with no history, and says when the disk is not counted", () => {
    const s = snapshot();
    s.disk = { ...s.disk, scannedAt: null, totalBytes: 0, categories: [] };
    const w = summaryWidget(s, hist(0));
    expect(checkWidgetData(w)).toBeNull();
    expect(w.series![0]!.points.length).toBeGreaterThanOrEqual(2);
    expect(w.subtitle).toContain("disk measuring");
  });
  it("Biggest users lists at most five parts, largest memory first, each opening the diagnostics", () => {
    const s = snapshot();
    for (let i = 0; i < 4; i++) s.groups.push({ ...s.groups[0]!, id: `service:dev.x/${i}`, kind: "service", label: `s${i}`, appId: "dev.x", rssBytes: (i + 1) * 1024 * 1024 });
    const w = groupsWidget(s);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items).toHaveLength(5);
    expect(w.items![0]).toMatchObject({ id: "engine:dev.mini.engine.chromium", title: "Chromium engine", badge: "350 MB" });
    expect(w.items!.map((i) => i.badge)).toEqual(["350 MB", "180 MB", "60 MB", "50 MB", "4 MB"]);
    expect(w.items![0]!.open).toEqual({ app: "dev.mini.sysmon", view: "diagnostics" });
    expect(w.items![0]!.subtitle).toBe("2.8% CPU · 2 processes");
  });
});
