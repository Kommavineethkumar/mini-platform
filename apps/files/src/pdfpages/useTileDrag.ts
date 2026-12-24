// Join and split PDFs (Labs): dragging the chosen pages. The pages stay where they are and a line shows the gap they will go to:
// with many pages in the hand that is easier to follow than a list that moves under the pointer.
import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { pagesWord } from "./model";

/** How far the pointer goes before a press becomes a drag. */
const SLIP = 5;
const EDGE = 44;

export interface TileDrag {
  /** A mouse or a pen went down on this page. */
  down: (event: PointerEvent, id: string) => void;
  /** The press that ended a drag is no press on a page. */
  justDropped: () => boolean;
}

export function useTileDrag({ scroller, list, line, hand, held, onDrop }: {
  scroller: RefObject<HTMLElement>; list: RefObject<HTMLElement>;
  /** The line in the gap, and the label at the pointer. Both are moved here, without drawing the sheet again. */
  line: RefObject<HTMLElement>; hand: RefObject<HTMLElement>;
  /** The pages that go along when this one is dragged; it is chosen first when it was not. */
  held: (id: string) => ReadonlySet<string>;
  onDrop: (ids: ReadonlySet<string>, gap: number) => void;
}): TileDrag {
  const grab = useRef<{ id: string; pointer: number; x: number; y: number; ids?: ReadonlySet<string>; gap?: number }>(), point = useRef({ x: 0, y: 0 }), dropped = useRef(0), frame = useRef(0);
  const latest = useRef({ held, onDrop });
  latest.current = { held, onDrop };
  useEffect(() => {
    const tiles = () => [...list.current?.children ?? []] as HTMLElement[];
    const place = () => {
      const now = grab.current, view = scroller.current, mark = line.current;
      if (!now?.ids || !view || !mark) return;
      const { x, y } = point.current, all = tiles();
      // The rows near the pointer are found first: with hundreds of pages not each one is measured.
      let low = 0, high = all.length;
      while (low < high) { const mid = (low + high) >> 1; if ((all[mid]?.getBoundingClientRect().bottom ?? 0) < y) low = mid + 1; else high = mid; }
      const first = all[Math.min(low, all.length - 1)]?.getBoundingClientRect();
      if (!first) return;
      const rtl = getComputedStyle(view).direction === "rtl";
      let gap = Math.min(low, all.length - 1), box = first, after = false;
      for (let i = gap; i < all.length; i++) {
        const one = all[i]?.getBoundingClientRect();
        if (!one || Math.abs(one.top - first.top) > 4) break;
        const past = rtl ? x < one.left + one.width / 2 : x > one.left + one.width / 2;
        box = one; gap = past ? i + 1 : i; after = past;
        if (!past) break;
      }
      now.gap = gap;
      const frameBox = view.getBoundingClientRect();
      mark.hidden = false;
      mark.style.transform = `translate(${(after !== rtl ? box.right + 5 : box.left - 7) - frameBox.left + view.scrollLeft}px, ${box.top - frameBox.top + view.scrollTop}px)`;
      mark.style.height = `${box.height}px`;
      if (hand.current) { hand.current.hidden = false; hand.current.textContent = pagesWord(now.ids.size); hand.current.style.transform = `translate(${x - frameBox.left + view.scrollLeft + 12}px, ${y - frameBox.top + view.scrollTop + 14}px)`; }
    };
    const roll = () => {
      const view = scroller.current, box = view?.getBoundingClientRect();
      if (!grab.current?.ids || !view || !box) return;
      const { y } = point.current, by = y < box.top + EDGE ? y - box.top - EDGE : y > box.bottom - EDGE ? y - box.bottom + EDGE : 0;
      if (by) { view.scrollTop += Math.max(-26, Math.min(26, by * .5)); place(); }
      frame.current = requestAnimationFrame(roll);
    };
    const end = (drop: boolean) => {
      const now = grab.current;
      grab.current = undefined;
      cancelAnimationFrame(frame.current);
      if (line.current) line.current.hidden = true;
      if (hand.current) hand.current.hidden = true;
      if (!now?.ids) return;
      dropped.current = Date.now();
      list.current?.removeAttribute("data-dragging");
      if (drop && now.gap !== undefined) latest.current.onDrop(now.ids, now.gap);
    };
    const move = (event: PointerEvent) => {
      const now = grab.current;
      if (!now || event.pointerId !== now.pointer) return;
      point.current = { x: event.clientX, y: event.clientY };
      if (!now.ids) {
        if (Math.hypot(event.clientX - now.x, event.clientY - now.y) < SLIP) return;
        now.ids = latest.current.held(now.id);
        list.current?.setAttribute("data-dragging", "");
        frame.current = requestAnimationFrame(roll);
      }
      event.preventDefault();
      place();
    };
    const up = (event: PointerEvent) => { if (event.pointerId === grab.current?.pointer) end(true); }, stop = () => end(false);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && grab.current?.ids) { event.preventDefault(); event.stopPropagation(); end(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("blur", stop);
    window.addEventListener("keydown", key, true);
    return () => { cancelAnimationFrame(frame.current); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", stop); window.removeEventListener("blur", stop); window.removeEventListener("keydown", key, true); };
  }, []);
  return {
    justDropped: () => Date.now() - dropped.current < 250,
    // A finger scrolls the pages; it moves them with the menu or with the buttons.
    down: (event, id) => { if (event.button === 0 && event.pointerType !== "touch") grab.current = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY }; },
  };
}
