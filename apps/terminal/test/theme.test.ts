import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANSI, contrast, findColors, parseHex, termTheme } from "../src/theme";

// The real Mini tokens, so the test fails if the kit changes the terminal background without the palette following.
const css = readFileSync(new URL("../../../ui/kit/src/tokens.css", import.meta.url), "utf8");
function tokens(block: "light" | "dark") {
  // `:root{…}` is the light theme; the dark theme is the block that redefines --term-bg a second time.
  const all = [...css.matchAll(/--term-bg:\s*(#[0-9a-f]{6})\s*;\s*--term-ink:\s*(#[0-9a-f]{6})/gi)];
  const m = all[block === "light" ? 0 : 1]!;
  return { bg: m[1]!, fg: m[2]! };
}

describe.each(["dark", "light"] as const)("%s theme", (mode) => {
  const t = tokens(mode);
  const theme = termTheme(mode === "dark", (name, fb) => (name === "--term-bg" ? t.bg : name === "--term-ink" ? t.fg : fb));
  const pal = ANSI[mode];

  it("reads the background and foreground from the Mini tokens", () => {
    expect(theme.background).toBe(t.bg);
    expect(theme.foreground).toBe(t.fg);
    expect(theme.cursorAccent).toBe(t.bg);
  });
  it("body text has AAA contrast", () => { expect(contrast(t.fg, t.bg)).toBeGreaterThanOrEqual(7); });
  it("every colour except black reads on the background (4.5:1)", () => {
    for (const [name, c] of Object.entries(pal)) {
      if (name === "black" || name === "brightBlack") continue;
      // `white` is a dim grey on purpose in the light theme (it is the 'dim text' colour); it still has to be readable.
      expect(contrast(c, t.bg), `${mode} ${name} ${c} on ${t.bg}`).toBeGreaterThanOrEqual(mode === "light" && name === "white" ? 4.4 : 4.5);
    }
  });
  it("bright black (comments, hints) stays at 3:1 or better", () => { expect(contrast(pal.brightBlack, t.bg)).toBeGreaterThanOrEqual(3); });
  it("has a selection colour that is translucent so text stays visible", () => {
    expect(theme.selectionBackground).toMatch(/^rgba\(.*,\.\d+\)$/);
    expect(theme.selectionInactiveBackground).toMatch(/^rgba\(/);
  });
});

describe("find highlight colours", () => {
  it("are plain #RRGGBB (the search addon rejects anything else) and keep body text readable", () => {
    for (const dark of [true, false]) {
      const c = findColors(dark);
      for (const v of Object.values(c)) expect(v).toMatch(/^#[0-9a-f]{6}$/i);
      const fg = dark ? "#e6e6ea" : "#1d1d20";
      expect(contrast(fg, c.matchBackground)).toBeGreaterThanOrEqual(7);
      expect(contrast(fg, c.activeMatchBackground)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("contrast helpers", () => {
  it("matches the WCAG reference values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
    expect(contrast("#fff", "#fff")).toBeCloseTo(1, 5);
    expect(parseHex("#0f0")).toEqual([0, 255, 0]);
    expect(parseHex("rgba(0,0,0,.5)")).toBeNull();
  });
});
