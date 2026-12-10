// The canvas over `mini.collab`: the room "canvas" holds one entry per shape. In a team workspace or project it goes
// through the Portal; in a personal workspace the same room lives in `mini.kv` and never leaves the device.
import type { CollabOp, CollabRoom } from "@mini/sdk";
import { COLLAB_LIMITS, type CollabEntry, type CollabPeer } from "@mini/types";
import { buildTree, isShapeId, placeIn, type Doc, type Shape, type ShapeId } from "./model";
import { IDENTITY, localMatrix, multiply, type Mat } from "./transform";

export const CANVAS_ROOM = "canvas";

/**
 * How entries store x, y: the arrangement key `coords`. The first Canvas stored canvas (absolute) coordinates and wrote
 * no marker. Entries last written at or before seq `relativeAfter` still hold canvas coordinates; every later write
 * holds coordinates relative to the parent frame. No marker: every entry is absolute.
 */
export const COORDS = "coords";
export interface Coords { relativeAfter: number }

export type CanvasRoom = CollabRoom<Shape, Coords>;
export type CanvasOp = CollabOp<Shape, Coords>;
export type CanvasWrite = Exclude<CanvasOp, { op: "arr" }> & { id: ShapeId };

/** The room's marker, if a well-formed one is there. */
export function coordsOf(arrangement: Record<string, unknown>): Coords | null {
  const c = arrangement[COORDS] as Partial<Coords> | undefined;
  return c && typeof c === "object" && Number.isFinite(c.relativeAfter) && c.relativeAfter! >= 0 ? { relativeAfter: c.relativeAfter! } : null;
}

/** Whether an entry still holds canvas coordinates: numbered at or before the marker's seq (any, with no marker). */
export const isAbsolute = (e: Pick<CollabEntry<Shape>, "seq" | "pending">, coords: Coords | null): boolean => !e.pending && e.seq <= (coords?.relativeAfter ?? Infinity);

type Source = Pick<CanvasRoom, "entries" | "arrangement">;

/**
 * The canvas as the app holds it, every x, y relative to the parent frame, whatever coordinates each entry was written
 * in. `stale` keeps the stored value of each entry still in canvas coordinates inside a frame (one at the root reads
 * the same either way).
 */
export function readRoom(room: Source): { doc: Map<ShapeId, Shape>; stale: Map<ShapeId, Shape>; coords: Coords | null } {
  const entries = room.entries(), coords = coordsOf(room.arrangement());
  const stored: Doc = new Map(entries.map((e) => [e.id as ShapeId, e.value]));
  const absolute = new Set(entries.filter((e) => isAbsolute(e, coords)).map((e) => e.id));
  const tree = buildTree(stored), world = new Map<ShapeId, Mat>();
  const doc = new Map<ShapeId, Shape>(), stale = new Map<ShapeId, Shape>();
  for (const id of tree.order) {
    const s = stored.get(id)!, parent = tree.parents.get(id)!, space = parent === "root" ? IDENTITY : world.get(parent)!;
    if (parent !== "root" && absolute.has(id)) {
      world.set(id, localMatrix(s));
      doc.set(id, { ...s, ...placeIn(space, localMatrix(s), s) });
      stale.set(id, s);
    } else {
      world.set(id, multiply(space, localMatrix(s)));
      doc.set(id, s);
    }
  }
  return { doc, stale, coords };
}

/**
 * The writes that bring a room onto frame-relative coordinates, or none. The marker goes first, so whoever opens the room
 * meanwhile reads every entry right; then each stale entry, from the value read (`base`). An entry someone converted
 * already is past the marker's seq and not stale, so converting twice, or two writers converting at once, never offsets
 * anything twice.
 */
export function conversion(room: Source): CanvasOp[] {
  const ops: CanvasOp[] = [];
  let coords = coordsOf(room.arrangement());
  if (!coords) {
    coords = { relativeAfter: room.entries().reduce((m, e) => (e.pending ? m : Math.max(m, e.seq)), 0) };
    ops.push({ op: "arr", key: COORDS, value: coords });
  }
  const { doc, stale } = readRoom({ entries: () => room.entries(), arrangement: () => ({ [COORDS]: coords }) });
  for (const [id, was] of stale) ops.push({ op: "set", id, value: doc.get(id)!, base: was });
  return ops;
}

/** Compare only the properties an inverse would touch, or the entire shape for a deletion. */
export function matchesShape(a: Shape, b: Shape, fields?: Partial<Shape>): boolean {
  if (a === b) return true;
  const keys = Object.keys(fields ?? { ...a, ...b }) as (keyof Shape)[];
  return keys.every((k) => k === "parent" ? a.parent.id === b.parent.id && a.parent.pos === b.parent.pos : a[k] === b[k]);
}

/** Capture a delete's revision before any writes start. A restore, like a create, must never replace
 *  a live entry. Ordinary edits retain three-way merging for changes to independent fields. */
export function roomOps(before: Doc, after: Doc, ids: Iterable<ShapeId>, room: Pick<CanvasRoom, "get">): CanvasWrite[] {
  const ops: CanvasWrite[] = [];
  for (const id of new Set(ids)) {
    const was = before.get(id), now = after.get(id);
    if (now && !was) ops.push({ op: "set", id, value: now, ifSeq: 0 });
    else if (now && was && now !== was) ops.push({ op: "set", id, value: now, base: was });
    else if (!now && was) {
      const seen = room.get(id);
      if (seen?.pending) throw new Error("This shape is still saving. Wait for it to finish before deleting it.");
      if (!seen || !matchesShape(was, seen.value)) throw new Error("This shape changed. Review it before deleting it.");
      ops.push({ op: "del", id, ifSeq: seen.seq });
    }
  }
  return ops;
}

export type LiveDrag = { ids: ShapeId[]; dx: number; dy: number };

/** A peer's in-flight drag, when its presence carries a well-formed one. */
export function liveDrag(peer: Pick<CollabPeer, "live">): LiveDrag | null {
  const d = (peer.live as { drag?: unknown } | undefined)?.drag as Partial<LiveDrag> | undefined;
  if (!d || !Array.isArray(d.ids) || !d.ids.every(isShapeId) || !Number.isFinite(d.dx) || !Number.isFinite(d.dy)) return null;
  return { ids: d.ids, dx: d.dx!, dy: d.dy! };
}

/** How full the room is: a warning from 90 % of the portal's entry cap, and no new shapes at the cap. */
export function capacity(count: number): { state: "ok" | "near" | "full"; max: number } {
  const max = COLLAB_LIMITS.roomEntries;
  return { state: count >= max ? "full" : count >= max * 0.9 ? "near" : "ok", max };
}
