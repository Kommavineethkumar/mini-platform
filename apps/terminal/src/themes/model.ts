// A terminal theme as Terminal keeps it: a name and twenty colours. Pure: reading, checking and mending, no page and no storage.
import { contrast, parseHex } from "../theme";

export const ANSI_KEYS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
export const BASE_KEYS = ["background", "foreground", "cursor", "selection"] as const;
export type BaseKey = (typeof BASE_KEYS)[number];
export type ColorKey = BaseKey | (typeof ANSI_KEYS)[number];
export const COLOR_KEYS: readonly ColorKey[] = [...BASE_KEYS, ...ANSI_KEYS];
/** Every colour, as `#rrggbb`. */
export type Colors = Record<ColorKey, string>;
export interface Theme { id: string; name: string; colors: Colors }

export const COLOR_NAMES: Record<ColorKey, string> = {
  background: "Background", foreground: "Text", cursor: "Cursor", selection: "Selected text",
  black: "Black", red: "Red", green: "Green", yellow: "Yellow", blue: "Blue", magenta: "Magenta", cyan: "Cyan", white: "White",
  brightBlack: "Bright black", brightRed: "Bright red", brightGreen: "Bright green", brightYellow: "Bright yellow", brightBlue: "Bright blue", brightMagenta: "Bright magenta", brightCyan: "Bright cyan", brightWhite: "Bright white",
};

export const NAME_MAX = 40;
/** As many of a person's own themes as are kept. */
export const OWN_MAX = 100;
const OWN_ID = /^my-[a-z0-9-]{1,40}$/;
export const isOwnId = (id: unknown): id is string => typeof id === "string" && OWN_ID.test(id);
export const newId = (): string => `my-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** One line, no control characters, not endless. */
export const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, NAME_MAX).trim() : "");
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
export const nameTaken = (name: string, names: readonly string[]): boolean => names.some((n) => same(n, name));
/** The name itself, or with the first number that is free: "Harbour copy", "Harbour copy 2". */
export function freeName(name: string, names: readonly string[]): string {
  if (!nameTaken(name, names)) return name;
  const stem = name.replace(/ \d+$/, "");
  for (let n = 2; ; n++) {
    const next = `${stem.slice(0, NAME_MAX - String(n).length - 1).trimEnd()} ${n}`;
    if (!nameTaken(next, names)) return next;
  }
}

const two = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0");
const hex = (r: number, g: number, b: number) => `#${two(r)}${two(g)}${two(b)}`;

export interface Rgba { hex: string; alpha: number }
/** The ways a colour is written in theme files and by people: #rgb, #rrggbb, #rrggbbaa, 0xrrggbb, rrggbb, rgb(…) and X11's rgb:rr/gg/bb. */
export function readColor(v: unknown): Rgba | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  const h = /^(?:#|0x)?([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (h) {
    if (h.length === 6 || h.length === 8) return { hex: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
    if (h.length === 3 || h.length === 4) return { hex: `#${[...h.slice(0, 3)].map((c) => c + c).join("")}`, alpha: h.length === 4 ? parseInt(h[3]!, 16) / 15 : 1 };
    return null;
  }
  const x = /^rgb:([0-9a-f]{1,4})\/([0-9a-f]{1,4})\/([0-9a-f]{1,4})$/.exec(s);
  if (x) { const part = (p: string) => (parseInt(p, 16) / (16 ** p.length - 1)) * 255; return { hex: hex(part(x[1]!), part(x[2]!), part(x[3]!)), alpha: 1 }; }
  const f = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/.exec(s);
  if (!f) return null;
  const n = [f[1], f[2], f[3]].map(Number);
  if (n.some((c) => !(c >= 0 && c <= 255))) return null;
  const a = f[4] === undefined ? 1 : Number(f[4]) / (f[5] ? 100 : 1);
  return { hex: hex(n[0]!, n[1]!, n[2]!), alpha: Math.min(1, Math.max(0, a)) };
}
/** A colour a person typed, as `#rrggbb`, or null. */
export const typedColor = (v: string): string | null => readColor(v)?.hex ?? null;

/** `t` of the way from one colour to another. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return a;
  return hex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
/** A see-through colour as it looks on `under`. */
export const flat = (c: Rgba, under: string): string => (c.alpha >= 1 ? c.hex : mix(under, c.hex, c.alpha));

const BLACK = hex(0, 0, 0), WHITE = hex(255, 255, 255);
/** Is a ground dark: does white read better on it than black? */
export const isDark = (background: string): boolean => contrast(WHITE, background) >= contrast(BLACK, background);

export function readColors(raw: unknown): Colors | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>, out = {} as Colors;
  for (const k of COLOR_KEYS) {
    const v = o[k];
    if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) return null;
    out[k] = v.toLowerCase();
  }
  return out;
}
export function readTheme(raw: unknown): Theme | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>, name = cleanName(o.name), colors = readColors(o.colors);
  return isOwnId(o.id) && name && colors ? { id: o.id, name, colors } : null;
}
export const sameColors = (a: Colors, b: Colors): boolean => COLOR_KEYS.every((k) => a[k] === b[k]);

// ---- can it be read?

export interface Issue { key: ColorKey; /** What is wrong, in a sentence. */ says: string; ratio: number; need: number }
/** How far a colour must stand out from the ground. Bright black is for text that is meant to be quiet; a dark theme's black is a ground of its own. */
function need(key: ColorKey, dark: boolean): number {
  if (key === "background" || key === "selection" || (dark && key === "black")) return 0;
  return key === "cursor" || key === "brightBlack" ? 3 : 4.5;
}
const SELECTION_SEEN = 1.18;

export function issues(c: Colors): Issue[] {
  const dark = isDark(c.background), out: Issue[] = [];
  for (const key of COLOR_KEYS) {
    const least = need(key, dark), ratio = contrast(c[key], c.background);
    if (least && ratio < least) out.push({ key, ratio, need: least, says: key === "cursor" ? "The cursor is hard to see on the background" : key === "foreground" ? "Text is hard to read on the background" : `${COLOR_NAMES[key]} is hard to read on the background` });
  }
  const seen = contrast(c.selection, c.background), over = contrast(c.foreground, c.selection);
  if (over < 4.5) out.push({ key: "selection", ratio: over, need: 4.5, says: "Text is hard to read once it is selected" });
  else if (seen < SELECTION_SEEN) out.push({ key: "selection", ratio: seen, need: SELECTION_SEEN, says: "Selected text looks the same as the rest" });
  return out;
}

/** The nearest colour, lighter or darker, that stands out from `ground` by `least`. Hue and strength change as little as they can. */
export function lifted(color: string, ground: string, least: number): string {
  if (contrast(color, ground) >= least) return color;
  const end = contrast(WHITE, ground) >= contrast(BLACK, ground) ? WHITE : BLACK;
  let lo = 0, hi = 1;
  for (let i = 0; i < 12; i++) { const at = (lo + hi) / 2; if (contrast(mix(color, end, at), ground) >= least) hi = at; else lo = at; }
  return mix(color, end, hi);
}

/** The colour that mends one issue. */
export function mended(c: Colors, key: ColorKey): string {
  // Text gets a little more than it needs, so that it still reads on the colour behind a selection.
  if (key !== "selection") return lifted(c[key], c.background, need(key, isDark(c.background)) + (key === "foreground" ? 1.2 : 0.02));
  const fits = (v: string) => contrast(c.foreground, v) >= 4.5 && contrast(v, c.background) >= SELECTION_SEEN;
  // What was picked, nearer and nearer to the ground; else the first step off the ground, lighter or darker, that shows and still reads.
  for (let t = 0; t < 1; t += 0.05) { const next = mix(c.selection, c.background, t); if (fits(next)) return next; }
  for (let t = 0.02; t <= 1; t += 0.02) for (const end of [c.foreground, WHITE, BLACK]) { const next = mix(c.background, end, t); if (fits(next)) return next; }
  return mix(c.background, c.foreground, 0.12);
}
export function mendAll(c: Colors): Colors {
  let out = c;
  // Selected text is measured against the text, so it comes after it: COLOR_KEYS has them in that order, and issues() too.
  for (const { key } of issues(c)) out = { ...out, [key]: mended(out, key) };
  for (const { key } of issues(out)) out = { ...out, [key]: mended(out, key) };
  return out;
}
