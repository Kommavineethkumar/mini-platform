import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** Marks which ends of a horizontally scrolling strip hide more of it (`data-more-start` / `data-more-end`), so CSS can
 * fade those edges and show that the strip scrolls. Follows scrolling and resizes. */
export function markEdges(el: HTMLElement): void {
  el.toggleAttribute("data-more-start", el.scrollLeft > 1);
  el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
}

export function useEdgeCue(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => markEdges(el);
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); };
  }, [ref]);
}
