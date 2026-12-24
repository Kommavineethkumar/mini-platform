// Only the rows in view are drawn: where each row stands, which ones show, and how to bring one into view. Rows have one
// height, but for the few that were unfolded (a long text shown whole), which are measured and add what they are taller.
import type { RefObject } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";

/** The tallest box a browser scrolls well. A longer list is scrolled in proportion. */
const TALLEST = 12_000_000;
const SPARE = 8;

/** Rows taller than the others, in order: their place, and all the extra height up to and with them. */
export interface TallRows { at: number[]; sum: number[] }
export const NO_TALL: TallRows = { at: [], sum: [] };

const before = (tall: TallRows, i: number): number => {
  let a = 0, b = tall.at.length;
  while (a < b) { const m = (a + b) >> 1; if (tall.at[m] < i) a = m + 1; else b = m; }
  return a ? tall.sum[a - 1] : 0;
};
export const topOf = (i: number, rowH: number, tall: TallRows): number => i * rowH + before(tall, i);
/** The row at `y`. */
export function rowAt(y: number, count: number, rowH: number, tall: TallRows): number {
  let a = 0, b = Math.max(0, count - 1);
  while (a < b) { const m = (a + b + 1) >> 1; if (topOf(m, rowH, tall) <= y) a = m; else b = m - 1; }
  return a;
}

export interface RowWindow {
  /** The rows to draw: from, up to but not with to. */
  from: number; to: number;
  /** How tall the box is. */
  height: number;
  /** Where row `i` is drawn in it. */
  top(i: number): number;
  /** Scroll as little as needed to show row `i`; `centre` puts it in the middle when it was out of view. */
  reveal(i: number, centre?: boolean): void;
  /** How many rows fit. */
  page: number;
}

/** `head`: the height of what stays at the top of the scroller, over the rows. */
export function useRowWindow(box: RefObject<HTMLElement>, count: number, rowH: number, tall: TallRows = NO_TALL, head = 0): RowWindow {
  const [view, setView] = useState({ top: 0, height: 600 });
  const full = topOf(count, rowH, tall), height = Math.min(full, TALLEST);
  const now = useRef({ count, rowH, tall, full, height, head });
  now.current = { count, rowH, tall, full, height, head };
  const look = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const step = now.current.full > TALLEST ? 1 : now.current.rowH * 3;
    setView((v) => { const top = Math.floor(el.scrollTop / step) * step, h = el.clientHeight || 600; return v.top === top && v.height === h ? v : { top, height: h }; });
  }, [box]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    look();
    el.addEventListener("scroll", look, { passive: true });
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", look); ro.disconnect(); };
  }, [box, look]);
  const room = Math.max(1, view.height - head);
  const stretch = full > height ? (full - room) / Math.max(1, height - room) : 1;
  const y = view.top * stretch;
  const from = Math.max(0, rowAt(y, count, rowH, tall) - SPARE), to = Math.min(count, rowAt(y + view.height + rowH * 3, count, rowH, tall) + SPARE);
  const shift = stretch === 1 ? 0 : view.top - y;
  const reveal = useCallback((i: number, centre = false) => {
    const el = box.current, s = now.current;
    if (!el || i < 0) return;
    const h = Math.max(1, (el.clientHeight || 600) - s.head), k = s.full > s.height ? (s.full - h) / Math.max(1, s.height - h) : 1;
    const a = topOf(i, s.rowH, s.tall), b = topOf(i + 1, s.rowH, s.tall), at = el.scrollTop * k;
    if (a >= at && b <= at + h) return;
    const next = centre ? a - (h - s.rowH) / 2.5 : a < at || b - a > h ? a : b - h;
    el.scrollTop = Math.max(0, next) / k;
    look();
  }, [box, look]);
  return { from, to, height, top: (i) => topOf(i, rowH, tall) + shift, reveal, page: Math.max(1, Math.floor(room / rowH) - 1) };
}

/** The height of a row as the tokens make it now (text size, density, a finger), from an element that has it. */
export function useRowHeight(probe: RefObject<HTMLElement>, first = 28): number {
  const [h, setH] = useState(first);
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const read = () => { const r = Math.round(el.getBoundingClientRect().height); if (r > 0) setH(r); };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [probe]);
  return h;
}
