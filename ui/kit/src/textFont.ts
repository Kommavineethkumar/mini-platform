// Text font: the face Mini's interface text is set in. Google Sans ships with Mini and is the default; Settings ›
// Appearance › Font offers the system's own interface font and whichever well-known families this device has installed.
// The choice is written inline on <html> as `--sans` (so it wins over the token's default in tokens.css) and remembered
// per device in localStorage, like the text size: the fonts installed differ from one device to the next.
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).
import { platformKind, type PlatformKind } from "./platform";

/** "default" (the OS interface font), "google" (Google Sans), or the name of an installed family from {@link FONT_FAMILIES}. */
export type TextFont = string;

/** The face Mini ships with, offered in Settings as an explicit choice. */
export const WEB_FONT_NAME = "Google Sans";

/** The system stack: the token's own value and the default. `var(--cjk)` is the Chinese, Japanese and Korean faces, ordered by
 *  the person's language (`html[data-han]`, tokens.css), so a stack set on <html> keeps them without naming a family that ignores the person's language. */
const SYSTEM_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, var(--cjk), sans-serif';
/** The token's own value, kept in step with `--sans` in tokens.css (textFont.test.ts checks the two agree). */
export const DEFAULT_STACK = SYSTEM_STACK;
/** Windows' own stack: Windows 11's interface font, then Windows 10's. Kept in step with `--sans` in windows.css (windows.test.ts). */
export const WINDOWS_STACK = '"Segoe UI Variable Text", "Segoe UI", "Mini Windows Symbols", var(--cjk), system-ui, sans-serif';
/** Linux: `--sans` in linux.css. Only `-webkit-system-font` is the desktop's interface font in WebKitGTK; there `system-ui` is
 *  fontconfig's default sans, and "Segoe UI" is answered with a stand-in ahead of it. "Mini Emoji" is linux.css's colour emoji face. */
export const LINUX_STACK = '-webkit-system-font, "Mini Emoji", system-ui, var(--cjk), sans-serif';
const WEB_FACES = '"Google Sans", "Product Sans"';
/** The bundled face ahead of the system stack. Only this stack makes the page fetch the web font. */
export const WEB_FONT_STACK = `${WEB_FACES}, ${SYSTEM_STACK}`;

/**
 * Families offered when this device has them. A web view cannot list the installed fonts, so each of these is probed
 * ({@link fontInstalled}) and only the ones found are shown. Interface faces first, in the order they are listed.
 */
export const FONT_FAMILIES: readonly string[] = [
  "Inter", "Roboto", "Helvetica Neue", "Avenir Next", "Segoe UI", "Ubuntu Sans", "Ubuntu", "Adwaita Sans", "Cantarell", "Noto Sans", "DejaVu Sans",
  "Atkinson Hyperlegible", "Arial", "Verdana", "Tahoma", "Trebuchet MS", "Georgia",
];

/** Interface fonts of other systems, which fontconfig stands in for with the default sans. */
const NOT_LINUX: readonly string[] = ["Helvetica Neue", "Avenir Next", "Segoe UI", "Tahoma", "Trebuchet MS", "Verdana"];

/** The name the OS gives its interface font, where it has one name (Linux desktops each choose their own). */
export function systemFontName(p: PlatformKind = platformKind()): string | null {
  if (p === "mac" || p === "ios") return "SF Pro";
  if (p === "windows") return "Segoe UI";
  if (p === "android") return "Roboto";
  return null;
}

const KEY = "mini.textFont";
const isFont = (v: unknown): v is TextFont => v === "default" || v === "google" || v === "system" || (typeof v === "string" && FONT_FAMILIES.includes(v));

function store(): Storage | undefined {
  if (typeof window !== "undefined" && window.origin === "null") return undefined;
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}
/**
 * A stored value as it is read now. Before the system font became the default, "default" was stored for Google Sans and
 * "system" for the system font; both were explicit choices, so "default" reads as Google Sans and "system" as the default.
 * The default itself is stored as nothing, so a stored "default" can only be the old one.
 */
export function readFont(v: unknown): TextFont | null {
  if (!isFont(v)) return null;
  return v === "default" ? "google" : v === "system" ? "default" : v;
}
function stored(): TextFont | null {
  try { return readFont(JSON.parse(store()?.getItem(KEY) ?? "null")); } catch { return null; }
}

/** The `--sans` value for a font, or null for the default (the token's own value then stands). */
export function fontStackOf(font: TextFont, p: PlatformKind = platformKind()): string | null {
  const system = p === "linux" ? LINUX_STACK : p === "windows" ? WINDOWS_STACK : SYSTEM_STACK;
  if (font === "google") return `${WEB_FACES}, ${system}`;
  // DejaVu Sans has line-drawn emoji of its own, so the colour ones go ahead of it.
  if (FONT_FAMILIES.includes(font)) return `${p === "linux" && font === "DejaVu Sans" ? '"Mini Emoji", ' : ""}"${font}", ${system}`;
  return null;
}

/** The stored font ("default" when nothing was picked: the system font). */
export function getTextFont(): TextFont {
  return stored() ?? "default";
}

/** Apply a font to this document without storing it: `--sans` on <html>, removed again for the default. */
export function applyTextFont(font: TextFont, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  let el: HTMLElement | undefined;
  try { el = doc?.documentElement; } catch { el = undefined; }
  const style = el?.style;
  if (!style || typeof style.setProperty !== "function") return;
  const stack = fontStackOf(font);
  if (stack === null) style.removeProperty("--sans");
  else style.setProperty("--sans", stack);
  for (const f of listeners) f(stack === null ? "default" : font);
}

/** Store and apply a font. Anything not offered is the default, which is stored as nothing. */
export function setTextFont(font: TextFont): void {
  const next = font !== "default" && fontStackOf(font) !== null ? font : "default";
  try { if (next === "default") store()?.removeItem(KEY); else store()?.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  applyTextFont(next);
}

const listeners = new Set<(font: TextFont) => void>();
/** Called whenever a font is applied. Returns an unsubscribe function. */
export function onTextFont(f: (font: TextFont) => void): () => void { listeners.add(f); return () => listeners.delete(f); }

/** Measures a sample in `font`; null where there is no canvas to measure with (tests, workers). */
function measurer(doc: Document | undefined): ((font: string) => number) | null {
  try {
    const ctx = doc?.createElement("canvas").getContext?.("2d");
    if (!ctx || typeof ctx.measureText !== "function") return null;
    return (font) => { ctx.font = `72px ${font}`; return ctx.measureText("mmmmmmmmmmlli WwQq 0123").width; };
  } catch { return null; }
}

/**
 * Whether `family` is installed here: a sample set in it measures differently from the same sample in a generic
 * fallback, against two fallbacks so a family that happens to match one of them is still found. False when it cannot
 * be measured.
 */
export function fontInstalled(family: string, doc: Document | undefined = typeof document === "undefined" ? undefined : document, p: PlatformKind = platformKind()): boolean {
  const width = measurer(doc);
  if (!width) return false;
  // Linux answers Apple's and Microsoft's interface fonts with its own default sans when they are missing: that is no such font.
  if (p === "linux" && NOT_LINUX.includes(family) && width(`"${family}", monospace`) === width("sans-serif")) return false;
  return ["monospace", "serif"].some((generic) => width(`"${family}", ${generic}`) !== width(generic));
}

/**
 * The name of the font the Linux desktop is set to, when it is one of {@link FONT_FAMILIES}: the page cannot read the name, so a
 * sample in `-webkit-system-font` is compared with the same sample in each. Null when none matches or it cannot be measured.
 */
export function desktopFontName(doc: Document | undefined = typeof document === "undefined" ? undefined : document, installed: (family: string) => boolean = (f) => fontInstalled(f, doc)): string | null {
  const width = measurer(doc);
  if (!width) return null;
  // A second fallback tells an engine without the keyword (both samples then follow the fallback) from one that has it.
  const own = width("-webkit-system-font, monospace");
  if (own !== width("-webkit-system-font, serif")) return null;
  return FONT_FAMILIES.find((f) => width(`"${f}", monospace`) === own && installed(f)) ?? null;
}

export interface FontOption { readonly value: TextFont; readonly label: string }

/**
 * What Settings lists: the system font by name (Default), Google Sans, then the offered families this device has.
 * `current` is always listed, so a stored choice that is no longer installed still shows as selected. The system
 * font's own family is not listed twice.
 */
export function fontOptions(current: TextFont = getTextFont(), installed: (family: string) => boolean = fontInstalled, p: PlatformKind = platformKind(), desktop: string | null = p === "linux" ? desktopFontName() : null): FontOption[] {
  const system = systemFontName(p);
  const families = FONT_FAMILIES.filter((f) => f !== system && (f === current || installed(f)));
  return [
    { value: "default", label: system ? `${system} (Default)` : desktop ? `${desktop} (Default)` : "System font (Default)" },
    { value: "google", label: WEB_FONT_NAME },
    ...families.map((f) => ({ value: f, label: f })),
  ];
}

// Apply the stored font at load, and follow a choice made in another window of the same profile (the desktop's
// pop-out windows share its storage).
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  if (window.origin === "null") return;
  try {
    const s = stored();
    if (s) applyTextFont(s);
    window.addEventListener("storage", (e: StorageEvent) => {
      if (e.key !== KEY) return;
      let v: unknown = null;
      try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
      applyTextFont(readFont(v) ?? "default");
    });
  } catch { /* no usable DOM: the font is applied when the shell calls setTextFont */ }
}

/** The Han variant to prefer, from the person's language: "ja", "ko", "zh-Hans", "zh-Hant" (Taiwan, Macau) or "zh-HK"; null for any
 *  other language, or a tag that is not well formed. This is a font choice only. Mini's words are English, so `<html lang>`
 *  stays "en" (a screen reader, the spell checker and hyphenation read the language the text is written in); the faces in
 *  tokens.css key on `html[data-han]` instead. */
export function hanVariantOf(language: string | null | undefined): string | null {
  const tag = (language ?? "").trim();
  if (!tag) return null;
  try {
    const locale = new Intl.Locale(Intl.getCanonicalLocales(tag)[0] ?? "").maximize();
    if (locale.language === "ja" || locale.language === "ko") return locale.language;
    if (locale.language !== "zh") return null;
    if (locale.script !== "Hant") return "zh-Hans";
    return locale.region === "HK" ? "zh-HK" : "zh-Hant";
  } catch { return null; }
}

/** Set `html[data-han]` from the person's language so the CJK faces in tokens.css put that language's glyph forms first. It never
 *  writes `lang`. Removes the attribute when the language needs no variant. Returns the variant, or null with no DOM. */
export function syncHanVariant(doc: Document | null = typeof document === "undefined" ? null : document, language: string | null = typeof navigator === "undefined" ? null : navigator.language): string | null {
  const el = doc?.documentElement;
  if (!el) return null;
  const han = hanVariantOf(language);
  if (han) el.setAttribute("data-han", han); else el.removeAttribute("data-han");
  return han;
}

init();
try { syncHanVariant(); } catch { /* a page without a full DOM: the variant is set when the shell calls syncHanVariant */ }
