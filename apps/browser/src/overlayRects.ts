// Where the Browser's own open menus and pop-ups are, for the shell (CONTRACT § 5, "Pop-ups over native pages").
//
// The kit draws every menu, dialog and sheet inside `#mini-overlay-root`, in this frame's viewport. While one is open the
// shell can keep the native page live under it, if it is told where the boxes are (`mini.ui.overlayRects`). This module
// only measures: `measureOverlays` reads the boxes now, `trackOverlays` calls back whenever they change (opening, growing,
// scrolling, a pane resize, an animation) and once at the start. `shell.ts` decides what to do with them.
import { nextOverlayFrame, restingBox } from "@mini/kit";
import { OVERLAY_RECTS_MAX } from "@mini/types";
import type { OverlayRect } from "@mini/types";

/** The boxes of the open overlays, and whether one of them has a backdrop that takes every press outside the box. */
export interface OverlayMeasure { rects: OverlayRect[]; modal: boolean }

const BOXES = ".mini-menu, .mini-dialog, .mini-sheet";
const BACKDROPS = ".mini-menu-backdrop, .mini-scrim, .mini-sheet-scrim";
const round = (v: number) => Math.round(v * 100) / 100;

const shown = (el: Element): DOMRect | null => {
  const b = el.getBoundingClientRect();
  return b.width > 0 && b.height > 0 ? b : null;
};

/** The open overlays' boxes (frame viewport CSS px, with corner radius) and whether a backdrop covers the frame. */
export function measureOverlays(doc: Document = document): OverlayMeasure {
  const root = doc.getElementById("mini-overlay-root");
  if (!root) return { rects: [], modal: false };
  const rects: OverlayRect[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(BOXES)) {
    const drawn = shown(el);
    if (!drawn) continue;
    if (rects.length >= OVERLAY_RECTS_MAX) break;
    // Where the box is drawn and where its entrance animation brings it to rest, as one box (`restingBox`): the first
    // measure is already the whole menu, so no part of it waits for a later frame to come out from under a native page.
    const b = restingBox(el, drawn);
    const r = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius);
    rects.push({ x: round(b.left), y: round(b.top), w: round(b.right - b.left), h: round(b.bottom - b.top), r: Number.isFinite(r) && r > 0 ? round(r) : 0 });
  }
  const modal = [...root.querySelectorAll(BACKDROPS)].some((el) => shown(el) !== null);
  return { rects, modal };
}

/** Frames to keep measuring after a change: a menu can grow as it fills or slide on a transition. About 0.3 s. */
const FOLLOW_FRAMES = 20;

/**
 * Calls `onChange` with the boxes now (even none) and then each time they change. Follows the overlay root's contents,
 * scrolling anywhere in the frame, a resize, an animation or transition ending, and a few frames after each of those.
 * A change is measured at once (the observer runs before the next paint), not on the next animation frame: this frame's
 * webview can run frames late while it sits behind native pages, and the mask must not wait for one. The follow-up frames
 * fall back to a timer for the same reason (`nextOverlayFrame`). Returns the stop function; nothing is called after it.
 */
export function trackOverlays(onChange: (m: OverlayMeasure) => void, doc: Document = document): () => void {
  const win = doc.defaultView;
  let last = "";
  let cancel: (() => void) | null = null;
  let frames = 0;
  let stopped = false;
  const read = () => {
    if (stopped) return;
    const m = measureOverlays(doc);
    const key = JSON.stringify(m);
    if (key === last) return;
    last = key;
    onChange(m);
  };
  const tick = () => {
    cancel = null;
    read();
    if (!stopped && frames-- > 0) cancel = nextOverlayFrame(tick, win);
  };
  const poke = () => {
    frames = FOLLOW_FRAMES;
    read();
    if (!cancel && !stopped) cancel = nextOverlayFrame(tick, win);
  };
  const events = ["scroll", "resize", "transitionend", "animationend"] as const;
  const observer = typeof MutationObserver === "function" ? new MutationObserver(poke) : null;
  const watch = () => {
    const root = doc.getElementById("mini-overlay-root");
    if (root) observer?.observe(root, { subtree: true, childList: true, attributes: true });
  };
  // The root is created with the first overlay, so watch the body for it until it is there.
  const body = typeof MutationObserver === "function" ? new MutationObserver(() => { watch(); poke(); }) : null;
  if (doc.body) body?.observe(doc.body, { childList: true });
  watch();
  for (const e of events) win?.addEventListener(e, poke, true);
  poke();
  return () => {
    stopped = true;
    cancel?.();
    cancel = null;
    observer?.disconnect();
    body?.disconnect();
    for (const e of events) win?.removeEventListener(e, poke, true);
  };
}
