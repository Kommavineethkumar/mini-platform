import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Hover and press on a chip and a switch, measured in all ten packs, light and dark, from pixels (lab/kit gallery): the old
// hover (--hover over the chip's fill) moved the fill 1.08:1 in light; the washes that replaced it gave 1.12:1 or more, and press a step on.
// Both are now colour mixes of the chip's own fill (no test here computes the contrast; see Task 5 in the P1 notes for the measurement).
const dir = dirname(fileURLToPath(import.meta.url));
const chip = readFileSync(join(dir, "parts/chip.css"), "utf8");
const tokens = readFileSync(join(dir, "tokens.css"), "utf8");

describe("chip and switch states", () => {
  it("the kit Chip hovers by mixing its own fill 8% toward the ink and presses 14%, as eased background colours", () => {
    expect(chip).toMatch(/button\.mini-chip:not\(:disabled\):hover \{ background-color: color-mix\(in srgb, var\(--chip-fill\), var\(--chip-wash\) 8%\); \}/);
    expect(chip).toMatch(/button\.mini-chip:not\(:disabled\):active \{ background-color: color-mix\(in srgb, var\(--chip-fill\), var\(--chip-wash\) 14%\); \}/);
    expect(chip).not.toMatch(/background-image/);
  });
  it("a raw .chip button gets the same, where it had no hover at all", () => {
    expect(tokens).toMatch(/button\.chip:not\(\.mini-chip\):not\(:disabled\):where\(:not\(\[aria-disabled="true"\]\)\):hover::before[^{]*\{ background-color: color-mix\(in srgb, var\(--ink\) 8%, transparent\); \}/);
    expect(tokens).toMatch(/button\.chip:not\(\.mini-chip\):not\(:disabled\):where\(:not\(\[aria-disabled="true"\]\)\):active::before[^{]*\{ background-color: color-mix\(in srgb, var\(--ink\) 14%, transparent\); \}/);
  });
  it("a switch has a hover and a press as eased background colours, and an on switch darkens instead of washing", () => {
    expect(tokens).toMatch(/\.mini-switch:not\(:disabled\):hover \{ background-color: color-mix\(in srgb, var\(--fill2\), var\(--ink\) 8%\); \}/);
    expect(tokens).toMatch(/\.mini-switch:not\(:disabled\):active \{ background-color: color-mix\(in srgb, var\(--fill2\), var\(--ink\) 14%\)/);
    expect(tokens).toMatch(/\.mini-switch\[aria-checked="true"\]:not\(:disabled\):hover \{[^}]*color-mix\(in srgb, var\(--ok\), #000 10%\)/);
  });
});
