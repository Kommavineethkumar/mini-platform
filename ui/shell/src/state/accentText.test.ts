// Accent as text and text on the accent (D-07, D-15): ui/kit/src/tokens.css derives `--accent-text` (the accent at an
// OKLab lightness capped on light, floored on dark, by Classic's bound or the pack's own from state/accentText.ts) and
// `--on-accent` (white or black from the accent's luminance). This recomputes both the way the engine does and measures
// them on every surface of Classic and every built-in pack, light and dark, for every accent the picker offers, each
// pack's own, the system's blues and a grid of custom accents.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blendOver, contrastRatio, parseColor, relativeLuminance, type Rgb } from "@mini/kit";
import { ACCENTS } from "./appearance";
import { ACCENT_TINT, accentText, accentTextBound, fromOklab } from "./accentText";
import { BUILTIN_PACKS, packTokens, themePackCss, type PackMode, type PackPalette } from "./themePack";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../../../kit/src/tokens.css"), "utf8");
const rgb = (c: string): Rgb => parseColor(c)!.rgb;
const show = (c: Rgb) => c.map((n) => Math.round(n * 255)).join(",");

// Classic's bounds and the ink switch point, read from the stylesheet so the test and the CSS cannot drift apart.
const CLASSIC_MAX = Number(/--accent-text-max:\s*([\d.]+)/.exec(css)![1]);
const CLASSIC_MIN = Number(/--accent-text-min:\s*([\d.]+)/.exec(css)![1]);
const MEET = Number(/clamp\(0, \(([\d.]+) - \(\.2126 \* r \+ \.7152 \* g \+ \.0722 \* b\)\)/.exec(css)![1]);
const onAccent = (a: Rgb): Rgb => (relativeLuminance(a) < MEET ? [1, 1, 1] : [0, 0, 0]);

function classicSurfaces(mode: PackMode): string[] {
  const start = mode === "light" ? css.indexOf(":root, .mini {") : css.indexOf(".dark, .mini.dark {");
  const body = css.slice(start, css.indexOf("}", start));
  return ["desk", "side", "field", "ground", "raised", "raised2", "wash"].map((k) => new RegExp(`--${k}:\\s*(#[0-9a-f]{6})`, "i").exec(body)![1]!);
}
const packSurfaces = (p: PackPalette) => [p.ground, p.raised, p.raised2, p.desk, p.side, p.wash, p.field];
interface Look { name: string; mode: PackMode; surfaces: string[]; accent: string | null; bound: number }
const looks: Look[] = [];
for (const mode of ["light", "dark"] as const) {
  looks.push({ name: "classic", mode, surfaces: classicSurfaces(mode), accent: null, bound: mode === "light" ? CLASSIC_MAX : CLASSIC_MIN });
  for (const p of BUILTIN_PACKS) {
    const pal = p[mode];
    looks.push({ name: p.id, mode, surfaces: packSurfaces(pal), accent: pal.accent, bound: accentTextBound(mode, packSurfaces(pal), pal.accent) });
  }
}
/** Custom accents between the module's sweep points: hues offset 5°, chromas and lightnesses in between. */
const CUSTOM: Rgb[] = [];
for (let h = 5; h < 360; h += 10) for (const c of [0.05, 0.12, 0.19, 0.25]) for (const L of [0.35, 0.45, 0.55, 0.65, 0.75]) CUSTOM.push(fromOklab(L, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)));
const accentsOf = (look: Look): Rgb[] => [
  ...ACCENTS.map((a) => a[look.mode]).filter((c) => c.startsWith("#")).map(rgb),
  rgb(look.mode === "light" ? "#007aff" : "#0a84ff"),
  ...(look.accent ? [rgb(look.accent)] : []),
  ...CUSTOM,
];

describe("--on-accent", () => {
  it("switches where white and black read equally well", () => { expect(MEET).toBeCloseTo(0.1791, 4); });

  it("keeps 4.5:1 on every accent: the picker's, the system's, every pack's and custom ones", () => {
    const fails = [...new Map(looks.flatMap(accentsOf).map((a) => [show(a), a])).values()]
      .map((a) => [show(a), contrastRatio(onAccent(a), a)] as const).filter(([, r]) => r < 4.5);
    expect(fails).toEqual([]);
  });

  it("is white on the picker's light accents and black on the system blue, where white is 4.02:1 (D-15)", () => {
    for (const a of ACCENTS) if (a.light.startsWith("#")) expect(onAccent(rgb(a.light)), a.id).toEqual([1, 1, 1]);
    expect(onAccent(rgb("#007aff"))).toEqual([0, 0, 0]);
  });
});

describe("--accent-text", () => {
  it("keeps 4.5:1 on every surface and its own tinted row, for every accent x pack x scheme", () => {
    const fails: string[] = [];
    for (const look of looks) for (const a of accentsOf(look)) {
      const t = accentText(a, look.mode, look.bound);
      for (const s of look.surfaces) for (const tint of [0, ACCENT_TINT]) {
        const r = contrastRatio(t, blendOver(a, tint, rgb(s)));
        if (r < 4.5) fails.push(`${look.name} ${look.mode} (bound ${look.bound}) accent ${show(a)} on ${s}+${tint} = ${r.toFixed(2)}`);
      }
    }
    expect([`${fails.length} failing`, ...fails.slice(0, 6)]).toEqual(["0 failing"]);
  });

  it("Classic's bounds in tokens.css are the ones its surfaces need", () => {
    expect(CLASSIC_MAX).toBe(accentTextBound("light", classicSurfaces("light")));
    expect(CLASSIC_MIN).toBe(accentTextBound("dark", classicSurfaces("dark")));
  });

  it("each pack writes its bounds for the shell and for app frames", () => {
    for (const p of BUILTIN_PACKS) {
      const sheet = themePackCss(p);
      expect(sheet, p.id).toContain(`--accent-text-max:${accentTextBound("light", packSurfaces(p.light), p.light.accent)}`);
      expect(sheet, p.id).toContain(`--accent-text-min:${accentTextBound("dark", packSurfaces(p.dark), p.dark.accent)}`);
      expect(packTokens(p, "dark", { liquid: false, contrastMore: false }), p.id).toHaveProperty("accent-text-min");
      expect(packTokens(p, "light", { liquid: true, contrastMore: true }), p.id).toHaveProperty("accent-text-max");
    }
  });

  it("the audit's measured cases pass: Night dark pink nav text, and every dark accent on the dark ground", () => {
    const night = looks.find((l) => l.name === "night" && l.mode === "dark")!;
    expect(contrastRatio(accentText(rgb("#cc3579"), "dark", night.bound), rgb("#1e2538"))).toBeGreaterThanOrEqual(4.5); // was 2.94:1
    for (const a of ACCENTS) if (a.dark.startsWith("#")) expect(contrastRatio(accentText(rgb(a.dark), "dark", CLASSIC_MIN), rgb("#0c0c0e")), a.id).toBeGreaterThanOrEqual(4.5); // were 3.99-4.34
  });

  it("prints the bounds (for the report)", () => {
    expect(looks.map((l) => `${l.name}/${l.mode}=${l.bound}`).length).toBeGreaterThan(0);
    console.log(looks.map((l) => `${l.name}/${l.mode}=${l.bound}`).join(" "));
  });
});
