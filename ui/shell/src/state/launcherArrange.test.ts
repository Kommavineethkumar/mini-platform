import { describe, expect, it } from "vitest";
import type { InstalledApp } from "@mini/types";
import { ARRANGE_TARGETS, appSlotsOf, arrangeOptions, dropZones, pinIndexAt, viewForSlot, zoneAt, type ArrangeContext } from "./launcherArrange";

const app = (views: { id: string; slots?: string[] }[]) => ({ manifest: { name: "Agent", views } } as unknown as InstalledApp);
const agent = app([{ id: "main" }, { id: "log", slots: ["dock", "pane"] }]);
const ctx = (o: Partial<ArrangeContext> = {}): ArrangeContext => ({ paneCount: 1, maxPanes: 3, slots: ["pane", "dock"], windows: true, ...o });
const by = (o: Partial<ArrangeContext>) => Object.fromEntries(arrangeOptions(agent, ctx(o)).map((x) => [x.id, x]));

describe("arrange options", () => {
  it("lists the four targets in shortcut order", () => {
    const o = arrangeOptions(agent, ctx());
    expect(o.map((x) => x.id)).toEqual([...ARRANGE_TARGETS]);
    expect(o.map((x) => x.shortcut)).toEqual(["1", "2", "3", "4"]);
    expect(o.map((x) => x.label)).toEqual(["Attach Right", "Split", "Dock Bottom", "Separate Window"]);
    expect(o.every((x) => x.enabled && !x.reason)).toBe(true);
  });
  it("attach replaces the focused pane when the window is full", () => {
    expect(by({ paneCount: 3, maxPanes: 3 })["attach-right"]).toMatchObject({ label: "Replace focused", enabled: true });
    expect(by({ paneCount: 2, maxPanes: 3 })["attach-right"]!.label).toBe("Attach Right");
  });
  it("split needs room for two panes", () => {
    expect(by({ maxPanes: 1 }).split).toMatchObject({ enabled: false, reason: "This window is too narrow for two panes." });
    expect(by({ maxPanes: 2 }).split!.enabled).toBe(true);
  });
  it("dock needs a view that offers the dock", () => {
    expect(by({ slots: ["pane"] })["dock-bottom"]).toMatchObject({ enabled: false, reason: "Agent cannot be shown in the dock." });
  });
  it("a separate window needs window support", () => {
    expect(by({ windows: false }).window!.enabled).toBe(false);
    expect(by({ windows: false }).window!.reason).toMatch(/extra windows/);
  });
  it("reads an app's slots from its views", () => {
    expect(appSlotsOf(agent).sort()).toEqual(["dock", "pane"]);
    expect(appSlotsOf(app([{ id: "main" }]))).toEqual(["pane"]);
    expect(viewForSlot(agent, "dock")).toBe("log");
    expect(viewForSlot(agent, "pane")).toBe("main");
    expect(viewForSlot(app([{ id: "main" }]), "dock")).toBeUndefined();
  });
});

describe("drag geometry", () => {
  it("puts the zones inside the window, apart from each other", () => {
    for (const [w, h] of [[1400, 900], [1000, 700], [640, 480]] as const) {
      const z = dropZones(w, h);
      expect(z.map((x) => x.id).sort()).toEqual([...ARRANGE_TARGETS].sort());
      for (const a of z) {
        expect(a.left).toBeGreaterThanOrEqual(0); expect(a.top).toBeGreaterThanOrEqual(0);
        expect(a.left + a.width).toBeLessThanOrEqual(w); expect(a.top + a.height).toBeLessThanOrEqual(h);
        for (const b of z) if (a !== b) expect(a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height, `${a.id} over ${b.id} at ${w}x${h}`).toBe(false);
      }
    }
  });
  it("finds the zone under the pointer", () => {
    expect(zoneAt(1300, 400, 1400, 900)).toBe("attach-right");
    expect(zoneAt(1300, 40, 1400, 900)).toBe("window");
    expect(zoneAt(400, 860, 1400, 900)).toBe("dock-bottom");
    expect(zoneAt(560, 600, 1400, 900)).toBe("split");
    expect(zoneAt(400, 200, 1400, 900)).toBeNull();
  });
  it("finds the place among the pins", () => {
    const tiles = [0, 1, 2].map((i) => ({ left: i * 110, top: 0, width: 104, height: 96 }));
    expect(pinIndexAt(tiles, 130, 40, true)).toBe(1);
    expect(pinIndexAt(tiles, 200, 40, true)).toBe(1);
    expect(pinIndexAt(tiles, 130, 40, false)).toBe(1);
    expect(pinIndexAt(tiles, 200, 40, false)).toBe(2);
    expect(pinIndexAt(tiles, 300, 40, false)).toBe(3);
    expect(pinIndexAt(tiles, 107, 40, true)).toBeNull();
    expect(pinIndexAt(tiles, 50, 200, true)).toBeNull();
  });
});
