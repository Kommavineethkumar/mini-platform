// A scroll box that says it has more: overlay scrollbars (macOS, touch) show only while scrolling, so a list cut at its
// edge looks finished. `useScrollEdges` marks the box with `data-more` = `below`, `above` or `both` while content is
// hidden past that edge (`data-more-x` = `start`, `end` or `both` for a box that scrolls sideways), and `.mini-scroll-fade` (tokens.css) fades the row at that edge instead of cutting it.
import { useLayoutEffect } from "preact/hooks";
import { onRest, underWay } from "./flight";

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
 * While rows in it are on their way (listMotion.ts) its size says where they are drawn, so it waits until they came to rest.
 */
export function useScrollEdges(ref: { current: HTMLElement | null }, key?: unknown, axis: "x" | "y" = "y"): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const markNow = () => {
      if (axis === "x") markScrollEdgesX(el);
      else markScrollEdges(el);
    };
    let raf = 0, scrolled = false;
    const schedule = () => {
      if (raf) return;
      if (typeof requestAnimationFrame === "function") {
        raf = requestAnimationFrame(() => { raf = 0; look(); });
      } else {
        look();
      }
    };
    // The person's own scrolling is answered at once.
    const look = () => { if (scrolled || !underWay(el)) markNow(); scrolled = false; };
    const onScroll = () => { scrolled = true; schedule(); };
    look();
    el.addEventListener("scroll", onScroll, { passive: true });
    const still = onRest(schedule);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    const observed = new Set<Element>();
    const syncChildren = () => {
      if (!ro) return;
      if (!observed.has(el)) { ro.observe(el); observed.add(el); }
      // Avoid observing hundreds of individual list rows; only observe direct children for small layout wrappers.
      if (el.children.length > 24) {
        for (const prev of observed) {
          if (prev !== el) { ro.unobserve(prev); observed.delete(prev); }
        }
        return;
      }
      const current = new Set<Element>(Array.from(el.children));
      for (const prev of observed) {
        if (prev !== el && !current.has(prev)) { ro.unobserve(prev); observed.delete(prev); }
      }
      for (const c of current) {
        if (!observed.has(c)) { ro.observe(c); observed.add(c); }
      }
    };
    syncChildren();
    // Children that come and go without `key` changing (a dialog's body) are picked up too, coalesced to 1 rAF.
    const mo = typeof MutationObserver === "function" ? new MutationObserver(() => { syncChildren(); schedule(); }) : null;
    mo?.observe(el, { childList: true });
    return () => {
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      el.removeEventListener("scroll", onScroll);
      still();
      ro?.disconnect();
      mo?.disconnect();
    };
    // `key` is a dependency because the box may not exist on the first run (a list that replaces a loading state);
    // without it the scroll listener would never attach to the box that appears later.
  }, [ref, key, axis]);
}
