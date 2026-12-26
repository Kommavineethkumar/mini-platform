// A long list draws the part a person can see, not all of it: its first items, more as they are scrolled or walked to, and its
// last ones once something happens there (a task added or moved to the foot of a column). What is left out keeps its height as
// one empty item, so the scroll bar tells the truth and a jump to the end lands there.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { useScrollAhead } from "@mini/kit";

/** Items drawn at first (more than fit a tall window), at a time after that, and at the end. */
export const FIRST = 40, STEP = 12, FOOT = 16;
/** How near the last item drawn the keyboard brings more, and how far ahead of the scroll the next ones are drawn (less with
 *  the end drawn: the gap is then as near from below, and only a scroll up to it should fill it). */
const NEAR = 12, AHEAD_PX = 800, NEAR_PX = 120;

export interface Part { /** Items from the start. */ head: number; /** Items left out after them. */ gap: number; /** Items at the end, after the gap. */ foot: number }

/** Pure: which of `total` items to draw when `limit` from the start are wanted, `at` must be there (-1: none), and the end is in use. */
export function partOf(total: number, limit: number, at: number, foot: boolean): Part {
  const atEnd = at >= total - FOOT;
  let head = Math.min(total, limit);
  if (at >= head && !atEnd) head = Math.min(total, at + STEP);
  const end = foot || (atEnd && at >= head) ? FOOT : 0;
  if (total - head <= end) return { head: total, gap: 0, foot: 0 };
  return { head, gap: total - head - end, foot: end };
}

export interface DrawnList<T> extends Part {
  /** The items to draw, in order; the gap comes after `head` of them. */
  items: T[];
  /** Props for the empty item that stands for the gap; its `key` changes with every part drawn, so one still in sight asks again. */
  gapProps: { key: string; ref: (el: HTMLElement | null) => void; "data-gap": number; "aria-hidden": "true" };
  gapPx: number;
  /** For `onFocusCapture` on the list: the keyboard brings more before it runs out. */
  onFocus: (e: FocusEvent) => void;
}

/**
 * Drawing more of a list draws only what is new: what `make` gave for an item stands until the props change (Preact leaves a
 * node it is given again alone).
 */
export function useSameProps(props: object): <V>(id: string, make: () => V) => V {
  const last = useRef<{ props: object; made: Map<string, unknown> }>({ props, made: new Map() });
  if (last.current.props !== props) last.current = { props, made: new Map() };
  const { made } = last.current;
  return <V>(id: string, make: () => V): V => {
    if (!made.has(id)) made.set(id, make());
    return made.get(id) as V;
  };
}

/**
 * `keep`: the id of an item that has to be drawn, wherever it is. `foot`: the end of the list is in use. `itemOf` reads an
 * item's id from a focused element inside it.
 */
export function useDrawn<T extends { id: string }>(all: readonly T[], opts: { scroller: RefObject<HTMLElement>; guessPx: number; keep: string | null; foot?: boolean; itemOf: (el: Element) => string | undefined }): DrawnList<T> {
  const [limit, setLimit] = useState(FIRST);
  // What was drawn for the end or for one item stays: a list never shrinks under the person.
  const kept = useRef({ limit: FIRST, foot: false, px: opts.guessPx });
  const at = opts.keep === null ? -1 : all.findIndex((t) => t.id === opts.keep);
  const part = partOf(all.length, Math.max(limit, kept.current.limit), at, kept.current.foot || !!opts.foot);
  if (part.gap) { kept.current.limit = Math.max(kept.current.limit, part.head); if (part.foot) kept.current.foot = true; }
  const latest = useRef({ part, total: all.length });
  latest.current = { part, total: all.length };

  const [root, setRoot] = useState<HTMLElement | null>(null);
  useEffect(() => setRoot(opts.scroller.current), [opts.scroller]);
  const gapEl = useRef<HTMLElement | null>(null);
  const reach = useCallback(() => {
    const el = gapEl.current, { part: now, total } = latest.current;
    const view = opts.scroller.current?.getBoundingClientRect();
    if (!el || !view || !now.gap) return;
    const gap = el.getBoundingClientRect();
    const first = el.parentElement?.firstElementChild?.getBoundingClientRect();
    if (first && now.head > 0 && gap.top > first.top) kept.current.px = (gap.top - first.top) / now.head;
    // Come to from below, or by a jump past it: all of it. From above: what is in sight and a little more.
    setLimit(gap.bottom <= view.bottom ? total : now.head + STEP + Math.max(0, Math.ceil((view.bottom - gap.top) / kept.current.px)));
  }, [opts.scroller]);
  const watch = useScrollAhead(reach, { enabled: part.gap > 0, root, rootMargin: `${part.foot ? NEAR_PX : AHEAD_PX}px 0px` });
  const ref = useCallback((el: HTMLElement | null) => { gapEl.current = el; watch(el); }, [watch]);

  const onFocus = (e: FocusEvent) => {
    const id = part.gap && e.target instanceof Element ? opts.itemOf(e.target) : undefined;
    if (!id) return;
    const i = all.findIndex((t) => t.id === id);
    // The first of the last ones is next to the gap from below.
    if (i >= part.head + part.gap) { if (i < part.head + part.gap + 2) setLimit(all.length); } else if (i >= part.head - NEAR) setLimit(part.head + STEP);
  };
  return {
    ...part, onFocus, gapPx: Math.round(part.gap * kept.current.px),
    items: part.gap ? [...all.slice(0, part.head), ...all.slice(part.head + part.gap)] : [...all],
    gapProps: { key: `gap-${part.head}`, ref, "data-gap": part.gap, "aria-hidden": "true" },
  };
}
