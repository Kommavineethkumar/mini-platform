// The accent on the selected pinned tile (state/pinAccent.ts): untrusted text in, two colours out (one per scheme), each holding
// the 3:1 non-text bar against its own sidebar surface; no colour for a site that has none worth showing.
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@mini/kit";
import { pinAccent } from "./pinAccent";

const SAFE = /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/;
const LIGHT_SURFACE = "#e9ebf0";
const DARK_SURFACE = "#2a2a2f";

describe("pinAccent", () => {
  it.each(["#2f6fe4", "#e4572f", "#d92d20", "#18a058", "#f5c400", "#7a3fd1", "#ffe14d", "#0a1a5c", "#6b6bff", "#808000"])("%s holds 3:1 in both schemes", (hex) => {
    const a = pinAccent(hex);
    expect(a).not.toBeNull();
    const { light, dark } = a ?? { light: "", dark: "" };
    expect(light).toMatch(SAFE);
    expect(dark).toMatch(SAFE);
    expect(contrastRatio(light, LIGHT_SURFACE)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(dark, DARK_SURFACE)).toBeGreaterThanOrEqual(3);
  });

  it("leaves a colour that already reads untouched", () => {
    expect(pinAccent("rgb(20, 60, 200)")?.light).toBe("rgb(20, 60, 200)");
    expect(pinAccent("rgb(120, 170, 255)")?.dark).toBe("rgb(120, 170, 255)");
  });

  it("deepens a pale colour for the light surface and lightens a deep one for the dark surface", () => {
    const pale = pinAccent("#ffe14d");
    expect(pale?.light).not.toBe("rgb(255, 225, 77)");
    expect(pale?.dark).toBe("rgb(255, 225, 77)");
    const deep = pinAccent("#0a1a5c");
    expect(deep?.dark).not.toBe("rgb(10, 26, 92)");
    expect(deep?.light).toBe("rgb(10, 26, 92)");
  });

  it("reaches the bound from either end, so no colour falls through", () => {
    for (const r of [0, 85, 170, 255]) for (const g of [0, 85, 170, 255]) for (const b of [0, 85, 170, 255]) {
      const a = pinAccent(`rgb(${r}, ${g}, ${b})`);
      if (!a) continue; // neutral
      expect(contrastRatio(a.light, LIGHT_SURFACE)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(a.dark, DARK_SURFACE)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(["#ffffff", "#000000", "#808080", "#f4f4f5", "#0b0b0c", "rgb(120, 125, 120)"])("gives a site with no colour of its own (%s) nothing", (c) => {
    expect(pinAccent(c)).toBeNull();
  });

  it.each([
    undefined, null, 5, {}, "", "red", "url(https://evil.example/x.png)", "var(--x)", "rgba(40, 90, 220, 0.5)", "#2f6fe4; background: url(x)",
    "rgb(1,2,3) url(x)", `#2f6fe4${" ".repeat(80)}`,
  ])("turns away %j", (raw) => {
    expect(pinAccent(raw)).toBeNull();
  });
});
