// Which colours a terminal has now. A session keeps the name of a theme (its profile's, or none: the setting's), and this says what
// that name stands for: one of Mini's, one the person made, the one for light or for dark, or the one being tried.
import type { ITheme } from "@xterm/xterm";
import { FALLBACK, SCHEME_IDS, SCHEME_NAMES, contrast, parseHex, readToken, schemeIsDark, schemeTheme, type SchemeId, type TokenReader } from "../theme";
import { BUILT_IN, BUILT_IN_IDS } from "./builtin";
import { ANSI_KEYS, flat, isDark, isOwnId, mix, readColor, type Colors, type Theme } from "./model";

/** What a setting holds when the choice is a theme the person made. */
export const YOURS = "yours";
/** What the dark mode's setting holds when it goes along with the other one. */
export const SAME = "same";
/** The names every computer has: what the settings take beside "yours". */
export const KNOWN_IDS: readonly string[] = [...SCHEME_IDS, ...BUILT_IN_IDS];
export const isThemeId = (v: unknown): v is string => typeof v === "string" && (KNOWN_IDS.includes(v) || isOwnId(v));

/** The theme for Mini's light mode and the one for its dark mode. */
export interface Picks { light: string; dark: string }
export interface SettingPicks { scheme: string; schemeDark: string }

let own: readonly Theme[] = [];
let ownPicks: Partial<Picks> = {};
let setting: SettingPicks = { scheme: "mini", schemeDark: SAME };
let trying: string | null = null;

export const registry = {
  setOwn(themes: readonly Theme[], picks: Partial<Picks>): void { own = themes; ownPicks = picks; },
  setSetting(s: SettingPicks): void { setting = { scheme: s.scheme, schemeDark: s.schemeDark }; },
  /** Show one theme in every terminal until it is kept or let go (TrialBar.tsx). Nothing is saved. */
  try(id: string | null): void { trying = id; },
  get trying(): string | null { return trying; },
  get own(): readonly Theme[] { return own; },
};

const isScheme = (id: string): id is SchemeId => (SCHEME_IDS as readonly string[]).includes(id);
export const themeById = (id: string): Theme | undefined => BUILT_IN.find((t) => t.id === id) ?? own.find((t) => t.id === id);
const exists = (id: string | undefined): id is string => !!id && (isScheme(id) || !!themeById(id));
export const themeName = (id: string): string => (isScheme(id) ? SCHEME_NAMES[id] : themeById(id)?.name ?? "A deleted theme");

/** What the settings come to. A theme that is gone (deleted, or made in another workspace) is Mini's own colours. */
export function picks(): Picks {
  const at = (v: string, mine: string | undefined) => { const id = v === YOURS ? mine : v; return exists(id) ? id : "mini"; };
  const light = at(setting.scheme, ownPicks.light);
  return { light, dark: setting.schemeDark === SAME ? light : at(setting.schemeDark, ownPicks.dark) };
}
/** The settings and the kept choice that stand for these two. */
export function picksToSave(p: Picks): { setting: SettingPicks; own: Partial<Picks> } {
  const word = (id: string) => (isOwnId(id) ? YOURS : id);
  return { setting: { scheme: word(p.light), schemeDark: p.light === p.dark ? SAME : word(p.dark) }, own: { ...(isOwnId(p.light) ? { light: p.light } : {}), ...(isOwnId(p.dark) ? { dark: p.dark } : {}) } };
}

/** The theme a session shows: the one being tried, its own (its profile's), or the setting's for the mode Mini is in. */
export function shownTheme(id: string | undefined, dark: boolean): string {
  if (trying && exists(trying)) return trying;
  if (exists(id)) return id;
  return picks()[dark ? "dark" : "light"];
}

const quiet = (c: Colors) => mix(c.selection, c.background, 0.45);
export function xtermTheme(id: string, miniDark: boolean, read: TokenReader = readToken): ITheme {
  if (isScheme(id)) return schemeTheme(id, miniDark, read);
  const c = themeById(id)?.colors;
  if (!c) return schemeTheme("mini", miniDark, read);
  return {
    background: c.background, foreground: c.foreground, cursor: c.cursor, cursorAccent: c.background,
    selectionBackground: c.selection, selectionInactiveBackground: quiet(c), overviewRulerBorder: c.background,
    ...Object.fromEntries(ANSI_KEYS.map((k) => [k, c[k]])),
  };
}
export function themeIsDark(id: string, miniDark: boolean): boolean {
  if (isScheme(id)) return schemeIsDark(id, miniDark);
  const c = themeById(id)?.colors;
  return c ? isDark(c.background) : miniDark;
}

/** Does it have a light and a dark form of its own, that change with Mini? */
export const followsMini = (id: string): boolean => id === "mini" || id === "contrast";

/** A theme's twenty colours, plain: what the gallery draws, and what an edit or an export starts from. */
export function colorsOf(id: string, miniDark: boolean, read: TokenReader = readToken): Colors {
  const own = themeById(id)?.colors;
  if (own) return own;
  const t = xtermTheme(id, miniDark, read) as Record<string, string | undefined>;
  const back = FALLBACK[miniDark ? "dark" : "light"];
  const ground = t.background && parseHex(t.background) ? t.background : back.bg;
  const one = (v: string | undefined, other: string) => { const c = readColor(v); return c ? flat(c, ground) : other; };
  const text = one(t.foreground, back.fg);
  return {
    background: one(ground, back.bg), foreground: text, cursor: one(t.cursor, text), selection: one(t.selectionBackground, mix(ground, text, 0.25)),
    ...Object.fromEntries(ANSI_KEYS.map((k) => [k, one(t[k], text)])),
  } as Colors;
}

export interface GalleryItem { id: string; name: string; own: boolean; dark: boolean; follows: boolean; colors: Colors }
/** Everything there is to pick: the person's own first, then Mini's. `miniDark` is the mode a theme is being picked for. */
export function galleryItems(miniDark: boolean, nowDark: boolean): GalleryItem[] {
  // Mini's tokens on the page are those of the mode it is in: for the other mode, the colours Terminal knows by itself.
  const read: TokenReader = miniDark === nowDark ? readToken : (_, back) => back;
  const row = (id: string, name: string, mine: boolean): GalleryItem => ({ id, name, own: mine, dark: themeIsDark(id, miniDark), follows: followsMini(id), colors: colorsOf(id, miniDark, read) });
  return [...own.map((t) => row(t.id, t.name, true)), ...SCHEME_IDS.map((id) => row(id, SCHEME_NAMES[id], false)), ...BUILT_IN.map((t) => row(t.id, t.name, false))];
}
/** Search by name, and by what a theme is like: "dark", "blue", "warm". */
export function findThemes(items: readonly GalleryItem[], query: string, tone: "all" | "light" | "dark"): GalleryItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => (tone === "all" || i.dark === (tone === "dark")) && words.every((w) => `${i.name.toLowerCase()} ${likeness(i.colors)} ${i.own ? "yours mine" : ""} ${i.follows ? "follows light and dark" : ""}`.includes(w)));
}
/** A few plain words for a theme's look, from its ground and its cursor. */
export function likeness(c: Colors): string {
  const out = [isDark(c.background) ? "dark" : "light"];
  for (const color of [c.background, c.cursor]) {
    const rgb = parseHex(color);
    if (!rgb) continue;
    const [r, g, b] = rgb, hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    if (hi - lo < 9) { out.push("grey", "plain"); continue; }
    const h = ((hi === r ? ((g - b) / (hi - lo)) % 6 : hi === g ? (b - r) / (hi - lo) + 2 : (r - g) / (hi - lo) + 4) * 60 + 360) % 360;
    out.push(h < 20 || h >= 335 ? "red pink warm" : h < 48 ? "orange brown warm" : h < 70 ? "yellow warm" : h < 165 ? "green" : h < 200 ? "teal cyan cool" : h < 255 ? "blue cool" : "purple violet pink");
  }
  if (contrast(c.foreground, c.background) >= 15) out.push("strong contrast");
  return out.join(" ");
}
