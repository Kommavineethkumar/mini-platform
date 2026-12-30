import { encodeQr } from "@mini/kit/src/qr";
import { describe, expect, it } from "vitest";
import { CORNERS, type Design, designOf, drawingOf, drawingSvg, mended, readingOf, SHAPES, SIGN_NAMES, styledQr } from "../src/design";
import { PAIRS } from "../src/Look";
import { readDrawing } from "./read";

const PICTURE = "data:image/png;base64,iVBORw0KGgo=";
const TEXTS = ["https://example.com", "WIFI:T:WPA;S:Home;P:correct horse battery;;", `https://example.com/menu?${"x".repeat(70)}`, "Grüße, नमस्ते 😀"];

describe("a code with a look of its own", () => {
  it("reads back as what was put in, for every shape, corner and middle", () => {
    let i = 0;
    for (const text of TEXTS) for (const shape of SHAPES) for (const corners of CORNERS) for (const middle of [{}, { sign: SIGN_NAMES[i++ % SIGN_NAMES.length] }, { picture: PICTURE }] as Design[]) {
      const words = i % 2 ? "Scan me" : "", d = designOf({ shape, corners, words, ...middle }), made = styledQr(text, d);
      expect(readDrawing(drawingOf(made, d), made.qr.size, !!words), JSON.stringify({ text, shape, corners, middle, words })).toBe(text);
    }
  }, 30_000);
  it("leaves the middle free for a picture, and says so when the text leaves no room for one", () => {
    const { qr, hole } = styledQr("https://example.com", { sign: "heart" });
    expect(hole).toBeGreaterThanOrEqual(5); expect(qr.level).toMatch(/[HQM]/); expect(qr.version).toBeLessThanOrEqual(6);
    expect(() => styledQr("x".repeat(200), { sign: "heart" })).toThrow(expect.objectContaining({ code: "invalid_input", message: expect.stringContaining("too much in this code for a picture") }));
    expect(styledQr("x".repeat(200), { shape: "dots" }).hole).toBe(0);
  });
  it("draws a plain code exactly as before", () => {
    expect(styledQr("https://example.com", undefined).qr).toEqual(encodeQr("https://example.com"));
  });
  it("writes words so that they cannot be read as markup", () => {
    const d = designOf({ words: "<b>&\"Tea\"" }), svg = drawingSvg(drawingOf(styledQr("a", d), d), "T<");
    expect(svg).toContain("&lt;b&gt;&amp;&quot;Tea&quot;"); expect(svg).toContain("<title>T&lt;</title>"); expect(svg).not.toContain("<b>");
  });
});

describe("whether a phone can read the colours", () => {
  it("is fine with every pair that is offered", () => { for (const p of PAIRS) expect(readingOf(p).state, p.name).toBe("good"); });
  it("says when they are too close, or the wrong way round, and mends them", () => {
    const cases: [Design, string][] = [[{ ink: "#9ca3af" }, "bad"], [{ ink: "#6d8fd0" }, "weak"], [{ ink: "#ffffff", paper: "#111827" }, "bad"], [{ ink: "#1e40af", inkEnd: "#fde047" }, "bad"], [{ ink: "#ff0000", paper: "#7f7f7f" }, "bad"], [{ paper: "#333333" }, "bad"]];
    for (const [d, state] of cases) {
      expect(readingOf(d).state, JSON.stringify(d)).toBe(state);
      const now = mended({ ...d, shape: "dots" });
      expect(readingOf(now).state, JSON.stringify(now)).toBe("good"); expect(now?.shape).toBe("dots");
    }
  });
});

describe("a design that comes in", () => {
  it("is nothing when it is plain, and keeps only what is not", () => {
    expect(designOf({})).toBeUndefined();
    expect(designOf({ ink: "#000000", inkEnd: "#000000", paper: "#FFFFFF", shape: "square", corners: "square", words: "  " })).toBeUndefined();
    expect(designOf({ ink: "#1D4ED8", words: " Scan  me " })).toEqual({ ink: "#1d4ed8", words: "Scan me" });
  });
  it("is refused with a sentence when it is wrong", () => {
    for (const [bad, says] of [[{ ink: "red" }, "#1d4ed8"], [{ shape: "hearts" }, "square, round, dots"], [{ sign: "cat" }, "wifi, heart"], [{ words: "x".repeat(29) }, "28 characters"], [{ picture: "https://example.com/a.png" }, "PNG, JPEG or WebP"], [{ picture: `data:image/png;base64,${"A".repeat(40_000)}` }, "too large"], ["blue", "its parts"]] as const) expect(() => designOf(bad)).toThrow(expect.objectContaining({ message: expect.stringContaining(says) }));
  });
});
