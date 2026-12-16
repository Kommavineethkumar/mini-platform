// An app's own menu or pop-up, kept live over a native page (CONTRACT § 5, "Pop-ups over native pages").
//
// The app draws the menu in its iframe and reports its boxes (`mini.ui.overlayRects`, the `overlay.rects` message), in
// its own viewport CSS pixels. This module is the pure part of the shell's side: it checks what an app sent, then turns
// the boxes into shell viewport boxes. An app is not trusted, so a malformed report is ignored whole, a count and every
// number are bounded, and every box is clipped to the app's own frame: an app cannot shield or uncover anything beyond
// it. `occlusion.ts` holds the boxes per hold, so a second app never touches the first.
import { OVERLAY_COORD_MAX, OVERLAY_RADIUS_MAX, OVERLAY_RECTS_MAX } from "@mini/types";
import type { OverlayBox } from "./occlusion";

/** A checked report: boxes in the app's viewport CSS pixels. No boxes = the app says its overlay is closed. */
export interface AppOverlay { rects: OverlayBox[]; modal: boolean }

/** What the app's own box looks like on the shell's screen: its edge, its size, and its scale (zoom, a CSS transform). */
export interface FrameBox { left: number; top: number; width: number; height: number; scale: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * The body of an `overlay.rects` message, checked. Null for anything malformed (the report is then ignored whole, the
 * last good one stands): not an object, `rects` not a list, more than [`OVERLAY_RECTS_MAX`] boxes, a box that is not a
 * finite number, past [`OVERLAY_COORD_MAX`], empty or negative in size, a bad radius, or a `modal` that is not a boolean.
 */
export function parseOverlayReport(d: unknown): AppOverlay | null {
  if (!isObj(d) || !Array.isArray(d.rects) || d.rects.length > OVERLAY_RECTS_MAX) return null;
  if (d.modal !== undefined && typeof d.modal !== "boolean") return null;
  const rects: OverlayBox[] = [];
  for (const raw of d.rects) {
    if (!isObj(raw) || !finite(raw.x) || !finite(raw.y) || !finite(raw.w) || !finite(raw.h)) return null;
    if (raw.w <= 0 || raw.h <= 0 || raw.w > OVERLAY_COORD_MAX || raw.h > OVERLAY_COORD_MAX) return null;
    if (Math.abs(raw.x) > OVERLAY_COORD_MAX || Math.abs(raw.y) > OVERLAY_COORD_MAX) return null;
    if (raw.r !== undefined && (!finite(raw.r) || raw.r < 0 || raw.r > OVERLAY_RADIUS_MAX)) return null;
    rects.push({ x: raw.x, y: raw.y, w: raw.w, h: raw.h, r: raw.r ?? 0 });
  }
  return { rects, modal: rects.length > 0 && d.modal === true };
}

interface RawEvent { source: unknown; origin: string; data: unknown }

/**
 * A `message` event → the overlay report it carries, or null when it is not one, did not come from this frame's window
 * (`expectedSource`), or came from an origin the frame cannot have (the same two checks as the bridge's own parser).
 */
export function parseOverlayEvent(ev: RawEvent, expectedSource: unknown, hostOrigin?: string): AppOverlay | null {
  if (!expectedSource || ev.source !== expectedSource) return null;
  if (ev.origin !== "null" && ev.origin !== hostOrigin) return null;
  const d = ev.data;
  if (!isObj(d) || d.mini !== 1 || d.type !== "overlay.rects") return null;
  return parseOverlayReport(d);
}

/**
 * An app's boxes → boxes in the shell's viewport: scaled by the frame's own scale, offset by its edge, clipped to it.
 * A box with nothing left inside the frame is dropped; the corner radius never passes half the short side.
 */
export function placeAppRects(rects: readonly OverlayBox[], frame: FrameBox): OverlayBox[] {
  const s = Number.isFinite(frame.scale) && frame.scale > 0 ? frame.scale : 1;
  const right = frame.left + frame.width, bottom = frame.top + frame.height;
  const out: OverlayBox[] = [];
  for (const r of rects) {
    const x0 = Math.max(frame.left + r.x * s, frame.left), y0 = Math.max(frame.top + r.y * s, frame.top);
    const x1 = Math.min(frame.left + (r.x + r.w) * s, right), y1 = Math.min(frame.top + (r.y + r.h) * s, bottom);
    if (!(x1 > x0 && y1 > y0)) continue;
    out.push({ x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0), r: round(Math.min(r.r * s, (x1 - x0) / 2, (y1 - y0) / 2)) });
  }
  return out;
}
