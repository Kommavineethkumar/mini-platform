// Frame hop (Labs): moving a shape into or out of a frame from the keyboard. A drag does this when it lets go; arrow
// keys only move, so a shape nudged over a frame stayed outside it. With this on, a nudge that leaves the selection over
// another frame (or off its own) shows a quiet note and outlines that frame: Enter puts it in (or takes it out), Escape
// leaves it where it is. The command menu has both steps too, for a shape that already sits inside a frame's edges.
import {
  edgePos, frameAt, frameMatrix, isBox, isConnector, isOpaque, placeIn, topLevel, withContents,
  type ParentId, type ShapeId, type World,
} from "./model";
import type { DocOp } from "./model";
import { apply, localMatrix, multiply } from "./transform";
import { between } from "./fractional";

/** The Labs switch. Off unless the setting is exactly true. */
export const hopLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as { labsFrameHop?: unknown }).labsFrameHop === true;

/** The shapes a hop moves: the selection's top-level boxes; a connector follows its ends and a shape of an unknown kind
 * keeps the parent it was stored with. */
export function hoppers(w: World, ids: readonly ShapeId[]): ShapeId[] {
  const { doc, tree } = w;
  return topLevel(tree, ids.filter((id) => doc.has(id))).filter((id) => {
    const s = doc.get(id);
    return !!s && !isConnector(s) && !isOpaque(s);
  });
}

/** Where the selection would land if dropped where it is: one frame (or "root") they all sit over, and which of them
 * would change frame. Null when they would all stay, or would not all land in the same place. */
export function hopTarget(w: World, ids: readonly ShapeId[]): { to: ParentId; moving: number } | null {
  const { doc, tree } = w;
  const top = hoppers(w, ids);
  if (!top.length) return null;
  const skip = new Set(withContents(tree, top));
  let to: ParentId | null = null, moving = 0;
  for (const id of top) {
    const s = doc.get(id);
    if (!isBox(s)) return null;
    const parent = tree.parents.get(id) ?? "root";
    const world = multiply(frameMatrix(w, parent), localMatrix(s));
    const at = frameAt(w, apply(world, { x: s.w / 2, y: s.h / 2 }), skip);
    if (to === null) to = at;
    else if (to !== at) return null;
    if (at !== parent) moving++;
  }
  return to !== null && moving > 0 ? { to, moving } : null;
}

/** The writes that put the selection's shapes in `to` without moving them on the board: each keeps its place and turn
 * on the canvas, takes local coordinates in its new frame and goes in front there, in the order they were drawn. */
export function hopOps(w: World, ids: readonly ShapeId[], to: ParentId): DocOp[] {
  const { doc, tree } = w;
  const ops: DocOp[] = [];
  let last: string | null = null;
  for (const id of hoppers(w, ids)) {
    const parent = tree.parents.get(id) ?? "root";
    if (parent === to) continue;
    const s = doc.get(id);
    if (!isBox(s)) continue;
    const world = multiply(frameMatrix(w, parent), localMatrix(s));
    const pos: string = last ? between(last, null) : edgePos(doc, tree, to, "front");
    last = pos;
    ops.push({ op: "update", id, patch: { parent: { id: to, pos }, ...placeIn(frameMatrix(w, to), world, s) } });
  }
  return ops;
}

/** The frame a selection could be taken out to: its shapes' shared frame's own parent. Null at the top of the board, or
 * when the shapes are in different frames. */
export function outOf(w: World, ids: readonly ShapeId[]): { from: ShapeId; to: ParentId } | null {
  const { tree } = w;
  const top = hoppers(w, ids);
  if (!top.length) return null;
  const first = top[0];
  if (!first) return null;
  const from = tree.parents.get(first) ?? "root";
  if (from === "root" || top.some((id) => (tree.parents.get(id) ?? "root") !== from)) return null;
  return { from, to: tree.parents.get(from) ?? "root" };
}
