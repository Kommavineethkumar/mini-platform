import { describe, expect, it } from "vitest";
import { bigEnough, canLassoRegion, regionAsk, regionCapture, regionFraction, regionOf, regionShare, regionText, regionTextScript } from "./regionLasso";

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

  it("finds the region in the page as shares of the page area, so zoom does not matter", () => {
    expect(regionFraction({ x: 120, y: 308, w: 620, h: 204 }, bounds)).toEqual({ x: 0.12, y: 0.38, w: 0.62, h: 0.34 });
    expect(regionFraction({ x: -10, y: 0, w: 5000, h: 10 }, bounds)).toEqual({ x: 0, y: 0, w: 1, h: 0.0167 });
  });

  it("the page script is one expression with only numbers put in it", () => {
    const js = regionTextScript({ x: 0.1, y: 0.2, w: Number.NaN, h: 9 }, 50);
    expect(js).toContain("L = 0.1 * W");
    expect(js).toContain("R = L + 0 * W");
    expect(js).toContain("B = T + 1 * H");
    expect(js).toContain("MAX = 50");
    expect(js).toContain(String.raw`/\S/.test(t.data)`);
    // It parses as a function body (the engine evaluates it as an expression).
    expect(() => new Function(`return ${js};`)).not.toThrow();
  });

  it("takes only text back from the page, tidied and cut", () => {
    expect(regionText(42)).toBe("");
    expect(regionText({ text: "x" })).toBe("");
    expect(regionText("  a  \r\n\n\n\nb \n")).toBe("a\n\nb");
    expect(regionText("abcdef", 3)).toBe("abc");
  });

  it("hands Notes a clip citing the page, naming the tab only for the person's own tab", () => {
    expect(regionCapture({ id: "t1", url: "https://harbourline.example/ferry?x=1", title: "", private: false, agent: false }, "Departs 09:40")).toEqual({
      capture: { url: "https://harbourline.example/ferry?x=1", title: "harbourline.example", selection: "Departs 09:40", app: "Browser", prefer: "clip" },
      kinFrom: "t1", kinPage: "https://harbourline.example/ferry",
    });
    expect(regionCapture({ id: "t1", url: "https://h.example/", title: "H", private: false, agent: true }, "x")).toEqual({ capture: expect.objectContaining({ selection: "x" }) });
  });
});
