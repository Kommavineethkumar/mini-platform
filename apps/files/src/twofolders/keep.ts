// What Files remembers of the two folders, for each workspace on this device. Pure.
import { keptOrder, readOrder, type Order } from "../core";
import { normalizePath, pathSafety } from "../policy";
import type { Side } from "./model";

export const TWO_KEY = "files:two-folders";
/** Neither side gets narrower than this share by the divider alone; the view also keeps a least width in px. */
export const LEAST_PART = 0.2, LEAST_PX = 240;
export interface Kept { on: boolean; left: { path: string; order: Order }; right: { path: string; order: Order }; part: number; side: Side }

export function heldPart(part: number, width = 0): number {
  const least = width > 0 ? Math.min(0.5, Math.max(LEAST_PART, LEAST_PX / width)) : LEAST_PART;
  return Number.isFinite(part) ? Math.min(1 - least, Math.max(least, part)) : 0.5;
}
const folder = (value: unknown): string => { try { const path = normalizePath(value); return pathSafety(path).blocked ? "" : path; } catch { return ""; } };
export function readKept(saved: unknown): Kept | undefined {
  if (!saved || typeof saved !== "object") return undefined;
  const { on, left, right, part, side } = saved as Record<string, unknown>;
  const read = (value: unknown) => { const at = (value ?? {}) as { path?: unknown; order?: unknown }; return { path: folder(at.path), order: readOrder(at.order) }; };
  return { on: on === true, left: read(left), right: read(right), part: heldPart(typeof part === "number" ? part : 0.5), side: side === "right" ? "right" : "left" };
}
export const toKeep = (kept: Kept) => ({ on: kept.on, left: { path: kept.left.path, order: keptOrder(kept.left.order) }, right: { path: kept.right.path, order: keptOrder(kept.right.order) }, part: Math.round(kept.part * 1000) / 1000, side: kept.side });
