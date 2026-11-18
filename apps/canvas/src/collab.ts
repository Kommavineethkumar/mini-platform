// The canvas over `mini.collab`: the room "canvas" holds one entry per shape. In a team workspace or project it goes
// through the Portal; in a personal workspace the same room lives in `mini.kv` and never leaves the device.
import type { CollabOp, CollabRoom } from "@mini/sdk";
import { COLLAB_LIMITS, type CollabPeer } from "@mini/types";
import { isShapeId, type Doc, type Shape, type ShapeId } from "./model";

export const CANVAS_ROOM = "canvas";
export type CanvasRoom = CollabRoom<Shape, never>;
export type CanvasOp = CollabOp<Shape, never>;

/** The room's writes for a change from `before` to `after`. A create only lands where nothing lives (`ifSeq: 0`); an update carries the value it started from, so the portal merges it with a teammate's change to other properties. */
export function roomOps(before: Doc, after: Doc, ids: Iterable<ShapeId>): CanvasOp[] {
  const ops: CanvasOp[] = [];
  for (const id of new Set(ids)) {
    const was = before.get(id), now = after.get(id);
    if (now && !was) ops.push({ op: "set", id, value: now, ifSeq: 0 });
    else if (now && was && now !== was) ops.push({ op: "set", id, value: now, base: was });
    else if (!now && was) ops.push({ op: "del", id });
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
