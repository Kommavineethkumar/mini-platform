// The changes a finished gesture with a pen or an eraser makes to the board. Pure: a document in, one list of ops out, so each
// gesture is one undo step.
import { between } from "../fractional";
import { edgePos, frameAt, frameMatrix, isBox, inCopy, removeOps, type BoxShape, type DocOp, type Fill, type ShapeId, type World } from "../model";
import { isLocked } from "../layerFlags";
import { apply, invert, localMatrix, multiply, placementOf } from "../transform";
import { fitInk, lengthOf, strokeOf, type InkPt, type Stroke } from "./ink";

const tidy = (n: number) => Math.round(n * 1000) / 1000;

/** Puts a finished stroke on the board, in front, in the frame under its middle: exactly where it was drawn, a turned frame included. */
export function inkOp(w: World, id: ShapeId, s: Stroke, stroke: Fill): DocOp {
  const parent = frameAt(w, { x: s.x + s.w / 2, y: s.y + s.h / 2 });
  const at = placementOf(multiply(invert(frameMatrix(w, parent)), [1, 0, 0, 1, s.x, s.y]), s.w, s.h);
  const shape: BoxShape = {
    kind: "drawing", parent: { id: parent, pos: edgePos(w.doc, w.tree, parent, "front") }, x: tidy(at.x), y: tidy(at.y), w: s.w, h: s.h, rot: at.rot, fill: "none", stroke, ink: s.ink,
  };
  return { op: "create", id, shape };
}

/** Whether the eraser may take from this shape: a drawing that is not locked, nor in a linked copy of a part, which follows its original. */
export const erasable = (s: unknown): s is BoxShape => { const b = s as BoxShape | undefined; return isBox(b) && b.kind === "drawing" && !isLocked(b) && !inCopy(b); };

/** What an eraser did: the drawings that go whole, and what is left of the others, from each one's own corner. */
export interface Rubbed { gone: ReadonlySet<ShapeId>; left: ReadonlyMap<ShapeId, readonly (readonly InkPt[])[]> }

/**
 * The change an eraser's gesture makes. A drawing cut into parts stays itself as its longest part, so what is joined to it or said
 * about it stays, and the other parts lie right in front of it with its colour, turn and frame.
 */
export function eraseOps(w: World, { gone, left }: Rubbed, nextId: () => ShapeId): DocOp[] {
  const ops: DocOp[] = [], whole = [...gone].filter((id) => erasable(w.doc.get(id)));
  for (const [id, parts] of left) {
    const s = w.doc.get(id), fit = erasable(s) ? fitInk(s) : null;
    if (!erasable(s) || !fit) continue;
    const m = localMatrix(s), made = parts.flatMap((pts) => {
      // No thinning beyond the grid: the parts keep the line they had.
      const part = strokeOf(pts, fit.nib, { marker: fit.marker, zoom: 4 });
      if (!part) return [];
      const c = apply(m, { x: part.x + part.w / 2, y: part.y + part.h / 2 });
      return [{ long: lengthOf(pts), box: { x: tidy(c.x - part.w / 2), y: tidy(c.y - part.h / 2), w: part.w, h: part.h, ink: part.ink } }];
    }).sort((a, b) => b.long - a.long);
    const [first, ...rest] = made;
    if (!first) { whole.push(id); continue; }
    ops.push({ op: "update", id, patch: first.box });
    const beside = w.tree.children.get(w.tree.parents.get(id) ?? "root") ?? [], over = beside[beside.indexOf(id) + 1];
    let pos = s.parent.pos;
    const top = over ? w.doc.get(over)?.parent.pos ?? null : null;
    // A part's mark names one shape of it, so only the longest part keeps it.
    const { piece: _piece, ...plain } = s;
    for (const r of rest) {
      pos = between(pos, top !== null && top > pos ? top : null);
      ops.push({ op: "create", id: nextId(), shape: { ...plain, ...r.box, parent: { id: s.parent.id, pos } } });
    }
  }
  return [...ops, ...(whole.length ? removeOps(w.doc, w.tree, whole) : [])];
}
