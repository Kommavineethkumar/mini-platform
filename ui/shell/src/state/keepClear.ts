// What an app asks the shell's own notices not to cover (`mini.ui.keepClear`, the `keepClear` message, CONTRACT § 5): where the
// person types and the buttons beside it. An app only asks: the shell moves its toasts up or leaves them, and shows every one of
// them either way, so an app can never hide a request for approval. The boxes come in the app's own viewport pixels and are
// clipped to its frame (state/appOverlay.ts), so they never reach past it.
import { signal } from "@preact/signals";
import { OVERLAY_COORD_MAX } from "@mini/types";
import { type FrameBox, placeAppRects } from "./appOverlay";

export interface ClearRect { x: number; y: number; w: number; h: number }
/** A longer list is refused whole: a page has one or two message boxes, not a wall of them. */
export const KEEP_CLEAR_MAX = 4;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= OVERLAY_COORD_MAX;

/** The `rects` of a `keepClear` message, checked. Null for anything malformed (the last good list stands). */
export function parseKeepClear(rects: unknown): ClearRect[] | null {
  if (!Array.isArray(rects) || rects.length > KEEP_CLEAR_MAX) return null;
  const out: ClearRect[] = [];
  for (const r of rects as (Partial<ClearRect> | null)[]) {
    if (!r || typeof r !== "object" || !finite(r.x) || !finite(r.y) || !finite(r.w) || !finite(r.h) || r.w <= 0 || r.h <= 0) return null;
    out.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  }
  return out;
}

/** `part`: the frame is a part of a page (the bar with the buttons in Requests), so covering it whole is not a view asking to be left alone. */
interface Held { rects: ClearRect[]; frame: HTMLElement; box: () => FrameBox | null; shown: () => boolean; part?: boolean }
const held = new Map<string, Held>();
/** Moves on whenever a frame's boxes change, or a frame that has some is shown, hidden or closed. */
export const keepClearRev = signal(0);

/** What the frame of `item` keeps clear from now on; an empty list, or null, lets it go. */
export function setKeepClear(item: string, next: Held | null): void {
  if (!next?.rects.length) { if (!held.delete(item)) return; } else held.set(item, next);
  keepClearRev.value = keepClearRev.peek() + 1;
}
/** The frame of `item` was shown or hidden: what it keeps clear counts only while it is on screen. */
export function keepClearShown(item: string): void { if (held.has(item)) keepClearRev.value = keepClearRev.peek() + 1; }

/** The frames on screen that keep something clear (to follow their size). */
export const keepClearFrames = (): HTMLElement[] => [...held.values()].filter((h) => h.shown()).map((h) => h.frame);

/** A box this much of a view, each way, is the view itself: a slide show, not a message box. */
const WHOLE = 0.98;
const placed = (h: Held): { boxes: ClearRect[]; whole: boolean } => {
  const box = h.shown() ? h.box() : null;
  if (!box) return { boxes: [], whole: false };
  const boxes = placeAppRects(h.rects.map((r) => ({ ...r, r: 0 })), box);
  return { boxes, whole: !h.part && boxes.some((b) => b.w >= box.width * WHOLE && b.h >= box.height * WHOLE) };
};

/** Every box to keep clear now, in the shell's viewport. A view that asks for all of itself has no corner to leave to a notice: it is not here. */
export const keepClearBoxes = (): ClearRect[] => [...held.values()].map(placed).flatMap((p) => (p.whole ? [] : p.boxes));

/** A view on screen asks to be left clear whole (a slide show): what the person keeps on screen goes away meanwhile (state/keptWidgets.ts). */
export const keepClearWhole = (): boolean => [...held.values()].some((h) => placed(h).whole);

/** The space between a toast and what it stays clear of. */
export const CLEAR_GAP = 8;

/**
 * How far up a stack of toasts moves so that it covers none of `boxes`. `stack` is where it rests: its left edge, width and
 * bottom, and the height it takes. It goes to the lowest place that is free, as near its corner as it can be. In a window too
 * short for one it goes to the top, so what is left uncovered is the end of the message box, where Send is.
 */
export function toastLift(stack: { x: number; w: number; bottom: number; h: number }, boxes: readonly ClearRect[], top = CLEAR_GAP): number {
  const inWay = boxes.filter((b) => b.x < stack.x + stack.w && b.x + b.w > stack.x);
  const free = (bottom: number) => bottom - stack.h >= top && inWay.every((b) => b.y >= bottom || b.y + b.h <= bottom - stack.h);
  if (inWay.every((b) => b.y >= stack.bottom || b.y + b.h <= stack.bottom - stack.h)) return 0;
  const place = inWay.map((b) => b.y - CLEAR_GAP).filter((b) => b < stack.bottom).sort((a, b) => b - a).find(free);
  return Math.max(0, stack.bottom - (place ?? top + stack.h));
}
