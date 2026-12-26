// @vitest-environment node
import { describe, expect, it } from "vitest";
import { placeCard } from "./hovercard";

const view = { w: 1000, h: 800 };
const size = { w: 224, h: 120 };
const row = { x: 8, y: 100, w: 240, h: 28 };

describe("placeCard", () => {
  it("puts the card below the row, left edges together", () => {
    expect(placeCard(row, size, [], view)).toEqual({ x: 8, y: 136 });
  });
  it("goes above when there is no room below", () => {
    expect(placeCard({ ...row, y: 740 }, size, [], view)).toEqual({ x: 8, y: 740 - 120 - 8 });
  });
  it("goes beside the row when a native page covers below and above", () => {
    expect(placeCard(row, size, [{ x: 0, y: 130, w: 240, h: 670 }, { x: 0, y: 0, w: 240, h: 92 }], view)).toEqual({ x: 256, y: 100 });
  });

  it("goes to the row's end first when asked, and under it when there is no room there", () => {
    expect(placeCard(row, size, [], view, true)).toEqual({ x: 256, y: 100 });
    expect(placeCard(row, size, [], { w: 400, h: 800 }, true)).toEqual({ x: 8, y: 136 });
  });
  it("returns null when every place overlaps a native page", () => {
    expect(placeCard(row, size, [{ x: 0, y: 0, w: 1000, h: 800 }], view)).toBeNull();
  });
  it("never leaves the window", () => {
    const p = placeCard({ x: 900, y: 100, w: 90, h: 28 }, size, [], view);
    expect(p).toEqual({ x: 1000 - 224 - 8, y: 136 });
  });
});
