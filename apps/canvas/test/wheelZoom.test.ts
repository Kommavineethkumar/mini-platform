import { describe, expect, it } from "vitest";
import { NOTCH_ZOOM, restAtActual, wheelZoom } from "../src/wheelZoom";

describe("one turn of the wheel with Ctrl", () => {
  it("is a fifth closer or further for each notch on Windows, not 2.7 times", () => {
    expect(wheelZoom(-100, "windows")).toBeCloseTo(NOTCH_ZOOM);
    expect(wheelZoom(100, "windows")).toBeCloseTo(1 / NOTCH_ZOOM);
    expect(wheelZoom(-1200, "windows")).toBeCloseTo(NOTCH_ZOOM ** 3);
  });
  it("keeps a pinch on a touchpad as it was, and every other system", () => {
    expect(wheelZoom(-4, "windows")).toBeCloseTo(Math.exp(0.04));
    for (const p of ["mac", "linux"] as const) expect(wheelZoom(-100, p)).toBeCloseTo(Math.exp(1));
  });
});

it("rests at 100% when it passes near from further away, and lets go of it at once when it began there", () => {
  for (const z of [0.97, 1, 1.03]) { expect(restAtActual(z, 0.5)).toBe(1); expect(restAtActual(z, 2)).toBe(1); expect(restAtActual(z, 1)).toBe(z); }
  for (const z of [0.9, 1.1]) expect(restAtActual(z, 0.5)).toBe(z);
});
