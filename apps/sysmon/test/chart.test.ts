import { describe, expect, it } from "vitest";
import { areaPath, lastN, linePath, nearestIndex, niceMax, ticks, xAt, yAt, type Box } from "../src/core/chart";

const B: Box = { w: 200, h: 100, left: 40, right: 10, top: 10, bottom: 20 }; // inner 150 x 70

describe("chart geometry", () => {
  it("ends an axis on a round number, never below the floor", () => {
    expect(niceMax(0, 10)).toBe(10);
    expect(niceMax(3, 10)).toBe(10);
    expect(niceMax(11)).toBe(20);
    expect(niceMax(23)).toBe(40);
    expect(niceMax(41)).toBe(60);
    expect(niceMax(96)).toBe(100);
    expect(niceMax(300 * 1024 * 1024, 64 * 1024 * 1024)).toBeGreaterThanOrEqual(300 * 1024 * 1024);
  });
  it("spaces ticks evenly from zero", () => {
    expect(ticks(100)).toEqual([0, 25, 50, 75, 100]);
    expect(ticks(10, 2)).toEqual([0, 5, 10]);
  });
  it("maps samples into the inner box and clamps values", () => {
    expect(xAt(B, 0, 5)).toBe(40);
    expect(xAt(B, 4, 5)).toBe(190);
    expect(xAt(B, 0, 1)).toBe(190);
    expect(yAt(B, 0, 100)).toBe(80);
    expect(yAt(B, 100, 100)).toBe(10);
    expect(yAt(B, 500, 100)).toBe(10);
    expect(yAt(B, -5, 100)).toBe(80);
    expect(Number.isFinite(yAt(B, 0, 0))).toBe(true);
  });
  it("draws a line that breaks at gaps and an area closed on the baseline", () => {
    expect(linePath(B, [0, 100], 100)).toBe("M40 80L190 10");
    expect(linePath(B, [0, null, 100], 100)).toBe("M40 80M190 10");
    expect(linePath(B, [], 100)).toBe("");
    const a = areaPath(B, [0, 100], 100);
    expect(a.startsWith("M40 80")).toBe(true);
    expect(a.endsWith("Z")).toBe(true);
    expect(areaPath(B, [5], 100)).toBe("");
  });
  it("finds the sample under a pointer", () => {
    expect(nearestIndex(B, 0, 5)).toBe(0);
    expect(nearestIndex(B, 40, 5)).toBe(0);
    expect(nearestIndex(B, 115, 5)).toBe(2);
    expect(nearestIndex(B, 999, 5)).toBe(4);
    expect(nearestIndex(B, 100, 1)).toBe(0);
  });
  it("pads a short history on the left so the line ends at the right edge", () => {
    expect(lastN([1, 2], 4)).toEqual([null, null, 1, 2]);
    expect(lastN([1, 2, 3, 4, 5], 3)).toEqual([3, 4, 5]);
  });
});
