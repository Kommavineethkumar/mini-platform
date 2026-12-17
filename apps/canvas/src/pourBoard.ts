// Pour (Labs): what the board keeps in the Add menu's pocket, and how it comes back. A piece is a copy of the selection
// lifted out of its frames into canvas coordinates, so it can be poured back anywhere on this board later, even after
// the frame it sat in is gone. Keeping never takes anything off the shared board; pouring back is one commit.
import { duplicateOps } from "./connectorOps";
import { between } from "./fractional";
import { kindName } from "./kinds";
import {
  attached, edgePos, frameMatrix, isBox, isConnector, isOpaque, placeIn, shifted, textOf,
  type Doc, type DocOp, type End, type Rect, type Shape, type ShapeId, type Tree, type World,
} from "./model";
import { IDENTITY, apply, localMatrix, multiply, type Pt } from "./transform";

/** A kept piece: its shapes in paint order, ids local to the piece; a top-level shape's parent is `root`. */
export interface BoardPiece { shapes: { id: ShapeId; shape: Shape }[]; top: ShapeId[] }

/** A copy of `ids` (with what frames hold and the lines between them) lifted into canvas coordinates; null when nothing can go. */
export function pieceOf(w: World, ids: readonly ShapeId[]): BoardPiece | null {
  let n = 0;
  const { ops } = duplicateOps(w, ids, () => `pocket:${++n}` as ShapeId, 0, 0);
  const made = new Set(ops.map((op) => op.id));
  const shapes: BoardPiece["shapes"] = [], top: ShapeId[] = [];
  for (const op of ops) {
    if (op.op !== "create" || isOpaque(op.shape)) continue;
    const s = op.shape, parent = s.parent.id, inside = parent !== "root" && made.has(parent);
    if (isConnector(s)) {
      // A line comes along only when every attached end is a shape that comes along too.
      if ([s.from, s.to].some((e) => attached(e) && !made.has(e.shape))) continue;
      if (inside) { shapes.push({ id: op.id, shape: s }); continue; }
      const space = frameMatrix(w, parent);
      const lift = (e: End): End => (attached(e) ? e : roundPt(apply(space, e)));
      shapes.push({ id: op.id, shape: { ...s, parent: { id: "root", pos: "" }, from: lift(s.from), to: lift(s.to) } });
      top.push(op.id);
      continue;
    }
    if (!isBox(s)) continue;
    if (inside) { shapes.push({ id: op.id, shape: s }); continue; }
    const world = multiply(frameMatrix(w, parent), localMatrix(s));
    shapes.push({ id: op.id, shape: { ...s, parent: { id: "root", pos: "" }, ...placeIn(IDENTITY, world, s) } });
    top.push(op.id);
  }
  // A child whose frame was left out (a line dropped above) has nowhere to go.
  const kept = new Set(shapes.map((x) => x.id));
  const out = shapes.filter((x) => x.shape.parent.id === "root" || kept.has(x.shape.parent.id as ShapeId));
  return top.length ? { shapes: out, top } : null;
}

const roundPt = (p: Pt): Pt => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** The box around a piece's top-level shapes, in canvas coordinates. */
export function pieceBounds(piece: BoardPiece): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  const tops = new Set(piece.top);
  for (const { id, shape: s } of piece.shapes) {
    if (!tops.has(id)) continue;
    if (isConnector(s)) { for (const e of [s.from, s.to]) if (!attached(e)) take(e.x, e.y); continue; }
    if (isBox(s)) { take(s.x, s.y); take(s.x + s.w, s.y + s.h); }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}

/** What the pocket calls a piece: the shape's name and its words, or how many shapes it holds. */
export function pieceLabel(piece: BoardPiece): string {
  const tops = new Set(piece.top), boxes = piece.shapes.filter((x) => tops.has(x.id) && isBox(x.shape));
  if (boxes.length > 1) return `${boxes.length} shapes`;
  const s = (boxes[0] ?? piece.shapes.find((x) => tops.has(x.id)))?.shape;
  if (!s) return "Shape";
  const words = (textOf(s) ?? "").trim();
  return words ? `${kindName(s.kind)}: ${words}` : kindName(s.kind);
}

/** The writes that pour a piece back with its middle at `centre`, on top of the board; and the new top-level ids. */
export function pourOps(doc: Doc, tree: Tree, piece: BoardPiece, newId: () => ShapeId, centre: Pt): { ops: DocOp[]; ids: ShapeId[] } {
  const b = pieceBounds(piece);
  const by = { x: Math.round(centre.x - (b.x + b.w / 2)), y: Math.round(centre.y - (b.y + b.h / 2)) };
  const ids = new Map<ShapeId, ShapeId>(piece.shapes.map((x) => [x.id, newId()]));
  const tops = new Set(piece.top), ops: DocOp[] = [];
  let pos: string | null = null;
  const end = (e: End): End => (attached(e) ? { ...e, shape: ids.get(e.shape) ?? e.shape } : e);
  for (const { id, shape } of piece.shapes) {
    const made = ids.get(id);
    if (!made) continue;
    let s: Shape;
    if (tops.has(id)) {
      pos = pos === null ? edgePos(doc, tree, "root", "front") : between(pos, null);
      s = { ...shifted(shape, by), parent: { id: "root", pos } };
    } else {
      s = { ...shape, parent: { id: ids.get(shape.parent.id as ShapeId) ?? "root", pos: shape.parent.pos } };
    }
    if (isConnector(s)) s = { ...s, from: end(s.from), to: end(s.to) };
    ops.push({ op: "create", id: made, shape: s });
  }
  return { ops, ids: piece.top.flatMap((id) => ids.get(id) ?? []) };
}
