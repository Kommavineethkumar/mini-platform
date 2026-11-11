// Colour contrast the way WCAG 2.x measures it, and the OKLab lightness clamp the focus ring uses (tokens.css, NU1).
// Pure functions, no DOM: for tests, audits and apps that check their own colours (developer/ui-guidelines.md).

/** sRGB channels from 0 to 1. */
export type Rgb = readonly [number, number, number];
/** A parsed colour and its alpha (0 to 1). */
export interface Rgba { rgb: Rgb; alpha: number }

const unit = (v: number) => Math.min(1, Math.max(0, v));

function channel(s: string, max: number): number | null {
  const pct = s.endsWith("%");
  const n = Number(pct ? s.slice(0, -1) : s);
  return Number.isFinite(n) ? unit(pct ? n / 100 : n / max) : null;
}

/**
 * `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()` (comma or space syntax, `/ alpha`). Anything else
 * (keywords, `var()`, `color-mix()`, other colour spaces) gives null: resolve it first.
 */
export function parseColor(css: string): Rgba | null {
  const s = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const at = (i: number) => parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
    return { rgb: [at(0), at(1), at(2)], alpha: full.length === 8 ? at(3) : 1 };
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(s)?.[1];
  if (!fn) return null;
  const parts = fn.includes(",") ? fn.split(",").map((p) => p.trim()) : fn.replace("/", " / ").split(/\s+/).filter((p) => p && p !== "/");
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [r, g, b] = parts.slice(0, 3).map((p) => channel(p, 255));
  const alpha = parts.length === 4 ? channel(parts[3]!, 1) : 1;
  return r == null || g == null || b == null || alpha == null ? null : { rgb: [r, g, b], alpha };
}

function opaque(c: Rgb | string, what: string): Rgb {
  if (typeof c !== "string") return c;
  const p = parseColor(c);
  if (!p) throw new Error(`${what}: not a plain colour: ${c}`);
  if (p.alpha < 1) throw new Error(`${what}: must be opaque: ${c}`);
  return p.rgb;
}

/** `top` at `alpha` painted over an opaque `bottom`, as browsers composite (source-over, in sRGB). */
export function blendOver(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const a = unit(alpha);
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a)];
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** WCAG 2.x relative luminance: 0 for black, 1 for white. */
export function relativeLuminance(c: Rgb): number {
  return 0.2126 * toLinear(c[0]) + 0.7152 * toLinear(c[1]) + 0.0722 * toLinear(c[2]);
}

/**
 * WCAG 2.x contrast ratio, from 1 to 21. `bg` must be opaque; a translucent `fg` (a tint, a ring with alpha) is painted
 * over it first, which is what the eye compares.
 */
export function contrastRatio(fg: Rgb | string, bg: Rgb | string): number {
  const under = opaque(bg, "contrastRatio background");
  let over: Rgb;
  if (typeof fg === "string") {
    const p = parseColor(fg);
    if (!p) throw new Error(`contrastRatio: not a plain colour: ${fg}`);
    over = p.alpha < 1 ? blendOver(p.rgb, p.alpha, under) : p.rgb;
  } else over = fg;
  const a = relativeLuminance(over), b = relativeLuminance(under);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// OKLab (Björn Ottosson), the space of CSS `oklab()` and `oklch()`.
function toOklab(c: Rgb): [number, number, number] {
  const [r, g, b] = c.map(toLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function fromOklab(L: number, a: number, b: number): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((v) => unit(fromLinear(unit(v)))) as unknown as Rgb;
}

/** OKLab lightness of an sRGB colour (the `l` of CSS `oklch()`), from 0 to 1. */
export function oklabLightness(c: Rgb): number {
  return toOklab(c)[0];
}

/**
 * CSS `oklch(from <c> min(l, max) c h)` (and `max(l, min)`): the same hue and chroma at a clamped OKLab lightness,
 * clipped to sRGB per channel the way engines clip an out-of-gamut colour. A colour inside the bounds comes back as is.
 */
export function clampLightness(c: Rgb, bounds: { max?: number; min?: number }): Rgb {
  const [L, a, b] = toOklab(c);
  const next = Math.min(bounds.max ?? 1, Math.max(bounds.min ?? 0, L));
  return next === L ? c : fromOklab(next, a, b);
}
