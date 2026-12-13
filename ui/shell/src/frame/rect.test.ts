import { describe, expect, it } from "vitest";
import { bottomRadius, bottomRadiusFromCss, computePageInset, intersects, predictPageBounds, sameRect, toWindowRect } from "./rect";

const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });

describe("iframe rect → window rect", () => {
  it("rounds edges, not sizes", () => {
    expect(toWindowRect(box(248.4, 84.5, 600.2, 400.4))).toEqual({ x: 248, y: 85, w: 601, h: 400 });
    // two panes split by an 8 px grip stay exactly 8 px apart
    const a = toWindowRect(box(248, 84, 511.3, 700)), b = toWindowRect(box(248 + 511.3 + 8, 84, 511.3, 700));
    expect(b.x - (a.x + a.w)).toBe(8);
  });
  it("applies the shell's own zoom", () => {
    expect(toWindowRect(box(200, 40, 400, 300), 1.25)).toEqual({ x: 250, y: 50, w: 500, h: 375 });
    expect(toWindowRect(box(200, 40, 400, 300), 0)).toEqual({ x: 200, y: 40, w: 400, h: 300 });
    expect(toWindowRect(box(200, 40, 400, 300), Number.NaN)).toEqual({ x: 200, y: 40, w: 400, h: 300 });
  });
  it("never reports a negative size", () => {
    expect(toWindowRect({ left: 10, top: 10, right: 5, bottom: 5 })).toEqual({ x: 10, y: 10, w: 0, h: 0 });
  });
  it("compares and intersects", () => {
    expect(sameRect({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4 })).toBe(true);
    expect(sameRect({ x: 1, y: 2, w: 3, h: 4 }, null)).toBe(false);
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
  });
});

describe("bottomRadius", () => {
  const st = (l: string, r: string) => ({ borderBottomLeftRadius: l, borderBottomRightRadius: r });
  it("takes the smaller bottom corner, at the shell's zoom", () => {
    expect(bottomRadius(st("16px", "16px"))).toBe(16);
    expect(bottomRadius(st("16px", "4px"))).toBe(4);
    expect(bottomRadius(st("16px", "16px"), 1.25)).toBe(20);
  });
  it("is 0 for a square, empty or percentage radius", () => {
    expect(bottomRadius(st("0px", "16px"))).toBe(0);
    expect(bottomRadius(st("", ""))).toBe(0);
    expect(bottomRadius(st("50%", "50%"))).toBe(0);
  });
});

describe("bottomRadiusFromCss", () => {
  it("parses single, 2-value, 3-value, and 4-value border-radius shorthands with zoom", () => {
    expect(bottomRadiusFromCss("0")).toBe(0);
    expect(bottomRadiusFromCss(undefined)).toBe(0);
    expect(bottomRadiusFromCss("14px")).toBe(14);
    expect(bottomRadiusFromCss("14px", 1.5)).toBe(21);
    expect(bottomRadiusFromCss("0 0 14px 14px")).toBe(14);
    expect(bottomRadiusFromCss("0 0 4px 14px")).toBe(4);
    expect(bottomRadiusFromCss("0 0 14px 0")).toBe(0);
    expect(bottomRadiusFromCss("12px 8px")).toBe(8);
    expect(bottomRadiusFromCss("12px 10px 6px")).toBe(6);
    expect(bottomRadiusFromCss("14.5px")).toBe(15);
  });
});

describe("computePageInset & predictPageBounds (0-hop native placement)", () => {
  it("predicts exact native page bounds and bottom radius from cached inset", () => {
    const inset = computePageInset("wv_1", { x: 252, y: 80, w: 1185, h: 817 }, { x: 252, y: 48, w: 1185, h: 849 });
    expect(inset).toEqual({ pageId: "wv_1", left: 0, top: 32, right: 0, bottom: 0 });
    expect(predictPageBounds({ x: 3, y: 48, w: 1434, h: 849, radius: 14 }, inset)).toEqual({
      x: 3, y: 80, w: 1434, h: 817, radius: 14,
    });
    // Non-flush right inset zeroes bottom radius
    const splitInset = computePageInset("wv_1", { x: 252, y: 80, w: 800, h: 817 }, { x: 252, y: 48, w: 1185, h: 849 });
    expect(predictPageBounds({ x: 3, y: 48, w: 1434, h: 849, radius: 14 }, splitInset)?.radius).toBe(0);
    // Collapsed box returns null
    expect(predictPageBounds({ x: 3, y: 48, w: 10, h: 20, radius: 14 }, inset)).toBeNull();
  });
});
