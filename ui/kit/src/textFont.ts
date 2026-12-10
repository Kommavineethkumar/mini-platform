// Text font: the face Mini's interface text is set in. Google Sans ships with Mini and is the default; Settings ›
// Appearance › Font offers the system's own interface font and whichever well-known families this device has installed.
// The choice is written inline on <html> as `--sans` (so it wins over the token's default in tokens.css) and remembered
// per device in localStorage, like the text size: the fonts installed differ from one device to the next.
// Guarded so importing the kit never touches a missing or stubbed DOM (tests, workers, SSR).
import { platformKind, type PlatformKind } from "./platform";

/** "default" (Google Sans), "system" (the OS interface font), or the name of an installed family from {@link FONT_FAMILIES}. */
export type TextFont = string;

/** The face Mini ships with. */
export const DEFAULT_FONT_NAME = "Google Sans";

/** The system stack: what tokens.css falls back to after the bundled face. */
const SYSTEM_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
/** The token's own value, kept in step with `--sans` in tokens.css (textFont.test.ts checks the two agree). */
export const DEFAULT_STACK = `"Google Sans", "Product Sans", ${SYSTEM_STACK}`;

/**
 * Families offered when this device has them. A web view cannot list the installed fonts, so each of these is probed
 * ({@link fontInstalled}) and only the ones found are shown. Interface faces first, in the order they are listed.
 */
export const FONT_FAMILIES: readonly string[] = [
  "Inter", "Roboto", "Helvetica Neue", "Avenir Next", "Segoe UI", "Ubuntu", "Cantarell", "Noto Sans", "DejaVu Sans",
  "Atkinson Hyperlegible", "Arial", "Verdana", "Tahoma", "Trebuchet MS", "Georgia",
];

/** The name the OS gives its interface font, where it has one name (Linux desktops each choose their own). */
export function systemFontName(p: PlatformKind = platformKind()): string | null {
  if (p === "mac" || p === "ios") return "SF Pro";
  if (p === "windows") return "Segoe UI";
  if (p === "android") return "Roboto";
  return null;
}

const KEY = "mini.textFont";
const isFont = (v: unknown): v is TextFont => v === "default" || v === "system" || (typeof v === "string" && FONT_FAMILIES.includes(v));

function store(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}
function stored(): TextFont | null {
  try { const v = JSON.parse(store()?.getItem(KEY) ?? "null"); return isFont(v) ? v : null; } catch { return null; }
}

/** The `--sans` value for a font, or null for the default (the token's own value then stands). */
export function fontStackOf(font: TextFont): string | null {
  if (font === "system") return SYSTEM_STACK;
  if (font !== "default" && FONT_FAMILIES.includes(font)) return `"${font}", ${DEFAULT_STACK}`;
  return null;
}

/** The stored font ("default" when nothing was picked). */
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

/** Store and apply a font. Anything not offered is stored as the default. */
export function setTextFont(font: TextFont): void {
  const next = isFont(font) ? font : "default";
  try { store()?.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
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
export function fontInstalled(family: string, doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  const width = measurer(doc);
  if (!width) return false;
  return ["monospace", "serif"].some((generic) => width(`"${family}", ${generic}`) !== width(generic));
}

export interface FontOption { readonly value: TextFont; readonly label: string }

/**
 * What Settings lists: Google Sans (Default), the system font by name, then the offered families this device has.
 * `current` is always listed, so a stored choice that is no longer installed still shows as selected. The system
 * font's own family is not listed twice.
 */
export function fontOptions(current: TextFont = getTextFont(), installed: (family: string) => boolean = fontInstalled, p: PlatformKind = platformKind()): FontOption[] {
  const system = systemFontName(p);
  const families = FONT_FAMILIES.filter((f) => f !== system && (f === current || installed(f)));
  return [
    { value: "default", label: `${DEFAULT_FONT_NAME} (Default)` },
    { value: "system", label: system ? `${system} (System)` : "System font" },
    ...families.map((f) => ({ value: f, label: f })),
  ];
}

// Apply the stored font at load, and follow a choice made in another window of the same profile (the desktop's
// pop-out windows share its storage).
function init(): void {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.addEventListener !== "function") return;
  try {
    const s = stored();
    if (s) applyTextFont(s);
    window.addEventListener("storage", (e: StorageEvent) => {
      if (e.key !== KEY) return;
      let v: unknown = null;
      try { v = JSON.parse(e.newValue ?? "null"); } catch { /* not ours */ }
      applyTextFont(isFont(v) ? v : "default");
    });
  } catch { /* no usable DOM: the font is applied when the shell calls setTextFont */ }
}
init();
