// Duplicate on the board: the ops that copy the selected shapes beside themselves. A frame is copied with what it
// holds. Pure; App.tsx commits the ops as one undo step.
import { between } from "./fractional";
import { descendants, topLevel, type Doc, type DocOp, type ParentId, type Shape, type ShapeId, type Tree } from "./model";

/** How far a copy lands from its original, in its parent's units. */
export const COPY_OFFSET = 16;

/**
 * Copies of `ids` (the outermost of them, each with its contents), in front of their siblings and `by` to the right
 * and down. `mint` gives each copy its id. `copies` are the new outermost shapes, in the order of the originals.
 */
export function duplicateOps(doc: Doc, tree: Tree, ids: readonly ShapeId[], mint: () => ShapeId, by = COPY_OFFSET): { ops: DocOp[]; copies: ShapeId[] } {
  const tops = topLevel(tree, ids.filter((id) => doc.has(id))).sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
  const ops: DocOp[] = [], copies: ShapeId[] = [];
  // The front of each parent, moving forward as copies are placed there, so they keep the originals' order.
  const front = new Map<ParentId, string | null>();
  const frontOf = (parent: ParentId): string => {
    if (!front.has(parent)) { const list = tree.children.get(parent) ?? []; const last = list[list.length - 1]; front.set(parent, (last && doc.get(last)?.parent.pos) ?? null); }
    const pos = between(front.get(parent) ?? null, null);
    front.set(parent, pos);
    return pos;
  };
  for (const top of tops) {
    const s = doc.get(top);
    if (!s) continue;
    const id = mint();
    const shape: Shape = { ...s, parent: { id: s.parent.id, pos: frontOf(s.parent.id) }, x: s.x + by, y: s.y + by };
    ops.push({ op: "create", id, shape });
    copies.push(id);
    const twin = new Map<ShapeId, ShapeId>([[top, id]]);
    for (const d of descendants(tree, top)) {
      const child = doc.get(d);
      const parent = child && child.parent.id !== "root" ? twin.get(child.parent.id) : undefined;
      if (!child || !parent) continue;
      const cid = mint();
      twin.set(d, cid);
      ops.push({ op: "create", id: cid, shape: { ...child, parent: { id: parent, pos: child.parent.pos } } });
    }
  }
  return { ops, copies };
}
