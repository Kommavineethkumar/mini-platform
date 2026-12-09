// Sidebar colour (Appearance) is a wash over a surface, and a wash costs contrast: it darkens a light surface and lightens a dark
// one. styles.css gives the two greys a stepped pair for washed surfaces (--muted-washed, --faint-washed). Checked here from the
// stylesheets as written: on every surface of Mini's own look and of each built-in pack, under each colour, secondary text reads
// no worse than 4.5:1 (or than it did with no colour), and every frame that draws the wash also takes the stepped greys.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { must } from "../testSupport";
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { BUILTIN_PACKS } from "../state/themePack";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), "utf8");
const styles = read("../styles.css");

/** The three washes: `.shell[data-tint="blue"] … { --shell-tint: rgba(r, g, b, a); }`. */
const washes = [...styles.matchAll(/\.shell\[data-tint="(\w+)"\][^{]*\{ --shell-tint: rgba\((\d+), (\d+), (\d+), ([\d.]+)\); \}/g)]
  .map((m) => ({ id: must(m[1]), rgb: [Number(m[2]) / 255, Number(m[3]) / 255, Number(m[4]) / 255] as Rgb, alpha: Number(m[5]) }));
/** How much of each grey is kept in the step toward the ink, per mode. */
const step = (dark: boolean) => {
  const sel = `${dark ? ".dark " : ""}.shell:is([data-tint="orange"], [data-tint="green"], [data-tint="blue"])`;
  const line = styles.split("\n").find((l) => l.startsWith(`${sel} {`)) ?? "";
  const pct = (grey: string) => Number(new RegExp(`--${grey}-washed: color-mix\\(in srgb, var\\(--${grey}\\) (\\d+)%, var\\(--ink\\)\\)`).exec(line)?.[1] ?? NaN) / 100;
  return { muted: pct("muted"), faint: pct("faint") };
};
const rgb = (c: string): Rgb => must(parseColor(c)).rgb;
/** `color-mix(in srgb, a keep, b)`. */
const mixed = (a: string, keep: number, b: string): Rgb => blendOver(rgb(a), keep, rgb(b));

/** Mini's own colours (kit tokens.css: the first block is light, the second dark). */
const kitModes = (() => {
  const tokens = read("../../../kit/src/tokens.css");
  const one = (name: string) => [...tokens.matchAll(new RegExp(`--${name}:(#[0-9a-f]{6});`, "g"))].slice(0, 2).map((m) => must(m[1]));
  const names = ["ground", "raised", "raised2", "desk", "side", "wash", "field", "ink", "muted", "faint"] as const;
  const all = Object.fromEntries(names.map((n) => [n, one(n)])) as Record<(typeof names)[number], string[]>;
  return [0, 1].map((i) => Object.fromEntries(names.map((n) => [n, must(all[n]?.[i])])) as Record<(typeof names)[number], string>);
})();
const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const looks = [
  { id: "classic", light: must(kitModes[0]), dark: must(kitModes[1]) },
  ...BUILTIN_PACKS.map((p) => ({ id: p.id, light: p.light, dark: p.dark })),
];

describe("Sidebar colour", () => {
  it("is read from the stylesheet", () => {
    expect(washes.map((w) => w.id)).toEqual(["orange", "green", "blue"]);
    for (const dark of [false, true]) { const s = step(dark); expect(s.muted).toBeGreaterThan(0.5); expect(s.faint).toBeGreaterThan(0.5); expect(s.muted).toBeLessThan(1); expect(s.faint).toBeLessThan(1); }
    expect(styles).toContain(".shell { --muted-washed: var(--muted); --faint-washed: var(--faint); --agent-ink-washed: var(--agent-ink); }");
  });

  it("keeps secondary text readable on every washed surface, in Mini's own look and in each built-in pack", () => {
    for (const look of looks) for (const mode of ["light", "dark"] as const) {
      const p = look[mode], keep = step(mode === "dark");
      for (const wash of washes) for (const s of SURFACES) {
        const plain = rgb(p[s]), washed = blendOver(wash.rgb, wash.alpha, plain), at = `${look.id} ${mode} ${wash.id} on ${s}`;
        for (const grey of ["muted", "faint"] as const) {
          const before = contrastRatio(p[grey], plain), after = contrastRatio(mixed(p[grey], keep[grey], p.ink), washed);
          expect(after, `${at}: ${grey} ${before.toFixed(2)} before, ${after.toFixed(2)} washed`).toBeGreaterThanOrEqual(Math.min(before, 4.5));
        }
      }
    }
  });

  it("gives the stepped greys to every surface that draws the wash", () => {
    // Mini's own sidebar and top band sit on the washed window.
    expect(styles).toContain(".shell > :is(.sidebar, .topband) { --muted: var(--muted-washed); --faint: var(--faint-washed); --agent-ink: var(--agent-ink-washed); }");
    for (const frame of ["lamp", "ruler", "leaf", "island", "dial"]) {
      const rule = read(`frames/${frame}/${frame}.css`).split("\n").find((l) => l.includes("background-image: linear-gradient(var(--shell-tint), var(--shell-tint))")) ?? "";
      expect(rule, frame).toContain("--muted: var(--muted-washed); --faint: var(--faint-washed);");
    }
    // Tint's sidebar steps its own greys, further than the wash needs.
    expect(read("frames/tint/tint.css")).toMatch(/--tint-side-muted: color-mix\(in srgb, var\(--muted\) (\d+)%, var\(--ink\)\)/);
  });
});
