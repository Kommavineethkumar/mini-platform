import { describe, expect, it } from "vitest";
import { append, ColorMap, groupName, HISTORY_CAP, merge, pointOf, seriesFor, sidebarEntries } from "../src/core/model";
import { appName } from "../src/core/format";
import { snapshot } from "./fixtures";

describe("history", () => {
  it("adds a sample once, ignores a cached repeat and keeps only the newest", () => {
    let h = append([], snapshot({ t: 1000 }));
    h = append(h, snapshot({ t: 1000, cached: true }));
    expect(h).toHaveLength(1);
    for (let i = 1; i <= HISTORY_CAP + 10; i++) h = append(h, snapshot({ t: 1000 + i * 2000 }));
    expect(h).toHaveLength(HISTORY_CAP);
    expect(h[h.length - 1]!.t).toBe(1000 + (HISTORY_CAP + 10) * 2000);
  });
  it("starts a new view from the host's history, with this view's own samples winning", () => {
    const local = [pointOf(snapshot({ t: 5000 }))];
    const m = merge(local, { intervalMs: 2000, capacity: 150, samples: [{ t: 1000, cpu: 1, rssBytes: 2, g: {} }, { t: 5000, cpu: 99, rssBytes: 9, g: {} }] });
    expect(m.map((p) => p.t)).toEqual([1000, 5000]);
    expect(m[1]!.cpu).toBe(12.4);
    expect(merge([], null)).toEqual([]);
  });
});

describe("series and colours", () => {
  it("gives each group the same colour slot for as long as the view lives, the host first", () => {
    const colors = new ColorMap();
    const h = [pointOf(snapshot({ t: 1 })), pointOf(snapshot({ t: 2 }))];
    const first = seriesFor(h, snapshot(), colors, 0, (g) => g.label);
    expect(first.map((s) => [s.id, s.slot])).toEqual([["host", 0], ["webview", 1], ["engine:dev.mini.engine.chromium", 2], ["terminal", 3]]);
    // A group going away does not repaint the survivors.
    const fewer = snapshot();
    fewer.groups = fewer.groups.filter((g) => g.id !== "webview");
    const second = seriesFor(h, fewer, colors, 0, (g) => g.label);
    expect(second.find((s) => s.id === "terminal")!.slot).toBe(3);
  });
  it("folds groups past the palette into one grey series that adds them up", () => {
    const snap = snapshot();
    const extra = (i: number) => ({ ...snap.groups[0]!, id: `service:dev.x/s${i}`, kind: "service" as const, label: `s${i}`, appId: "dev.x", cpu: 1, rssBytes: 10 });
    snap.groups = [...snap.groups, extra(1), extra(2), extra(3)];
    const s = seriesFor([pointOf(snap)], snap, new ColorMap(), 1, (g) => g.label);
    expect(s.filter((x) => x.slot >= 0)).toHaveLength(5);
    const rest = s[s.length - 1]!;
    expect(rest).toMatchObject({ id: "rest", name: "Everything else", slot: -1, current: 20 });
  });
  it("names groups for people", () => {
    const [host, web, engine, term] = snapshot().groups;
    expect(groupName(host!, appName)).toBe("Mini");
    expect(groupName(web!, appName)).toBe("Web pages");
    expect(groupName({ ...web!, appId: "dev.mini.browser" }, appName)).toBe("Browser pages");
    expect(groupName(engine!, appName)).toBe("Chromium engine");
    expect(groupName(term!, appName)).toBe("Terminals");
    expect(groupName({ id: "service:dev.mini.editor/lsp", kind: "service", label: "lsp", appId: "dev.mini.editor" }, appName)).toBe("Editor helper (lsp)");
  });
});

describe("the sidebar rows", () => {
  const hist = Array.from({ length: 40 }, (_, i) => pointOf(snapshot({ t: i * 2000, totals: { cpu: i, rssBytes: 1e8 + i * 1e6, processes: 7 } })));
  it("shows processor, memory and disk, in that order, as items of this app", () => {
    const e = sidebarEntries(snapshot(), hist, 1_700_000_000_000);
    expect(e.map((x) => x.id)).toEqual(["cpu", "memory", "disk"]);
    expect(e.every((x) => x.kind === "item")).toBe(true);
    expect(e.map((x) => x.title)).toEqual(["CPU 12%", "Memory 640 MB", "Disk 2.29 GB"]);
    expect(e.map((x) => x.order)).toEqual([0, 1, 2]);
  });
  it("draws a trend of the last minute on processor and memory only, within what the host accepts", () => {
    const [cpu, mem, disk] = sidebarEntries(snapshot(), hist, 0);
    for (const s of [cpu!.spark!, mem!.spark!]) {
      expect(s.values.length).toBeGreaterThanOrEqual(2);
      expect(s.values.length).toBeLessThanOrEqual(60);
      expect(s.values.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
      expect(s.max).toBeGreaterThan(0);
    }
    expect(cpu!.spark!.values).toHaveLength(30);
    expect(disk!.spark).toBeUndefined();
  });
  it("omits the trend until there are two samples, and warns when a core is nearly full", () => {
    expect(sidebarEntries(snapshot(), [pointOf(snapshot())], 0)[0]!.spark).toBeUndefined();
    const busy = snapshot({ totals: { cpu: 95, rssBytes: 1, processes: 1 } });
    expect(sidebarEntries(busy, hist, 0)[0]!.spark!.tint).toBe("warn");
    expect(sidebarEntries(snapshot(), hist, 0)[0]!.spark!.tint).toBe("accent");
  });
  it("says it is still measuring the disk, and when the count is partial", () => {
    const measuring = snapshot();
    measuring.disk = { ...measuring.disk, scannedAt: null, categories: [], totalBytes: 0 };
    expect(sidebarEntries(measuring, hist, 0)[2]!.title).toBe("Disk measuring");
    const partial = snapshot();
    partial.disk = { ...partial.disk, partial: true };
    expect(sidebarEntries(partial, hist, 0)[2]!.subtitle).toContain("partly");
  });
});
