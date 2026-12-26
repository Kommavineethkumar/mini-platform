// A stroke while it is being drawn, as everyone else on the board sees it: whole, in presence (`live.ink`), a few times a second,
// with fewer points than it will be stored with. Once it is on the board it says which shape it became, so nobody sees it twice.
import type { CollabPeer } from "@mini/types";
import { FILLS, isShapeId, type Fill, type ShapeId } from "../model";
import { INK_LIVE_CHARS, readInk, strokeOf, type Ink, type InkPt } from "./ink";
import type { HeldStroke } from "./paint";

export interface LiveInk { x: number; y: number; stroke: Fill; ink: Ink; /** The shape it became. */ id?: ShapeId }

/** How long a finished stroke stays in presence: until the shape itself has reached everyone. */
export const INK_LINGER_MS = 3000;

export function liveInkOf(pts: readonly InkPt[], nib: number, marker: boolean, stroke: Fill, zoom: number): LiveInk | null {
  const s = strokeOf(pts, nib, { marker, zoom, most: INK_LIVE_CHARS });
  return s && { x: s.x, y: s.y, stroke, ink: s.ink };
}

/** The stroke a teammate is drawing, when their presence has one that reads and it is not on the board yet. */
export function peerStroke(peer: Pick<CollabPeer, "live">, on: (id: ShapeId) => boolean): HeldStroke | null {
  const l = (peer.live as { ink?: unknown } | undefined)?.ink as Partial<LiveInk> | null | undefined;
  if (!l || typeof l !== "object" || !Number.isFinite(l.x) || !Number.isFinite(l.y) || !FILLS.includes(l.stroke as Fill)) return null;
  if (isShapeId(l.id) && on(l.id)) return null;
  const ink = readInk(l.ink);
  return ink && { ...ink, x: l.x as number, y: l.y as number, stroke: l.stroke as Fill };
}
