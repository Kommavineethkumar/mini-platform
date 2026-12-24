import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** Marks which ends of a horizontally scrolling strip hide more of it (`data-more-start` / `data-more-end`), so CSS can
 * fade those edges and show that the strip scrolls. Follows scrolling and resizes. */
export function markEdges(el: HTMLElement): void {
  el.toggleAttribute("data-more-start", el.scrollLeft > 1);
  el.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
}

/** Scrolls a horizontally scrolling strip so its current item (`[aria-current]`) lies wholly inside the strip, clear of the
 * faded ends (`inset` px each side). Does nothing when the strip does not scroll or the item is already in the clear. */
export function revealCurrent(el: HTMLElement, inset = 32): void {
  const room = el.scrollWidth - el.clientWidth;
  if (room <= 1) return;
  const cur = el.querySelector<HTMLElement>("[aria-current]");
  if (!cur) return;
  const box = el.getBoundingClientRect();
  const r = cur.getBoundingClientRect();
  const left = r.left - box.left;
  const right = r.right - box.left;
  let by = 0;
  if (left < inset) by = left - inset;
  else if (right > box.width - inset) by = right - (box.width - inset);
  if (by === 0) return;
  el.scrollLeft = Math.max(0, Math.min(room, el.scrollLeft + by));
  markEdges(el);
}

/** `shown`: whether the strip is on screen now. One that comes later (the code pages, opened from the chat) is followed from then on. */
export function useEdgeCue(ref: RefObject<HTMLElement>, current?: unknown, shown = true): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => markEdges(el);
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", mark); ro?.disconnect(); };
  }, [ref, shown]);
  // The item that became current (a click near an end, "Publish…" jumping to Ship, a restored view) must be in plain sight.
  useEffect(() => {
    const el = ref.current;
    if (el) revealCurrent(el);
  }, [ref, current, shown]);
}
