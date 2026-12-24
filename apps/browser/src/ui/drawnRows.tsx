// A page of the Browser that lists hundreds of rows (History, Bookmarks) draws the ones in sight and those just past them. The room the
// others take is kept below, so the scrollbar is the size of the whole list, and they are drawn as the page comes near them: before they
// are seen, and for good. Drawing all of them for every letter typed in the search was most of what the wait was.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

/** How many rows a list starts with: more than a tall window holds. */
export const FIRST_ROWS = 40;
/** How far past the edge of the page rows are drawn, in px, and how much further they go once it comes that near. */
const NEAR_PX = 500, AHEAD_PX = 1000;
/** A `.hist-row`, as styles.css draws it. */
const ROW_PX = 34;

/**
 * How many of `total` rows to draw now, and the room to keep for the rest. `view` names which list it is: another one starts over.
 * `atLeast`: rows that have to be there whatever is in sight, such as the one that is about to take the keyboard.
 */
export function useDrawnRows(total: number, view: string, atLeast = 0): { drawn: number; rest: ComponentChildren } {
  const kept = useRef({ view, n: FIRST_ROWS });
  if (kept.current.view !== view) kept.current = { view, n: FIRST_ROWS };
  if (kept.current.n < atLeast) kept.current.n = atLeast;
  const [, draw] = useState(0);
  const rest = useRef<HTMLDivElement>(null);
  const drawn = typeof IntersectionObserver === "undefined" ? total : Math.min(total, kept.current.n);
  useLayoutEffect(() => {
    const end = rest.current, page = end?.closest(".int");
    if (!end || !page || drawn >= total) return;
    const look = () => {
      // A page with no size says nothing about what is in sight: every row is drawn.
      if (!page.clientHeight) { kept.current.n = total; draw((n) => n + 1); return; }
      const left = end.getBoundingClientRect().top - page.getBoundingClientRect().bottom;
      if (left >= NEAR_PX) return;
      kept.current.n = drawn + Math.ceil((NEAR_PX + AHEAD_PX - left) / ROW_PX);
      draw((n) => n + 1);
    };
    // The page tells of a scroll before it is painted, so a jump to the end shows its rows at once. The observer sees the rest: a
    // window that grew, or something above the list that closed.
    const near = new IntersectionObserver(look, { root: page, rootMargin: `${NEAR_PX}px 0px` });
    near.observe(end);
    page.addEventListener("scroll", look, { passive: true });
    look();
    return () => { near.disconnect(); page.removeEventListener("scroll", look); };
  }, [drawn, total, view]);
  // The room stays, empty, once every row is drawn. Taken away, it would go before its rows came, and the page, shorter for a moment,
  // would jump back up.
  const long = total > FIRST_ROWS && typeof IntersectionObserver !== "undefined";
  return { drawn, rest: long ? <div ref={rest} aria-hidden="true" style={{ height: (total - drawn) * ROW_PX }} /> : null };
}
