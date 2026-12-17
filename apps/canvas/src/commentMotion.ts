// Comments that feel anchored: choosing a comment in the Comments panel glides the board to its frame (keeping the
// zoom when the frame is already in view) and its marker gives one brief ring; a new marker drops in; the Comments
// count gives a short pop when someone else adds a comment. All of it is pure here: the board decides when to ask,
// the stylesheet does the motion, and less motion (the kit's setting or the system's) makes every one of them instant.
// Exports and print never show markers, so none of this reaches a picture of the board.
import { reducedMotion } from "@mini/kit";
import { SLIDE_EASE_MS } from "./motion";
import type { Rect, ShapeId } from "./model";
import type { Viewport } from "./tools";
import type { ThreadView } from "./feedback";

/** How long the board takes to glide to a comment's frame. */
export const COMMENT_GLIDE_MS = SLIDE_EASE_MS;
/** Room left around a frame brought into view. */
const MARGIN = 40;

/**
 * Where the board goes to show `b` in a `w` by `h` stage seen through `v`: the frame in the middle. The zoom stays as
 * it is when the frame is already wholly in view, or when it fits; otherwise it zooms out just enough (never in).
 */
export function viewToShow(b: Rect, w: number, h: number, v: Viewport, zoomMin = 0.1, zoomMax = 8): Viewport {
  const inView = b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + w / v.zoom && b.y + b.h <= v.y + h / v.zoom;
  const fit = Math.min((w - 2 * MARGIN) / Math.max(1, b.w), (h - 2 * MARGIN) / Math.max(1, b.h));
  const zoom = inView ? v.zoom : Math.min(zoomMax, Math.max(zoomMin, Math.min(fit, v.zoom)));
  return { zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom };
}

/**
 * The ids that are new since the last call, remembered in `seen`. Before the board's comments are ready nothing is
 * remembered; the first ready call takes in what is already there without calling any of it new, so opening a board
 * does not make every marker drop in at once.
 */
export function freshSince(seen: { ids: Set<string> | null }, ready: boolean, ids: Iterable<string>): Set<string> {
  const fresh = new Set<string>();
  if (!ready) return fresh;
  if (!seen.ids) { seen.ids = new Set(ids); return fresh; }
  for (const id of ids) if (!seen.ids.has(id)) { seen.ids.add(id); fresh.add(id); }
  return fresh;
}

/** Threads someone else started that are new since the last call: the Comments count pops for these, and only these. */
export function newFromOthers(seen: { ids: Set<string> | null }, ready: boolean, views: readonly ThreadView[], me: string): number {
  const confirmed = views.filter((v) => !v.pending);
  const fresh = freshSince(seen, ready, confirmed.map((v) => v.id));
  return confirmed.filter((v) => fresh.has(v.id) && v.value.author?.id !== me).length;
}

/**
 * Restart a one-shot CSS motion on `el` by setting `attr` afresh; it is taken off again when `motion` ends. With less
 * motion nothing is set at all (the stylesheet also turns these motions off, for the system's own setting).
 */
export function replay(el: Element | null | undefined, attr: string, motion: string): void {
  if (!el || reducedMotion()) return;
  const key = `${attr}:end`, box = el as unknown as Record<string, ((e: Event) => void) | undefined>;
  const before = box[key];
  if (before) el.removeEventListener("animationend", before);
  el.removeAttribute(attr);
  void (el as HTMLElement).offsetWidth;
  el.setAttribute(attr, "");
  const done = (e: Event) => {
    if (e.target !== el || (e as AnimationEvent).animationName !== motion) return;
    el.removeAttribute(attr);
    el.removeEventListener("animationend", done);
    box[key] = undefined;
  };
  box[key] = done;
  el.addEventListener("animationend", done);
}

/** The marker for `frame` among the board's comment markers: the button, inside the wrapper that places it. */
export const markerOf = (box: HTMLElement | null, frame: ShapeId): HTMLElement | null => {
  const at = (Array.from(box?.children ?? []) as HTMLElement[]).find((el) => el.dataset.frame === frame);
  return at ? (at.tagName === "BUTTON" ? at : at.querySelector<HTMLElement>("button") ?? at) : null;
};
