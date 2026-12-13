import { describe, expect, it } from "vitest";
import { frameRect } from "../src/webview";

describe("frameRect", () => {
  it("reads the rectangle and the frame's corner radius", () => {
    expect(frameRect({ x: "1", y: 2, w: 3, h: 4, radius: 16 })).toEqual({ x: 1, y: 2, w: 3, h: 4, radius: 16 });
  });
  it("leaves the radius out when an older shell sent none or something unusable", () => {
    expect(frameRect({ x: 1, y: 2, w: 3, h: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(frameRect({ x: 1, y: 2, w: 3, h: 4, radius: "big" })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(frameRect({ x: 1, y: 2, w: 3, h: 4, radius: Number.NaN })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
  it("never reports a negative radius", () => {
    expect(frameRect({ x: 1, y: 2, w: 3, h: 4, radius: -3 }).radius).toBe(0);
  });
});
