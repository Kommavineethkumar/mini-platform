import type { ITheme } from "@xterm/xterm";

export type TokenReader = (name: string, fallback: string) => string;

/** Read a CSS custom property of the document (the Mini tokens). Falls back outside a browser. */
export const readToken: TokenReader = (name, fallback) => {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

/** The two ANSI palettes. Tuned so every colour but black reads on its own background (>= 4.5:1) and bright black (comments, dim text) stays >= 3:1. */
export const ANSI = {
  dark: { black: "#3a3a42", red: "#ff7b76", green: "#4ddb85", yellow: "#f2c14e", blue: "#7aa7ff", magenta: "#b295ff", cyan: "#5fd3e0", white: "#d0d0d6", brightBlack: "#8a8a94", brightRed: "#ff958f", brightGreen: "#7ae8a3", brightYellow: "#f7d27a", brightBlue: "#9dbfff", brightMagenta: "#c8b4ff", brightCyan: "#88e2eb", brightWhite: "#f5f5f7" },
  light: { black: "#1d1d20", red: "#c4262b", green: "#13763a", yellow: "#8a5a00", blue: "#1b55c2", magenta: "#6a3fd0", cyan: "#0a6676", white: "#66666f", brightBlack: "#6a6a73", brightRed: "#c42a2f", brightGreen: "#167c3d", brightYellow: "#946100", brightBlue: "#2563d9", brightMagenta: "#7c4fd6", brightCyan: "#0b7285", brightWhite: "#141416" },
} as const;

type InlineStyle = Pick<CSSStyleDeclaration, "getPropertyValue" | "setProperty" | "removeProperty">;
/**
 * A theme pack sets its surfaces on the root's own style (sdk `pack`), but the pack message carries no `--term-bg`, so the
 * terminal would stay on the kit's near-black or near-white inside a pack's ground. While the pack's `--ground` is there
 * (it is left out under Liquid Glass for packs that allow it) the terminal sits on it, in the pack's ink; otherwise the
 * kit's own terminal tokens apply again. True when anything changed, so the caller repaints.
 */
export function followPackGround(style: InlineStyle): boolean {
  const ground = style.getPropertyValue("--ground").trim();
  const ink = style.getPropertyValue("--ink").trim();
  const want: [string, string][] = [["--term-bg", ground && ink ? ground : ""], ["--term-ink", ground && ink ? ink : ""]];
  let changed = false;
  for (const [name, v] of want) {
    if (style.getPropertyValue(name).trim() === v) continue;
    if (v) style.setProperty(name, v); else style.removeProperty(name);
    changed = true;
  }
  return changed;
}

export const FALLBACK = {
  dark: { bg: "#0c0d0e", fg: "#e6e6ea" },
  light: { bg: "#fbfbfb", fg: "#1d1d20" },
} as const;

/** xterm colours from the Mini tokens (`--term-bg`, `--term-ink`, `--ink`) plus a fixed ANSI palette tuned for each theme. */
export function termTheme(dark: boolean, read: TokenReader = readToken): ITheme {
  const mode = dark ? "dark" : "light";
  const bg = read("--term-bg", FALLBACK[mode].bg);
  const fg = read("--term-ink", FALLBACK[mode].fg);
  return {
    background: bg,
    foreground: fg,
    cursor: read("--ink", fg),
    cursorAccent: bg,
    // A translucent selection keeps the text colour readable on both renderers.
    selectionBackground: dark ? "rgba(108,152,248,.42)" : "rgba(47,111,228,.26)",
    selectionInactiveBackground: dark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.12)",
    overviewRulerBorder: bg, // no line beside the scroll bar's marks: xterm would draw one in the text colour
    ...ANSI[mode],
  };
}

// ---- colour schemes: "mini" follows Mini's tokens and theme; the others are fixed palettes a profile or the setting can pick.

export const SCHEME_IDS = ["mini", "midnight", "paper", "contrast"] as const;
export type SchemeId = (typeof SCHEME_IDS)[number];
export const SCHEME_NAMES: Record<SchemeId, string> = { mini: "Mini (follows the theme)", midnight: "Midnight", paper: "Paper", contrast: "High contrast" };

/** Fixed schemes. `contrast` has a dark and a light form and follows Mini's theme; the others are always dark or light. */
export const SCHEMES = {
  midnight: { dark: true, bg: "#0b1020", fg: "#dfe5f0", ansi: ANSI.dark },
  paper: { dark: false, bg: "#f8f5ec", fg: "#24231f", ansi: { ...ANSI.light, brightRed: "#c42a2f", brightGreen: "#13763a" } },
  contrastDark: { dark: true, bg: "#000000", fg: "#ffffff", ansi: { ...ANSI.dark, black: "#4a4a52", brightBlack: "#a0a0aa", white: "#e8e8ee" } },
  contrastLight: { dark: false, bg: "#ffffff", fg: "#000000", ansi: { ...ANSI.light, brightBlack: "#5a5a63", white: "#55555e" } },
} as const;

/** Is this scheme dark (for the find colours and the selection)? */
export const schemeIsDark = (id: SchemeId, miniDark: boolean) => (id === "midnight" ? true : id === "paper" ? false : miniDark);

/** xterm colours for a scheme. */
export function schemeTheme(id: SchemeId, miniDark: boolean, read: TokenReader = readToken): ITheme {
  if (id === "mini") return termTheme(miniDark, read);
  const s = id === "contrast" ? (miniDark ? SCHEMES.contrastDark : SCHEMES.contrastLight) : SCHEMES[id];
  return {
    background: s.bg, foreground: s.fg, cursor: s.fg, cursorAccent: s.bg,
    selectionBackground: s.dark ? "rgba(108,152,248,.42)" : "rgba(47,111,228,.26)",
    selectionInactiveBackground: s.dark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.12)",
    overviewRulerBorder: s.bg,
    ...s.ansi,
  };
}

/** Find-in-output highlight colours. The search addon only accepts #RRGGBB, so these are opaque and chosen to keep text readable. */
export function findColors(dark: boolean) {
  return dark
    ? { matchBackground: "#4d4313", matchBorder: "#8a7a2a", matchOverviewRuler: "#b8a02f", activeMatchBackground: "#6e5600", activeMatchBorder: "#ffd36a", activeMatchColorOverviewRuler: "#ffd36a" }
    : { matchBackground: "#fff0a0", matchBorder: "#d4b94a", matchOverviewRuler: "#d4b94a", activeMatchBackground: "#ffc94d", activeMatchBorder: "#b07a00", activeMatchColorOverviewRuler: "#b07a00" };
}

// ---- contrast (WCAG 2.x relative luminance), used by the tests and by anything that must pick a readable colour

export function parseHex(c: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split("").map((x) => x + x).join("") : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function luminance([r, g, b]: [number, number, number]): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: string, b: string): number {
  const ca = parseHex(a), cb = parseHex(b);
  if (!ca || !cb) return 0;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
