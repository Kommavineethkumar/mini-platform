// The view while somebody types on the board: words that are typed can be read, and all of the box they go in shows.
// A box partly out of sight brings the board along by as little as it takes, and one opened from far away, where its
// letters are too small to read, is come close to. Escape then goes back to where the person was looking from; a press
// on the board or a move of the view in between means they are at work there now, and it stays.
import { useEffect, useRef } from "preact/hooks";
import type { Rect, ShapeId } from "./model";
import type { Viewport } from "./tools";
import { EDITOR_MARGIN } from "./usePointerInput";

/** Letters drawn smaller than this, in screen pixels, are come close to, until they are drawn this size. */
export const TYPE_SMALL = 9, TYPE_READ = 14;

/** The room a frame's name is typed in, in screen pixels: over the frame, the same size at every zoom. */
const NAME = { w: 160, h: 24 };
/** Where a frame's name is typed, as a part of the board. It is read well from anywhere, so the view only ever moves over to it. */
export const nameSpot = (frame: Rect, zoom: number): { box: Rect; px: number } =>
  ({ box: { x: frame.x, y: frame.y - NAME.h / zoom, w: Math.min(frame.w, NAME.w / zoom), h: NAME.h / zoom }, px: TYPE_READ / zoom });

/** Along one side: how far the view goes so that `lo`..`hi` shows. A box longer than the room stays while any good part of it shows. */
function along(lo: number, hi: number, room: number): number {
  if (hi - lo + 2 * EDITOR_MARGIN > room) return Math.min(hi, room) - Math.max(lo, 0) >= room / 3 ? 0 : lo - EDITOR_MARGIN;
  if (lo < 0) return lo - EDITOR_MARGIN;
  return hi > room ? hi - room + EDITOR_MARGIN : 0;
}

/**
 * The view to type in `box` from, its letters `px` tall on the board, or null when the one there is does. `cover` is what
 * stands over a corner of the board on screen (the small map), in screen pixels: the box is kept clear of it.
 */
export function viewToType(box: Rect, px: number, v: Viewport, w: number, h: number, cover?: Rect | null): Viewport | null {
  if (w <= 0 || h <= 0) return null;
  let to = v;
  if (px * v.zoom < TYPE_SMALL) {
    // The middle of the box stays where it is on the screen, then comes in from the edge if it has to.
    const zoom = TYPE_READ / px, x = box.x + box.w / 2, y = box.y + box.h / 2;
    to = { zoom, x: x - (x - v.x) * v.zoom / zoom, y: y - (y - v.y) * v.zoom / zoom };
  }
  const left = (box.x - to.x) * to.zoom, top = (box.y - to.y) * to.zoom;
  const dx = along(left, left + box.w * to.zoom, w), dy = along(top, top + box.h * to.zoom, h);
  if (dx || dy) to = { ...to, x: to.x + dx / to.zoom, y: to.y + dy / to.zoom };
  if (cover) {
    // Up from under it, or off to its left, whichever is nearer and leaves the box in sight.
    const x = left - dx, y = top - dy, r = x + box.w * to.zoom, b = y + box.h * to.zoom;
    if (x < cover.x + cover.w && r > cover.x && y < cover.y + cover.h && b > cover.y) {
      const up = b - cover.y + EDITOR_MARGIN, off = r - cover.x + EDITOR_MARGIN, upFits = y - up >= 0, offFits = x - off >= 0;
      if (upFits && (up <= off || !offFits)) to = { ...to, y: to.y + up / to.zoom };
      else if (offFits) to = { ...to, x: to.x + off / to.zoom };
    }
  }
  return to === v ? null : to;
}

/** Where the small map stands over the board, if it shows. */
function coverOf(stage: HTMLElement): Rect | null {
  const map = stage.querySelector<HTMLElement>(".canvas-overview[data-shown]");
  return map?.offsetWidth ? { x: map.offsetLeft, y: map.offsetTop, w: map.offsetWidth, h: map.offsetHeight } : null;
}

export interface TypeViewHost {
  /** The shape being typed in. */
  editing: ShapeId | null;
  /** Where its words go, and how tall they are drawn on the board (a frame's name: the same at every zoom). */
  at: () => { box: Rect; px: number } | null;
  vpRef: { current: Viewport };
  stageRef: { current: HTMLElement | null };
  easeTo(v: Viewport): void;
  setViewport(v: Viewport, immediate?: boolean): void;
}

/** Keeps what is typed in view, and goes back to where it was typed from. */
export function useTypeView(host: TypeViewHost): void {
  const live = useRef(host);
  live.current = host;
  /** Where the person looked from, and the view they were brought to. */
  const from = useRef<{ back: Viewport; here: Viewport } | null>(null);
  const { editing } = host;
  useEffect(() => {
    const { vpRef, stageRef, easeTo, at } = live.current, was = from.current;
    if (!editing) {
      from.current = null;
      if (was && vpRef.current === was.here) easeTo(was.back);
      return;
    }
    const stage = stageRef.current, a = at();
    const to = a && stage ? viewToType(a.box, a.px, vpRef.current, stage.clientWidth, stage.clientHeight, coverOf(stage)) : null;
    if (to) {
      const back = vpRef.current;
      easeTo(to);
      // Only where it came closer is there a way back: a board that moved over a little is where the person is now.
      if (to.zoom !== back.zoom) from.current = { back, here: vpRef.current };
      else if (was) was.here = vpRef.current;
    } else if (was) {
      // On to the next note, which brought itself into view.
      if (was.here.zoom === vpRef.current.zoom) was.here = vpRef.current; else from.current = null;
    }
  }, [editing]);
  useEffect(() => {
    if (!editing) return;
    const press = (e: Event) => { if (!(e.target as HTMLElement | null)?.closest?.("textarea.text-edit")) from.current = null; };
    // Words that grow past the edge: the browser brings the caret into sight by scrolling the board's box, which would
    // carry the picture off and leave bare ground under it. The view goes there instead, as it does for everything else.
    const stage = live.current.stageRef.current;
    const scrolled = () => {
      const { vpRef, setViewport } = live.current, dx = stage?.scrollLeft ?? 0, dy = stage?.scrollTop ?? 0;
      if (!stage || (!dx && !dy)) return;
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      const v = vpRef.current, still = from.current?.here === v;
      setViewport({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom }, true);
      if (still && from.current) from.current.here = vpRef.current;
    };
    scrolled();
    window.addEventListener("pointerdown", press, true);
    stage?.addEventListener("scroll", scrolled);
    return () => { window.removeEventListener("pointerdown", press, true); stage?.removeEventListener("scroll", scrolled); };
  }, [editing]);
}
