// A long list that a search or a filter narrows and then gives back. What was found starts at its first row: the browser leaves the
// list scrolled where it was, which in a shorter list is the end. With everything shown again, the list is where the person left it.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

/** `view`: what is shown, as a string that changes with the search and the filters. `filtered`: some of the list is left out. */
export function useViewPlace(box: RefObject<HTMLElement>, view: string, filtered: boolean): void {
  // Followed as it scrolls: once a shorter list is drawn, the browser has already moved it.
  const top = useRef(0), whole = useRef(0), was = useRef({ view, filtered });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    top.current = el.scrollTop;
    const on = () => { top.current = el.scrollTop; };
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [box]);
  useLayoutEffect(() => {
    const before = was.current, el = box.current;
    was.current = { view, filtered };
    if (!el || (before.view === view && before.filtered === filtered) || (!before.filtered && !filtered)) return;
    if (!before.filtered) whole.current = top.current;
    top.current = el.scrollTop = filtered ? 0 : whole.current;
  }, [box, view, filtered]);
}
