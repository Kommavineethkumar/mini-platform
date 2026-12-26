// Where an excerpt's round mark stands on its page (PageScroller.tsx): in the margin, at the start of the passage's first line,
// and for a teammate's at that line's end. Pure.
import type { Rotation } from "../core";
import type { Box } from "../study/model";

/** From the words to the middle of the mark, room kept to the page's edge, and a step along the line for the next mark there, in px. */
const GAP = 14, EDGE = 8, STEP = 18;

/** The lines run up or down the page as it is drawn. A box much wider than tall on a turned page is text that was sideways before. */
export const runsDown = (line: Pick<Box, "w" | "h">, page: { w: number; h: number }, rot: Rotation): boolean =>
  (rot === 90 || rot === 270) && line.w * page.w <= 2 * line.h * page.h;

/**
 * The middle of the mark, in px from the page's corner. `line` is turned as the page is drawn; `slot` (a teammate's only) is how
 * many others stand at the end of the same line. On a page turned by 90 or 270 degrees the next line is where the side margin
 * would be, so the mark goes past the line's top or bottom instead: at 90 the words run down, at 270 up. `lines`: the whole passage.
 * One that starts in the middle of a line has its mark in the margin its other lines show, not on the word before it.
 */
export function dotAt(line: Box, page: { w: number; h: number }, rot: Rotation, slot?: number, lines: readonly Box[] = []): { x: number; y: number } {
  const down = runsDown(line, page, rot), length = down ? page.h : page.w;
  const from = (down ? line.y : line.x) * length, to = from + (down ? line.h : line.w) * length;
  const across = down ? (line.x + line.w / 2) * page.w : (line.y + line.h / 2) * page.h;
  const edge = Math.min(from, ...lines.map((l) => (down ? l.y : l.x) * length));
  const before = Math.max(0, edge - GAP), after = Math.min(length - EDGE, to + GAP);
  const along = slot === undefined ? (down && rot === 90) || !down ? before : after
    : down && rot === 270 ? Math.max(EDGE, from - GAP) + slot * STEP : after - slot * STEP;
  return down ? { x: across, y: along } : { x: along, y: across };
}

/** Two marks stand at the end of one line when the lines start this close to each other across it (a fraction of the page). */
const SAME_LINE = 0.012;
export function sameLine(a: Box, b: Box, rot: Rotation): boolean {
  return runsDown(a, { w: 1, h: 1 }, rot) ? Math.abs(a.x + a.w - b.x - b.w) < SAME_LINE : Math.abs(a.y - b.y) < SAME_LINE;
}
