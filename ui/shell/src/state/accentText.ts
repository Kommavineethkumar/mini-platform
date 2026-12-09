// Accent used as text (D-07): the kit draws it as `--accent-text`, the accent's hue and chroma at an OKLab lightness capped
// at `--accent-text-max` on light and floored at `--accent-text-min` on dark (ui/kit/src/tokens.css). One number cannot
// suit every pack: Matte's light surfaces are grey enough to need a darker cap than Classic, Pencil's dark ones light enough
// to need a lighter floor. So a pack's bound is worked out from its own surfaces here and written with its tokens
// (themePack.ts), for the shell and for app frames alike. Leaf module: it imports nothing of the shell's, so themePack can
// import it (the picker's accents in appearance.ts sit inside the sweep; accentText.test.ts checks each by name).
import { blendOver, clampLightness, contrastRatio, parseColor, type Rgb } from "@mini/kit";

export type AccentMode = "light" | "dark";
/** How much accent a selected or "on" row mixes into its surface (lp-preset.on, qs-preset.on, the palette's anchor pill). */
export const ACCENT_TINT = 0.14;
const TEXT_MIN = 4.5;

const toRgb = (c: string): Rgb => {
  const parsed = parseColor(c);
  if (!parsed) throw new Error(`unparseable colour: ${c}`);
  return parsed.rgb;
};
/** OKLab (lightness, a, b) to sRGB, clipped per channel the way engines clip an out-of-gamut colour. */
export function fromOklab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return lin.map((v) => { const u = Math.min(1, Math.max(0, v)); return u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055; }) as unknown as Rgb;
}
/** Accents a person can pick or make: every 10° of hue, chroma from .04 to .28, lightness from .3 to .8. */
export const ACCENT_SWEEP: readonly Rgb[] = (() => {
  const out: Rgb[] = [];
  for (let h = 0; h < 360; h += 10) for (const c of [0.04, 0.1, 0.16, 0.22, 0.28]) for (const L of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8]) out.push(fromOklab(L, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)));
  return out;
})();
/** Every accent the bound must hold for in one mode: the system blue, the pack's own, and the sweep. */
export function accentsFor(mode: AccentMode, own: string | null = null): Rgb[] {
  const out = [toRgb(mode === "light" ? "#007aff" : "#0a84ff")]; // style-ok: the system blues the bound is measured on, not drawn
  if (own) out.push(toRgb(own));
  return out.concat(ACCENT_SWEEP);
}
/** The accent as text, as tokens.css draws it with this bound. */
export const accentText = (accent: Rgb, mode: AccentMode, bound: number): Rgb => clampLightness(accent, mode === "light" ? { max: bound } : { min: bound });

/** Whether every accent, bounded, reads at 4.5:1 on every surface plain and with the accent mixed in. */
export function boundHolds(mode: AccentMode, bound: number, surfaces: readonly string[], accents: readonly Rgb[]): boolean {
  for (const a of accents) {
    const t = accentText(a, mode, bound);
    for (const s of surfaces) for (const tint of [0, ACCENT_TINT]) if (contrastRatio(t, blendOver(a, tint, toRgb(s))) < TEXT_MIN) return false;
  }
  return true;
}

const memo = new Map<string, number>();
/**
 * The loosest bound that holds on these surfaces (the highest cap on light, the lowest floor on dark), in steps of .01,
 * then one step tighter so accents between the sweep's points hold too. Light starts at .6 and dark at .65.
 */
export function accentTextBound(mode: AccentMode, surfaces: readonly string[], own: string | null = null): number {
  const key = `${mode}|${surfaces.join(",")}|${own}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  const accents = accentsFor(mode, own);
  let bound = mode === "light" ? 0.6 : 0.65;
  const step = mode === "light" ? -0.01 : 0.01;
  while (!boundHolds(mode, bound, surfaces, accents) && bound > 0.2 && bound < 0.98) bound = Math.round((bound + step) * 100) / 100;
  bound = Math.round((bound + step) * 100) / 100;
  memo.set(key, bound);
  return bound;
}
