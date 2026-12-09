// Accent as a mark (D-33): a selected tab, a toggle, a focus ring is the accent itself on the pack's surfaces and must keep
// 3:1 (WCAG 1.4.11); text on it keeps 4.5:1. Measured for every built-in pack, light and dark, for every accent the picker
// offers, the system blue and the pack's own, as the pack's stylesheet leaves them (themePack.ts packAccentLifts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor, relativeLuminance, type Rgb } from "@mini/kit";
import { ACCENTS } from "./appearance";
import { clampLightness } from "@mini/kit";
import { BUILTIN_PACKS, PACK_MARK_MIN, PACK_TEXT_MIN, packAccentLifts, systemAccentBound, themePackCss } from "./themePack";
import { must } from "../testSupport";

const rgb = (c: string): Rgb => must(parseColor(c)).rgb;
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** Text on this accent as tokens.css draws it: white on --accent-fill (deepened to luminance .175), black on a light accent. */
const kitText = (c: string): [Rgb, Rgb] => {
  const a = rgb(c), y = relativeLuminance(a);
  if (y > 0.5) return [[0, 0, 0], a];
  const k = Math.min(1, 0.175 / Math.max(y, 0.0001));
  return [[1, 1, 1], a.map((n) => gam(lin(n) * k)) as unknown as Rgb];
};
const SURFACES = ["ground", "side", "raised", "raised2", "desk", "field"] as const;

describe("accent as a mark on every pack's surfaces (D-33)", () => {
  for (const pack of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
    it(`${pack.id} ${mode}`, () => {
      const p = pack[mode] as unknown as Record<string, string | undefined>;
      const surf = SURFACES.map((k) => p[k]).filter((c): c is string => !!c && !!parseColor(c));
      const lifts = new Map(packAccentLifts(pack[mode], mode).map((l) => [l.id, l]));
      const drawn: [string, string, [Rgb, Rgb]][] = [];
      for (const a of ACCENTS) if (a[mode]) {
        const accent = lifts.get(a.id)?.accent ?? a[mode];
        drawn.push([a.id, accent, kitText(accent)]);
      }
      const blue = rgb(mode === "light" ? "#007aff" : "#0a84ff"); // style-ok: the system blues, measured
      const bound = systemAccentBound(pack[mode], mode);
      const sys = bound === null ? blue : clampLightness(blue, mode === "light" ? { max: bound } : { min: bound });
      const sysHex = `#${sys.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
      drawn.push(["system", sysHex, kitText(sysHex)]);
      if (p.accent && p.onAccent) {
        const own = lifts.get("own")?.accent ?? p.accent;
        // The declared ink while it reads on the (moved) accent, else the kit's white on a deepened fill (themePack.ts).
        drawn.push(["own", own, contrastRatio(rgb(p.onAccent), rgb(own)) >= PACK_TEXT_MIN ? [rgb(p.onAccent), rgb(own)] : kitText(own)]);
      }
      const fails: string[] = [];
      for (const [id, accent, on] of drawn) {
        for (const s of surf) { const r = contrastRatio(rgb(accent), rgb(s)); if (r < PACK_MARK_MIN) fails.push(`${id} ${accent} on ${s} ${r.toFixed(2)}`); }
        const t = contrastRatio(on[0], on[1]); if (t < PACK_TEXT_MIN) fails.push(`text on ${id} ${accent} ${t.toFixed(2)}`);
      }
      expect(fails).toEqual([]);
    });
  }
  it("keeps white ink on Matte's dark accent once it is moved for its surfaces, on a deepened fill", () => {
    const matte = must(BUILTIN_PACKS.find((p) => p.id === "matte"));
    const own = must(packAccentLifts(matte.dark, "dark").find((l) => l.id === "own"));
    expect(own.onAccent).toBe("#ffffff");
    const css = themePackCss(matte);
    const m = new RegExp(`--sys-accent:${own.accent};--focus-ring:${own.accent};--on-accent:#ffffff;--accent-fill:(#[0-9a-f]{6})`).exec(css);
    expect(m).not.toBeNull();
    expect(contrastRatio([1, 1, 1], rgb(must(must(m)[1])))).toBeGreaterThanOrEqual(4.5);
  });
  it("writes each lift into the pack's stylesheet, keyed on the picked accent", () => {
    const pencil = must(BUILTIN_PACKS.find((p) => p.id === "pencil"));
    const css = themePackCss(pencil);
    for (const l of packAccentLifts(pencil.dark, "dark")) expect(css).toContain(`:root.dark[data-theme-pack="pencil"][data-accent="${l.id}"]{--sys-accent:${l.accent};--focus-ring:${l.accent}}`);
    expect(packAccentLifts(must(BUILTIN_PACKS.find((p) => p.id === "night")).dark, "dark")).toEqual([]);
    const matte = themePackCss(must(BUILTIN_PACKS.find((p) => p.id === "matte")));
    expect(matte).toMatch(/:root:not\(\.dark\)\[data-theme-pack="matte"\]\{--accent-mark-max:0\.\d+\}/);
  });
  it("draws the system accent through the pack's bound, and exactly as given when no pack bounds it", () => {
    const css = readFileSync(new URL("../../../kit/src/tokens.css", import.meta.url), "utf8");
    expect(css).toContain(":root { --sys-accent: oklch(from -apple-system-control-accent min(l, var(--accent-mark-max, 1)) c h); }");
    expect(css).toContain(".dark { --sys-accent: oklch(from AccentColor max(l, var(--accent-mark-min, 0)) c h); }");
  });
});
