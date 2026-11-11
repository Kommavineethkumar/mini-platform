// contrast.ts: parsing, compositing, WCAG 2.x contrast and the OKLab lightness clamp, as pure functions.
import { describe, expect, it } from "vitest";
import { blendOver, clampLightness, contrastRatio, oklabLightness, parseColor, relativeLuminance } from "./contrast";

describe("parseColor", () => {
  it("reads hex in every length and rgb()/rgba() in both syntaxes", () => {
    expect(parseColor("#fff")).toEqual({ rgb: [1, 1, 1], alpha: 1 });
    expect(parseColor("#0000")).toEqual({ rgb: [0, 0, 0], alpha: 0 });
    expect(parseColor("#007AFF")?.rgb).toEqual([0, 122 / 255, 1]);
    expect(parseColor("#00000080")?.alpha).toBeCloseTo(128 / 255);
    expect(parseColor("rgba(250,250,252,.8)")).toEqual({ rgb: [250 / 255, 250 / 255, 252 / 255], alpha: 0.8 });
    expect(parseColor("rgb(0 122 255 / 50%)")).toEqual({ rgb: [0, 122 / 255, 1], alpha: 0.5 });
  });
  it("refuses what it cannot resolve", () => {
    for (const s of ["AccentColor", "var(--x)", "color-mix(in srgb, red 50%, blue)", "oklch(.6 .2 250)", "#12", "rgb(1, 2)"]) expect(parseColor(s)).toBeNull();
  });
});

describe("contrastRatio", () => {
  it("matches the WCAG reference points", () => {
    expect(contrastRatio("#000", "#fff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#fff", "#fff")).toBe(1);
    expect(contrastRatio("#777", "#fff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#007aff", "#fff")).toBeCloseTo(4.02, 2);
  });
  it("paints a translucent colour over the background first", () => {
    // The focus ring before NU1: the accent at 50 % on white (docs/design/product-strategy-native-ui-and-integrations.md § 5.2).
    expect(contrastRatio("rgba(0,122,255,.5)", "#ffffff")).toBeCloseTo(1.98, 2);
    expect(blendOver([0, 0, 0], 0.25, [1, 1, 1])).toEqual([0.75, 0.75, 0.75]);
  });
  it("refuses a translucent background and an unresolved colour", () => {
    expect(() => contrastRatio("#000", "rgba(0,0,0,.5)")).toThrow(/opaque/);
    expect(() => contrastRatio("AccentColor", "#fff")).toThrow(/plain colour/);
  });
  it("is symmetric and luminance runs from black to white", () => {
    expect(contrastRatio("#0e0f10", "#ededef")).toBeCloseTo(contrastRatio("#ededef", "#0e0f10"), 10);
    expect(relativeLuminance([0, 0, 0])).toBe(0);
    expect(relativeLuminance([1, 1, 1])).toBeCloseTo(1, 10);
  });
});

describe("clampLightness", () => {
  it("leaves a colour inside the bounds as it is", () => {
    const blue = parseColor("#0a84ff")!.rgb;
    expect(clampLightness(blue, { min: 0.6 })).toBe(blue);
    expect(clampLightness(blue, { max: 0.7 })).toBe(blue);
  });
  it("moves lightness to the bound and keeps the hue", () => {
    const yellow = parseColor("#ffc726")!.rgb;
    const dark = clampLightness(yellow, { max: 0.59 });
    expect(oklabLightness(dark)).toBeCloseTo(0.59, 2);
    expect(dark[0]).toBeGreaterThan(dark[2]); // still a yellow: red and green over blue
    expect(dark[1]).toBeGreaterThan(dark[2]);
  });
  it("reads OKLab lightness like CSS oklch()", () => {
    expect(oklabLightness([1, 1, 1])).toBeCloseTo(1, 4);
    expect(oklabLightness([0, 0, 0])).toBeCloseTo(0, 4);
    expect(oklabLightness(parseColor("#007aff")!.rgb)).toBeCloseTo(0.6028, 3); // WebKit computes oklch(0.602765 …) for it
  });
});
