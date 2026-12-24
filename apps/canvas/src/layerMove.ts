// Moving rows in Layers, by dragging them or with Alt+Up and Alt+Down: a shape goes in front of or behind the others beside it,
// or into or out of a frame. The list reads front first, so a landing is a frame (or the board) and the row that will stand right
// above. Nothing moves on the board: a shape that changes frames keeps its place and its turn there. Pure.
import { between } from "./fractional";
import { frameMatrix, isBox, isDrawn, isOpaque, placeIn, topLevel, withContents, type BoxShape, type DocOp, type ParentId, type ShapeId, type Tree, type World } from "./model";
import { localMatrix, multiply } from "./transform";

/** Where rows are put: in `into`, right behind `above`; with none, in front of everything there. */
export interface Landing { into: ParentId; above: ShapeId | null }

/** How the list stands: which rows are folded frames, and which can be opened. */
export interface RowsNow { tree: Tree; folded(id: ShapeId): boolean; frame(id: ShapeId): boolean }

/** How far inside a frame that hides what sticks out a shape is brought, when it would otherwise not be seen at all. */
const INSET = 16;

/** The rows that move when `id` is taken: the whole selection when it is part of it, else that one. */
export const carriedRows = (tree: Tree, selection: readonly ShapeId[], id: ShapeId): ShapeId[] =>
  topLevel(tree, selection.includes(id) ? selection.filter((x) => tree.parents.has(x)) : [id]);

/** What stands in `into`, front first, without `moving`. */
const beside = (tree: Tree, into: ParentId, moving: ReadonlySet<ShapeId>): ShapeId[] =>
  [...(tree.children.get(into) ?? [])].reverse().filter((id) => !moving.has(id));

/** The landing right above `row`, right below it, or in it (a frame, in front of what it holds). */
export function landingAt(tree: Tree, moving: ReadonlySet<ShapeId>, row: ShapeId, side: "above" | "below" | "in"): Landing {
  if (side === "in") return { into: row, above: null };
  const into = tree.parents.get(row) ?? "root", list = [...(tree.children.get(into) ?? [])].reverse(), at = list.indexOf(row);
  for (let i = side === "below" ? at : at - 1; i >= 0; i--) { const id = list[i]; if (id !== undefined && !moving.has(id)) return { into, above: id }; }
  return { into, above: null };
}

/**
 * The writes that put `ids` at `at`, one after another as they stand now. A frame never goes into itself, and a line or a shape
 * of a kind this version does not know keeps the frame it is in: those stay behind. None when nothing would change.
 */
export function landingOps(w: World, ids: readonly ShapeId[], at: Landing): DocOp[] {
  const { doc, tree } = w, parentOf = (id: ShapeId): ParentId => tree.parents.get(id) ?? "root";
  if (at.into !== "root" && doc.get(at.into)?.kind !== "frame") return [];
  const going = topLevel(tree, ids.filter((id) => doc.has(id))).filter((id) => {
    if (parentOf(id) === at.into) return true;
    const s = doc.get(id);
    return isBox(s) && !isOpaque(s) && !(at.into !== "root" && withContents(tree, [id]).includes(at.into));
  }).sort((a, b) => (tree.rank.get(b) ?? 0) - (tree.rank.get(a) ?? 0)); // front first, as listed
  if (!going.length) return [];
  const moving = new Set(going), rest = beside(tree, at.into, moving);
  const under = at.above === null ? 0 : rest.indexOf(at.above) + 1;
  if (at.above !== null && !under) return [];
  // As it is already: nothing to write, and no undo step that undoes nothing.
  const was = [...(tree.children.get(at.into) ?? [])].reverse(), next = [...rest.slice(0, under), ...going, ...rest.slice(under)];
  if (next.length === was.length && next.every((id, i) => id === was[i])) return [];
  const pos = (id: ShapeId | undefined): string | null => (id === undefined ? null : doc.get(id)?.parent.pos ?? null);
  const back = pos(rest[under]);
  // Two shapes teammates added at once can share a place, with no room between them: the ones that stand above move up a little.
  const shared: ShapeId[] = [];
  let front: string | null = null;
  for (let i = under - 1; i >= 0; i--) {
    const id = rest[i] as ShapeId, p = pos(id);
    if (p !== null && (back === null || p > back)) { front = p; break; }
    shared.push(id);
  }
  const ops: DocOp[] = [];
  let last = back;
  for (const id of [...going.reverse(), ...shared]) {
    last = between(last, front);
    const s = doc.get(id);
    if (!s) continue;
    const parent = { id: at.into, pos: last };
    if (!moving.has(id) || parentOf(id) === at.into || !isBox(s)) { ops.push({ op: "update", id, patch: { parent } }); continue; }
    const world = multiply(frameMatrix(w, parentOf(id)), localMatrix(s)), put = placeIn(frameMatrix(w, at.into), world, s);
    ops.push({ op: "update", id, patch: { parent, ...put, ...inSight(doc.get(at.into as ShapeId), { ...s, ...put }) } });
  }
  return ops;
}

/** A frame that hides what sticks out of it would hide a shape from elsewhere on the board: it is brought just inside. */
function inSight(frame: unknown, s: BoxShape): Partial<BoxShape> {
  const f = frame as BoxShape | undefined;
  if (f?.kind !== "frame" || !f.clip || (s.x < f.w && s.y < f.h && s.x + s.w > 0 && s.y + s.h > 0)) return {};
  const into = (v: number, size: number, room: number) => Math.round(Math.max(INSET, Math.min(v, room - size - INSET)));
  return { x: into(s.x, s.w, f.w), y: into(s.y, s.h, f.h) };
}

/**
 * Where one press of Alt+Up or Alt+Down takes rows: past the next row beside them, into an open or empty frame they come to, or
 * out of the frame they are in once they are at its end. Null at the end of the list.
 */
export function stepLanding({ tree, folded, frame }: RowsNow, w: World, ids: readonly ShapeId[], dir: "up" | "down"): Landing | null {
  const moving = new Set(ids), order = [...ids].sort((a, b) => (tree.rank.get(b) ?? 0) - (tree.rank.get(a) ?? 0));
  const lead = dir === "up" ? order[0] : order[order.length - 1];
  if (lead === undefined) return null;
  const into = tree.parents.get(lead) ?? "root", list = [...(tree.children.get(into) ?? [])].reverse().filter((id) => isDrawn(w.doc.get(id)) || moving.has(id));
  const step = dir === "up" ? -1 : 1;
  let i = list.indexOf(lead) + step;
  while (i >= 0 && i < list.length && moving.has(list[i] as ShapeId)) i += step;
  const next = list[i];
  if (next === undefined) return into === "root" ? null : landingAt(tree, moving, into, dir === "up" ? "above" : "below");
  if (frame(next) && !folded(next) && order.some((id) => { const s = w.doc.get(id); return isBox(s) && !isOpaque(s); })) {
    const held = beside(tree, next, moving);
    return { into: next, above: dir === "up" ? held[held.length - 1] ?? null : null };
  }
  return landingAt(tree, moving, next, dir === "up" ? "above" : "below");
}

/** The rows on screen, for finding where a drag is: each with its place in the list and whether it is an open frame with rows in it. */
export interface RowBox { id: ShapeId; top: number; bottom: number; /** Where its content starts, across. */ left: number; frame: boolean; open: boolean }
/** Where a drag would land, and the row and side the mark is drawn on. */
export interface Drop { landing: Landing; row: ShapeId; side: "above" | "below" | "in"; /** The row whose indent the line takes: how deep it lands. */ level: ShapeId }

/** The drop at the pointer (`x`, `y`) among `rows`, top first: a line between two rows, or in a frame. */
export function dropAt(tree: Tree, rows: readonly RowBox[], moving: ReadonlySet<ShapeId>, x: number, y: number): Drop | null {
  const last = rows[rows.length - 1], row = rows.find((r) => y < r.bottom) ?? last;
  if (!row) return null;
  const inside = (r: ShapeId): boolean => { for (let p: ParentId | undefined = r; p && p !== "root"; p = tree.parents.get(p)) if (moving.has(p)) return true; return false; };
  const make = (at: ShapeId, side: Drop["side"], drawnOn = at): Drop | null => {
    const landing = landingAt(tree, moving, at, side);
    return landing.into !== "root" && inside(landing.into) ? null : { landing, row: drawnOn, side, level: at };
  };
  const t = (y - row.top) / Math.max(1, row.bottom - row.top);
  if (row.frame && !moving.has(row.id)) {
    if (row.open) return t < 0.3 ? make(row.id, "above") : t < 1 ? make(row.id, "in") : make(row.id, "below");
    if (t >= 0.3 && t < 0.7) return make(row.id, "in");
  }
  if (t < 0.5) return make(row.id, "above");
  // Below the last row in a frame: further left is out of that frame, one level for each indent.
  let at = row.id;
  for (let r = row; tree.parents.get(at) !== "root"; ) {
    const into = tree.parents.get(at) as ShapeId | undefined, drawn = rows.filter((o) => tree.parents.get(o.id) === into);
    if (into === undefined || drawn[drawn.length - 1]?.id !== at || (x >= r.left && y < (last?.bottom ?? y))) break;
    at = into;
    const up = rows.find((o) => o.id === into);
    if (!up) break;
    r = up;
  }
  return make(at, "below", row.id);
}
