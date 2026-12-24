// Moving the selection one step forward or backward among the shapes drawn over each other. A step goes past the next
// shape it lies over, so each press shows on the board, however many others are elsewhere on it; with none to pass it goes one
// place in the Layers list. All the way to the front or the back is `reorder` (model.ts). Pure.
import { between } from "./fractional";
import { reorder, topLevel, type DocOp, type Rect, type ShapeId } from "./model";
import type { Layout } from "./spatial";

/** Where the selection goes among the shapes in the same place. */
export type OrderSide = "front" | "back" | "forward" | "backward";

const overlap = (a: Rect | undefined, b: Rect | undefined): boolean =>
  !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The ops that take `ids` (top-level ones) a step `dir`. They keep their order among themselves; none when they are at the end. */
export function stepOps(layout: Layout, ids: readonly ShapeId[], dir: "forward" | "backward"): DocOp[] {
  const { doc, tree } = layout, picked = new Set(ids), ops: DocOp[] = [], up = dir === "forward";
  for (const parent of new Set(ids.flatMap((id) => tree.parents.get(id) ?? []))) {
    // Read the way they go: what they pass comes after them in this list.
    const list = [...(tree.children.get(parent) ?? [])];
    if (!up) list.reverse();
    const moved = new Set<ShapeId>();
    // The one furthest along goes first, and none passes the picked shape ahead of it.
    let limit = list.length;
    for (let i = list.length - 1; i >= 0; i--) {
      const id = list[i];
      if (id === undefined || !picked.has(id)) continue;
      let to = i;
      for (let j = i + 1; j < limit; j++) if (overlap(layout.bounds(id), layout.bounds(list[j] as ShapeId))) { to = j; break; }
      if (to === i && i + 1 < limit) to = i + 1;
      if (to > i) { list.splice(i, 1); list.splice(to, 0, id); moved.add(id); }
      limit = to;
    }
    const pos = (id: ShapeId | undefined): string | null => (id === undefined ? null : doc.get(id)?.parent.pos ?? null);
    let last: string | null = null;
    list.forEach((id, i) => {
      if (!moved.has(id)) { last = pos(id); return; }
      // Two shapes teammates added at once can share a place, with no room between them: go past both.
      const past = last, next = pos(list.slice(i + 1).find((x) => { const p = pos(x); return !moved.has(x) && p !== null && (past === null || (up ? p > past : p < past)); }));
      last = up ? between(past, next) : between(next, past);
      const s = doc.get(id);
      if (s) ops.push({ op: "update", id, patch: { parent: { id: s.parent.id, pos: last } } });
    });
  }
  return ops;
}

/** The ops that put the selection where `side` says, among the shapes in the same place. */
export function orderOps(layout: Layout, selection: readonly ShapeId[], side: OrderSide): DocOp[] {
  const ids = topLevel(layout.tree, [...selection]);
  return side === "forward" || side === "backward" ? stepOps(layout, ids, side) : reorder(layout.doc, layout.tree, ids, side);
}
