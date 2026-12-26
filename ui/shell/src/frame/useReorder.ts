// A short list whose rows are dragged by a grip into another order ("Arrange Home", frame/HomeArrange.tsx). The row follows the pointer,
// the others make room as it passes (the kit's `useFlip`), and nothing is changed until it is let go; Escape puts it back. The
// keyboard's way is the caller's: Alt with the arrows and buttons.
import { motionLevel, useFlip } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

const THRESHOLD = 4;
/** How near the edge of its scroller the pointer makes it scroll, and by how much a frame. */
const EDGE = 36, STEP = 7;

interface Drag { key: string; order: string[]; startY: number; y: number; from: number; scroller: HTMLElement | null; top: number }

/** Pure: the order once the row's middle stands at `mid`, given where the others lie. */
export function orderAt(order: readonly string[], key: string, mid: number, middles: ReadonlyMap<string, number>): string[] {
  const rest = order.filter((k) => k !== key), at = rest.findIndex((k) => mid < (middles.get(k) ?? Number.POSITIVE_INFINITY));
  return at < 0 ? [...rest, key] : [...rest.slice(0, at), key, ...rest.slice(at)];
}

export function useReorder(box: RefObject<HTMLElement>, keys: readonly string[], onOrder: (order: string[], key: string) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null), stop = useRef<(() => void) | null>(null), drop = useRef(onOrder);
  drop.current = onOrder;
  const order = drag ? drag.order.filter((k) => keys.includes(k)) : [...keys];
  useFlip(order, box, { selector: "[data-flip-key]:not([data-dragging])" });
  const rowOf = (key: string) => [...(box.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === key);
  const offset = (d: Drag, el: HTMLElement) => d.y - d.startY + ((d.scroller?.scrollTop ?? 0) - d.top) - (el.offsetTop - d.from);
  const follow = () => { const d = live.current, el = d && rowOf(d.key); if (d && el) el.style.transform = `translateY(${offset(d, el)}px)`; };
  useLayoutEffect(follow);
  useEffect(() => () => stop.current?.(), []);

  const start = (key: string) => (e: PointerEvent) => {
    if (e.button || live.current) return;
    const grip = e.currentTarget as HTMLElement, id = e.pointerId, startY = e.clientY, row = rowOf(key);
    if (!row) return;
    try { grip.setPointerCapture(id); } catch { /* a synthetic pointer: nothing to capture */ }
    let raf = 0;
    const settle = () => {
      const d = live.current;
      if (!d) return;
      const el = rowOf(d.key);
      if (!el) return;
      // Where the row would lie, in the list's own measure, and past which of the others that is.
      const top = el.offsetTop + offset(d, el), middles = new Map<string, number>();
      for (const k of d.order) { const r = k === d.key ? null : rowOf(k); if (r) middles.set(k, r.offsetTop + r.offsetHeight / 2); }
      const at = d.order.indexOf(d.key), up = top, down = top + el.offsetHeight;
      let next = d.order;
      // A row gives way once the edge that comes at it has passed its middle, so two rows of unequal height don't swap to and fro.
      const above = d.order.slice(0, at).filter((k) => up < (middles.get(k) ?? Number.NEGATIVE_INFINITY)), below = d.order.slice(at + 1).filter((k) => down > (middles.get(k) ?? Number.POSITIVE_INFINITY));
      if (above.length) next = orderAt(d.order, d.key, up, middles);
      else if (below.length) next = orderAt(d.order, d.key, down, middles);
      if (next.join("\n") === d.order.join("\n")) { follow(); return; }
      live.current = { ...d, order: next };
      setDrag(live.current);
    };
    const roll = () => {
      raf = 0;
      const d = live.current, s = d?.scroller;
      if (!d || !s) return;
      const b = s.getBoundingClientRect(), by = d.y < b.top + EDGE ? -STEP : d.y > b.bottom - EDGE ? STEP : 0, was = s.scrollTop;
      if (!by) return;
      s.scrollTop += by;
      if (s.scrollTop === was) return;
      settle();
      raf = requestAnimationFrame(roll);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!live.current) {
        if (Math.abs(ev.clientY - startY) < THRESHOLD) return;
        const scroller = row.closest<HTMLElement>("[data-reorder-scroll]");
        live.current = { key, order: [...keys], startY, y: ev.clientY, from: row.offsetTop, scroller, top: scroller?.scrollTop ?? 0 };
        setDrag(live.current);
        return;
      }
      live.current = { ...live.current, y: ev.clientY };
      settle();
      raf ||= requestAnimationFrame(roll);
    };
    const end = (keep: boolean) => {
      cancelAnimationFrame(raf);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", cancel);
      grip.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("keydown", esc, true);
      stop.current = null;
      const d = live.current, el = d && rowOf(d.key);
      live.current = null;
      if (!d) return;
      if (el) {
        const by = offset(d, el);
        el.style.transform = "";
        if (keep && motionLevel() === "full" && typeof el.animate === "function") el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 140, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
      setDrag(null);
      if (keep && d.order.join("\n") !== keys.join("\n")) drop.current(d.order, d.key);
    };
    const up = () => end(true), cancel = () => end(false);
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape" && live.current) { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    stop.current = cancel;
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", cancel);
    grip.addEventListener("lostpointercapture", cancel);
    window.addEventListener("keydown", esc, true);
  };
  return { order, dragging: drag?.key ?? null, start };
}
