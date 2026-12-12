// Pointer tail (the shell's lab `labs.pointertail`; CONTRACT § 5 "Pointer tail"): what an app frame may tell the shell while
// the shell asks (`tail.watch {on: true}`), and the one check both sides use. Positions only: where the pointer is in the
// frame's viewport, the caret's box while the person types in a text field there, that the pointer left the frame, or that
// Shift+Escape (the tail's unfurl key) was pressed there. Never a key, a character, the page or what is under the pointer.

/** Larger than any real window; a coordinate past it is not a position. */
export const TAIL_MAX_COORD = 100_000;

export interface TailRect { x: number; y: number; w: number; h: number }

/** One `tail.at` message, checked: exactly one of the four is set. */
export type TailAtMessage =
  | { type: "tail.at"; x: number; y: number }
  | { type: "tail.at"; caret: TailRect }
  | { type: "tail.at"; out: true }
  | { type: "tail.at"; unfurl: true };

const coord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= TAIL_MAX_COORD;
const size = (v: unknown): v is number => coord(v) && v >= 0;

/** Check a frame's `tail.at` payload; anything else (two kinds at once, a bad number, a stray field's value) is dropped. */
export function parseTailAt(d: Record<string, unknown>): TailAtMessage | null {
  const kinds = [d.x !== undefined || d.y !== undefined, d.caret !== undefined, d.out !== undefined, d.unfurl !== undefined].filter(Boolean).length;
  if (kinds !== 1) return null;
  if (d.out !== undefined) return d.out === true ? { type: "tail.at", out: true } : null;
  if (d.unfurl !== undefined) return d.unfurl === true ? { type: "tail.at", unfurl: true } : null;
  if (d.caret !== undefined) {
    const c = d.caret;
    if (!c || typeof c !== "object" || Array.isArray(c)) return null;
    const { x, y, w, h } = c as Record<string, unknown>;
    return coord(x) && coord(y) && size(w) && size(h) ? { type: "tail.at", caret: { x, y, w, h } } : null;
  }
  return coord(d.x) && coord(d.y) ? { type: "tail.at", x: d.x, y: d.y } : null;
}
