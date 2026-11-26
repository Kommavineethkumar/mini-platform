// The sliding indicator every frame draws under its current item (Lamp's line of light, a lit squircle, an underline): one hook
// measures the current item, writes its place on the scroll box as `--ix` and `--iw` (the mark reads them, inherited), scrolls
// the box to show the item only when the current key changes, and marks the mark `data-ready` once it has been placed, so the
// first placement is not animated. The frame's CSS draws the mark: `transform: translateX(var(--ix)); width: var(--iw)`.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";

/** Room kept on either side of the current item when the box scrolls to show it. */
const SCROLL_MARGIN = 24;

interface Rect { left: number; width: number }
export interface Placement { x: number; w: number }

/** Where the mark goes, in the box's content coordinates (so a scrolled box still lines up): the item's offset plus the box's scroll. */
export function indicatorBox(box: Rect, item: Rect, scrollLeft: number): Placement {
  return { x: item.left - box.left + scrollLeft, w: item.width };
}

/** The scrollLeft that shows the placed item with `margin` on both sides, or null when it is already in view. */
export function scrollTarget(p: Placement, scrollLeft: number, clientWidth: number, margin: number): number | null {
  const a = p.x - margin, z = p.x + p.w + margin;
  if (a < scrollLeft) return Math.max(0, a);
  if (z > scrollLeft + clientWidth) return z - clientWidth;
  return null;
}

/** Measures the item matching `currentSelector` inside `box` and writes `--ix`/`--iw`; with no current item the mark has no width. */
function place(box: HTMLElement, currentSelector: string): Placement | null {
  const cur = box.querySelector<HTMLElement>(currentSelector);
  if (!cur) { box.style.setProperty("--iw", "0px"); return null; }
  const p = indicatorBox(box.getBoundingClientRect(), cur.getBoundingClientRect(), box.scrollLeft);
  box.style.setProperty("--ix", `${p.x}px`);
  box.style.setProperty("--iw", `${p.w}px`);
  return p;
}

/**
 * Keeps `mark` under the item matching `currentSelector` inside the scroll box `box`. `key` names the current item: the box
 * scrolls to show it on first placement and whenever the key changes, never on other renders, so a person's own scroll stays.
 * It re-measures on every render, when the box or any of its list's items change size (a title's width changes even while the
 * strip overflows), and when web fonts finish loading.
 */
export function useIndicator(box: RefObject<HTMLElement>, mark: RefObject<HTMLElement>, currentSelector: string, key: string | null, opts: { scrollMargin?: number } = {}): void {
  const margin = opts.scrollMargin ?? SCROLL_MARGIN;

  // Every render: measure only.
  useLayoutEffect(() => {
    const b = box.current;
    if (b) place(b, currentSelector);
  });

  // First placement and a new current item: measure, then scroll just enough to show it.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const p = place(b, currentSelector);
    const to = p && scrollTarget(p, b.scrollLeft, b.clientWidth, margin);
    if (to !== null && to !== undefined) {
      b.scrollLeft = to;
      place(b, currentSelector);
    }
  }, [key, currentSelector, margin]);

  // Observers, fonts and the first-placement mark, once.
  useEffect(() => {
    const b = box.current, m = mark.current;
    if (!b) return;
    let alive = true;
    const measure = () => { if (alive) place(b, currentSelector); };
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => m?.setAttribute("data-ready", "")); });
    void document.fonts?.ready.then(measure);
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      const obs = new ResizeObserver(measure);
      ro = obs;
      // The box, its list and each item of the list: an item that grows moves every later item without the list resizing.
      const watch = () => {
        obs.observe(b);
        const list = b.firstElementChild;
        if (!list) return;
        obs.observe(list);
        for (const item of Array.from(list.children)) obs.observe(item);
      };
      watch();
      if (typeof MutationObserver !== "undefined") {
        mo = new MutationObserver(() => { watch(); measure(); });
        mo.observe(b, { childList: true, subtree: true });
      }
    }
    return () => { alive = false; cancelAnimationFrame(r1); cancelAnimationFrame(r2); ro?.disconnect(); mo?.disconnect(); };
  }, [currentSelector]);
}
