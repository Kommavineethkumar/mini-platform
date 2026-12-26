// Align, Distribute and Tidy move the doc at once and let the picture glide the shapes there (useDrawLoop.ts). What sits
// over the board on screen (the colour bar) hears when a glide starts, so it can step aside until the shapes under it
// have arrived instead of waiting at their new place before they get there.
import { isBox, type Doc, type DocOp, type ShapeId } from "./model";

/**
 * The shapes of `ids` that an undo or a redo only put somewhere else: the same size and turn, another place or another
 * frame. These glide there, so the eye sees which shape went back and from where. A shape that also changed size does not:
 * its new size is there at once, and sliding it would show a shape that never was.
 */
export function movedOnly(was: Doc, now: Doc, ids: readonly ShapeId[]): ShapeId[] {
  return ids.filter((id) => {
    const a = was.get(id), b = now.get(id);
    return isBox(a) && isBox(b) && a.w === b.w && a.h === b.h && a.rot === b.rot && (a.x !== b.x || a.y !== b.y || a.parent.id !== b.parent.id);
  });
}

/** The shapes these changes only put somewhere else, as a mind map does with the branches that make room for a new one, or close the room of one that went. */
export function movedBy(ops: readonly DocOp[]): ShapeId[] {
  return ops.flatMap((op) => (op.op === "update" && ("x" in op.patch || "y" in op.patch) && !("w" in op.patch) && !("h" in op.patch) ? [op.id] : []));
}

const listeners = new Set<(ms: number) => void>();

/** Run `f` with the glide's length whenever shapes start gliding; returns what stops it. */
export function onGlide(f: (ms: number) => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

/** Shapes have started gliding for `ms`: tell whoever listens. */
export function tellGlide(ms: number): void {
  for (const f of listeners) f(ms);
}
