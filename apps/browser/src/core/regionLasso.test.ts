import { describe, expect, it } from "vitest";
import { bigEnough, canLassoRegion, regionAsk, regionOf, regionShare } from "./regionLasso";

const bounds = { x: 0, y: 80, w: 1000, h: 600 };

describe("lasso a region (BRW-22)", () => {
  it("takes the rectangle between two corners, either way, inside the page", () => {
    expect(regionOf({ x: 100, y: 200 }, { x: 400, y: 300 }, bounds)).toEqual({ x: 100, y: 200, w: 300, h: 100 });
    expect(regionOf({ x: 400, y: 300 }, { x: 100, y: 200 }, bounds)).toEqual({ x: 100, y: 200, w: 300, h: 100 });
    expect(regionOf({ x: -50, y: 20 }, { x: 1200, y: 900 }, bounds)).toEqual({ x: 0, y: 80, w: 1000, h: 600 });
  });

  it("a click or a twitch is not a region", () => {
    expect(bigEnough({ x: 0, y: 0, w: 11, h: 300 })).toBe(false);
    expect(bigEnough({ x: 0, y: 0, w: 12, h: 12 })).toBe(true);
  });

  it("says how much of the page the region is", () => {
    expect(regionShare({ x: 0, y: 0, w: 620, h: 204 }, bounds)).toBe("62×34%");
    expect(regionShare({ x: 0, y: 0, w: 2, h: 2 }, bounds)).toBe("1×1%");
  });

  it("pictures only the person's own web pages", () => {
    expect(canLassoRegion({ url: "https://harbourline.example/" })).toBe(true);
    expect(canLassoRegion({ url: "https://harbourline.example/", private: true })).toBe(false);
    expect(canLassoRegion({ url: "https://harbourline.example/", agent: true })).toBe(false);
    expect(canLassoRegion({ url: "mini://history" })).toBe(false);
    expect(canLassoRegion(null)).toBe(false);
  });

  it("hands the Agent the picture and the page it came from, and no question", () => {
    const ask = regionAsk({ url: "https://harbourline.example/ferry", title: "Ferry" }, { mediaType: "image/png", data: "AAAA" }, "62×34%");
    expect(ask.prompt).toBe("");
    expect(ask.attachments[0]).toEqual({ kind: "image", title: "Region · harbourline.example · 62×34%", mediaType: "image/png", data: "AAAA" });
    expect(ask.attachments[1]).toMatchObject({ kind: "text", url: "https://harbourline.example/ferry" });
  });
});
