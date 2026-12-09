// A scroll box that says it has more: overlay scrollbars (macOS, touch) show only while scrolling, so a list cut at its
// edge looks finished. `useScrollEdges` marks the box with `data-more` = `below`, `above` or `both` while content is
// hidden past that edge (`data-more-x` = `start`, `end` or `both` for a box that scrolls sideways), and `.mini-scroll-fade` (tokens.css) fades the row at that edge instead of cutting it.
import { useLayoutEffect } from "preact/hooks";

export type ScrollMore = "" | "above" | "below" | "both";

/** Which edges of a vertical scroll box hide content (`slack` px absorbs fractional scroll positions). */
export function scrollEdges(scrollTop: number, clientHeight: number, scrollHeight: number, slack = 2): ScrollMore {
  const above = scrollTop > slack;
  const below = scrollTop + clientHeight < scrollHeight - slack;
  return above && below ? "both" : above ? "above" : below ? "below" : "";
}

/** Write (or clear) `data-more` on `el` from its scroll position now. Returns the value. */
export function markScrollEdges(el: HTMLElement): ScrollMore {
  const v = scrollEdges(el.scrollTop, el.clientHeight, el.scrollHeight);
  if ((el.dataset.more ?? "") !== v) { if (v) el.dataset.more = v; else delete el.dataset.more; }
  return v;
}

export type ScrollMoreX = "" | "start" | "end" | "both";
/** The same for a box that scrolls sideways (a tab strip): `data-more-x` = `start`, `end` or `both`. */
export function markScrollEdgesX(el: HTMLElement): ScrollMoreX {
  // scrollLeft runs negative in a right-to-left box; the distance from the start edge is what counts.
  const y = scrollEdges(Math.abs(el.scrollLeft), el.clientWidth, el.scrollWidth);
  const v: ScrollMoreX = y === "above" ? "start" : y === "below" ? "end" : y;
  if ((el.dataset.moreX ?? "") !== v) { if (v) el.dataset.moreX = v; else delete el.dataset.moreX; }
  return v;
}

/**
 * Keeps `data-more` on the scroll box in `ref` current: on scroll, when the box or its children resize, and whenever
 * `key` changes (pass what the content depends on, e.g. the row count). `axis: "x"` keeps `data-more-x` instead.
 */
export function useScrollEdges(ref: { current: HTMLElement | null }, key?: unknown, axis: "x" | "y" = "y"): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => { if (axis === "x") markScrollEdgesX(el); else markScrollEdges(el); };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : null;
    const watch = () => { ro?.disconnect(); ro?.observe(el); for (const c of Array.from(el.children)) ro?.observe(c); };
    watch();
    // Children that come and go without `key` changing (a dialog's body) are picked up too.
    const mo = typeof MutationObserver === "function" ? new MutationObserver(() => { watch(); mark(); }) : null;
    mo?.observe(el, { childList: true });
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); mo?.disconnect(); };
  }, [ref, key, axis]);
}
