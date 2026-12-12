// Fog (docs/design/mini-vision/settings.html#looks, PRODUCT.md decision 11): glass that thickens by itself when the
// text on it would get hard to read, and a meter that shows the ratio. Pure; glassBridge.ts feeds it.
//
// The legibility floor (glassBridge.ts `floorAlpha`) is tuned for the worst wallpaper: white behind the dark theme,
// black behind the light one. Fog replaces that assumption with what is really behind each panel when Mini knows it.
// A backdrop is a grid over the wallpaper; each cell keeps its brightest channel (`hi`) and its darkest (`lo`), 0..=1.
// Over a cell, the floor is set so that the floor laid over the cell is, channel by channel, no closer to the ink than
// the floor at its tuned alpha is over the worst wallpaper. Every ink, on every layer, then keeps the contrast the floor
// was tuned for (liquidTokens.test.ts), however clear the glass gets: over a calm, dark corner the dark theme's glass
// clears; over a white cloud it thickens back to the full floor. Without a backdrop nothing changes: the hardest case
// stands, which is the floor as it was.
//
// Where a backdrop comes from: the desktop's answer to `glass config` may carry `backdrop` (glassBridge.ts
// `parseGlassState`), sampled from the wallpaper it draws, which it lays aspect-filled under the window. Mini cannot
// see the desktop itself, so with no wallpaper there is no backdrop.
import { blendOver, contrastRatio, type Rgb } from "@mini/kit";

/** A wallpaper sampled into `cols` × `rows` cells, row by row. `aspect` is the picture's width over its height. */
export interface Backdrop { cols: number; rows: number; aspect: number; hi: readonly number[]; lo: readonly number[] }
/** A rect in window CSS pixels, and the window's size in the same units. */
export interface Area { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

export const BACKDROP_MAX_CELLS = 4096;
/**
 * Added to how bright (dark theme) or how dark (light theme) a cell may be, so a detail thinner than a cell that the
 * sampling softened still counts. 0.05 of the channel range.
 */
export const FOG_MARGIN = 0.05;
/** The contrast the meter measures against: the kit's text minimum. */
export const TEXT_MIN = 4.5;
/**
 * The faintest ink used for chrome text under Liquid Glass (ui/kit/src/tokens.css, `--faint` in the Liquid rules; a test
 * keeps these in step). The meter shows its contrast: every other ink reads at least as well.
 */
export const CHROME_FAINT: Record<"light" | "dark", Rgb> = { light: [0x3b / 255, 0x3d / 255, 0x44 / 255], dark: [0xc9 / 255, 0xc9 / 255, 0xce / 255] };

const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

/** A backdrop as the desktop sends it, or null when anything about it is off. */
export function parseBackdrop(raw: unknown): Backdrop | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const { cols, rows, aspect, hi, lo } = b;
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || (cols as number) < 1 || (rows as number) < 1) return null;
  const n = (cols as number) * (rows as number);
  if (n > BACKDROP_MAX_CELLS) return null;
  if (typeof aspect !== "number" || !Number.isFinite(aspect) || aspect <= 0 || aspect > 100) return null;
  if (!Array.isArray(hi) || !Array.isArray(lo) || hi.length !== n || lo.length !== n) return null;
  for (let i = 0; i < n; i++) if (!unit(hi[i]) || !unit(lo[i]) || (lo[i] as number) > (hi[i] as number)) return null;
  return { cols: cols as number, rows: rows as number, aspect, hi: hi as number[], lo: lo as number[] };
}

/**
 * The brightest and darkest channel behind `area`, with the picture aspect-filled to the window (centred, cropped on
 * the long side), as the desktop draws it. Null when the area is not over the window.
 */
export function regionTone(b: Backdrop, area: Area, win: Size): { hi: number; lo: number } | null {
  if (!(win.w > 0 && win.h > 0 && area.w > 0 && area.h > 0)) return null;
  // The picture's size in window pixels once it fills the window.
  const scale = Math.max(win.w / b.aspect, win.h);
  const pw = b.aspect * scale, ph = scale;
  const ox = (pw - win.w) / 2, oy = (ph - win.h) / 2;
  const x0 = Math.max(0, area.x), y0 = Math.max(0, area.y);
  const x1 = Math.min(win.w, area.x + area.w), y1 = Math.min(win.h, area.y + area.h);
  if (x1 <= x0 || y1 <= y0) return null;
  const cell = (v: number, size: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((v / size) * count)));
  const c0 = cell(x0 + ox, pw, b.cols), c1 = cell(x1 + ox - 1e-6, pw, b.cols);
  const r0 = cell(y0 + oy, ph, b.rows), r1 = cell(y1 + oy - 1e-6, ph, b.rows);
  let hi = 0, lo = 1;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const i = r * b.cols + c;
    hi = Math.max(hi, b.hi[i]!);
    lo = Math.min(lo, b.lo[i]!);
  }
  return { hi, lo };
}

/**
 * How hostile what is behind a panel is to the theme's ink, 0..=1: 1 is the worst wallpaper (white behind dark, black
 * behind light), and null (nothing known) counts as 1. The margin is included.
 */
export function hostility(tone: { hi: number; lo: number } | null, dark: boolean): number {
  if (!tone) return 1;
  const h = dark ? tone.hi : 1 - tone.lo;
  return Math.min(1, Math.max(0, h + FOG_MARGIN));
}

/**
 * The person's tint lies under the floor, over the backdrop: what the floor covers is then at most this hostile. A Light
 * tint in the dark theme brightens a dark backdrop, so the floor has to stay thicker over it.
 */
export function withTint(hostile: number, user: readonly [number, number, number, number] | null, dark: boolean): number {
  if (!user) return hostile;
  const a = Math.min(1, Math.max(0, user[3]));
  const worst = dark ? Math.max(user[0], user[1], user[2]) : 1 - Math.min(user[0], user[1], user[2]);
  return Math.min(1, Math.max(0, a * worst + (1 - a) * hostile));
}

/**
 * The floor's alpha once fog has taken what is behind the panel into account: the alpha `floor` is tuned for the worst
 * wallpaper, `hostile` is [`hostility`]. The floor over the panel's backdrop is then channel by channel as far from the
 * ink as the tuned floor over the worst wallpaper (1 − a = (1 − floor) / hostile), and never thicker than `floor`.
 */
export function foggedAlpha(floor: number, hostile: number): number {
  if (!Number.isFinite(floor)) return 1;
  if (!(hostile < 1)) return floor;
  if (hostile <= 1 - floor) return 0;
  return Math.min(floor, Math.max(0, Math.round((1 - (1 - floor) / hostile) * 1000) / 1000));
}

/** The worst backdrop colour behind a panel of the given hostility, as a grey. */
export function hostileColour(hostile: number, dark: boolean): Rgb {
  const v = dark ? hostile : 1 - hostile;
  return [v, v, v];
}

/**
 * The contrast of the faintest chrome ink on a panel: its tint (`[r, g, b, a]`, the floor with the person's tint in it)
 * laid over the worst colour behind it.
 */
export function chromeRatio(tint: readonly [number, number, number, number], hostile: number, dark: boolean): number {
  const ground = blendOver([tint[0], tint[1], tint[2]], tint[3], hostileColour(hostile, dark));
  return contrastRatio(CHROME_FAINT[dark ? "dark" : "light"], ground);
}
