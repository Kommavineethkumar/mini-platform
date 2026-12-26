// The keyboard on something that stands on the board (a comment's marker, the mark of where a frame stands, its task) that is out
// of sight: the board itself goes to it. Left to the browser, only the layer of those marks would scroll, and every one of them
// would then stand away from its frame.
import type { Viewport } from "./tools";

/** Room left between what the keyboard is on and the edge of the board. */
const EDGE = 16;

interface Box { left: number; top: number; right: number; bottom: number }

/** The view with `pin` wholly on the board, at the zoom it has; null when it already is. Both boxes are in screen pixels. */
export function viewWithPin(pin: Box, stage: Box, v: Viewport): Viewport | null {
  const by = (from: number, to: number, start: number, end: number): number =>
    from < start ? from - start - EDGE : to > end ? Math.min(to - end + EDGE, from - start - EDGE) : 0;
  const dx = by(pin.left, pin.right, stage.left, stage.right), dy = by(pin.top, pin.bottom, stage.top, stage.bottom);
  return dx || dy ? { zoom: v.zoom, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom } : null;
}

/**
 * Where the board goes for the mark that has just taken the keyboard; null for a press, which is on what can be seen.
 * `place` puts the marks where they belong first: one out of sight is not moved along with the board (useDrawLoop.ts placePins).
 */
export function viewForFocus(target: EventTarget | null, stage: Element, v: Viewport, place: () => void): Viewport | null {
  const el = target as Element | null;
  if (!el?.closest?.(".fb-pins") || !el.matches(":focus-visible")) return null;
  place();
  return viewWithPin(el.getBoundingClientRect(), stage.getBoundingClientRect(), v);
}
