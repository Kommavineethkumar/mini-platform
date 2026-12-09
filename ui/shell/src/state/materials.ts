// Materials, not themes (docs/design/mini-vision/settings.html#materials, lab `labs.materials`). A material colours the shell's
// chrome only: the continuous plane (sidebar, top band, the gutter round the panes) and the pane heads. App content keeps the
// kit's tokens and the accent, so every pane stays legible. A material is a second axis beside Light and Dark: each has a light
// and a dark face, and the theme still decides which shows.
//
// Paper, Slate and Linen are tokens in ui/kit/src/tokens.css (`--material-*`, mapped onto `--chrome-*` by
// `:root[data-chrome-material="…"]`). Theme from a photo derives the same `--chrome-*` set from a photo's pixels, here, on this
// device: only the derived colours are kept, never the picture. Every text and background pair is checked for WCAG contrast
// before a derived palette can apply; a failing pair is nudged (lightness first, then colour), and what cannot be fixed is
// named so the Apply button can say why it is off.
//
// Leaf module: pure functions and constants, no signals and no DOM except `applyMaterial`, which takes the document.
import { contrastRatio, parseColor, type Rgb } from "@mini/kit";

export const MATERIAL_IDS = ["paper", "slate", "linen"] as const;
export type MaterialId = (typeof MATERIAL_IDS)[number];
/** What the chrome wears: the plain shell, a built-in material, or the palette taken from a photo. */
export type MaterialChoice = "none" | MaterialId | "photo";
export type Mode = "light" | "dark";

export const MATERIALS: readonly { readonly id: MaterialId; readonly name: string; readonly sentence: string }[] = [
  { id: "paper", name: "Paper", sentence: "Paper: opaque and quiet, with a faint grain." },
  { id: "slate", name: "Slate", sentence: "Slate: cool and matte, with the soft streak of split stone." },
  { id: "linen", name: "Linen", sentence: "Linen: warm, with a fine woven texture." },
];
export const isMaterialId = (v: unknown): v is MaterialId => typeof v === "string" && (MATERIAL_IDS as readonly string[]).includes(v);
export const isMaterialChoice = (v: unknown): v is MaterialChoice => v === "none" || v === "photo" || isMaterialId(v);
export const materialName = (c: MaterialChoice): string => (c === "none" ? "Plain" : c === "photo" ? "Your photo" : (MATERIALS.find((m) => m.id === c)?.name ?? c));

/**
 * One mode's chrome colours. `plane`, `head` and the four inks are opaque; `hair`, `sel` and `grain` carry alpha and are drawn
 * over the plane. `accent` is the chrome's own mark (the sidebar's selection cue), checked at 3:1 as a graphic.
 */
export interface ChromePalette {
  plane: string; head: string;
  ink: string; ink2: string; muted: string; faint: string;
  hair: string; sel: string; grain: string; accent: string;
}
export const PALETTE_KEYS = ["plane", "head", "ink", "ink2", "muted", "faint", "hair", "sel", "grain", "accent"] as const satisfies readonly (keyof ChromePalette)[];
const OPAQUE_KEYS = ["plane", "head", "ink", "ink2", "muted", "faint", "accent"] as const;
export interface PhotoMaterial { light: ChromePalette; dark: ChromePalette }

// ---------------------------------------------------------------- the pairs every material is held to

export type PairId = "faint-grain" | "ink-plane" | "ink2-plane" | "muted-plane" | "faint-plane" | "ink-sel" | "muted-sel" | "ink-head" | "muted-head" | "faint-head" | "accent-plane" | "accent-sel";
export interface Pair { id: PairId; label: string; fg: keyof ChromePalette; bg: "plane" | "head" | "sel" | "grain"; needs: number }
/** WCAG 2.x AA: 4.5:1 for text, 3:1 for a graphic that carries meaning (1.4.11). */
export const TEXT_RATIO = 4.5;
export const GRAPHIC_RATIO = 3;
export const PAIRS: readonly Pair[] = [
  { id: "ink-plane", label: "Text on the sidebar", fg: "ink", bg: "plane", needs: TEXT_RATIO },
  { id: "ink2-plane", label: "Labels on the sidebar", fg: "ink2", bg: "plane", needs: TEXT_RATIO },
  { id: "muted-plane", label: "Secondary text on the sidebar", fg: "muted", bg: "plane", needs: TEXT_RATIO },
  { id: "faint-plane", label: "Faintest text on the sidebar", fg: "faint", bg: "plane", needs: TEXT_RATIO },
  { id: "faint-grain", label: "Faintest text over the texture", fg: "faint", bg: "grain", needs: TEXT_RATIO },
  { id: "ink-sel", label: "Text on the selected row", fg: "ink", bg: "sel", needs: TEXT_RATIO },
  { id: "muted-sel", label: "Secondary text on the selected row", fg: "muted", bg: "sel", needs: TEXT_RATIO },
  { id: "ink-head", label: "Text on a pane head", fg: "ink", bg: "head", needs: TEXT_RATIO },
  { id: "muted-head", label: "Secondary text on a pane head", fg: "muted", bg: "head", needs: TEXT_RATIO },
  { id: "faint-head", label: "Faintest text on a pane head", fg: "faint", bg: "head", needs: TEXT_RATIO },
  { id: "accent-plane", label: "Selection mark on the sidebar", fg: "accent", bg: "plane", needs: GRAPHIC_RATIO },
  { id: "accent-sel", label: "Selection mark on the selected row", fg: "accent", bg: "sel", needs: GRAPHIC_RATIO },
];

const rgbOf = (css: string): Rgb => {
  const p = parseColor(css);
  if (!p) throw new Error(`not a plain colour: ${css}`);
  return p.rgb;
};
/** A translucent token (`sel`, the selected row; `grain`, the texture's darkest dot) painted over the plane. */
function over(p: ChromePalette, k: "sel" | "grain"): Rgb {
  const s = parseColor(p[k]), base = rgbOf(p.plane);
  if (!s) throw new Error(`not a plain colour: ${p[k]}`);
  const a = s.alpha;
  return [s.rgb[0] * a + base[0] * (1 - a), s.rgb[1] * a + base[1] * (1 - a), s.rgb[2] * a + base[2] * (1 - a)];
}
const groundOf = (p: ChromePalette, bg: Pair["bg"]): Rgb => (bg === "sel" || bg === "grain" ? over(p, bg) : rgbOf(p[bg]));

export interface PairResult { pair: Pair; ratio: number; pass: boolean }
/** Every pair of one palette, measured. */
export function checkPalette(p: ChromePalette): PairResult[] {
  return PAIRS.map((pair) => {
    const ratio = contrastRatio(rgbOf(p[pair.fg]), groundOf(p, pair.bg));
    return { pair, ratio, pass: ratio >= pair.needs };
  });
}

// ---------------------------------------------------------------- OKLCH, for deriving and nudging

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const unit = (v: number) => Math.min(1, Math.max(0, v));
export interface Lch { l: number; c: number; h: number }
export function toLch(rgb: Rgb): Lch {
  const [r, g, b] = rgb.map(toLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}
export function fromLch({ l, c, h }: Lch): Rgb {
  const A = c * Math.cos((h * Math.PI) / 180), B = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return lin.map((v) => unit(fromLinear(unit(v)))) as unknown as Rgb;
}
const hex2 = (v: number) => Math.round(unit(v) * 255).toString(16).padStart(2, "0");
/** `#rrggbb`: the only shape a derived opaque colour is written in. */
export const toHex = (rgb: Rgb): string => `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`;
/** `rgba(r, g, b, a)` with whole channels: the only shape a derived translucent colour is written in. */
export const toRgba = (rgb: Rgb, a: number): string => /* style-ok: a derived colour, written only into a --chrome-* custom property */ `rgba(${Math.round(unit(rgb[0]) * 255)}, ${Math.round(unit(rgb[1]) * 255)}, ${Math.round(unit(rgb[2]) * 255)}, ${Math.round(unit(a) * 1000) / 1000})`;
const lchHex = (x: Lch) => toHex(fromLch(x));

// ---------------------------------------------------------------- reading a photo

/** The longest side a photo is scaled to before it is read: enough for a palette, small enough to be quick. */
export const SAMPLE_SIDE = 64;
/** Fewer opaque pixels than this and there is not enough of a photo to take colours from. */
export const MIN_PIXELS = 64;

export interface PhotoColours { dominant: Rgb; accent: Rgb; pixels: number }
/**
 * The photo's main colour and its most colourful well-represented colour, from RGBA pixels (canvas `getImageData` order).
 * Colours are bucketed at 4 bits a channel; nearly transparent pixels are skipped. Null when too few pixels are opaque.
 */
export function photoColours(data: ArrayLike<number>): PhotoColours | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let pixels = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 128) continue;
    const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key);
    if (k) { k.n++; k.r += r; k.g += g; k.b += b; } else buckets.set(key, { n: 1, r, g, b });
    pixels++;
  }
  if (pixels < MIN_PIXELS) return null;
  const all = [...buckets.values()].map((k) => ({ n: k.n, rgb: [k.r / k.n / 255, k.g / k.n / 255, k.b / k.n / 255] as Rgb }));
  // Merge each bucket's neighbours into its weight so a gradient of near-identical shades counts as one colour.
  const near = (a: Rgb, b: Rgb) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 0.16;
  const weight = (x: (typeof all)[number]) => all.reduce((s, y) => s + (near(x.rgb, y.rgb) ? y.n : 0), 0);
  const ranked = all.map((x) => ({ ...x, w: weight(x), lch: toLch(x.rgb) })).sort((a, b) => b.w - a.w || b.n - a.n);
  const dominant = ranked[0];
  if (!dominant) return null;
  // The accent: the most colourful colour that covers at least 2% of the photo, its share counting a little.
  const floor = pixels * 0.02;
  const candidates = ranked.filter((x) => x.w >= floor);
  const accent = candidates.reduce((best, x) => (x.lch.c * Math.sqrt(x.w / pixels) > best.lch.c * Math.sqrt(best.w / pixels) ? x : best), candidates[0] ?? dominant);
  return { dominant: dominant.rgb, accent: accent.rgb, pixels };
}

// ---------------------------------------------------------------- deriving a palette, then making it pass

/** Where each colour starts, per mode, in OKLCH lightness; chroma is capped so the chrome stays a material, not a poster. */
const TARGET = {
  light: { plane: [0.82, 0.965], head: -0.035, ink: 0.2, ink2: 0.27, muted: 0.45, faint: 0.5, accent: 0.52, planeC: 0.04, inkC: 0.025, accentC: 0.16 },
  dark: { plane: [0.17, 0.33], head: 0.035, ink: 0.96, ink2: 0.9, muted: 0.77, faint: 0.71, accent: 0.74, planeC: 0.035, inkC: 0.02, accentC: 0.14 },
} as const;
/** How far a nudge may move a colour's lightness from where it was derived before the pair counts as failing. */
export const MAX_NUDGE = 0.4;

export function derivePalette(c: PhotoColours, mode: Mode): ChromePalette {
  const t = TARGET[mode];
  const d = toLch(c.dominant), a = toLch(c.accent);
  const h = d.h, pc = Math.min(d.c, t.planeC);
  const planeL = Math.min(t.plane[1], Math.max(t.plane[0], d.l));
  const plane: Lch = { l: planeL, c: pc, h };
  const tone = (l: number, cMax = t.inkC): string => lchHex({ l, c: Math.min(d.c, cMax), h });
  const inkRgb = fromLch({ l: t.ink, c: Math.min(d.c, t.inkC), h });
  return {
    plane: lchHex(plane),
    head: lchHex({ l: planeL + t.head, c: pc, h }),
    ink: tone(t.ink), ink2: tone(t.ink2), muted: tone(t.muted), faint: tone(t.faint),
    hair: toRgba(inkRgb, mode === "light" ? 0.14 : 0.11),
    sel: toRgba(inkRgb, mode === "light" ? 0.08 : 0.1),
    grain: toRgba(inkRgb, mode === "light" ? 0.05 : 0.035),
    accent: lchHex({ l: t.accent, c: Math.min(Math.max(a.c, 0.06), t.accentC), h: a.c < 0.02 ? h : a.h }),
  };
}

export interface Nudge { pair: Pair; from: number; to: number }
export interface Fixed { palette: ChromePalette; results: PairResult[]; nudges: Nudge[]; failing: PairResult[] }

/**
 * Make every pair pass by moving its foreground's lightness away from the ground (darker in light, lighter in dark), a step
 * at a time, losing a little colour as it goes. A foreground that would have to move more than MAX_NUDGE stays failing.
 * Translucent tokens (`hair`, `sel`, `grain`) follow the ink they are made from. Pure: the palette given is not changed.
 */
export function fixPalette(p0: ChromePalette, mode: Mode): Fixed {
  const p: ChromePalette = { ...p0 };
  const before = new Map(checkPalette(p0).map((r) => [r.pair.id, r.ratio]));
  const dir = mode === "light" ? -1 : 1;
  for (let round = 0; round < 3; round++) {
    let changed = false;
    for (const pair of PAIRS) {
      const fails = () => contrastRatio(rgbOf(p[pair.fg]), groundOf(p, pair.bg)) < pair.needs;
      if (!fails()) continue;
      const start = toLch(rgbOf(p0[pair.fg]));
      const cur = toLch(rgbOf(p[pair.fg]));
      let l = cur.l, c = cur.c;
      while (fails() && Math.abs(l - start.l) < MAX_NUDGE && l > 0 && l < 1) {
        l = unit(l + dir * 0.01); c *= 0.97;
        p[pair.fg] = lchHex({ l, c, h: cur.h });
        changed = true;
      }
    }
    if (!changed) break;
  }
  const results = checkPalette(p);
  const nudges: Nudge[] = [];
  for (const r of results) {
    const from = before.get(r.pair.id);
    if (from !== undefined && from < r.pair.needs && Math.abs(from - r.ratio) > 0.005) nudges.push({ pair: r.pair, from, to: r.ratio });
  }
  return { palette: p, results, nudges, failing: results.filter((r) => !r.pass) };
}

export type Derivation =
  | { ok: true; material: PhotoMaterial; light: Fixed; dark: Fixed }
  | { ok: false; reason: string; material?: PhotoMaterial; light?: Fixed; dark?: Fixed };

/** Not enough of a photo, or a photo whose colours cannot pass even after nudging: the sentence the Apply button shows. */
export const NOT_ENOUGH = "There is not enough of this photo to take colours from. Try a larger photo, or one without transparency.";
export function failureSentence(f: PairResult, mode: Mode): string {
  return `${f.pair.label} would reach only ${formatRatio(f.ratio)} in ${mode === "light" ? "Light" : "Dark"}, and needs ${formatRatio(f.pair.needs)}. Nudging it further would lose the photo's colour, so this photo cannot apply.`;
}

/** Pixels to a checked material, for both modes. */
export function derivePhotoMaterial(data: ArrayLike<number>): Derivation {
  const colours = photoColours(data);
  if (!colours) return { ok: false, reason: NOT_ENOUGH };
  const light = fixPalette(derivePalette(colours, "light"), "light");
  const dark = fixPalette(derivePalette(colours, "dark"), "dark");
  const material = { light: light.palette, dark: dark.palette };
  const fail = light.failing[0] ? failureSentence(light.failing[0], "light") : dark.failing[0] ? failureSentence(dark.failing[0], "dark") : null;
  return fail ? { ok: false, reason: fail, material, light, dark } : { ok: true, material, light, dark };
}

export const formatRatio = (r: number): string => `${(Math.floor(r * 10) / 10).toFixed(1)}:1`;

// ---------------------------------------------------------------- keeping it

export const MATERIAL_LS = "mini.material.v1";
export interface MaterialState { choice: MaterialChoice; photo: PhotoMaterial | null }
export const EMPTY_STATE: MaterialState = { choice: "none", photo: null };

/** A palette as read back: every key a plain colour (hex, rgb or rgba), opaque where it must be, every pair passing. */
export function readPalette(raw: unknown): ChromePalette | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const out = {} as ChromePalette;
  for (const k of PALETTE_KEYS) {
    const v = o[k];
    if (typeof v !== "string" || v.length > 40) return null;
    const p = parseColor(v);
    if (!p) return null;
    if ((OPAQUE_KEYS as readonly string[]).includes(k) && p.alpha < 1) return null;
    // Written back in our own shapes only, so nothing but a colour ever reaches the stylesheet.
    out[k] = p.alpha < 1 ? toRgba(p.rgb, p.alpha) : toHex(p.rgb);
  }
  return checkPalette(out).every((r) => r.pass) ? out : null;
}

export function readMaterialState(raw: string | null): MaterialState {
  if (!raw) return EMPTY_STATE;
  try {
    const o = JSON.parse(raw) as { choice?: unknown; photo?: { light?: unknown; dark?: unknown } | null };
    const light = o.photo ? readPalette(o.photo.light) : null;
    const dark = o.photo ? readPalette(o.photo.dark) : null;
    const photo = light && dark ? { light, dark } : null;
    const choice = isMaterialChoice(o.choice) ? o.choice : "none";
    return { choice: choice === "photo" && !photo ? "none" : choice, photo };
  } catch { return EMPTY_STATE; }
}
export const writeMaterialState = (s: MaterialState): string => JSON.stringify({ v: 1, choice: s.choice, photo: s.photo });

// ---------------------------------------------------------------- putting it on the page

export const MATERIAL_ATTR = "data-chrome-material";
export const PHOTO_STYLE_ID = "mini-material-photo";
const decl = (p: ChromePalette) => PALETTE_KEYS.map((k) => `--chrome-${k}:${p[k]};`).join("");
/** The photo material's stylesheet: its derived colours as `--chrome-*` custom properties, keyed on the root's mark. */
export function photoCss(m: PhotoMaterial): string {
  return `:root[${MATERIAL_ATTR}="photo"]:not(.dark){${decl(m.light)}}\n:root[${MATERIAL_ATTR}="photo"].dark{${decl(m.dark)}}`;
}

/** Mark the root with a choice (`none` takes the mark off) and write or remove the photo stylesheet. */
export function applyMaterial(choice: MaterialChoice, photo: PhotoMaterial | null, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  const root = doc?.documentElement;
  if (!doc || !root || typeof root.setAttribute !== "function" || typeof doc.getElementById !== "function") return;
  const wear = choice === "photo" && !photo ? "none" : choice;
  if (wear === "none") root.removeAttribute(MATERIAL_ATTR); else root.setAttribute(MATERIAL_ATTR, wear);
  let style = doc.getElementById(PHOTO_STYLE_ID);
  if (wear !== "photo" || !photo) { style?.remove(); return; }
  if (!style) { style = doc.createElement("style"); style.id = PHOTO_STYLE_ID; doc.head.appendChild(style); }
  style.textContent = photoCss(photo);
}
