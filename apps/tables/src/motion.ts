// Tables' own motion, on the kit's (docs/design/design-system/motion.md): another file or sheet settles, and the table goes aside for an
// answer. The rows in the table are followed by the grid itself (@mini/tables, gridMotion.ts). All of it answers a press, the layout
// is final before it starts, and nothing here holds back a key.
import { arrive, motionLevel, personActed, SETTLE_SM, settle } from "@mini/kit";
import { toMs } from "@mini/kit/src/ms";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** A press put something else on the page: a file, another sheet, the start screen. `key` names it, and is "" while it is on its way. */
export function useSwapped(ref: RefObject<HTMLElement | null>, key: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (!key || last.current === key) return;
    const first = !last.current;
    last.current = key;
    if (!first && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [key]);
}

/** Beside an answer the table stands far from where it was. It comes the last of the way, as a pane does that changed its place. */
const FAR = 40;
const short = (d: number): number => Math.max(-FAR, Math.min(FAR, d));

/** An answer opens or closes: the table goes to its new place, and the answer settles into the room. `page` names the table it is about. */
export function useAnswerRoom(table: RefObject<HTMLElement | null>, answer: RefObject<HTMLElement | null>, open: boolean, page: string): void {
  const last = useRef({ open, page }), was = useRef<DOMRect | null>(null);
  if (open !== last.current.open && page === last.current.page && !was.current && table.current && personActed()) was.current = table.current.getBoundingClientRect();
  useLayoutEffect(() => {
    const same = last.current.page === page, turned = last.current.open !== open, from = was.current, el = table.current;
    last.current = { open, page };
    was.current = null;
    if (!same || !turned || !from || !el || motionLevel() === "off" || document.visibilityState === "hidden") return;
    if (open && answer.current) settle(answer.current, { size: "sm", after: true });
    if (motionLevel() !== "full" || typeof el.animate !== "function") return;
    const to = el.getBoundingClientRect(), x = short(from.left - to.left), y = Math.abs(from.left - to.left) > 1 ? 0 : from.top - to.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
    const cs = getComputedStyle(el);
    el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: toMs(cs.getPropertyValue("--dur-settle"), 320), easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" });
  }, [open, page]);
}

/** Something a press brought into a line that was there already ("1 change", Save): it fades in where it stands. */
export function useArrived(ref: RefObject<HTMLElement | null>, there: boolean): void {
  const was = useRef(there);
  useLayoutEffect(() => {
    if (was.current === there) return;
    was.current = there;
    if (there && ref.current && personActed()) arrive(ref.current);
  }, [there]);
}
