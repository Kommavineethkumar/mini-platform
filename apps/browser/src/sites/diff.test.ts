import { describe, expect, it } from "vitest";
import { type Px, regionOf, spotIn, viewOf } from "./diff";

/** Rows of letters, one shade each. */
const px = (...rows: string[]): Px => {
  const w = rows[0]?.length ?? 0, data = new Uint8ClampedArray(w * rows.length * 4);
  rows.join("").split("").forEach((c, i) => { data.fill(c === "." ? 255 : (c.charCodeAt(0) * 37) % 200, i * 4, i * 4 + 3); data[i * 4 + 3] = 255; });
  return { w, h: rows.length, data };
};
const PAGE = ["........", ".aaaa...", "........", ".bbbbbb.", ".cc.....", "........"];
const p = (o: Record<number, string> = {}) => px(...PAGE.map((r, i) => o[i] ?? r));

describe("what a save changed on the page", () => {
  it("nothing, when the pictures are the same, or a letter's edge is a shade otherwise", () => {
    expect(regionOf(p(), p())).toBeNull();
    expect(regionOf(p(), p({ 4: ".cx....." }))).toBeNull();
  });
  it("the part that reads otherwise", () => {
    expect(regionOf(p(), p({ 3: ".bb...b." }))).toEqual({ x: 3, w: 3, y: 3, was: 1, now: 1 });
  });
  it("lines put in: only those, not all that moved down", () => {
    const more = px(...PAGE.slice(0, 2), ".nnnnn..", ".mmm....", ...PAGE.slice(2));
    expect(regionOf(p(), more)).toMatchObject({ y: 2, was: 0, now: 2 });
    expect(regionOf(more, p())).toMatchObject({ y: 2, was: 2, now: 0 });
  });
  it("leaves out what moves by itself", () => {
    const clock = p({ 1: ".zzzz..." }), later = p({ 1: ".kkkk..." });
    expect(regionOf(p(), clock, later)).toBeNull();
    expect(regionOf(p(), p({ 1: ".zzzz...", 4: ".xyz...." }), p({ 1: ".kkkk...", 4: ".xyz...." }))).toMatchObject({ y: 4, now: 1 });
  });
  it("says when it cannot tell", () => { expect(regionOf(p(), px("....", "...."))).toBe("all"); });
});

describe("what is shown of it", () => {
  const page: Px = { w: 100, h: 400, data: new Uint8ClampedArray() };
  it("a small change with the page around it, inside the page", () => {
    const v = viewOf({ x: 2, w: 6, y: 390, was: 5, now: 5 }, page, 1600, 4);
    expect(v.w).toBeGreaterThanOrEqual(280); expect(v.x).toBe(0); expect(v.y + v.h).toBeLessThanOrEqual(1600);
  });
  it("and where in it the change is", () => {
    const r = { x: 40, w: 10, y: 100, was: 2, now: 4 }, v = viewOf(r, page, 1600, 4), s = spotIn(r, v, 4);
    expect((s?.x ?? 0) * v.w + v.x).toBeCloseTo(160); expect((s?.h ?? 0) * v.h).toBeCloseTo(16);
  });
  it("a high one from its top, never higher than wide", () => {
    const v = viewOf({ x: 0, w: 100, y: 50, was: 300, now: 320 }, page, 1600, 4);
    expect(v).toMatchObject({ x: 0, w: 400, y: 184 }); expect(spotIn({ x: 0, w: 100, y: 50, was: 300, now: 320 }, v, 4)).toBeNull(); expect(v.h).toBeLessThanOrEqual(v.w);
  });
});
