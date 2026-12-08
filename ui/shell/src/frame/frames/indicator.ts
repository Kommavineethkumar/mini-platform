// The sliding indicator every frame draws beside its current item (Lamp's line of light, a lit squircle, an underline, a
// bar down a vertical list): one hook measures the current item along one axis, writes its place on the scroll box as
// `--i-pos` and `--i-size` (the mark reads them, inherited), scrolls the box to show the item only when the current key
// changes, and marks the mark `data-ready` once it has been placed, so the first placement is not animated. The frame's CSS
// draws the mark: across, `transform: translateX(var(--i-pos)); width: var(--i-size)`; down, the same with Y and height.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect } from "preact/hooks";

/** Room kept on either side of the current item when the box scrolls to show it. */
const SCROLL_MARGIN = 24;

/** The axis the mark slides along: "x" for a row of items, "y" for a column. */
export type Axis = "x" | "y";
export interface Rect { left: number; top: number; width: number; height: number }
export interface Placement { pos: number; size: number }

const start = (r: Rect, axis: Axis) => (axis === "x" ? r.left : r.top);
const extent = (r: Rect, axis: Axis) => (axis === "x" ? r.width : r.height);

/**
 * Where the mark goes, in the box's content coordinates along `axis` (so a scrolled box still lines up): the current item's
 * offset from the box plus the box's scroll on that axis. Null, so the mark has no size, when there is no current key or it
 * is no longer among `items`.
 */
export function markPlacement(box: Rect, items: readonly { key: string; rect: Rect }[], currentKey: string | null, scroll: number, axis: Axis = "x"): Placement | null {
  const cur = currentKey === null ? undefined : items.find((i) => i.key === currentKey);
  if (!cur) return null;
  return { pos: start(cur.rect, axis) - start(box, axis) + scroll, size: extent(cur.rect, axis) };
}

/** The scroll offset that shows the placed item with `margin` on both sides, or null when it is already in view. */
export function scrollTarget(p: Placement, scroll: number, clientSize: number, margin: number): number | null {
  const a = p.pos - margin, z = p.pos + p.size + margin;
  if (a < scroll) return Math.max(0, a);
  if (z > scroll + clientSize) return z - clientSize;
  return null;
}

const scrollOf = (b: HTMLElement, axis: Axis) => (axis === "x" ? b.scrollLeft : b.scrollTop);
const clientOf = (b: HTMLElement, axis: Axis) => (axis === "x" ? b.clientWidth : b.clientHeight);
function scrollTo(b: HTMLElement, axis: Axis, to: number) { if (axis === "x") b.scrollLeft = to; else b.scrollTop = to; }

/** Measures the item matching `currentSelector` inside `box` and writes `--i-pos`/`--i-size`; with no current item the mark has no size. */
function place(box: HTMLElement, currentSelector: string, axis: Axis): Placement | null {
  const cur = box.querySelector<HTMLElement>(currentSelector);
  const items = cur ? [{ key: "current", rect: cur.getBoundingClientRect() }] : [];
  const p = markPlacement(box.getBoundingClientRect(), items, cur ? "current" : null, scrollOf(box, axis), axis);
  if (!p) { box.style.setProperty("--i-size", "0px"); return null; }
  box.style.setProperty("--i-pos", `${p.pos}px`);
  box.style.setProperty("--i-size", `${p.size}px`);
  return p;
}

/**
 * Keeps `mark` beside the item matching `currentSelector` inside the scroll box `box`. `key` names the current item: the box
 * scrolls to show it on first placement and whenever the key changes, never on other renders, so a person's own scroll stays.
 * It re-measures on every render, when the box or any of its list's items change size (a title's width changes even while the
 * strip overflows), and when web fonts finish loading. `opts.axis` is "x" (default) for a row of items, "y" for a column.
 */
export function useIndicator(box: RefObject<HTMLElement>, mark: RefObject<HTMLElement>, currentSelector: string, key: string | null, opts: { scrollMargin?: number; axis?: Axis } = {}): void {
  const margin = opts.scrollMargin ?? SCROLL_MARGIN;
  const axis = opts.axis ?? "x";

  // Every render: measure only.
  useLayoutEffect(() => {
    const b = box.current;
    if (b) place(b, currentSelector, axis);
  });

  // First placement and a new current item: measure, then scroll just enough to show it.
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const p = place(b, currentSelector, axis);
    const to = p && scrollTarget(p, scrollOf(b, axis), clientOf(b, axis), margin);
    if (to !== null && to !== undefined) {
      scrollTo(b, axis, to);
      place(b, currentSelector, axis);
    }
  }, [key, currentSelector, margin, axis]);

  // Observers, fonts and the first-placement mark, once.
  useEffect(() => {
    const b = box.current, m = mark.current;
    if (!b) return;
    let alive = true;
    const measure = () => { if (alive) place(b, currentSelector, axis); };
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
  }, [currentSelector, axis]);
}
