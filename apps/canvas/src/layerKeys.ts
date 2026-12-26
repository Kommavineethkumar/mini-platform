// The keys in Layers, on a row: Up and Down go through the rows, Home and End to the first and the last, Right opens a folded
// frame or goes into an open one, Left folds a frame or goes to the frame the row is in. Pure: which row or fold a key means.
import type { ShapeId } from "./model";

export interface RowsSeen {
  /** The rows in sight, top first. */
  rows: readonly ShapeId[];
  /** Whether this row has rows of its own that can be folded away, and whether they are. */
  holds(id: ShapeId): boolean;
  folded(id: ShapeId): boolean;
  /** The frame a row is in, or undefined on the board itself. */
  frameOf(id: ShapeId): ShapeId | undefined;
}
export type RowStep = { go: ShapeId } | { fold: ShapeId } | "stay";

/** What `key` does on the row `at`; null when it is no key of the list. */
export function rowStep(key: string, at: ShapeId, { rows, holds, folded, frameOf }: RowsSeen): RowStep | null {
  const i = rows.indexOf(at), go = (id: ShapeId | undefined): RowStep => (id === undefined || id === at ? "stay" : { go: id });
  switch (key) {
    case "ArrowDown": return go(rows[i + 1]);
    case "ArrowUp": return go(i > 0 ? rows[i - 1] : undefined);
    case "Home": return go(rows[0]);
    case "End": return go(rows[rows.length - 1]);
    case "ArrowRight": return !holds(at) ? "stay" : folded(at) ? { fold: at } : go(rows[i + 1]);
    case "ArrowLeft": {
      if (holds(at) && !folded(at)) return { fold: at };
      const frame = frameOf(at);
      return go(frame !== undefined && rows.includes(frame) ? frame : undefined);
    }
    default: return null;
  }
}
