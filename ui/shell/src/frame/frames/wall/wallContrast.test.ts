// The wall's labels are white (some at an alpha) on its own ultramarine, in both schemes and under Liquid Glass.
// Liquid Glass makes .shell transparent (liquid.css); without the wall's own rule the labels sat on the bare backdrop and the
// real window measured "New tab" and "Personal" at 3.5 to 3.7:1. Computed from wall.css and the pack, not from a capture.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@mini/kit";
import pack from "../../../themes/shapes/theme.json";

const css = readFileSync(new URL("./wall.css", import.meta.url), "utf8");
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

/** Every `color: rgba(255, 255, 255, a)` the wall draws as text, with its alpha (the white labels on the ultramarine). */
const whiteAlphas = [...new Set([...css.matchAll(/[^-]color: rgba\(255, 255, 255, ([.\d]+)\)/g)].map((m) => Number(m[1])))];

describe("the wall's white labels on its ultramarine", () => {
  it("uses the alphas the mock has (.72 hints, .88 rows)", () => { expect(whiteAlphas.sort()).toEqual([0.72, 0.88]); });
  for (const mode of ["light", "dark"] as const) for (const a of whiteAlphas) {
    it(`${mode}: white at ${a} is 4.5:1 on x-ultra`, () => {
      const bg = rgb((pack.theme.tokens[mode] as Record<string, string>)["x-ultra"]!);
      const ink = bg.map((v) => 1 * a + v * (1 - a)) as [number, number, number];
      expect(contrastRatio(ink, bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
  it("the wall keeps its ultramarine when Liquid Glass is on", () => {
    expect(css).toMatch(/:root\[data-frame="wall"\]\[data-material="liquid"\] \.shell \{ background: var\(--wall-ultra\); \}/);
  });
});
