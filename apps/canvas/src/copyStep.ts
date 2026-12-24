// Duplicate pressed again repeats the step the last copy took: left with an Alt-drag, or duplicated and then moved, the
// next copy goes as far again, so a row of even copies takes a few presses. Only while that copy is still selected. Pure.
import { duplicateOps } from "./connectorOps";
import { leaveCopyOps } from "./leaveCopy";
import { isBox, topLevel, type DocOp, type ShapeId } from "./model";
import type { Layout } from "./spatial";

/** The last copy, still selected, and where on the board the shape it was made from had its corner. */
export interface LastCopy { ids: readonly ShapeId[]; from: { x: number; y: number } }

/** The corner of the first box of `ids`; null when there is none (a line on its own has no place to step from). */
function corner(layout: Layout, ids: readonly ShapeId[]): { x: number; y: number } | null {
  const first = topLevel(layout.tree, ids.filter((id) => layout.doc.has(id))).find((id) => isBox(layout.doc.get(id)));
  const b = first && layout.bounds(first);
  return b ? { x: b.x, y: b.y } : null;
}

/** What to remember of a copy: `ids` made from `source`, as `layout` had it before. */
export function lastCopyOf(layout: Layout, source: readonly ShapeId[], ids: readonly ShapeId[]): LastCopy | null {
  const from = corner(layout, source);
  return from && ids.length ? { ids, from } : null;
}

export const sameShapes = (a: readonly ShapeId[], b: readonly ShapeId[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/** How far the last copy is from what it was made from, in whole canvas units; null when it is not what is selected, or has not gone anywhere. */
export function copyStep(layout: Layout, selection: readonly ShapeId[], last: LastCopy | null): { dx: number; dy: number } | null {
  if (!last || !sameShapes(last.ids, selection)) return null;
  const at = corner(layout, selection);
  if (!at) return null;
  const dx = Math.round(at.x - last.from.x), dy = Math.round(at.y - last.from.y);
  return dx || dy ? { dx, dy } : null;
}

/** The next copy of the selection: a step on from the last one, let go there as a drag would, else a little down and to the right. */
export function nextCopyOps(layout: Layout, selection: readonly ShapeId[], last: LastCopy | null, newId: () => ShapeId): { ops: DocOp[]; ids: ShapeId[] } {
  const step = copyStep(layout, selection, last);
  return step && !(step.dx === NUDGE && step.dy === NUDGE) ? leaveCopyOps(layout, selection, newId, step.dx, step.dy) : duplicateOps(layout, selection, newId, NUDGE, NUDGE);
}
const NUDGE = 24;
