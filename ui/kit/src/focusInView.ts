// What the keyboard comes to is all in view. The browser scrolls to a control that is out of sight, but leaves one that is cut off
// at the edge of a list as it is, and knows nothing of what floats over the list: a bar with Undo, a dock, a line that sticks to
// the foot. Tab and the arrow keys then land on something half hidden, or right behind that bar with nothing to show for it.

/** Room for the ring around the control. */
const RING = 4;
/** A move that comes this soon after the key belongs to it. Some lists move the keyboard once they are drawn again. */
const WITH_KEY_MS = 150;
const MOVES = /^(Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

const px = (v: string): number => Number.parseFloat(v) || 0;
const scrolls = (el: Element, s: CSSStyleDeclaration, down: boolean): boolean =>
  down ? /auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 : /auto|scroll/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1;

/** What scrolls `el` up and down, or sideways, unless something between them stays where it is while the rest moves. */
function scrollerOf(el: Element, down: boolean): HTMLElement | null {
  const win = el.ownerDocument.defaultView;
  if (!win) return null;
  for (let at: Element | null = el; at; at = at.parentElement) {
    const s = win.getComputedStyle(at);
    if (at !== el && at instanceof win.HTMLElement && scrolls(at, s, down)) return at;
    if (s.position === "fixed" || s.position === "sticky") return null;
  }
  return null;
}

/** What floats over `el` at this point and stays put when `scroller` moves: a bar, a dock, a line that sticks. */
function over(el: Element, scroller: Element, x: number, y: number): DOMRect | null {
  const doc = el.ownerDocument, win = doc.defaultView;
  const hit = doc.elementFromPoint?.(x, y);
  if (!win || !hit || hit === scroller || el.contains(hit) || hit.contains(el) || hit.closest('[role="tooltip"]')) return null;
  let box: Element | null = null;
  // Inside what scrolls only a thing that sticks stays put. Outside it, the largest thing that does not hold the list as well.
  for (let at: Element | null = hit; at && !at.contains(el); at = at.parentElement) {
    if (!scroller.contains(at) || /fixed|sticky/.test(win.getComputedStyle(at).position)) box = at;
  }
  const r = box?.getBoundingClientRect();
  // A window over the whole list is not something to scroll away from.
  return r && r.height > 0 && r.height < scroller.clientHeight / 2 ? r : null;
}

/** How far to move so that `from` to `to` stands between `start` and `end`. One that is longer than the room there is stays as it is. */
const shift = (from: number, to: number, start: number, end: number): number =>
  to - from + 2 * RING > end - start ? 0 : to + RING > end ? to + RING - end : from - RING < start ? from - RING - start : 0;

/** Where `el` stands, with the name right above a field: a field alone at the top of the list does not say what it asks. */
function standing(el: Element): { top: number; bottom: number; left: number; width: number; height: number } {
  const { top, bottom, left, width, height } = el.getBoundingClientRect();
  const name = (el as HTMLInputElement).labels?.[0]?.getBoundingClientRect();
  return { top: name && name.height > 0 && name.bottom <= top + 1 && top - name.bottom < 24 ? name.top : top, bottom, left, width, height };
}

/** Scrolls what holds `el` just far enough that all of it can be seen. */
export function bringIntoView(el: Element): void {
  const across = scrollerOf(el, false);
  if (across) {
    const r = el.getBoundingClientRect(), left = across.getBoundingClientRect().left + across.clientLeft;
    const by = r.width ? shift(r.left, r.right, Math.max(left, 0), Math.min(left + across.clientWidth, el.ownerDocument.defaultView?.innerWidth ?? 0)) : 0;
    if (Math.abs(by) >= 1) across.scrollBy({ left: by, behavior: "instant" });
  }
  const scroller = scrollerOf(el, true), win = el.ownerDocument.defaultView;
  const r = standing(el);
  if (!scroller || !win || !r.height) return;
  const box = scroller.getBoundingClientRect(), s = win.getComputedStyle(scroller);
  let top = Math.max(box.top + scroller.clientTop, 0) + px(s.scrollPaddingTop);
  let bottom = Math.min(box.top + scroller.clientTop + scroller.clientHeight, win.innerHeight) - px(s.scrollPaddingBottom);
  const middle = (top + bottom) / 2, x = Math.max(box.left, Math.min(r.left + r.width / 2, box.right - 1));
  for (const y of [r.top + 2, r.bottom - 2]) {
    const c = y > top && y < bottom ? over(el, scroller, x, y) : null;
    if (c && c.top + c.height / 2 > middle) bottom = Math.min(bottom, c.top);
    else if (c) top = Math.max(top, c.bottom);
  }
  const by = shift(r.top, r.bottom, top, bottom);
  if (Math.abs(by) >= 1) scroller.scrollBy({ top: by, behavior: "instant" });
}

/** Watches a whole page. Returns the function that stops. */
export function keepFocusInView(doc: Document = document): () => void {
  let key = Number.NEGATIVE_INFINITY;
  const now = () => performance.now();
  const onKey = (e: KeyboardEvent) => { if (MOVES.test(e.key)) key = now(); };
  const onIn = (e: FocusEvent) => {
    const el = e.target as Element | null;
    if (!el || now() - key > WITH_KEY_MS || typeof requestAnimationFrame !== "function") return;
    // The browser's own scrolling comes first.
    requestAnimationFrame(() => { if (doc.activeElement === el) bringIntoView(el); });
  };
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("focusin", onIn, true);
  return () => { doc.removeEventListener("keydown", onKey, true); doc.removeEventListener("focusin", onIn, true); };
}

// Every app's frame has it from the kit's first import; the shell asks for it itself (Frame.tsx).
if (typeof window !== "undefined" && window.parent !== window) keepFocusInView(document);
