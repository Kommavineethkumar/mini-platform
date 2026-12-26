// The palette's head in a narrow window: the scope tabs scroll with a visible cue, and the field's placeholder is the
// longest wording that fits instead of a sentence cut mid-word.
import { useLayoutEffect, useState, type MutableRef } from "preact/hooks";

/** Which ends of a scrolled row have more beyond them (1px slack for fractional scroll positions). */
export function moreAt(scrollLeft: number, clientWidth: number, scrollWidth: number): { start: boolean; end: boolean } {
  return { start: scrollLeft > 1, end: scrollLeft + clientWidth < scrollWidth - 1 };
}

/** The scroll position that brings [left, left+width) into a viewport of `client` px at `scroll`, with `pad` beside it. */
export function scrollToShow(scroll: number, client: number, left: number, width: number, pad = 24): number {
  if (left - pad < scroll) return Math.max(0, left - pad);
  if (left + width + pad > scroll + client) return left + width + pad - client;
  return scroll;
}

/**
 * Marks `el` with `data-more-start` / `data-more-end` while the row has tabs hidden past that edge (palette CSS fades the
 * edge), and keeps the selected tab (`selector`) scrolled into view whenever `key` changes or the row resizes.
 */
export function useScrollCue(ref: MutableRef<HTMLElement | null>, selector: string, key: unknown): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const m = moreAt(el.scrollLeft, el.clientWidth, el.scrollWidth);
      el.toggleAttribute("data-more-start", m.start);
      el.toggleAttribute("data-more-end", m.end);
    };
    const show = () => {
      const on = el.querySelector<HTMLElement>(selector);
      if (on) {
        const r = on.getBoundingClientRect(), box = el.getBoundingClientRect();
        el.scrollLeft = scrollToShow(el.scrollLeft, el.clientWidth, r.left - box.left + el.scrollLeft, r.width);
      }
      mark();
    };
    show();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(show);
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); };
  }, [key]);
}

/** The first of `options` (longest first) whose text fits `width` px as measured by `measure`; the last one otherwise. */
export function fitting(options: readonly string[], width: number, measure: (s: string) => number): string {
  for (const o of options) if (measure(o) <= width) return o;
  return options[options.length - 1] ?? "";
}

/** The placeholder for `input` from `options` (longest first): re-chosen when the field resizes. */
export function useFittingPlaceholder(ref: MutableRef<HTMLInputElement | HTMLTextAreaElement | null>, options: readonly string[]): string {
  const [text, setText] = useState(options[0] ?? "");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ctx = document.createElement("canvas").getContext?.("2d") ?? null;
    if (!ctx) return;
    const pick = () => {
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      if (room <= 0) return;
      setText(fitting(options, room, (s) => ctx.measureText(s).width));
    };
    pick();
    const ro = new ResizeObserver(pick);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return text;
}

/** Which ends of a vertically scrolled list have more beyond them. */
export function moreVertical(scrollTop: number, clientHeight: number, scrollHeight: number): { top: boolean; bottom: boolean } {
  return { top: scrollTop > 1, bottom: scrollTop + clientHeight < scrollHeight - 1 };
}

/** Marks `el` with `data-more-top` / `data-more-bottom` while rows are hidden past that edge (palette CSS fades it), as the rows change. */
export function useVScrollCue(ref: MutableRef<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const m = moreVertical(el.scrollTop, el.clientHeight, el.scrollHeight);
      el.toggleAttribute("data-more-top", m.top);
      el.toggleAttribute("data-more-bottom", m.bottom);
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(mark);
    ro?.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(mark);
    mo?.observe(el, { childList: true, subtree: true });
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); mo?.disconnect(); };
  }, []);
}
