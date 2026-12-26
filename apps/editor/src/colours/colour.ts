// A colour as code writes it: read, turned into another way of writing it, and written back the way the file already does
// (capitals, short hex, commas or spaces, how it says see-through). Pure: no view, no Editor.
import { NAMED } from "./names";

/** Red, green and blue from 0 to 1, and how solid it is. */
export interface Colour { r: number; g: number; b: number; a: number }
/** Hue 0 to 360, the rest 0 to 1: what the field and the hue of the picker are. */
export interface Hsv { h: number; s: number; v: number; a: number }
export type Kind = "hex" | "rgb" | "hsl" | "oklch";
/** How one is written, apart from which colour it is. */
export interface Form {
  kind: Kind | "name";
  upper?: boolean;
  /** #fff where the colour can be written so. */
  short?: boolean;
  /** `rgb(1, 2, 3)` and not `rgb(1 2 3)`; `tight`: no space after a comma. */
  commas?: boolean;
  tight?: boolean;
  /** `rgba(` or `hsla(`, always or only when it is see-through. */
  named?: boolean;
  /** How solid it is as "50%". */
  alphaPct?: boolean;
  /** Red, green and blue as "50%"; of oklch, its lightness. */
  pct?: boolean;
  /** "deg" behind the hue. */
  deg?: boolean;
  /** Digits behind the point that the numbers may have. */
  digits?: number;
}
export interface Read { colour: Colour; form: Form }

const unit = (n: number): number => Math.min(1, Math.max(0, n));
const turn = (h: number): number => ((h % 360) + 360) % 360;

// ---------------------------------------------------------------- between the spaces

export function toHsv({ r, g, b, a }: Colour, hue = 0): Hsv {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  // A grey has no hue of its own: the one it had stays, so the field does not jump.
  const h = d < 1e-6 ? hue : turn(60 * (max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4));
  return { h, s: max ? d / max : 0, v: max, a };
}
export function fromHsv({ h, s, v, a }: Hsv): Colour {
  const at = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return { r: at(5), g: at(3), b: at(1), a };
}
export function toHsl({ r, g, b, a }: Colour, hue = 0): { h: number; s: number; l: number; a: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  return { h: toHsv({ r, g, b, a }, hue).h, s: d < 1e-6 ? 0 : d / (1 - Math.abs(2 * l - 1)), l, a };
}
const fromHsl = (h: number, s: number, l: number, a: number): Colour => {
  const at = (n: number) => { const k = (n + turn(h) / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return { r: unit(at(0)), g: unit(at(8)), b: unit(at(4)), a };
};
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const curved = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** Lightness 0 to 1, chroma, hue (Björn Ottosson's OKLab). */
export function toOklch({ r, g, b, a }: Colour, hue = 0): { l: number; c: number; h: number; a: number } {
  const [R, G, B] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, C = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, c = Math.hypot(A, C);
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: c < 2e-4 ? 0 : c, h: c < 2e-4 ? hue : turn((Math.atan2(C, A) * 180) / Math.PI), a };
}
function oklchRaw(L: number, c: number, h: number): [number, number, number] {
  const t = (h * Math.PI) / 180, A = c * Math.cos(t), B = c * Math.sin(t);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [curved(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), curved(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), curved(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
/** One that a screen cannot show is brought in by taking colour out of it, not by changing its hue. */
function fromOklch(l: number, c: number, h: number, a: number): Colour {
  const inside = (x: number) => oklchRaw(l, x, h).every((n) => n > -0.0005 && n < 1.0005);
  let lo = 0, hi = c;
  if (!inside(c)) for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (inside(mid)) lo = mid; else hi = mid; } else lo = c;
  const [r, g, b] = oklchRaw(l, lo, h);
  return { r: unit(r), g: unit(g), b: unit(b), a };
}

// ---------------------------------------------------------------- reading

const NUM = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|turn|rad|grad)?$/i;
interface Num { n: number; unit: string }
const num = (s: string | undefined): Num | null => { if (s?.toLowerCase() === "none") return { n: 0, unit: "" }; const m = s && NUM.exec(s); return m ? { n: Number(m[1]), unit: (m[2] ?? "").toLowerCase() } : null; };
const degrees = ({ n, unit: u }: Num): number | null => (u === "%" ? null : turn(u === "turn" ? n * 360 : u === "rad" ? (n * 180) / Math.PI : u === "grad" ? n * 0.9 : n));
const digitsOf = (s: string): number => Math.min(3, Math.max(0, ...[...s.matchAll(/\.(\d+)/g)].map((m) => m[1]?.length ?? 0)));

/** A colour as it stands in code, or null for what is none (or needs more than itself to be known, like `var()`). */
export function readColour(text: string): Read | null {
  const s = text.trim(), low = s.toLowerCase(), name = NAMED.get(low);
  if (name) return { colour: (readColour(name) as Read).colour, form: { kind: "name" } };
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)?.[1];
  if (hex) {
    const short = hex.length <= 4, full = short ? [...hex].map((c) => c + c).join("") : hex, at = (i: number) => Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return { colour: { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? at(6) : 1 }, form: { kind: "hex", short, ...(/[a-f]/i.test(hex) ? { upper: /[A-F]/.test(hex) } : {}) } };
  }
  const fn = /^(rgb|hsl|oklch)(a)?\(\s*([^()]*?)\s*\)$/i.exec(s);
  if (!fn?.[1] || (fn[2] && /oklch/i.test(fn[1]))) return null;
  const kind = fn[1].toLowerCase() as Kind, body = fn[3] ?? "", commas = body.includes(",");
  const parts = commas ? body.split(",").map((p) => p.trim()) : body.replace("/", " / ").split(/\s+/).filter(Boolean);
  if (!commas && parts.length > 3) { if (parts[3] !== "/" || parts.length !== 5) return null; parts.splice(3, 1); }
  if (parts.length < 3 || parts.length > 4 || (commas && (kind === "oklch" || body.includes("/")))) return null;
  const n = parts.map(num), [x, y, z] = n, alpha = parts.length === 4 ? n[3] : { n: 1, unit: "" };
  if (!x || !y || !z || !alpha || (alpha.unit && alpha.unit !== "%")) return null;
  const a = unit(alpha.unit ? alpha.n / 100 : alpha.n);
  const form: Form = { kind, commas, digits: digitsOf(parts.slice(0, 3).join(" ")), ...(commas && /,\S/.test(body) ? { tight: true } : {}), ...(fn[2] ? { named: true } : {}), ...(/^[A-Z]/.test(fn[1]) ? { upper: true } : {}), ...(parts.length === 4 ? { alphaPct: !!alpha.unit } : {}) };
  if (kind === "rgb") {
    if ([x, y, z].some((v) => v.unit && v.unit !== "%")) return null;
    const of = (v: Num) => unit(v.unit ? v.n / 100 : v.n / 255);
    return { colour: { r: of(x), g: of(y), b: of(z), a }, form: { ...form, pct: !!x.unit } };
  }
  const share = (v: Num): number | null => (v.unit && v.unit !== "%" ? null : unit(v.n / 100));
  if (kind === "hsl") {
    const h = degrees(x), S = share(y), l = share(z);
    return h === null || S === null || l === null ? null : { colour: fromHsl(h, S, l, a), form: { ...form, deg: x.unit === "deg" } };
  }
  const h = degrees(z);
  if (h === null || (x.unit && x.unit !== "%") || (y.unit && y.unit !== "%")) return null;
  return { colour: fromOklch(unit(x.unit ? x.n / 100 : x.n), Math.max(0, y.unit ? (y.n / 100) * 0.4 : y.n), h, a), form: { ...form, pct: !!x.unit, deg: z.unit === "deg" } };
}

// ---------------------------------------------------------------- writing

const tidy = (n: number, digits: number): string => { const s = n.toFixed(digits); return s.includes(".") ? s.replace(/\.?0+$/, "") : s === "-0" ? "0" : s; };
const pair = (n: number): string => Math.round(unit(n) * 255).toString(16).padStart(2, "0");
/** Six digits, or eight for one that is see-through: how a colour is compared and kept. */
export const hexOf = (c: Colour): string => `#${pair(c.r)}${pair(c.g)}${pair(c.b)}${c.a < 0.998 ? pair(c.a) : ""}`;

/** `hue`: the one to say for a grey, which has none. */
export function writeColour(c: Colour, form: Form, hue = 0): string {
  const see = c.a < 0.998, alpha = form.alphaPct ? `${tidy(c.a * 100, 0)}%` : tidy(c.a, 2);
  const end = (name: string, parts: string[], join: string, slash: string) => {
    const fn = `${name}${form.commas && (see || form.named) ? "a" : form.named ? "a" : ""}`;
    return `${form.upper ? fn.toUpperCase() : fn}(${parts.join(join)}${see || (form.named && form.commas) ? `${slash}${alpha}` : ""})`;
  };
  const comma = form.tight ? "," : ", ", join = form.commas ? comma : " ", slash = form.commas ? comma : " / ";
  if (form.kind === "rgb") return end("rgb", [c.r, c.g, c.b].map((n) => (form.pct ? `${tidy(n * 100, Math.min(1, form.digits ?? 1))}%` : String(Math.round(n * 255)))), join, slash);
  if (form.kind === "hsl") {
    const { h, s, l } = toHsl(c, hue), d = Math.min(1, form.digits ?? 1);
    return end("hsl", [`${tidy(turn(Number(h.toFixed(d))), d)}${form.deg ? "deg" : ""}`, `${tidy(s * 100, d)}%`, `${tidy(l * 100, d)}%`], join, slash);
  }
  if (form.kind === "oklch") {
    const { l, c: chroma, h } = toOklch(c, hue);
    return end("oklch", [form.pct === false ? tidy(l, 3) : `${tidy(l * 100, 1)}%`, tidy(chroma, 3), `${tidy(turn(Number(h.toFixed(1))), 1)}${form.deg ? "deg" : ""}`], " ", " / ");
  }
  const long = hexOf(c).slice(1), hex = form.short && [...long].every((x, i) => i % 2 === 1 || x === long[i + 1]) ? [...long].filter((_, i) => i % 2 === 0).join("") : long;
  return `#${form.upper ? hex.toUpperCase() : hex}`;
}

/** How a file writes colours, for one it has to write another way than it stands there. */
export interface Habits { upper: boolean; commas: boolean }
export function habitsOf(text: string, css: boolean): Habits {
  let up = 0, low = 0;
  for (const m of text.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi)) if (/[A-F]/.test(m[0])) up++; else if (/[a-f]/.test(m[0])) low++;
  const commas = (text.match(/\b(?:rgb|hsl)a?\([^(),]*,/gi) ?? []).length, spaces = (text.match(/\b(?:rgb|hsl)a?\(\s*[\d.]+(?:%|deg)?\s+[\d.]/gi) ?? []).length;
  // Plain style sheets take either; what else reads colours may only know the commas.
  return { upper: up > low, commas: commas === spaces ? !css : commas > spaces };
}
/** The way to write `kind`: as `was` when that is what it is, else as the file does. */
export const formFor = (kind: Kind, was: Form, habits: Habits): Form => (was.kind === kind ? (kind === "hex" ? { ...was, upper: was.upper ?? habits.upper } : was)
  : kind === "hex" ? { kind, upper: habits.upper, short: false } : kind === "oklch" ? { kind, pct: true } : { kind, commas: habits.commas, digits: kind === "hsl" ? 1 : 0 });
