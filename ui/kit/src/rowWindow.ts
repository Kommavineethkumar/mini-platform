// A list of thousands of rows of one height that draws only the rows near what is in sight. A folder of 5,000 files was
// 40,000 elements: opening it stopped the page for two seconds, and every frame of a scroll took a quarter of one. Up to
// LONG_LIST rows a list is drawn whole, as before.
//
// The list says how many rows it has and draws the ones `rowRuns` names, with an empty block as tall as the rows left out
// between them, so the scroll bar and every row's place are what they would be. A row that must stay on the page wherever
// the list is scrolled (the one with the keyboard, the one `aria-activedescendant` names) is passed in `keep`.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { LIST_MAX } from "./listMotion";

/** Lists longer than this are drawn a part at a time. List motion stops at the same length, so it never sees rows come and go with a scroll. */
export const LONG_LIST = LIST_MAX;
/** Rows are added this many at a time, so a scroll redraws the list every few rows and not at each one. */
const STEP = 8;

/** `skip` rows left out, then rows `from` to `to` (not included). The last run is always the rows left out at the end, none if need be. `key`: for the empty block. */
export interface RowRun { key: string; skip: number; from: number; to: number }

/** Pure: which rows of `count` to draw for a box showing `height` pixels from `top`: those in sight and about a screenful either side. */
export function rowRange(count: number, pitch: number, top: number, height: number): [from: number, to: number] {
  const screen = Math.max(1, Math.ceil(height / pitch));
  const from = Math.floor((top / pitch - screen) / STEP) * STEP, to = Math.ceil((top / pitch + 2 * screen) / STEP) * STEP;
  // Scrolled past the end (the list has just become shorter): the end of it.
  const first = Math.min(Math.max(0, from), Math.max(0, count - screen));
  return [first, Math.min(count, Math.max(to, first + screen))];
}

/** Pure: the runs of rows to draw, in order: `from` to `to`, and each row of `keep` that is outside it. */
export function rowRuns(count: number, from: number, to: number, keep: readonly number[] = []): RowRun[] {
  const out: RowRun[] = [];
  let at = 0;
  const add = (a: number, b: number) => {
    const last = out[out.length - 1];
    if (last && a <= last.to) { last.to = Math.max(last.to, b); at = last.to; return; }
    out.push({ key: a === from ? "in" : `at-${a}`, skip: a - at, from: a, to: b });
    at = b;
  };
  const alone = [...new Set(keep)].filter((i) => i >= 0 && i < count && (i < from || i >= to)).sort((a, b) => a - b);
  for (const i of alone) if (i < from) add(i, i + 1);
  add(from, to);
  for (const i of alone) if (i >= to) add(i, i + 1);
  // Always there, if only 0 rows tall: a block that comes and goes at the end would let the box lose its place on the way.
  out.push({ key: "end", skip: count - at, from: count, to: count });
  return out;
}

/** One row's step down the list, and how much of it is the space between two rows. */
export interface RowSize { pitch: number; gap: number }

/** Two drawn rows next to each other say how far apart rows are (their margins and the text size included). */
export function measureRows(box: HTMLElement, selector: string): RowSize | undefined {
  for (const a of box.querySelectorAll<HTMLElement>(selector)) {
    const b = a.nextElementSibling;
    if (!b?.matches(selector)) continue;
    const one = a.getBoundingClientRect(), two = b.getBoundingClientRect();
    if (one.height > 0 && two.top > one.top) return { pitch: two.top - one.top, gap: Math.max(0, two.top - one.bottom) };
  }
  return undefined;
}

export interface RowWindow {
  /** The list is long, so only rows `from` to `to` (and those kept) are to be drawn. False: draw every row. */
  long: boolean;
  from: number;
  to: number;
  /** How tall the empty block for `skip` rows is; `between`: rows are drawn on both sides of it, or it ends the list. */
  room: (skip: number, between: boolean) => number;
  /** Scroll row `index` into sight, by as little as it takes, whether or not it is drawn. */
  show: (index: number) => void;
}

/**
 * The part of a long list to draw now. `box` is the element that scrolls. `measure` reads the size of the rows drawn (it
 * must not change what it returns between two calls with nothing changed); `guess` is used until there is a row to read.
 * `over`: draw a part at a time past this many rows, for a list whose rows cost more than most and has no list motion.
 * `onLeave` is called just before other rows are drawn, while the old ones are still there: a row that has the keyboard and
 * is about to be out of sight hands it to the list then, since moving a row on the page drops it.
 */
export function useRowWindow(box: RefObject<HTMLElement | null>, { count, guess, measure, onLeave, over = LONG_LIST }: { count: number; over?: number; guess: RowSize; measure: (box: HTMLElement) => RowSize | undefined; onLeave?: (from: number, to: number) => void }): RowWindow {
  const long = count > over;
  const size = useRef(guess);
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const now = useRef({ count, long, range, measure });
  now.current = { count, long, range, measure };
  const top = useRef<number>(), leave = useRef(onLeave);
  leave.current = onLeave;
  const look = useRef(() => {});
  look.current = () => {
    const el = box.current, { count, long, range } = now.current;
    if (!el || !long) return;
    size.current = now.current.measure(el) ?? size.current;
    const next = rowRange(count, size.current.pitch, el.scrollTop, el.clientHeight || 800);
    if (next[0] === range[0] && next[1] === range[1]) return;
    now.current.range = next;
    leave.current?.(next[0], next[1]);
    top.current = el.scrollTop;
    setRange(next);
  };
  // After every drawing and before it is painted: the list may be another one, or its box may have just come. Rows swapped
  // for others can make the list shorter for a moment, and a box near its end then loses its place: it is put back.
  useLayoutEffect(() => {
    const el = box.current, was = top.current;
    top.current = undefined;
    if (el && was !== undefined && Math.abs(el.scrollTop - was) > 1) el.scrollTop = was;
    look.current();
  });
  const heard = useRef<HTMLElement | null>(null), stop = useRef(() => {});
  useLayoutEffect(() => {
    const el = long ? box.current : null;
    if (heard.current === el) return;
    stop.current();
    heard.current = el;
    stop.current = () => {};
    if (!el) return;
    const seen = () => look.current();
    el.addEventListener("scroll", seen, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(seen) : null;
    ro?.observe(el);
    stop.current = () => { el.removeEventListener("scroll", seen); ro?.disconnect(); };
  });
  useLayoutEffect(() => () => { stop.current(); heard.current = null; }, []);
  // The first drawing of a long list has no range yet: its beginning, or where the box is scrolled to already.
  const [from, to] = long && (range[1] === 0 || range[0] >= count) ? rowRange(count, size.current.pitch, box.current?.scrollTop ?? 0, box.current?.clientHeight || 800) : range;
  return {
    long, from, to: Math.min(count, to),
    room: (skip, between) => Math.max(0, skip * size.current.pitch - (between ? size.current.gap : 0)),
    show(index) {
      const el = box.current;
      if (!el || index < 0) return;
      const { pitch } = size.current, pad = Number.parseFloat(getComputedStyle(el).paddingTop) || 0;
      const top = pad + index * pitch, bottom = top + pitch;
      if (top < el.scrollTop) el.scrollTop = index === 0 ? 0 : top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + (Number.parseFloat(getComputedStyle(el).paddingBottom) || 0);
      look.current();
    },
  };
}
