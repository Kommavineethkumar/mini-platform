// What a drag needs that the browsers do not agree on: the list that has to move on while something is held near its edge, and
// whether a drag that says "leave" has left the page or only went from one thing in it to the next.
//
// Chromium scrolls by itself while something is dragged; WebKit, which draws Mini on macOS and Linux, does not, so a card could not
// be brought to a column out of sight and a file not to a folder further down. `edgeScroll` does it the same way everywhere, and
// keeps out of the way where the browser already does.

/** A box that may scroll under what is held, and which way. */
export interface EdgeBox { el: HTMLElement; axis: "x" | "y" }
export interface EdgeScroll {
  /** What is held is at this place of the window now, over these boxes. A box that is not named any more rests. */
  over(x: number, y: number, boxes: readonly EdgeBox[]): void;
  stop(): void;
}

/** How near the edge it begins, in px, and never more than this share of a small box. */
const ZONE = 48, SHARE = 0.2;
/** The speed right at the edge and past it, in px a second, and how long it takes to get there: an edge that is only crossed moves nothing much. */
const FAST = 900, WARM_MS = 500;
/** The browser scrolled the box itself this lately: it is left to it. */
const THEIRS_MS = 300;

/** Pure: how fast to scroll, from -1 (back) to 1 (on), with what is held at `at` in a box from `from` to `to`. */
export function edgePull(at: number, from: number, to: number): number {
  const zone = Math.min(ZONE, (to - from) * SHARE);
  if (zone <= 0) return 0;
  const back = from + zone - at, on = at - (to - zone), pull = Math.min(1, Math.max(back, on) / zone);
  // Slow where it begins, so that a place near the edge can still be aimed at.
  return pull <= 0 ? 0 : (back > on ? -1 : 1) * pull * pull;
}

/** Whether a place of the window is over a list, or a finger's breadth above or below it, where a hand that wants it to go on ends up. */
export function nearList(el: HTMLElement | null, x: number, y: number, room = 40): el is HTMLElement {
  const r = el?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top - room && y <= r.bottom + room;
}

/** `moved` is called after each step, for a page that shows where the thing would land: what is under the pointer is another place now. */
export function edgeScroll(moved: () => void): EdgeScroll {
  let boxes: readonly EdgeBox[] = [], x = 0, y = 0, frame = 0, last = 0;
  /** Since when each box is pulled at, where it was left to a part of a pixel, and when the browser last scrolled it. */
  const held = new Map<HTMLElement, { since: number; at: number; theirs: number }>();
  const step = (now: number) => {
    frame = 0;
    const dt = Math.min(50, last ? now - last : 16);
    last = now;
    let any = false, went = false;
    for (const { el, axis } of boxes) {
      const r = el.getBoundingClientRect(), down = axis === "y";
      const pull = down ? edgePull(y, r.top, r.bottom) : edgePull(x, r.left, r.right), most = down ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
      const place = down ? el.scrollTop : el.scrollLeft, h = held.get(el);
      if (!pull || most <= 0 || (pull < 0 ? place <= 0 : place >= most - 0.5)) { held.delete(el); continue; }
      any = true;
      if (!h) { held.set(el, { since: now, at: place, theirs: Number.NEGATIVE_INFINITY }); continue; }
      if (Math.abs(place - h.at) > 1.5) { h.at = place; h.theirs = now; }
      if (now - h.theirs < THEIRS_MS) continue;
      h.at = Math.max(0, Math.min(most, h.at + (pull * FAST * Math.min(1, (now - h.since) / WARM_MS) * dt) / 1000));
      if (down) el.scrollTop = h.at; else el.scrollLeft = h.at;
      if ((down ? el.scrollTop : el.scrollLeft) !== place) went = true;
    }
    if (went) moved();
    if (any && !frame) frame = requestAnimationFrame(step);
    else if (!any) last = 0;
  };
  return {
    over(at, down, over) {
      x = at; y = down; boxes = over;
      for (const el of [...held.keys()]) if (!over.some((b) => b.el === el)) held.delete(el);
      if (!frame && over.length) frame = requestAnimationFrame(step);
    },
    stop() { if (frame) cancelAnimationFrame(frame); frame = 0; last = 0; boxes = []; held.clear(); },
  };
}

/**
 * Whether a drag left the page. A `dragleave` comes for everything in it that is passed over, and WebKit does not say what was gone
 * to; but it says what is entered before what is left, so a leave of the thing entered last is a leave of all.
 */
export function dragPresence(): { enter(e: Event): void; left(e: Event): boolean } {
  let on: EventTarget | null = null;
  return {
    enter(e) { on = e.target; },
    left(e) { if (on !== null && e.target !== on) return false; on = null; return true; },
  };
}
