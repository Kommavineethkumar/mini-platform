import { describe, expect, it } from "vitest";
import { NOTCH_ZOOM, wheelZoom } from "../src/wheelZoom";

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
