// Carrying a card to another place with the pointer. A press that moves picks it up (with a finger: a press that stays a moment), a copy
// follows the pointer, the place under it is marked, and letting go puts it there. Escape puts it back. Lists scroll by themselves near
// their edge, and a button that turns the page is pressed when the card waits on it. What a place means is up to the caller.
//   [data-row]     a card            [data-drop="…"]   a place, by its name
//   [data-lift]    what is copied into the hand, where it is more than the card itself
//   [data-scrolls] a box to scroll   [data-flip]       holds a button that a waiting card presses
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

const FAR = 5, STAY = 350, WAIT = 650, EDGE = 36, STEP = 9;
interface How { may(row: number): boolean; /** It was tried and may not be. */ no(row: number): void; drop(row: number, where: string): void }

/** The row being carried, or null. */
export function useCarry(root: RefObject<HTMLElement>, how: How): number | null {
  const [carried, setCarried] = useState<number | null>(null), now = useRef(how);
  now.current = how;
  useEffect(() => {
    const box = root.current;
    if (!box) return;
    let stop: (() => void) | null = null;
    const down = (e: PointerEvent) => {
      const card = (e.target as Element | null)?.closest<HTMLElement>("[data-row]");
      if (e.button !== 0 || !card || stop) return;
      const row = Number(card.dataset.row), touch = e.pointerType === "touch", from = { x: e.clientX, y: e.clientY }, at = { ...from };
      let ghost: HTMLElement | null = null, off = { x: 0, y: 0 }, over: HTMLElement | null = null, flip: { el: HTMLElement; since: number } | null = null, frame = 0;
      const under = (sel: string): HTMLElement | null => document.elementFromPoint?.(at.x, at.y)?.closest<HTMLElement>(sel) ?? null;
      const mark = (el: HTMLElement | null) => { if (el === over) return; over?.removeAttribute("data-over"); over = el; over?.setAttribute("data-over", ""); };
      const place = () => { if (ghost) ghost.style.transform = `translate(${at.x - off.x}px, ${at.y - off.y}px)`; mark(under("[data-drop]")); };
      const tick = (t: number) => {
        // A list in a wider box: the list goes up and down, the box sideways.
        for (let list = under("[data-scrolls]"); list; list = list.parentElement?.closest<HTMLElement>("[data-scrolls]") ?? null) {
          const r = list.getBoundingClientRect();
          list.scrollTop += at.y < r.top + EDGE ? -STEP : at.y > r.bottom - EDGE ? STEP : 0;
          list.scrollLeft += at.x < r.left + EDGE ? -STEP : at.x > r.right - EDGE ? STEP : 0;
        }
        const turn = under("[data-flip]");
        if (!turn) flip = null; else if (flip?.el !== turn) flip = { el: turn, since: t }; else if (t - flip.since > WAIT) { (turn.querySelector("button") ?? turn).click(); flip.since = t; }
        mark(under("[data-drop]"));
        frame = requestAnimationFrame(tick);
      };
      const begin = () => {
        if (!now.current.may(row)) { end(); now.current.no(row); return; }
        const r = card.getBoundingClientRect(), item = card.closest<HTMLElement>(".cal-item, [data-lift]") ?? card;
        off = { x: from.x - r.left, y: from.y - r.top };
        ghost = item.cloneNode(true) as HTMLElement;
        for (const el of ghost.querySelectorAll("[data-row],[id]")) { el.removeAttribute("data-row"); el.removeAttribute("id"); }
        ghost.classList.add("cal-ghost");
        ghost.setAttribute("aria-hidden", "true");
        ghost.style.width = `${r.width}px`;
        document.body.append(ghost);
        document.documentElement.setAttribute("data-carrying", "");
        window.getSelection?.()?.removeAllRanges();
        setCarried(row);
        place();
        frame = requestAnimationFrame(tick);
      };
      const wait = touch ? window.setTimeout(begin, STAY) : 0;
      const move = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        at.x = m.clientX; at.y = m.clientY;
        if (ghost) { place(); return; }
        if (Math.hypot(at.x - from.x, at.y - from.y) < FAR) return;
        // A finger that moves at once means to scroll.
        if (touch) end(); else begin();
      };
      const up = (u: PointerEvent) => {
        if (u.pointerId !== e.pointerId) return;
        const where = ghost ? (over as HTMLElement | null)?.dataset.drop : undefined, had = !!ghost;
        end();
        if (!had) return;
        // The press that carried it is not also one that opens it.
        const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", eat, true), 0);
        if (where !== undefined) now.current.drop(row, where);
      };
      const key = (k: KeyboardEvent) => { if (k.key !== "Escape" || !ghost) return; k.preventDefault(); k.stopPropagation(); end(); };
      // A finger that stays on a card asks for its menu too; it is carrying by then.
      const quiet = (c: Event) => { if (ghost) { c.preventDefault(); c.stopPropagation(); } };
      const still = (t: TouchEvent) => { if (ghost) t.preventDefault(); };
      const cancel = (c: PointerEvent) => { if (c.pointerId === e.pointerId) end(); };
      const end = () => {
        stop = null;
        clearTimeout(wait);
        cancelAnimationFrame(frame);
        mark(null);
        ghost?.remove();
        ghost = null;
        document.documentElement.removeAttribute("data-carrying");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", key, true);
        window.removeEventListener("contextmenu", quiet, true);
        window.removeEventListener("touchmove", still);
        setCarried(null);
      };
      stop = end;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cancel);
      window.addEventListener("keydown", key, true);
      window.addEventListener("contextmenu", quiet, true);
      window.addEventListener("touchmove", still, { passive: false });
    };
    // The browser's own dragging of a button's words or a picture would end ours.
    const native = (e: DragEvent) => { if ((e.target as Element | null)?.closest?.("[data-row]")) e.preventDefault(); };
    box.addEventListener("pointerdown", down);
    box.addEventListener("dragstart", native);
    return () => { stop?.(); box.removeEventListener("pointerdown", down); box.removeEventListener("dragstart", native); };
  }, []);
  return carried;
}
