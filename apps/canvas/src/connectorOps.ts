// What the connector tool and its shortcuts write: a new connector, an end moved somewhere else, a shape added next to
// another and joined to it (quick-add), and a copy of the selection whose connectors point at the copies. All pure: each
// returns ops for `transact`, so every one of them is one undo step.
import { OPPOSITE, freeEnd, homeOf } from "./connector";
import { between } from "./fractional";
import { unlocked } from "./layerFlags";
import { withoutMadeIn } from "./madeIn";
import { marked } from "./parts";
import { copiedLink } from "./prototype";
import {
  CONNECTOR_STROKE, attached, connectorsOf, edgePos, frameMatrix, isBox, isConnector, isPlaceholderBox, sameEnd, shifted, topLevel, withContents,
  type Connector, type DocOp, type End, type ParentId, type Rect, type Shape, type ShapeId, type Side, type World,
} from "./model";
import { newLineFields } from "./styling";
import type { Tip } from "./tools";
import { applyLinear, boxBounds, invert, localMatrix, type Box, type Pt } from "./transform";

const endAt = (w: World, parent: ParentId, tip: Tip): End =>
  "shape" in tip ? { shape: tip.shape, side: tip.side ?? "auto" } : freeEnd(frameMatrix(w, parent), tip.at);

/** Hands out positions in front of everything in a parent, one after another, so several new shapes keep their order. */
function fronts(w: World): (parent: ParentId) => string {
  const last = new Map<ParentId, string>();
  return (parent) => {
    const prev = last.get(parent), pos = prev ? between(prev, null) : edgePos(w.doc, w.tree, parent, "front");
    last.set(parent, pos);
    return pos;
  };
}

/**
 * A connector drawn from one tip to another, or null when there is nothing to draw: both ends on one shape, an end on
 * something that cannot hold one (a connector, a shape that is gone), or no length at all. It lives in the frame both
 * attached ends share, else on the root, in front of everything there. It is drawn in the style picked last (styling.ts).
 */
export function connectorBetween(w: World, from: Tip, to: Tip): Connector | null {
  const on = [from, to].flatMap((t) => ("shape" in t ? [t.shape] : []));
  if (on.some((id) => !isBox(w.doc.get(id))) || (on.length === 2 && on[0] === on[1])) return null;
  const parent = homeOf(w.tree, on.map((shape) => ({ shape, side: "auto" })));
  const a = endAt(w, parent, from), b = endAt(w, parent, to);
  if (sameEnd(a, b)) return null;
  return {
    kind: "connector", parent: { id: parent, pos: edgePos(w.doc, w.tree, parent, "front") }, from: a, to: b,
    route: "elbow", fromHead: "none", toHead: "arrow", stroke: CONNECTOR_STROKE, ...newLineFields(),
  };
}

/** One end of a connector put at a tip. Nothing when it is already there, or when both ends would be on one shape. */
export function reattachOps(w: World, id: ShapeId, end: "from" | "to", tip: Tip): DocOp[] {
  const c = w.doc.get(id);
  if (!isConnector(c)) return [];
  if ("shape" in tip && !isBox(w.doc.get(tip.shape))) return [];
  const other = end === "from" ? c.to : c.from, next = endAt(w, w.tree.parents.get(id) ?? "root", tip);
  if (sameEnd(next, c[end]) || (attached(next) && attached(other) && next.shape === other.shape)) return [];
  return [{ op: "update", id, patch: { [end]: next } }];
}

export type Dir = "up" | "right" | "down" | "left";
const SIDE: Record<Dir, Side> = { up: "top", right: "right", down: "bottom", left: "left" };
const STEP: Record<Dir, Pt> = { up: { x: 0, y: -1 }, right: { x: 1, y: 0 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
/** How far a quick-added shape sits from the one it came of. */
export const QUICK_GAP = 80;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Quick-add: a shape of the same kind, size and colours (not locked, as it is there to be typed in and moved) next to `from` in direction `dir` (in its parent's space, so
 * inside the same frame), and a connector from `from` to it. A spot another shape already holds is passed over, sideways,
 * so a second quick-add in the same direction makes a branch instead of a pile. Null for a frame, a connector, or a
 * shape that is gone.
 */
export function quickAddOps(w: World, from: ShapeId, dir: Dir, ids: { shape: ShapeId; line: ShapeId }): DocOp[] | null {
  const s = w.doc.get(from), parent = w.tree.parents.get(from);
  if (!isBox(s) || s.kind === "frame" || s.kind === "drawing" || parent == null) return null;
  const bounds = (b: Box): Rect => boxBounds(localMatrix(b), b.w, b.h);
  const box = (s: Shape | undefined): Rect[] => {
    const drawable = isBox(s) ? s : isPlaceholderBox(s) ? s as unknown as Box : undefined;
    return drawable ? [bounds(drawable)] : [];
  };
  const own = bounds(s), step = STEP[dir], side: Pt = { x: Math.abs(step.y), y: Math.abs(step.x) };
  const others = (w.tree.children.get(parent) ?? []).filter((id) => id !== from).flatMap((id) => box(w.doc.get(id)));
  let dx = step.x * (own.w + QUICK_GAP), dy = step.y * (own.h + QUICK_GAP);
  for (let tries = 0; tries < 100 && others.some((o) => overlaps(o, { ...own, x: own.x + dx, y: own.y + dy })); tries++) {
    dx += side.x * (own.w + QUICK_GAP / 2);
    dy += side.y * (own.h + QUICK_GAP / 2);
  }
  const next = fronts(w), { text: _text, source: _source, ...rest } = unlocked(s);
  const shape: Shape = { ...rest, parent: { id: parent, pos: next(parent) }, x: Math.round(s.x + dx), y: Math.round(s.y + dy) };
  const line: Connector = {
    kind: "connector", parent: { id: parent, pos: next(parent) },
    from: { shape: from, side: SIDE[dir] }, to: { shape: ids.shape, side: OPPOSITE[SIDE[dir]] },
    route: "elbow", fromHead: "none", toHead: "arrow", stroke: CONNECTOR_STROKE, ...newLineFields(),
  };
  return [{ op: "create", id: ids.shape, shape }, { op: "create", id: ids.line, shape: line }];
}

/** What a copy of the selection takes along, back to front: what the selected shapes hold, and the lines `duplicateOps` says. */
export function copiedIds(w: World, ids: readonly ShapeId[]): ShapeId[] {
  const { doc, tree } = w;
  const picked = new Set(withContents(tree, topLevel(tree, ids.filter((id) => doc.has(id)))));
  const boxes = new Set([...picked].filter((id) => isBox(doc.get(id))));
  const on = (e: End) => attached(e) && boxes.has(e.shape);
  for (const id of connectorsOf(doc, boxes)) { const c = doc.get(id); if (isConnector(c) && on(c.from) && on(c.to)) picked.add(id); }
  for (const id of picked) {
    const c = doc.get(id);
    if (isConnector(c) && attached(c.from) && attached(c.to) && !on(c.from) && !on(c.to)) picked.delete(id);
  }
  return tree.order.filter((id) => picked.has(id));
}

/**
 * A copy of the selection, moved by a canvas offset: each selected shape with everything it holds, the selected
 * connectors, and every connector that runs between two copied shapes, selected or not. A copied connector's ends point
 * at the copies; an end on a shape that was not copied stays on that shape. A connector neither of whose shapes was
 * copied would land exactly on itself, so it is left out. `ids` are the copies of the selection, to select next.
 */
export function duplicateOps(w: World, ids: readonly ShapeId[], newId: () => ShapeId, dx = 24, dy = 24): { ops: DocOp[]; ids: ShapeId[] } {
  const { doc, tree } = w;
  const top = topLevel(tree, ids.filter((id) => doc.has(id)));
  const order = copiedIds(w, ids);
  const copy = new Map<ShapeId, ShapeId>(order.map((id) => [id, newId()]));
  const next = fronts(w), ops: DocOp[] = [], kept = new Set(order);
  for (const id of order) {
    const s = doc.get(id), made = copy.get(id);
    if (!s || !made) continue;
    const parent = tree.parents.get(id) ?? "root", held = parent !== "root" ? copy.get(parent) : undefined;
    // What a copied frame holds comes along in the frame's own space; anything else moves by the offset, in its parent's.
    const by = held ? { x: 0, y: 0 } : applyLinear(invert(frameMatrix(w, parent)), { x: dx, y: dy });
    // A copy is not what an app was made from: it does not carry the made mark (madeIn.ts).
    const at = shifted(copiedLink(marked(w, id, unlocked(withoutMadeIn(s)), kept), (x) => copy.get(x), false), { x: Math.round(by.x), y: Math.round(by.y) });
    const home = held ? { id: held, pos: s.parent.pos } : { id: parent, pos: next(parent) };
    const end = (e: End): End => (attached(e) ? { ...e, shape: copy.get(e.shape) ?? e.shape } : e);
    const shape: Shape = isConnector(at) ? { ...at, parent: home, from: end(at.from), to: end(at.to) } : { ...at, parent: home };
    ops.push({ op: "create", id: made, shape });
  }
  return { ops, ids: top.flatMap((id) => copy.get(id) ?? []) };
}
