// How a raised surface is drawn (tokens.css, the elevation tokens): a cut edge, a contact shadow and a soft shadow under it, all in
// black or white. Read from the file: the pictures are looked at in the running app.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor } from "./contrast";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the first block that starts with `open` at or after `from`. */
const block = (open: string, from = 0): string => { const a = css.indexOf(open, from); if (a < 0) throw new Error(open); return css.slice(a + open.length, css.indexOf("}", a)); };
const light = block(":root, .mini {");
const dark = block(".dark, .mini.dark {");
const dark2x = block("@media (min-resolution: 2dppx){.dark, .mini.dark{");
const light1x = [...css.matchAll(/@media \(max-resolution: 1\.99dppx\)\{:root, \.mini\{([^}]*)\}/g)].map((m) => m[1]).join(";");
const token = (body: string, name: string): string => { const m = new RegExp(`(?:^|[;\\s])${name}:([^;]+)`).exec(body); if (!m) throw new Error(`${name} is not set`); return (m[1] ?? "").trim(); };
const has = (body: string, name: string) => new RegExp(`(?:^|[;\\s])${name}:`).test(body);
const layers = (v: string): string[] => v.split(/,(?![^(]*\))/).map((l) => l.trim());
const RAISED = ["--pill-shadow", "--hover-shadow", "--card-shadow", "--card-lift", "--pop-shadow", "--win-shadow"];
const alphaOf = (l: string): number => parseColor(/rgba?\([^)]*\)/.exec(l)?.[0] ?? "")?.alpha ?? 1;

describe("elevation", () => {
  it("in light is an edge, then a contact shadow, then a softer one", () => {
    for (const n of RAISED) {
      const outer = layers(token(light, n)).filter((l) => !l.startsWith("inset"));
      expect(outer[0], n).toMatch(/^0 0 0 \.5px /);
      expect(outer.length, n).toBeGreaterThanOrEqual(3);
      expect(outer.at(-1), n).toMatch(/^0 \d+px \d+px -\d+px /);
    }
  });
  it("has no colour in it: only black and white, never a glow", () => {
    for (const body of [light, light1x, dark, dark2x]) for (const n of [...RAISED, "--canvas-shadow", "--fill-shadow", "--btn-sheen", "--fill-sheen"]) if (has(body, n)) for (const [, c] of token(body, n).matchAll(/rgba?\(([^)]*)\)/g)) expect((c ?? "").split(",").slice(0, 3).join(), `${n} ${c}`).toMatch(/^(0,0,0|255,255,255)$/);
  });
  it("in dark on a 2x screen is one device pixel, stronger than the whole pixel used below that", () => {
    for (const n of [...RAISED, "--canvas-shadow"]) {
      const fine = layers(token(dark2x, n))[0] ?? "", whole = layers(token(dark, n))[0] ?? "";
      expect(fine, n).toMatch(/^0 0 0 \.5px rgba\(255,255,255/);
      expect(whole, n).toMatch(/^0 0 0 1px rgba\(255,255,255/);
      expect(alphaOf(fine), n).toBeGreaterThan(alphaOf(whole) * 1.6);
    }
  });
  it("keeps the page card's edge lighter than the dark round it, on Linux and Windows too: a black edge there was no edge", () => {
    for (const f of ["linux.css", "windows.css"]) {
      const lifts = [...readFileSync(join(here, f), "utf8").matchAll(/--card-lift: ([^;]+);/g)].map((m) => m[1] ?? "");
      expect(lifts, f).toHaveLength(2);
      expect(layers(lifts[1] ?? "")[0], f).toMatch(/^0 0 0 1px rgba\(255,255,255/);
    }
  });
  it("below 2x has no half-pixel ring, in light or dark", () => {
    for (const n of RAISED) expect(token(light1x, n), n).not.toMatch(/0 0 0 \.5px/);
    for (const n of RAISED) expect(layers(token(dark, n))[0], n).toMatch(/^0 0 0 1px/);
  });
});

describe("the light on a button", () => {
  const worst = (fill: string, sheen: string, ink: string): number => Math.min(...[...sheen.matchAll(/rgba\([^)]*\)/g)].map(([c]) => {
    const wash = parseColor(c), base = parseColor(fill);
    if (!wash || !base) throw new Error(c);
    return contrastRatio(ink, `rgb(${blendOver(wash.rgb, wash.alpha, base.rgb).map((n) => Math.round(n * 255)).join(",")})`);
  }));
  it("only darkens a filled button, so white on the accent never falls under what the fill alone gives", () => {
    for (const [c] of token(light, "--fill-sheen").matchAll(/rgba\([^)]*\)/g)) expect(c).toMatch(/^rgba\(0,0,0,/);
    expect(has(dark, "--fill-sheen")).toBe(false);
  });
  it("leaves ink and the greys on a plain button at 4.5:1 or more, in light and dark", () => {
    for (const body of [light, dark]) for (const ink of ["--ink", "--muted"]) expect(worst(token(body, "--pill"), token(body, "--btn-sheen"), token(body, ink)), ink).toBeGreaterThanOrEqual(4.5);
  });
});

describe("a box you type in", () => {
  const SURFACES = ["--ground", "--raised", "--side", "--wash", "--field", "--pop"];
  /** The share of the ink in `--field-line`. */
  const share = (body: string) => Number(/var\(--ink\) (\d+)%/.exec(token(body, "--field-line"))?.[1]) / 100;
  const laid = (ink: string, a: number, bg: string): string => {
    const top = parseColor(ink), under = parseColor(bg);
    if (!top || !under) throw new Error(`${ink} on ${bg}`);
    return `rgb(${blendOver(top.rgb, a, under.rgb).map((n) => Math.round(n * 255)).join(",")})`;
  };
  it("has an edge of 3:1 or more on every surface, in light and dark", () => {
    for (const body of [light, dark]) for (const s of SURFACES) expect(contrastRatio(laid(token(body, "--ink"), share(body), token(body, s)), token(body, s)), s).toBeGreaterThanOrEqual(3);
  });
  it("is one device pixel at 2x and one whole pixel below", () => {
    expect(token(light, "--field-ring")).toMatch(/^0 0 0 \.5px var\(--field-line\)/);
    expect(token(light1x, "--field-ring")).toMatch(/^0 0 0 1px var\(--field-line\)/);
    expect(token(dark, "--field-ring")).toMatch(/^0 0 0 1px var\(--field-line\)/);
    expect(token(dark2x, "--field-ring")).toMatch(/^0 0 0 \.5px var\(--field-line\)/);
  });
  it("keeps the words of a switched-off segmented control at 4.5:1 while it is dimmed", () => {
    expect(css).toContain(".mini-seg > button:disabled { color: var(--ink); }");
    const dim = Number(/--op-disabled: ([\d.]+)/.exec(css)?.[1]);
    for (const body of [light, dark]) for (const s of ["--ground", "--raised"]) expect(contrastRatio(laid(token(body, "--ink"), dim, token(body, s)), token(body, s)), s).toBeGreaterThanOrEqual(4.5);
  });
});
