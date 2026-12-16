// Lines on the board land on whole device pixels on a high-density screen, so a frame's edge or the selection outline
// is crisp at 2x and 3x instead of smearing across a half pixel each side. At 1x lines keep their width.
import { describe, expect, it } from "vitest";
import { hairline } from "../src/render";

const device = (css: number, zoom: number, dpr: number) => hairline(css, zoom, dpr) * zoom * dpr;

describe("hairline", () => {
  it("keeps the width at 1x and below 2x, at any zoom", () => {
    expect(hairline(1, 1, 1)).toBe(1);
    expect(hairline(1.5, 2, 1)).toBe(0.75);
    expect(hairline(1, 1, 1.5)).toBe(1);
  });

  it("is a whole, even number of device pixels at 2x and 3x", () => {
    expect(device(1, 1, 2)).toBe(2);
    expect(device(1, 1, 3)).toBe(4);
    expect(device(1.5, 1, 2)).toBe(4);
    expect(device(1.5, 1, 3)).toBe(4);
    expect(device(2, 1, 3)).toBe(6);
    for (const zoom of [0.25, 0.5, 1.75, 4]) for (const dpr of [2, 2.5, 3]) {
      const d = device(1, zoom, dpr);
      expect(Math.abs(d - Math.round(d))).toBeLessThan(1e-9);
      expect(Math.round(d) % 2).toBe(0);
    }
  });

  it("never thins a line to nothing", () => {
    expect(device(0.25, 1, 2)).toBe(2);
  });
});
