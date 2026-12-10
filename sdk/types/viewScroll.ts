// Reading a view-only lend (Passing paper, labs; CONTRACT § 5, "Scrolling a view-only lend"). A pane lent view only into another
// Room or window takes no input: its frame is inert, so clicks and keys never reach the app. That also stopped the holder from
// scrolling, so a long note or page could only be read as far as it first showed. The shell now catches the wheel, the arrow and
// page keys and a touch drag over such a pane itself and asks the app to scroll: shell → app `command view.scroll {x, y, dx, dy}`,
// where `x, y` is the point in the view (CSS pixels from its top left) and `dx, dy` how far to scroll. The app scrolls the
// innermost thing under that point that can still move that way (else the page) and answers `{scrolled}`.
//
// Only scrolling: nothing is clicked, typed, selected or changed, and the owner's own pane does not move. The SDK answers it by
// itself (an app may register its own `view.scroll` to do better); an app on an older SDK answers `not_found` and the shell says
// that this app cannot be scrolled while it is lent view only. Shared by the SDK, which scrolls, and the shell, which also scrolls
// the core pages it draws itself.

/** Shell → app: scroll what is under a point of the view. */
export const VIEW_SCROLL = "view.scroll";

/** The farthest one request may scroll or point, in CSS pixels; Home and End send this much. */
export const SCROLL_LIMIT = 100_000;

export interface ScrollRequest { x: number; y: number; dx: number; dy: number }
export interface ScrollAnswer { scrolled: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : null;

/** The args checked: finite numbers, the point kept inside 0 to the limit and each distance inside ± the limit. Null otherwise. */
export function parseScrollRequest(v: unknown): ScrollRequest | null {
  if (!isObj(v)) return null;
  const x = num(v.x, 0, SCROLL_LIMIT), y = num(v.y, 0, SCROLL_LIMIT);
  const dx = num(v.dx ?? 0, -SCROLL_LIMIT, SCROLL_LIMIT), dy = num(v.dy ?? 0, -SCROLL_LIMIT, SCROLL_LIMIT);
  if (x === null || y === null || dx === null || dy === null || (dx === 0 && dy === 0)) return null;
  return { x, y, dx, dy };
}

/** Anything but `scrolled: true` reads as not scrolled. */
export function parseScrollAnswer(v: unknown): ScrollAnswer {
  return { scrolled: isObj(v) && v.scrolled === true };
}

const SCROLLS = /^(auto|scroll|overlay)$/;

/** Whether `el` scrolls on its own along an axis and can still move by `d` there. */
function canMove(el: Element, d: number, axis: "x" | "y", style: (el: Element) => CSSStyleDeclaration | null): boolean {
  if (d === 0) return false;
  const s = style(el);
  const overflow = axis === "y" ? s?.overflowY : s?.overflowX;
  const isPage = el === el.ownerDocument?.scrollingElement;
  if (!isPage && !SCROLLS.test(overflow ?? "")) return false;
  const pos = axis === "y" ? el.scrollTop : el.scrollLeft;
  const room = axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
  // A right-to-left scroller starts at 0 and counts down to -room as it moves left.
  const rtl = axis === "x" && s?.direction === "rtl";
  const min = rtl ? -room : 0, max = rtl ? 0 : room;
  return d > 0 ? pos < max - 0.5 : pos > min + 0.5;
}

/**
 * Scroll the innermost element from `start` up to (and including) `top` that can still move by `dx, dy` (the document's
 * scrolling element counts when it is on that path). Nothing outside `top` moves. True when something moved. Never clicks, focuses
 * or changes anything else.
 */
export function scrollFrom(start: Element | null, top: Element, dx: number, dy: number): boolean {
  const view = top.ownerDocument?.defaultView;
  const style = (el: Element) => { try { return view?.getComputedStyle(el) ?? null; } catch { return null; } };
  const tryMove = (el: Element): boolean => {
    const mx = canMove(el, dx, "x", style), my = canMove(el, dy, "y", style);
    if (!mx && !my) return false;
    const beforeX = el.scrollLeft, beforeY = el.scrollTop;
    if (mx) el.scrollLeft = beforeX + dx;
    if (my) el.scrollTop = beforeY + dy;
    return el.scrollLeft !== beforeX || el.scrollTop !== beforeY;
  };
  for (let el: Element | null = start && top.contains(start) ? start : top; el; el = el.parentElement) {
    if (tryMove(el)) return true;
    if (el === top) break;
  }
  return false;
}

/** The deepest element inside `root` whose box holds the point (client coordinates), for a tree hit-testing skips (inert). */
export function deepestAt(root: Element, clientX: number, clientY: number): Element {
  let found: Element = root;
  for (;;) {
    let next: Element | null = null;
    for (const child of Array.from(found.children)) {
      const r = child.getBoundingClientRect();
      if (clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom) next = child;
    }
    if (!next) return found;
    found = next;
  }
}
