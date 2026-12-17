// Droplet's model: where each drop sits while the bead splits, how a drop swells into its sheet, and which control a key
// moves to. Pure numbers, so every frame of the motion can be checked without a browser. The drawing is droplet.tsx.

/** Sizes, in CSS pixels. A drop is as tall as a small control; an icon-only drop is round. */
export const DROP = {
  /** A drop's height, and an icon-only drop's width. */
  size: 36,
  /** On a touch screen: big enough for a finger. */
  touch: 44,
  /** Space between drops once they have split. */
  space: 6,
  /** A sheet row's height. */
  row: 32,
  /** Space inside a sheet, above its first row and below its last. */
  sheetPad: 6,
  /** The narrowest sheet. */
  sheetMin: 188,
  /** How long the bead shows its title before it splits, the first time it appears (milliseconds). */
  holdMs: 220,
  /** How much later the outer drops leave the bead than the inner ones (share of the split). */
  stagger: 0.14,
} as const;

export interface DropRect { x: number; y: number; w: number; h: number }

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Where each drop rests once split: left to right, `gap` apart, starting at 0. Returns their lefts and the row's width. */
export function restRow(widths: readonly number[], gap: number = DROP.space): { x: number[]; w: number } {
  const x: number[] = [];
  let at = 0;
  for (const w of widths) { x.push(at); at += w + gap; }
  return { x, w: widths.length ? at - gap : 0 };
}

/**
 * The drops while the bead splits. `p` is the split: 0 is one bead in the middle of the row (every drop inside it),
 * 1 is every drop at rest; a spring may carry it a little past 1, and the drops overshoot with it. The drops nearest the
 * middle leave first, the outer ones a moment later, so the row opens like a liquid pulling apart rather than a fan.
 * `bead` is the bead's own width at p = 0 (its title's).
 */
export function splitRow(widths: readonly number[], p: number, bead: number, h: number = DROP.size, gap: number = DROP.space): DropRect[] {
  const rest = restRow(widths, gap);
  const mid = rest.w / 2;
  const n = widths.length;
  const centre = (n - 1) / 2;
  const far = Math.max(centre, 0.5);
  return widths.map((w, i) => {
    // 0 for the middle drop, 1 for the outermost: how long it waits.
    const wait = n > 1 ? (Math.abs(i - centre) / far) * DROP.stagger : 0;
    const t = p >= 1 ? p : clamp((p - wait) / (1 - wait), 0, 1);
    const restMid = (rest.x[i] ?? 0) + w / 2;
    const width = Math.max(h * 0.5, lerp(Math.min(w, bead), w, clamp(t, 0, 1)));
    const cx = lerp(mid, restMid, t);
    return { x: cx - width / 2, y: 0, w: width, h };
  });
}

/** How see-through the joins between drops are: there while the drops are still pulling apart, gone at rest. */
export const necks = (p: number, bloom = 0): number => clamp(Math.max(1 - p, Math.sin(Math.PI * clamp(bloom, 0, 1)) * 0.8), 0, 1);

/** How sharp a drop's icon is: blurred while it is still inside the bead, in focus as it settles (0 sharp … 1 soft). */
export const iconBlur = (p: number): number => clamp(1 - p * 1.25, 0, 1);

/**
 * Where a bloomed drop's sheet goes: as wide as its rows need (at least `DROP.sheetMin`), lined up with the drop, above
 * the row unless `below`, kept inside `bounds` (the row's own coordinates: the room left and right of it) when given.
 */
export function sheetRect(drop: DropRect, rows: number, below: boolean, bounds?: { left: number; right: number }, width: number = DROP.sheetMin): DropRect {
  const w = Math.max(width, drop.w);
  const h = rows * DROP.row + DROP.sheetPad * 2;
  let x = drop.x;
  if (bounds) x = clamp(x, bounds.left, Math.max(bounds.left, bounds.right - w));
  const y = below ? drop.y + drop.h + DROP.space : drop.y - DROP.space - h;
  return { x, y, w, h };
}

/** The drop swelling into its sheet: `b` 0 is the drop, 1 the sheet (a spring may pass 1 a little; the sheet does too). */
export function bloomRect(drop: DropRect, sheet: DropRect, b: number): DropRect {
  const t = Math.max(0, b);
  return { x: lerp(drop.x, sheet.x, t), y: lerp(drop.y, sheet.y, t), w: Math.max(0, lerp(drop.w, sheet.w, t)), h: Math.max(0, lerp(drop.h, sheet.h, t)) };
}

/** A drop's width when only its contents are known: round with an icon alone, a pill with words. */
export function guessWidth(item: { icon?: string; text?: string; swatch?: string }, h: number = DROP.size): number {
  if (!item.text) return h;
  const words = Math.ceil(item.text.length * 7.4);
  return Math.max(h, words + (item.icon || item.swatch ? 22 : 0) + 28);
}

/** The whole row's size, for placing it before it has been drawn. */
export function rowSize(items: readonly { icon?: string; text?: string; swatch?: string }[], h: number = DROP.size): { w: number; h: number } {
  return { w: restRow(items.map((i) => guessWidth(i, h))).w, h };
}

/** Which of `count` controls a key moves to from `at`, or null when the key does not move. `wrap` goes round the ends. */
export function moveKey(key: string, at: number, count: number, axis: "row" | "column", wrap = true): number | null {
  if (count <= 0) return null;
  const back = axis === "row" ? "ArrowLeft" : "ArrowUp";
  const on = axis === "row" ? "ArrowRight" : "ArrowDown";
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === back) return at <= 0 ? (wrap ? count - 1 : 0) : at - 1;
  if (key === on) return at >= count - 1 ? (wrap ? 0 : count - 1) : at + 1;
  return null;
}

/** A string that changes when the drops change (which ones, not their state): a new set pinches the row back in. */
export const dropSetKey = (items: readonly { id: string }[]): string => items.map((i) => i.id).join(" ");
