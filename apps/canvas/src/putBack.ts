// Putting back only what somebody chose from an earlier version of the board, in its own place and under its own id, with the
// rest of the board left as it is now:
// - an item taken away since comes back, with what a frame held;
// - an item moved or changed since is as it was;
// - an item added since goes, and what was already there before and now sits in it stays, where it was.
// The answer is one list of changes, so it is one step of Undo. Pure: useBoardHistory.tsx carries it out.
import { edgePos, buildTree, isBox, isConnector, isOpaque, toLocal, withContents, type Connector, type Doc, type DocOp, type End, type Shape, type ShapeId } from "./model";
import { restoreOps, sameShape } from "./history";
import { Layout } from "./spatial";
import { apply, placementOf } from "./transform";

const endShape = (e: End): ShapeId | null => ("shape" in e ? e.shape : null);

/** The board as it will be once `ids` are as they were in `past`. */
export function boardWith(live: Doc, past: Doc, ids: readonly ShapeId[]): Doc {
  const then = new Layout(past), now = new Layout(live), next: Map<ShapeId, Shape> = new Map(live);
  const back = new Set<ShapeId>(), gone = new Set<ShapeId>();
  for (const id of ids) {
    if (past.has(id)) {
      back.add(id);
      // A frame that was taken away comes back with what it held then, unless that has found another place since.
      if (!live.has(id)) for (const held of withContents(then.tree, [id])) if (!live.has(held)) back.add(held);
    } else if (live.has(id)) {
      for (const held of withContents(now.tree, [id])) if (past.has(held)) back.add(held); else gone.add(held);
    }
  }
  for (const id of gone) next.delete(id);
  // Outer frames first, so what sits in one finds it there.
  const order = then.tree.order.filter((id) => back.has(id));
  for (const id of back) if (!order.includes(id)) order.push(id);
  for (const id of order) {
    const s = past.get(id);
    if (!s) continue;
    const parent = then.tree.parents.get(id) ?? "root";
    if (parent === "root" || next.has(parent) || back.has(parent)) { next.set(id, s); continue; }
    // Its frame is gone and stays gone: the item stands on the board itself, where it was seen.
    const where = { id: "root" as const, pos: edgePos(next, buildTree(next), "root", "front") }, m = then.transform(id);
    if (isBox(s) && m) { const at = placementOf(m, s.w, s.h); next.set(id, { ...s, parent: where, x: Math.round(at.x), y: Math.round(at.y), rot: at.rot }); }
    else if (isConnector(s)) {
      const space = then.space(parent), out = (e: End): End => { if ("shape" in e) return e; const p = apply(space, e); return { x: Math.round(p.x), y: Math.round(p.y) }; };
      next.set(id, { ...s, parent: where, from: out(s.from), to: out(s.to) });
    }
    else next.set(id, { ...s, parent: where } as Shape);
  }
  // A line is never left holding on to something that is not there: its end stays where it was drawn.
  for (const [id, s] of next) {
    if (!isConnector(s) || isOpaque(s)) continue;
    const ends = [endShape(s.from), endShape(s.to)];
    if (ends.every((e) => e === null || next.has(e))) continue;
    // A line nobody chose, both of whose ends went, goes with them, as it does when shapes are deleted.
    if (!back.has(id) && ends.every((e) => e !== null && !next.has(e))) { next.delete(id); continue; }
    next.set(id, loose(s, back.has(id) ? then : now, id, (e) => next.has(e)));
  }
  return next;
}

/** `s` with every end that holds on to a shape that is not `here` let go, at the point where it was drawn. */
function loose(s: Connector, layout: Layout, id: ShapeId, here: (id: ShapeId) => boolean): Connector {
  const points = layout.path(id)?.points ?? [];
  const end = (e: End, p: { x: number; y: number } | undefined): End => {
    if (!("shape" in e) || here(e.shape)) return e;
    const at = toLocal(layout, s.parent.id, p ?? { x: 0, y: 0 });
    return { x: Math.round(at.x), y: Math.round(at.y) };
  };
  return { ...s, from: end(s.from, points[0]), to: end(s.to, points[points.length - 1]) };
}

export const putBackOps = (live: Doc, past: Doc, ids: readonly ShapeId[]): DocOp[] => restoreOps(live, boardWith(live, past, ids));

/** The ones of `ids` that putting back would change: what is already as it was needs nothing. */
export const differs = (live: Doc, past: Doc, ids: readonly ShapeId[]): ShapeId[] => ids.filter((id) => {
  const a = live.get(id), b = past.get(id);
  return a || b ? !(a && b && sameShape(a, b)) : false;
});
