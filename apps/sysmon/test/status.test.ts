import { describe, expect, it } from "vitest";
import { statusLine } from "../src/core/status";
import { snapshot } from "./fixtures";

const at = (cpu: number, rssBytes = 640 * 1024 * 1024) => { const s = snapshot(); s.totals = { ...s.totals, cpu, rssBytes }; return statusLine(s); };

describe("sidebar status line", () => {
  it("is short enough for the footer in every case the host accepts", () => {
    for (const [c, m] of [[0, 0], [0.4, 1024], [12.4, 640 * 1024 ** 2], [240, 12.5 * 1024 ** 3], [9999, 1023 * 1024 ** 4]] as const) {
      const d = at(c, m);
      expect(d.text.length, d.text).toBeLessThanOrEqual(24);
      expect(d.progress).toBeGreaterThanOrEqual(0);
      expect(d.progress).toBeLessThanOrEqual(1);
    }
  });
  it("tints a busy Mini and fills the bar at one full core", () => {
    expect(at(10).tint).toBeUndefined();
    expect(at(85).tint).toBe("warn");
    expect(at(200).tint).toBe("danger");
    expect(at(200).progress).toBe(1);
  });
  it("survives a broken reading", () => {
    const d = at(Number.NaN);
    expect(d.text).toBe("CPU 0% · 640 MB");
    expect(d.progress).toBe(0);
  });
  it("says Mini only, and opens the diagnostics from its menu", () => {
    const d = at(12);
    expect(d.tooltip).toMatch(/Only Mini is measured/);
    expect(d.menu).toEqual([{ id: "diagnostics", label: "Open Diagnostics", view: "diagnostics" }]);
  });
});
