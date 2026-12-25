// A page that opens one of its rows beside the list. Alone, the whole page scrolls; with something open, the list and what is open each
// scroll by themselves. The list's scrollbar is another one then, and it starts at the top: without this, opening the last of a long
// list sent the list back to its first row, and closing it lost the place again.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

interface Held { row: HTMLElement; /** How far below the top of what scrolled. */ y: number }

/** The row that stays where it is on screen: the opened one when it is in sight, else the first one that is. */
function heldRow(box: HTMLElement, list: HTMLElement, id: string | null): Held | null {
  const top = box.getBoundingClientRect().top, bottom = top + box.clientHeight;
  let first: Held | null = null;
  for (const row of list.querySelectorAll<HTMLElement>("[data-id]")) {
    const r = row.getBoundingClientRect();
    if (r.top < top || r.top >= bottom) continue;
    if (row.dataset.id === id) return { row, y: r.top - top };
    first ??= { row, y: r.top - top };
  }
  return first;
}

/**
 * Keeps the list where it is as something opens beside it, and as that is closed. `page` scrolls while nothing is open, and `list` (a
 * selector of a child of `page`) while something is. Rows carry `data-id`. Call it before the hooks that move the rows.
 */
export function useBesidePlace(page: RefObject<HTMLElement>, list: string, openId: string | null | undefined): void {
  const id = openId ?? null, was = useRef(id), held = useRef<Held | null>(null);
  const listOf = (el: HTMLElement) => el.querySelector<HTMLElement>(`:scope > ${list}`);
  const el = page.current;
  // Read before the page is drawn anew: the rows are still where the person saw them.
  if (el && !was.current !== !id && !held.current) {
    const column = listOf(el);
    if (column) held.current = heldRow(was.current ? column : el, column, id ?? was.current);
  }
  useLayoutEffect(() => {
    const h = held.current, box = page.current && (id ? listOf(page.current) : page.current);
    was.current = id; held.current = null;
    if (h?.row.isConnected && box) box.scrollTop += h.row.getBoundingClientRect().top - box.getBoundingClientRect().top - h.y;
  }, [id]);
}
