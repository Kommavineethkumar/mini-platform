import { describe, expect, it } from "vitest";
import { buildChart, nearestIndex, sharedLabels } from "../src/core/chart";
import { fmtShort, fmtX, niceTicks } from "../src/core/format";

const box = { w: 300, h: 160, left: 34, right: 8, top: 8, bottom: 22 };
const s1 = { name: "Runs", points: [["Mon", 2], ["Tue", 8], ["Wed", 5], ["Thu", 10]] as [string, number][] };

describe("ticks and labels", () => {
  it("nice ticks cover the range with round steps", () => {
    expect(niceTicks(0, 10, 5)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(0, 87, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(3, 3)).toContain(3);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
    const t = niceTicks(-5, 12, 4); expect(t[0]).toBeLessThanOrEqual(-5); expect(t[t.length - 1]).toBeGreaterThanOrEqual(12);
  });
  it("short numbers move up a unit when they round to 1000 of the smaller one", () => {
    expect(fmtShort(999_999)).toBe("1M"); expect(fmtShort(-999_960)).toBe("-1M"); expect(fmtShort(999_999_999)).toBe("1B");
    expect(fmtShort(999_949)).toBe("999.9k"); expect(fmtShort(1e9)).toBe("1B");
  });
  it("short numbers", () => { expect(fmtShort(950)).toBe("950"); expect(fmtShort(12_300)).toBe("12.3k"); expect(fmtShort(2_500_000)).toBe("2.5M"); });
  it("x labels: strings pass through, timestamps become dates", () => {
    expect(fmtX("Mon")).toBe("Mon");
    expect(fmtX(1730000000000)).toMatch(/\w/);
    expect(fmtX(5)).toBe("5");
  });
});

describe("buildChart", () => {
  it("lines: one point per label inside the plot area, y inverted", () => {
    const g = buildChart([s1], "line", box);
    expect(g.empty).toBe(false);
    const pts = g.lines[0].pts;
    expect(pts).toHaveLength(4);
    expect(pts[0].x).toBe(34); expect(pts[3].x).toBe(292);
    expect(pts[3].y).toBeLessThan(pts[0].y);
    expect(pts.every((p) => p.y >= 8 && p.y <= 138)).toBe(true);
    expect(g.lines[0].d.startsWith("M34")).toBe(true);
  });
  it("areas close down to the baseline", () => {
    const g = buildChart([s1], "area", box);
    expect(g.lines[0].area.endsWith("Z")).toBe(true);
    expect(g.baseline).toBeGreaterThan(g.lines[0].pts[0].y);
  });
  it("bars start at zero and stay inside their slot", () => {
    const g = buildChart([s1], "bar", box);
    expect(g.bars).toHaveLength(4);
    expect(g.ticks[0].value).toBe(0);
    for (const b of g.bars) { expect(b.h).toBeGreaterThan(0); expect(b.y + b.h).toBeCloseTo(g.baseline, 0); expect(b.x).toBeGreaterThanOrEqual(34); expect(b.x + b.w).toBeLessThanOrEqual(300 - 8 + 1); }
    expect(g.bars[3].h).toBeGreaterThan(g.bars[0].h);
  });
  it("negative values hang below the baseline", () => {
    const g = buildChart([{ name: "d", points: [["a", -4], ["b", 6]] }], "bar", box);
    const neg = g.bars.find((b) => b.value < 0)!;
    expect(neg.y).toBeCloseTo(g.baseline, 0);
  });
  it("several series share one label axis", () => {
    const s2 = { name: "B", points: [["Tue", 1], ["Fri", 3]] as [string, number][] };
    expect(sharedLabels([s1, s2]).map((l) => l.key)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
    const g = buildChart([s1, s2], "line", box);
    expect(g.lines).toHaveLength(2);
    expect(g.lines[1].pts.map((p) => p.label)).toEqual(["Tue", "Fri"]);
  });
  it("a single point sits in the middle; no data is empty", () => {
    const g = buildChart([{ name: "x", points: [["a", 3]] }], "line", box);
    expect(g.lines[0].pts[0].x).toBeCloseTo(34 + (300 - 42) / 2, 0);
    expect(buildChart([], "line", box).empty).toBe(true);
  });
  it("picks at most about six x labels, always the first and last", () => {
    const many = { name: "m", points: Array.from({ length: 40 }, (_, i) => [`d${i}`, i] as [string, number]) };
    const g = buildChart([many], "line", box);
    expect(g.xTicks.length).toBeLessThanOrEqual(6);
    expect(g.xTicks[0].label).toBe("d0"); expect(g.xTicks[g.xTicks.length - 1].label).toBe("d39");
  });
  it("finds the nearest point to the pointer", () => {
    const g = buildChart([s1], "line", box);
    expect(nearestIndex(g, 0)).toBe(0); expect(nearestIndex(g, 1000)).toBe(3); expect(nearestIndex(g, 34 + 258 / 3 + 3)).toBe(1);
  });
});
