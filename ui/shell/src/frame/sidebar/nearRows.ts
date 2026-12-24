// A sidebar list of hundreds draws whole only the rows in sight and those just past them. The others are there, with their name, their
// place and everything they answer to (the keyboard, a drag, a screen reader), but without the small parts nobody can see: icon, detail,
// marks and hover buttons. With 400 tabs those parts were most of what bringing the Browser to the front in Classic took. A row that
// comes near is drawn whole before it is seen, and stays so.
import type { RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { sidebarLayoutEntries } from "../../state/sidebar";

/** Shorter lists draw every row whole. */
export const LONG_LIST = 120;
/** How far past the edge of its list a row is drawn whole, in px: a few turns of the wheel ahead. */
export const NEAR_PX = 600;
/** When one comes that near, the rows this much further go with it: one by one, each frame of a scroll laid the list out again. */
export const AHEAD_PX = 600;

interface List { io: IntersectionObserver; rows: Map<Element, () => void>; due: boolean; top: number }
const lists = new WeakMap<Element, List>();

const show = (list: List, row: Element) => {
  const draw = list.rows.get(row);
  list.rows.delete(row);
  list.io.unobserve(row);
  draw?.();
};

function listOf(box: Element): List {
  const had = lists.get(box);
  if (had) return had;
  const list: List = {
    rows: new Map(), due: false, top: box.scrollTop,
    io: new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) showWithin(box, list, NEAR_PX + AHEAD_PX); }, { root: box, rootMargin: `${NEAR_PX}px 0px` }),
  };
  lists.set(box, list);
  // A jump (End, a drag of the scrollbar, a tab brought into view) lands past the rows drawn ahead: those it lands on are drawn whole in the
  // same frame, since the browser tells of a scroll before it paints. The wheel stays within them, so it measures nothing here.
  box.addEventListener("scroll", () => {
    const by = Math.abs(box.scrollTop - list.top);
    list.top = box.scrollTop;
    if (by >= NEAR_PX / 2 && list.rows.size) showWithin(box, list, NEAR_PX);
  }, { passive: true });
  return list;
}

/** Draw whole every row at most `past` px outside the list's box. */
function showWithin(box: Element, list: List, past: number): void {
  const r = box.getBoundingClientRect();
  for (const row of [...list.rows.keys()]) {
    const at = row.getBoundingClientRect();
    if (at.bottom > r.top - past && at.top < r.bottom + past) show(list, row);
  }
}

/** Whether to draw this row whole. `always`: it has more to show than its name (it is selected, or has lines of its own). */
export function useNearRow(ref: RefObject<HTMLElement>, always: boolean): boolean {
  const [near, setNear] = useState(() => always || typeof IntersectionObserver === "undefined" || sidebarLayoutEntries.peek().length <= LONG_LIST);
  const whole = near || always;
  useLayoutEffect(() => {
    const row = ref.current, box = row?.closest(".sb-appitems, .sb-scroll");
    if (whole) { if (!near) setNear(true); return; }
    if (!row || !box) { setNear(true); return; }
    const list = listOf(box);
    list.rows.set(row, () => setNear(true));
    list.io.observe(row);
    // The ones in sight are drawn whole before the browser paints, where the observer would answer a frame late.
    if (!list.due) { list.due = true; queueMicrotask(() => { list.due = false; showWithin(box, list, 0); }); }
    return () => { list.rows.delete(row); list.io.unobserve(row); };
  }, [whole]);
  return whole;
}
