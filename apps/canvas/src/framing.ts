// Putting a frame round shapes that are already on the board, and taking one off again with what it holds left where it is.
// A new frame drawn by hand does not take in what is under it, so without this each shape had to be dragged in. Both are one
// list of ops, so one undo step. Pure.
import { boundsOfAll } from "./fit";
import { between } from "./fractional";
import { DEFAULT_FILL } from "./kinds";
import {
  attached, connectorsOf, edgePos, isBox, isConnector, isPlaceholderBox, placeIn, topLevel, withContents,
  type BoxShape, type Connector, type DocOp, type End, type ParentId, type Shape, type ShapeId,
} from "./model";
import type { Layout } from "./spatial";
import { IDENTITY, apply, invert, localMatrix, multiply, type Mat } from "./transform";

/** The room a new frame leaves on every side of what it is put round. */
export const FRAME_ROOM = 24;

/** The free ends of a line moved from one space to another; an attached end stays on its shape. */
function endsIn(c: Connector, from: Mat, to: Mat): Partial<Connector> {
  const back = invert(to);
  const end = (e: End): End => { if (attached(e)) return e; const p = apply(back, apply(from, e)); return { x: Math.round(p.x), y: Math.round(p.y) }; };
  return { ...(attached(c.from) ? {} : { from: end(c.from) }), ...(attached(c.to) ? {} : { to: end(c.to) }) };
}

/** Whether there is anything among `ids` to put a frame round: a shape, not only lines. */
export const canFrame = (layout: Layout, ids: readonly ShapeId[]): boolean => ids.some((id) => isBox(layout.doc.get(id)));

/**
 * A new frame `id` round the picked shapes, which keep their places, turns and order inside it. The lines between them move
 * in too, and so does a picked line that is joined to nothing; one that leaves for a shape outside stays outside, or the
 * frame would cut it. The frame goes where the shapes were (their own frame, when they share one), at the depth of the
 * lowest of them, so it does not cover what was in front. Null when there is no shape to put it round.
 */
export function frameAroundOps(layout: Layout, ids: readonly ShapeId[], id: ShapeId): DocOp[] | null {
  const { doc, tree } = layout;
  const boxes = topLevel(tree, ids.filter((x) => isBox(doc.get(x))));
  if (!boxes.length) return null;
  const held = new Set(withContents(tree, boxes)), picked = new Set(ids);
  const lines = [...doc].flatMap(([line, s]): ShapeId[] => {
    if (!isConnector(s) || held.has(line)) return [];
    const on = [s.from, s.to].flatMap((e) => (attached(e) ? [e.shape] : []));
    return on.every((x) => held.has(x)) && (on.length === 2 || picked.has(line)) ? [line] : [];
  });
  const around = boundsOfAll(layout, [...boxes, ...lines]);
  if (!around) return null;
  const homes = new Set<ParentId>(boxes.map((x) => tree.parents.get(x) ?? "root")), [home] = homes;
  const parent: ParentId = homes.size === 1 && home ? home : "root";
  const siblings = tree.children.get(parent) ?? [], first = siblings.findIndex((x) => boxes.includes(x));
  const low = first < 0 ? undefined : doc.get(siblings[first])?.parent.pos, under = first > 0 ? doc.get(siblings[first - 1])?.parent.pos ?? null : null;
  const pos = low !== undefined && (under === null || under < low) ? between(under, low) : edgePos(doc, tree, parent, "front");
  const x = Math.floor(around.x) - FRAME_ROOM, y = Math.floor(around.y) - FRAME_ROOM;
  const size = { w: Math.ceil(around.x + around.w) + FRAME_ROOM - x, h: Math.ceil(around.y + around.h) + FRAME_ROOM - y };
  const bare: BoxShape = { kind: "frame", parent: { id: parent, pos }, x, y, ...size, rot: 0, ...DEFAULT_FILL.frame };
  const space = layout.space(parent), frame: BoxShape = { ...bare, ...placeIn(space, [1, 0, 0, 1, x, y], bare) };
  const inside = multiply(space, localMatrix(frame));
  const ops: DocOp[] = [{ op: "create", id, shape: frame }];
  let last: string | null = null;
  for (const x of [...boxes, ...lines].sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0))) {
    const s = doc.get(x), m = layout.transform(x);
    const at: Partial<Shape> | null = isConnector(s) ? endsIn(s, layout.space(tree.parents.get(x) ?? "root"), inside) : isBox(s) && m ? placeIn(inside, m, s) : null;
    if (!at) continue;
    last = between(last, null);
    ops.push({ op: "update", id: x, patch: { ...at, parent: { id, pos: last } } });
  }
  return ops;
}

/** What taking frame `id` off leaves: everything it held, where it was on the board, in the frame's own place and order. */
export function unframeOps(layout: Layout, id: ShapeId): { ops: DocOp[]; kept: ShapeId[] } {
  const { doc, tree } = layout, frame = doc.get(id);
  if (!isBox(frame) || frame.kind !== "frame") return { ops: [], kept: [] };
  const parent = tree.parents.get(id) ?? "root", space = layout.space(parent), from = layout.transform(id) ?? IDENTITY;
  const siblings = tree.children.get(parent) ?? [], next = siblings[siblings.indexOf(id) + 1];
  const above = next !== undefined ? doc.get(next)?.parent.pos ?? null : null;
  // A line that some other build joined to the frame itself goes with it, as it does when the frame is deleted.
  const gone = connectorsOf(doc, [id]);
  let last = frame.parent.pos;
  const ops: DocOp[] = [], kept: ShapeId[] = [];
  for (const child of tree.children.get(id) ?? []) {
    const s = doc.get(child), m = layout.transform(child);
    if (!s || gone.includes(child)) continue;
    last = between(last, above !== null && above > last ? above : null);
    const at: Partial<Shape> = isConnector(s) ? endsIn(s, from, space) : m && (isBox(s) || isPlaceholderBox(s)) ? placeIn(space, m, { ...s, rot: (s as Partial<BoxShape>).rot ?? 0 } as BoxShape) : {};
    ops.push({ op: "update", id: child, patch: { ...at, parent: { id: parent, pos: last } } as Partial<Shape> });
    kept.push(child);
  }
  for (const x of [...gone, id]) ops.push({ op: "delete", id: x });
  return { ops, kept };
}
