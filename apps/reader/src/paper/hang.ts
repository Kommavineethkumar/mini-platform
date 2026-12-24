// "Put a PDF where it belongs" (Labs, `labsPaperTag`): where the tag hangs on the first page, and where its back stands so that
// it does not cover the words it is pointing at. The tag never lies over the page's text. Pure: boxes in, boxes out.

export interface Rect { x: number; y: number; w: number; h: number }
export const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The tag as it hangs, its string included, and as one slim line; in px at the usual text size. */
export const TAG = { w: 148, h: 104 }, LINE = { w: 300, h: 26 };
/** Room between the tag and what is beside it. */
const AIR = 8;
/** The slim line stands half in the gap above the page (layout.ts `PAD`). */
export const LINE_UP = 11;

export type Hung = { as: "beside" | "corner" | "line"; side: "left" | "right" } | null;
export interface Room {
  /** The page's width in px, and the free room beside it on the right. */
  w: number; gutter: number;
  /** The words at the top of the page, in px from its top left corner. */
  words: readonly Rect[];
  /** Whether anything is drawn in a part of the page: a logo, a line, a colour. Null when that cannot be told. */
  inked(at: Rect): boolean | null;
  /** The person's text size. */
  scale: number;
  narrow: boolean;
}
/** Beside the page where there is room; else in its empty top corner; else one slim line at its very top; else nowhere. */
export function hang({ w, gutter, words, inked, scale, narrow }: Room): Hung {
  const tag = { w: TAG.w * scale, h: TAG.h * scale };
  if (!narrow && gutter >= tag.w + 2 * AIR) return { as: "beside", side: "right" };
  const free = (at: Rect) => !words.some((r) => meets(at, r));
  const corner = { x: w - tag.w - 3 * AIR, y: 0, w: tag.w + 3 * AIR, h: tag.h + AIR };
  if (!narrow && w >= tag.w * 3 && free(corner) && inked(corner) === false) return { as: "corner", side: "right" };
  const long = Math.min(w - 2 * AIR, LINE.w * scale), high = LINE.h * scale - LINE_UP + 2;
  for (const side of ["right", "left"] as const) {
    const at = { x: side === "right" ? w - long - AIR : AIR, y: 0, w: long, h: high };
    if (free(at) && inked(at) !== true) return { as: "line", side };
  }
  return null;
}

export type Dock = "top" | "bottom" | "start";
/** The back of the tag in its pane: at the top right, unless the words it lights are under it there. It stays where it is while
 *  it is not in the way. */
export function dockFor(pane: Rect, card: { w: number; h: number }, lit: Rect | null, now: Dock): { dock: Dock; at: Rect } {
  const x = Math.max(pane.x, pane.x + pane.w - card.w - AIR), top = pane.y + AIR;
  const spots: Record<Dock, Rect> = {
    top: { x, y: top, ...card }, bottom: { x, y: Math.max(top, pane.y + pane.h - card.h - AIR), ...card },
    start: { x: Math.min(x, pane.x + AIR), y: top, ...card },
  };
  const clear = (d: Dock) => !lit || !meets(spots[d], { x: lit.x - AIR, y: lit.y - AIR, w: lit.w + 2 * AIR, h: lit.h + 2 * AIR });
  const dock = [now, "top" as const, "bottom" as const, "start" as const].find(clear) ?? now;
  return { dock, at: spots[dock] };
}

/** Whether a small picture holds more than its own background. `data` is RGBA, as a canvas gives it. */
export function hasInk(data: ArrayLike<number>): boolean {
  const n = data.length / 4;
  let marks = 0;
  for (let i = 0; i < n; i++) {
    const k = i * 4;
    if ([0, 1, 2].some((c) => Math.abs((data[k + c] ?? 0) - (data[c] ?? 0)) > 24)) marks++;
  }
  return marks > n * 0.002;
}
