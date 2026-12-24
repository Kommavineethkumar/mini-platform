// A theme's finish (theme format 2, `theme.finish`): how surfaces are lit and drawn, beyond what tokens and component slots
// can say. A finish is one of a few words, each drawn by Mini itself (ui/kit/src/finish.css for the kit's parts in every app,
// frame/finish.css for the shell), so a theme file still carries only data. It reaches a page as the mark `finish-<name>` in
// `data-look`, which goes away under Increase contrast and is never read under forced colours.
//
// A finish also uses each app's own colour, the one its icon has. This module works out the few tokens that carry it, for one
// theme, mode and app, and turns every tint down until the theme's words still read on it.
// Leaf module: no store, no DOM.
import { blendOver, contrastRatio, parseColor, type Rgb } from "@mini/kit";
import type { PackMode, PackPalette } from "./themePack";

export const PACK_FINISHES = ["soft-light", "crafted", "full-colour"] as const;
export type PackFinish = (typeof PACK_FINISHES)[number];
/** The mark a finish puts in `data-look`. */
export const finishMark = (finish: PackFinish): string => `finish-${finish}`;

/** An app's colour as its Jelly icon draws it: the main tone and the dark one (iconPacks/jelly; finish.test.ts keeps them equal). */
export interface AppTint { mid: string; deep: string }
const TINTS: Readonly<Record<string, AppTint>> = {
  "dev.mini.agent": { mid: "#fc9e3d", deep: "#9a581d" }, // style-ok: the icon's own tones
  "dev.mini.browser": { mid: "#47cfff", deep: "#1d6c9a" }, // style-ok: the icon's own tones
  "dev.mini.builder": { mid: "#9e78fc", deep: "#411d9a" }, // style-ok: the icon's own tones
  "dev.mini.canvas": { mid: "#fc78c3", deep: "#9a1d64" }, // style-ok: the icon's own tones
  "dev.mini.capital": { mid: "#b9ec22", deep: "#7b9a1d" }, // style-ok: the icon's own tones
  "dev.mini.checkin": { mid: "#44f49e", deep: "#1d9a53" }, // style-ok: the icon's own tones
  "dev.mini.creative": { mid: "#cc78fc", deep: "#6c1d9a" }, // style-ok: the icon's own tones
  "dev.mini.dashboard": { mid: "#7892fc", deep: "#1d369a" }, // style-ok: the icon's own tones
  "dev.mini.editor": { mid: "#69e7ff", deep: "#1d8c9a" }, // style-ok: the icon's own tones
  "dev.mini.files": { mid: "#42bdff", deep: "#1d589a" }, // style-ok: the icon's own tones
  "dev.mini.focus": { mid: "#48fcec", deep: "#1d9a8a" }, // style-ok: the icon's own tones
  "dev.mini.moldable": { mid: "#65ffd7", deep: "#1d9a79" }, // style-ok: the icon's own tones
  "dev.mini.notes": { mid: "#ffe951", deep: "#9a871d" }, // style-ok: the icon's own tones
  "dev.mini.reader": { mid: "#fc788c", deep: "#9a1d30" }, // style-ok: the icon's own tones
  "dev.mini.recipes": { mid: "#fc78a0", deep: "#9a1d43" }, // style-ok: the icon's own tones
  "dev.mini.schedule": { mid: "#639fff", deep: "#1d5c9a" }, // style-ok: the icon's own tones
  "dev.mini.sysmon": { mid: "#74ff70", deep: "#1d9a53" }, // style-ok: the icon's own mid; it has no dark tone, so Check-ins' green
  "dev.mini.teamboard": { mid: "#37edbf", deep: "#1d9a7d" }, // style-ok: the icon's own tones
  "dev.mini.terminal": { mid: "#b1ff4c", deep: "#6c9a1d" }, // style-ok: the icon's own tones
  "dev.mini.vault": { mid: "#78affc", deep: "#1d519a" }, // style-ok: the icon's own tones
  "dev.mini.voice": { mid: "#ff5297", deep: "#9a1d4f" }, // style-ok: the icon's own tones
};
export const TINTED_APPS: readonly string[] = Object.keys(TINTS);
const TINT_LIST = Object.values(TINTS);

/** The colour an app is drawn in: its icon's, or for an app Mini does not know, always the same one picked by its id. */
export function appTint(appId: string): AppTint {
  if (Object.hasOwn(TINTS, appId)) return TINTS[appId] as AppTint;
  let h = 0;
  for (const c of appId) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return TINT_LIST[h % TINT_LIST.length] as AppTint;
}

const rgb = (c: string): Rgb => parseColor(c)?.rgb ?? [0, 0, 0];
const toHex = (c: Rgb): string => `#${c.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("")}`;
/** `base` with `tint` laid over it at `amount` (0 to 1). */
const over = (base: string, tint: string, amount: number): string => toHex(blendOver(rgb(tint), amount, rgb(base)));

const TEXT_MIN = 4.5;
/** True when all of a theme's words read on this colour. */
export const reads = (p: PackPalette, bg: string): boolean => [p.ink, p.ink2, p.muted, p.faint].every((c) => contrastRatio(c, bg) >= TEXT_MIN);
/** The tint at the wanted strength, or as much of it as the theme's words can be read on. */
function tinted(p: PackPalette, base: string, tint: string, amount: number): string {
  for (let a = amount; a > 0.005; a -= 0.01) { const c = over(base, tint, a); if (reads(p, c)) return c; }
  return base;
}

/** The band an app's name sits on in Full colour: the app's tone, moved toward the other end from the ink until ink reads well past 4.5:1. */
export function bandOf(p: PackPalette, mode: PackMode, t: AppTint): string {
  const from = mode === "light" ? t.mid : t.deep;
  const away = mode === "light" ? "#ffffff" : "#000000"; // style-ok: the end of the scale away from the ink
  for (let a = 0; a < 1; a += 0.02) { const c = over(from, away, a); if (contrastRatio(p.ink, c) >= 7) return c; }
  return away;
}

/** The three colour tokens a finish's drawing reads (`--x-app`, `--x-app-deep`, `--x-band`), for one app. */
export function tintTokens(p: PackPalette, mode: PackMode, appId: string): Record<string, string> {
  const t = appTint(appId);
  return { "x-app": t.mid, "x-app-deep": t.deep, "x-band": bandOf(p, mode, t) };
}

/** What a finish changes for one app's page: surfaces (tokens) and the row fills of the look (`c`). */
export function finishFor(finish: PackFinish, p: PackPalette, mode: PackMode, appId: string): { tokens: Record<string, string>; c: Record<string, string> } {
  const t = appTint(appId);
  const tokens = tintTokens(p, mode, appId);
  const light = mode === "light";
  if (finish === "soft-light") tokens.side = tinted(p, p.wash, t.mid, light ? 0.14 : 0.06);
  if (finish === "crafted") tokens.side = p.wash;
  if (finish !== "full-colour") return { tokens, c: {} };
  const tone = light ? t.mid : t.deep;
  tokens.side = tinted(p, p.ground, tone, light ? 0.22 : 0.2);
  tokens.wash = tinted(p, p.ground, tone, light ? 0.16 : 0.22);
  return { tokens, c: { "row-sel-c": tinted(p, p.ground, tone, light ? 0.62 : 0.55), "row-hov-c": tinted(p, p.ground, tone, light ? 0.36 : 0.34) } };
}
