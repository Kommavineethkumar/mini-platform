// Alt held while dragging leaves the shapes where they were and puts a copy where the drag ends, as if each had been
// duplicated and dropped there. While the drag is under way nothing is written: the board draws the copy in hand
// (`copyInHand`), so letting go of Alt, or Escape, has nothing to take back. Pure.
import { copiedIds, duplicateOps } from "./connectorOps";
import { edgePos, frameAt, isBox, isOpaque, placeIn, shifted, topLevel, transact, withContents, type DocOp, type Shape, type ShapeId } from "./model";
import type { Ghost } from "./render";
import { Layout } from "./spatial";
import { apply, applyLinear, invert } from "./transform";

/** The copy of `ids`, moved by (dx, dy) on the board and let go there: each copy joins the frame under its middle, or leaves every frame. */
export function leaveCopyOps(layout: Layout, ids: readonly ShapeId[], newId: () => ShapeId, dx: number, dy: number): { ops: DocOp[]; ids: ShapeId[] } {
  const made = duplicateOps(layout, ids, newId, dx, dy);
  if (!made.ops.length) return made;
  let doc = transact(layout.doc, made.ops).doc;
  const at = new Layout(doc);
  // A copied frame let go over the one it was copied from goes beside it, not into it.
  const skip = new Set([...withContents(layout.tree, [...ids]), ...withContents(at.tree, made.ids)]);
  const homes: DocOp[] = [];
  for (const id of made.ids) {
    const s = at.doc.get(id), m = at.transform(id);
    if (!isBox(s) || !m) continue;
    const home = frameAt(at, apply(m, { x: s.w / 2, y: s.h / 2 }), skip);
    if (home === at.tree.parents.get(id)) continue;
    const op: DocOp = { op: "update", id, patch: { parent: { id: home, pos: edgePos(doc, at.tree, home, "front") }, ...placeIn(at.space(home), m, s) } };
    homes.push(op);
    doc = transact(doc, [op]).doc;
  }
  // Written once each, whole, in the place it ends up.
  return { ids: made.ids, ops: homes.length ? made.ops.map((op) => (op.op === "create" ? { ...op, shape: doc.get(op.id) ?? op.shape } : op)) : made.ops };
}

/** The copy as the drag has it, to draw over the board: `ids` and what comes with them, moved by (dx, dy). */
export function copyInHand(layout: Layout, ids: readonly ShapeId[], dx: number, dy: number): Ghost[] {
  const { doc, tree } = layout, changes = new Map<ShapeId, Shape>();
  for (const id of topLevel(tree, ids.filter((x) => doc.has(x)))) {
    const s = doc.get(id);
    if (s) changes.set(id, shifted(s, applyLinear(invert(layout.space(tree.parents.get(id) ?? "root")), { x: dx, y: dy })));
  }
  const placed = layout.preview(changes), out: Ghost[] = [];
  for (const id of copiedIds(layout, ids)) {
    const p = placed.get(id);
    if (!p || isOpaque(p.shape)) continue;
    if ("path" in p) { if (p.path) out.push({ shape: p.shape, line: p.path, clips: p.clips, scale: 1, alpha: 1 }); }
    else out.push({ shape: p.shape, m: p.m, clips: p.clips, scale: 1, alpha: 1 });
  }
  return out;
}
