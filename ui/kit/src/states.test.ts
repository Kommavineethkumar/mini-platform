import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Hover and press on a chip and a switch, measured in all ten packs, light and dark, from pixels (lab/kit gallery): the old
// hover (--hover over the chip's fill) moved the fill 1.08:1 in light; these wash tokens give 1.12:1 or more, and press is a step on.
const dir = dirname(fileURLToPath(import.meta.url));
const chip = readFileSync(join(dir, "parts/chip.css"), "utf8");
const tokens = readFileSync(join(dir, "tokens.css"), "utf8");

describe("chip and switch states", () => {
  it("the kit Chip hovers with the selected wash and presses with the press wash added on top of it", () => {
    expect(chip).toMatch(/button\.mini-chip:not\(:disabled\):hover[^{]*\{ background-image: linear-gradient\(var\(--sel\), var\(--sel\)\); \}/);
    expect(chip).toMatch(/button\.mini-chip:not\(:disabled\):active[^{]*\{ background-image: linear-gradient\(var\(--press\), var\(--press\)\), linear-gradient\(var\(--sel\), var\(--sel\)\); \}/);
    expect(chip).not.toMatch(/:hover[^{]*\{ background-image: linear-gradient\(var\(--hover\), var\(--hover\)\)/);
  });
  it("a raw .chip button gets the same, where it had no hover at all", () => {
    expect(tokens).toMatch(/button\.chip:not\(\.mini-chip\):not\(:disabled\):hover[^{]*\{ background-image: linear-gradient\(var\(--sel\), var\(--sel\)\); \}/);
    expect(tokens).toMatch(/button\.chip:not\(\.mini-chip\):not\(:disabled\):active/);
  });
  it("a switch has a hover and a press as eased background colours, and an on switch darkens instead of washing", () => {
    expect(tokens).toMatch(/\.mini-switch:not\(:disabled\):hover \{ background-color: color-mix\(in srgb, var\(--fill2\), var\(--ink\) 8%\); \}/);
    expect(tokens).toMatch(/\.mini-switch:not\(:disabled\):active \{ background-color: color-mix\(in srgb, var\(--fill2\), var\(--ink\) 14%\)/);
    expect(tokens).toMatch(/\.mini-switch\[aria-checked="true"\]:not\(:disabled\):hover \{[^}]*color-mix\(in srgb, var\(--ok\), #000 10%\)/);
  });
});
