// The current app's key, hovered and pressed, keeps the contrast it has at rest: white on it 4.5:1, and the key 3:1 off the desk.
// The hover and press fills are the lit fill with a share of black taken from sheet.css, so this reads the shares from there.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import pack from "../../../themes/matte/theme.json";
import { must } from "../../../testSupport";

const css = readFileSync(new URL("./sheet.css", import.meta.url), "utf8");
const lum = (c: number[]) => {
  const f = c.map((v) => v / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * must(f[0]) + 0.7152 * must(f[1]) + 0.0722 * must(f[2]);
};
const ratio = (a: number[], b: number[]) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (must(hi) + 0.05) / (must(lo) + 0.05);
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const share = (block: string, name: string) => {
  const m = new RegExp(`${name}:\\s*(\\d+)%`).exec(block);
  if (!m) throw new Error(`${name} not set`);
  return Number(m[1]) / 100;
};
const rootBlock = css.slice(Math.max(0, css.indexOf(':root[data-frame="sheet"] {')), css.indexOf(":root.dark"));
const darkBlock = css.slice(css.indexOf(":root.dark"), css.indexOf("}", css.indexOf(":root.dark")));

describe.each(["light", "dark"] as const)("matte lit key states, %s", (mode) => {
  const t = pack.theme.tokens[mode] as Record<string, string>;
  const block = mode === "dark" ? darkBlock : rootBlock;
  it.each(["--mt-lit-hover", "--mt-lit-press"])("%s keeps white 4.5:1 and the key 3:1 off the desk", (name) => {
    const k = share(block, name);
    const fill = rgb(must(t["x-lit"])).map((v) => v * k);
    expect(ratio(rgb(must(t["on-accent"])), fill)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(fill, rgb(must(t.desk)))).toBeGreaterThanOrEqual(3);
  });
  it("the hover and press steps are each visibly darker than rest, and press more than hover", () => {
    expect(share(block, "--mt-lit-hover")).toBeLessThan(0.95);
    expect(share(block, "--mt-lit-press")).toBeLessThan(share(block, "--mt-lit-hover") - 0.05);
  });
});

// The bar's tray is drawn by ::before, so its hover and press must restyle that (the state check read "no hover" when they restyled the button).
describe("matte tray states", () => {
  it("the pill takes a hover and a darker press, and the dots follow", () => {
    expect(css).toMatch(/\.mt-tray:hover::before\s*\{\s*background:/);
    expect(css).toMatch(/\.mt-tray:active::before\s*\{\s*background:/);
    expect(css).toMatch(/\.mt-tray:hover \.mt-dots\s*\{\s*--mt-dot:/);
  });
});

describe("matte lit key hover and press", () => {
  it("darken through a token-derived black, not a hex literal", () => {
    const lines = css.split("\n").filter((l) => /\.mt-lit \{ background: color-mix/.test(l));
    expect(lines.length).toBe(2);
    for (const l of lines) expect(l).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

describe("matte tray grip contrast", () => {
  it("light mixes the grip dots toward the ink at rest, dark keeps the mock's", () => {
    expect(css).toMatch(/--mt-grip-keep: 70%;/);
    expect(css).toMatch(/--mt-grip-keep: 100%;/);
    expect(css).toMatch(/radial-gradient\(circle, var\(--mt-dot, color-mix\(in srgb, var\(--x-grip\) var\(--mt-grip-keep\), var\(--ink\)\)\)/);
  });
});
