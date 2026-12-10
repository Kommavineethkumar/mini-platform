// Where you were reading goes with the pane (Passing paper, labs; CONTRACT § 5, "Opening where you were reading"). The hub's
// pane bundle is "URL, scroll, selection, form state": a lend, give or copy to another Room or window on this device carried
// the view params only, so the pane landed at its top, however far down the person was when they said "look at this".
//
// On the press of Hand across the shell asks the pane's app `command view.position {}`, answered with how far its main scroller
// is moved, as fractions of how far it can move (`{x, y}`, 0 to 1), or null at its top. The record keeps that. The first time a
// window shows the passed pane, the shell asks the new frame `command view.position.set {x, y}`, which moves the main scroller
// to the same fractions and answers `{placed}`. Fractions, not pixels: the pane may be wider or narrower over there.
//
// Only a scroll position crosses: no text, selection, form state or address. The SDK answers both by itself for every app (an
// app may register its own handlers to do better); an older SDK answers `not_found`, and the pane opens at its top as before.
// Shared by the SDK, which reads and moves, and the shell, which checks what crosses.

/** Shell → app: how far the view's main scroller is moved now. */
export const VIEW_POSITION = "view.position";
/** Shell → app: move the view's main scroller to these fractions. */
export const VIEW_POSITION_SET = "view.position.set";

/** How far the main scroller is moved, as fractions of how far it can move: 0 is the top (or start), 1 the end. */
export interface ReadingSpot { x: number; y: number }
export interface PlacedAnswer { placed: boolean }

/** How long the SDK waits for a view still loading to have something to scroll, before it answers not placed. */
export const PLACE_WAIT_MS = 3000;
/** How long the shell waits for that answer (a little more than the SDK waits). */
export const PLACE_REPLY_MS = PLACE_WAIT_MS + 1500;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const frac = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000 : null;

/** A spot checked: two finite numbers kept within 0 and 1, four places. Null when malformed, or at the very top and start. */
export function parseReadingSpot(v: unknown): ReadingSpot | null {
  if (!isObj(v)) return null;
  const x = frac(v.x ?? 0), y = frac(v.y ?? 0);
  if (x === null || y === null || (x === 0 && y === 0)) return null;
  return { x, y };
}

/**
 * A spot to move to (`view.position.set`): like `parseReadingSpot`, but the top and start (`{x: 0, y: 0}`) is a place too, so a
 * lend that follows its owner's scroll can follow it back up. Null only when malformed.
 */
export function parseSpotToSet(v: unknown): ReadingSpot | null {
  if (!isObj(v)) return null;
  const x = frac(v.x ?? 0), y = frac(v.y ?? 0);
  return x === null || y === null ? null : { x, y };
}

/** Anything but `placed: true` reads as not placed. */
export function parsePlacedAnswer(v: unknown): PlacedAnswer {
  return { placed: isObj(v) && v.placed === true };
}

const SCROLLS = /^(auto|scroll|overlay)$/;
/** At most this many elements are looked at for the main scroller. */
const MAX_LOOK = 4000;

interface Room { x: number; y: number }
/** How far `el` can move each way, counting only the axes it scrolls on by itself (the page always counts). */
function roomOf(el: Element, style: CSSStyleDeclaration | null, isPage: boolean): Room {
  const ry = isPage || SCROLLS.test(style?.overflowY ?? "") ? el.scrollHeight - el.clientHeight : 0;
  const rx = isPage || SCROLLS.test(style?.overflowX ?? "") ? el.scrollWidth - el.clientWidth : 0;
  return { x: rx > 1 ? rx : 0, y: ry > 1 ? ry : 0 };
}

/** A box smaller than this share of the view is never its main scroller (a tab strip, a side list): nothing is read or moved. */
export const MIN_SHARE = 0.25;

/**
 * The view's main scroller: of the page and every element that scrolls on its own and can move, the one with the largest box
 * (the page first when it scrolls, since its box is the whole view). Null when nothing can move, or the largest box that can
 * covers less than a quarter of the view.
 */
export function mainScroller(doc: Document): { el: Element; room: Room; rtl: boolean } | null {
  const view = doc.defaultView;
  const style = (el: Element) => { try { return view?.getComputedStyle(el) ?? null; } catch { return null; } };
  const page = doc.scrollingElement ?? doc.documentElement;
  const all = doc.body?.getElementsByTagName("*");
  const n = all ? Math.min(all.length, MAX_LOOK) : 0;
  let best: { el: Element; room: Room; rtl: boolean } | null = null, bestArea = 0;
  for (let i = -1; i < n; i++) {
    const el = i < 0 ? page : all?.[i];
    if (!el) continue;
    const s = style(el);
    const room = roomOf(el, s, i < 0);
    if (!room.x && !room.y) continue;
    const area = Math.max(1, el.clientWidth) * Math.max(1, el.clientHeight);
    if (!best || area > bestArea) { best = { el, room, rtl: s?.direction === "rtl" }; bestArea = area; }
  }
  const whole = (view?.innerWidth ?? 0) * (view?.innerHeight ?? 0);
  return best && whole > 0 && bestArea < whole * MIN_SHARE ? null : best;
}

/** Where the view's main scroller is now, or null at its top and start (or when nothing scrolls). Reads only. */
export function readSpot(doc: Document | undefined): ReadingSpot | null {
  const m = doc && mainScroller(doc);
  if (!m) return null;
  // A right-to-left scroller starts at 0 and counts down as it moves left.
  const left = m.rtl ? -m.el.scrollLeft : m.el.scrollLeft;
  return parseReadingSpot({ x: m.room.x ? left / m.room.x : 0, y: m.room.y ? m.el.scrollTop / m.room.y : 0 });
}

/** Move the view's main scroller to `spot` now. True when it stands there (within a pixel). Moves nothing else. */
export function moveToSpot(doc: Document | undefined, spot: ReadingSpot): boolean {
  const m = doc && mainScroller(doc);
  if (!m) return false;
  const top = Math.round(spot.y * m.room.y), left = Math.round(spot.x * m.room.x) * (m.rtl ? -1 : 1);
  if (m.room.y) m.el.scrollTop = top;
  if (m.room.x) m.el.scrollLeft = left;
  return (!m.room.y || Math.abs(m.el.scrollTop - top) <= 1) && (!m.room.x || Math.abs(m.el.scrollLeft - left) <= 1);
}

/**
 * Move to `args` (a `view.position.set`), waiting up to `waitMs` for a view still loading to have something to scroll. Not
 * placed when the args are malformed, there is no document, or nothing ever scrolls.
 */
export async function placeSpot(doc: Document | undefined, args: unknown, waitMs = PLACE_WAIT_MS, stepMs = 150): Promise<PlacedAnswer> {
  const spot = parseSpotToSet(args);
  if (!spot || !doc) return { placed: false };
  const until = Date.now() + Math.max(0, waitMs);
  for (;;) {
    if (moveToSpot(doc, spot)) return { placed: true };
    if (Date.now() >= until) return { placed: false };
    await new Promise((r) => setTimeout(r, stepMs));
  }
}
