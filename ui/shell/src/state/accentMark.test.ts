// Accent as a mark (D-33): a selected tab, a toggle, a focus ring is the accent itself on the pack's surfaces and must keep
// 3:1 (WCAG 1.4.11); text on it keeps 4.5:1. Measured for every built-in pack, light and dark, for every accent the picker
// offers, the system blue and the pack's own, as the pack's stylesheet leaves them (themePack.ts packAccentLifts).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColor, type Rgb } from "@mini/kit";
import { ACCENTS } from "./appearance";
import { clampLightness } from "@mini/kit";
import { BUILTIN_PACKS, PACK_MARK_MIN, PACK_TEXT_MIN, packAccentLifts, systemAccentBound, themePackCss } from "./themePack";

const rgb = (c: string): Rgb => parseColor(c)!.rgb;
const best = (c: string): string => (contrastRatio([1, 1, 1], rgb(c)) >= contrastRatio([0, 0, 0], rgb(c)) ? "#ffffff" : "#000000"); // style-ok: --on-accent, as tokens.css picks it
const SURFACES = ["ground", "side", "raised", "raised2", "desk", "field"] as const;

describe("accent as a mark on every pack's surfaces (D-33)", () => {
  for (const pack of BUILTIN_PACKS) for (const mode of ["light", "dark"] as const) {
    it(`${pack.id} ${mode}`, () => {
      const p = pack[mode] as unknown as Record<string, string | undefined>;
      const surf = SURFACES.map((k) => p[k]).filter((c): c is string => !!c && !!parseColor(c));
      const lifts = new Map(packAccentLifts(pack[mode], mode).map((l) => [l.id, l]));
      const drawn: [string, string, string][] = [];
      for (const a of ACCENTS) if (a[mode]) {
        const l = lifts.get(a.id);
        drawn.push([a.id, l?.accent ?? a[mode], l?.onAccent ?? best(a[mode])]);
      }
      const blue = rgb(mode === "light" ? "#007aff" : "#0a84ff"); // style-ok: the system blues, measured
      const bound = systemAccentBound(pack[mode], mode);
      const sys = bound === null ? blue : clampLightness(blue, mode === "light" ? { max: bound } : { min: bound });
      const sysHex = `#${sys.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
      drawn.push(["system", sysHex, best(sysHex)]);
      if (p.accent && p.onAccent) { const l = lifts.get("own"); drawn.push(["own", l?.accent ?? p.accent, l?.onAccent ?? p.onAccent]); }
      const fails: string[] = [];
      for (const [id, accent, on] of drawn) {
        for (const s of surf) { const r = contrastRatio(rgb(accent), rgb(s)); if (r < PACK_MARK_MIN) fails.push(`${id} ${accent} on ${s} ${r.toFixed(2)}`); }
        const t = contrastRatio(rgb(on), rgb(accent)); if (t < PACK_TEXT_MIN) fails.push(`text ${on} on ${id} ${accent} ${t.toFixed(2)}`);
      }
      expect(fails).toEqual([]);
    });
  }
  it("writes each lift into the pack's stylesheet, keyed on the picked accent", () => {
    const pencil = BUILTIN_PACKS.find((p) => p.id === "pencil")!;
    const css = themePackCss(pencil);
    for (const l of packAccentLifts(pencil.dark, "dark")) expect(css).toContain(`:root.dark[data-theme-pack="pencil"][data-accent="${l.id}"]{--sys-accent:${l.accent};--focus-ring:${l.accent};--on-accent:${l.onAccent}`);
    expect(packAccentLifts(BUILTIN_PACKS.find((p) => p.id === "night")!.dark, "dark")).toEqual([]);
    const matte = themePackCss(BUILTIN_PACKS.find((p) => p.id === "matte")!);
    expect(matte).toMatch(/:root:not\(\.dark\)\[data-theme-pack="matte"\]\{--accent-mark-max:0\.\d+\}/);
  });
  it("draws the system accent through the pack's bound, and exactly as given when no pack bounds it", () => {
    const css = readFileSync(new URL("../../../kit/src/tokens.css", import.meta.url), "utf8");
    expect(css).toContain(":root { --sys-accent: oklch(from -apple-system-control-accent min(l, var(--accent-mark-max, 1)) c h); }");
    expect(css).toContain(".dark { --sys-accent: oklch(from AccentColor max(l, var(--accent-mark-min, 0)) c h); }");
  });
});
