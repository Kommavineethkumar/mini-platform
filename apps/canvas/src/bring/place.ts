// What was read goes on a board: a new one, as it is, or beside what is on the one that is open. And the way back later: which shapes an
// import made and what each was like then, so taking it back leaves everything the person has changed since. Pure.
import { edgePos, attached, buildTree, isBox, isConnector, isOpaque, isPlaceholderBox, type Doc, type DocOp, type End, type Shape, type ShapeId } from "../model";
import { between } from "../fractional";
import { boundsOfAll } from "../fit";
import { Layout } from "../spatial";

/** Between what is on the board and what comes beside it. */
const BESIDE = 120;

/** The read shapes as new ones to the right of everything on the board, tops in line, in front. One list, so one step of the board's Undo. */
export function besideOps(board: Layout, doc: Doc, nextId: () => ShapeId): { ops: DocOp[]; ids: ShapeId[] } {
  const made = new Layout(doc), fresh = new Map<ShapeId, ShapeId>(made.tree.order.map((id) => [id, nextId()]));
  // By the shapes: the tip of a line reaches a little past them.
  const around = (l: Layout) => boundsOfAll(l, [...l.doc.keys()].filter((id) => !isConnector(l.doc.get(id)))) ?? boundsOfAll(l, l.doc.keys());
  const all = around(made) ?? { x: 0, y: 0, w: 0, h: 0 }, here = around(board);
  const dx = Math.round((here ? here.x + here.w + BESIDE : 0) - all.x), dy = Math.round((here ? here.y : 0) - all.y);
  const ops: DocOp[] = [], ids: ShapeId[] = [];
  let pos: string | null = null;
  // A frame before what it holds, as the board writes them.
  for (const id of made.tree.order) {
    const s = doc.get(id), to = fresh.get(id);
    if (!s || !to) continue;
    const into = made.tree.parents.get(id) ?? "root", top = into === "root", frame = into === "root" ? undefined : fresh.get(into);
    if (top) { pos = pos === null ? edgePos(board.doc, board.tree, "root", "front") : between(pos, null); ids.push(to); }
    const parent = frame ? { id: frame, pos: s.parent.pos } : { id: "root" as const, pos: pos ?? s.parent.pos };
    const end = (e: End): End => (attached(e) ? { ...e, shape: fresh.get(e.shape) ?? e.shape } : top ? { x: e.x + dx, y: e.y + dy } : e);
    const shape: Shape = isConnector(s) ? { ...s, parent, from: end(s.from), to: end(s.to) }
      : isBox(s) ? { ...s, parent, ...(top ? { x: s.x + dx, y: s.y + dy } : {}) }
        : { ...s, parent, ...(top && isPlaceholderBox(s) ? { x: Number(s.x) + dx, y: Number(s.y) + dy } : {}) };
    ops.push({ op: "create", id: to, shape });
  }
  return { ops, ids };
}

// ------------------------------------------------------------------ the way back

export interface Brought {
  v: 1;
  /** The file, and when. */
  name: string; at: number;
  /** The board was made for it. */
  fresh: boolean;
  /** Each shape that came, with what it was like then (`printOf`). */
  shapes: [ShapeId, string][];
}
/** Kept on this device for each board: the last import that can still be taken back. */
export const broughtKey = (board: string): string => `mini.canvas.brought.v1:${board}`;

const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
/** A shape as a short mark: the same shape gives the same one, whichever order its fields come in. */
export function printOf(s: Shape): string {
  const text = JSON.stringify(sorted(s));
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export const remember = (shapes: Iterable<readonly [ShapeId, Shape]>, name: string, at: number, fresh: boolean): Brought => ({ v: 1, name: name.slice(0, 200), at, fresh, shapes: [...shapes].map(([id, s]) => [id, printOf(s)]) });

export function readBrought(raw: unknown): Brought | null {
  const r = raw as Partial<Brought> | null | undefined;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.name !== "string" || typeof r.at !== "number" || !Array.isArray(r.shapes)) return null;
  const shapes = (r.shapes as unknown[]).filter((s): s is [ShapeId, string] => Array.isArray(s) && typeof s[0] === "string" && typeof s[1] === "string");
  return shapes.length ? { v: 1, name: r.name, at: r.at, fresh: r.fresh === true, shapes } : null;
}

export interface TakeBack { ops: DocOp[]; /** How many of what came stay, changed since or in use. */ stays: number; /** The board would hold nothing else. */ empties: boolean }

/**
 * Taking an import back: what is as it came goes. What the person changed stays, and with it what it needs: everything in a frame they
 * changed, a shape one of their own lines ends on, and a frame that holds something of theirs.
 */
export function takeBack(doc: Doc, was: Brought): TakeBack {
  const tree = buildTree(doc), came = new Map(was.shapes), going = new Set<ShapeId>(), here = was.shapes.filter(([id]) => doc.has(id)).length;
  const changed = new Set<ShapeId>();
  for (const [id, print] of came) { const s = doc.get(id); if (s) (printOf(s) === print ? going : changed).add(id); }
  // In reading order a frame comes before what it holds, so one pass reaches every depth.
  for (const id of tree.order) { const p = tree.parents.get(id); if (p && p !== "root" && changed.has(p) && came.has(p) && going.delete(id)) changed.add(id); }
  for (let again = true; again; ) {
    again = false;
    const keep = (id: ShapeId): void => { if (going.delete(id)) again = true; };
    for (const [id, s] of doc) {
      if (going.has(id)) { if (isBox(s) && (tree.children.get(id) ?? []).some((c) => !going.has(c))) keep(id); continue; }
      if (isConnector(s)) for (const e of [s.from, s.to]) if (attached(e)) keep(e.shape);
      if (isOpaque(s) && s.parent.id !== "root") keep(s.parent.id);
    }
  }
  // Lines first, then what frames hold, then the frames.
  const order = tree.order.filter((id) => going.has(id)), lines = order.filter((id) => isConnector(doc.get(id))), rest = order.filter((id) => !isConnector(doc.get(id))).reverse();
  return { ops: [...lines, ...rest].map((id): DocOp => ({ op: "delete", id })), stays: here - going.size, empties: going.size === doc.size };
}
