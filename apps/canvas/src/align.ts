// Align and distribute: each returns the ops for one transaction (so one undo step). The maths is done on
// the shapes' bounding boxes as drawn on the canvas, so rotated shapes and shapes in different frames
// line up by what is seen; each shape's offset is then written in its own parent's space by `moveOps`.

import { isBox, moveOps, topLevel, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import type { Layout } from "./spatial";

export type AlignEdge = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";

export const ALIGN_MIN = 2;
export const DISTRIBUTE_MIN = 3;

interface Item { id: ShapeId; box: Rect }

/** The shapes an align acts on: the selection's top-level boxes (a frame carries its contents; a connector follows its ends). */
export function tidyTargets(layout: Layout, ids: readonly ShapeId[]): ShapeId[] {
  return topLevel(layout.tree, ids.filter((id) => isBox(layout.doc.get(id))));
}

const items = (layout: Layout, ids: readonly ShapeId[]): Item[] => {
  const out: Item[] = [];
  for (const id of tidyTargets(layout, ids)) {
    const box = layout.bounds(id);
    if (box) out.push({ id, box });
  }
  return out;
};

/** The updates that move each shape by its canvas offset, naming only the fields that change (fields merge between writers). */
export const shiftOps = (layout: Layout, moves: readonly { id: ShapeId; dx: number; dy: number }[]): DocOp[] => {
  const out: DocOp[] = [];
  for (const m of moves) {
    for (const op of moveOps(layout, [m.id], m.dx, m.dy, false)) {
      const was = layout.doc.get(op.id);
      if (op.op !== "update" || !was) { out.push(op); continue; }
      const patch: Partial<Shape> = { ...op.patch };
      for (const k of Object.keys(patch) as (keyof Shape)[]) if (patch[k] === was[k]) delete patch[k];
      if (Object.keys(patch).length) out.push({ ...op, patch });
    }
  }
  return out;
};

/** Line the selection up on one edge or centre of its overall bounding box. Needs two shapes or more. */
export function alignOps(layout: Layout, ids: readonly ShapeId[], edge: AlignEdge): DocOp[] {
  const list = items(layout, ids);
  if (list.length < ALIGN_MIN) return [];
  const x0 = Math.min(...list.map((i) => i.box.x)), x1 = Math.max(...list.map((i) => i.box.x + i.box.w));
  const y0 = Math.min(...list.map((i) => i.box.y)), y1 = Math.max(...list.map((i) => i.box.y + i.box.h));
  const offset: Record<AlignEdge, (b: Rect) => [number, number]> = {
    left: (b) => [x0 - b.x, 0],
    hcenter: (b) => [(x0 + x1) / 2 - (b.x + b.w / 2), 0],
    right: (b) => [x1 - (b.x + b.w), 0],
    top: (b) => [0, y0 - b.y],
    vcenter: (b) => [0, (y0 + y1) / 2 - (b.y + b.h / 2)],
    bottom: (b) => [0, y1 - (b.y + b.h)],
  };
  return shiftOps(layout, list.map(({ id, box }) => { const [dx, dy] = offset[edge](box); return { id, dx, dy }; }));
}

/**
 * Even out the gaps between the selection's shapes along one axis. The first and last (by centre) stay
 * put and the ones between are spaced so every gap is the same. Needs three shapes or more.
 */
export function distributeOps(layout: Layout, ids: readonly ShapeId[], axis: DistributeAxis): DocOp[] {
  const list = items(layout, ids);
  if (list.length < DISTRIBUTE_MIN) return [];
  const h = axis === "horizontal";
  const from = (b: Rect) => (h ? b.x : b.y), size = (b: Rect) => (h ? b.w : b.h);
  const center = (b: Rect) => from(b) + size(b) / 2;
  const across = (b: Rect) => h ? b.y + b.h / 2 : b.x + b.w / 2;
  // Tied centres follow visual order, not the order people clicked the shapes.
  const order = list.sort((a, b) => center(a.box) - center(b.box) || across(a.box) - across(b.box) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const first = order[0].box, last = order[order.length - 1].box;
  const span = from(last) + size(last) - from(first);
  const gap = (span - order.reduce((n, i) => n + size(i.box), 0)) / (order.length - 1);
  let at = from(first);
  const moves: { id: ShapeId; dx: number; dy: number }[] = [];
  for (const { id, box } of order) {
    const d = at - from(box);
    moves.push(h ? { id, dx: d, dy: 0 } : { id, dx: 0, dy: d });
    at += size(box) + gap;
  }
  return shiftOps(layout, moves.slice(1, -1));
}
