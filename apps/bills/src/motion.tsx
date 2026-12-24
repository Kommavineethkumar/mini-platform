// How Bills moves (docs/design/design-system/motion.md): amounts that a press changed roll, what a press put on screen settles, and
// the list makes way for the bill beside it. Its rows follow the kit's useListMotion. Nothing here moves by itself or while someone types.
import { motionLevel, personActed, RollingTally, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The words of a sentence that hold a digit: an amount stays whole, with its sign and the spaces some languages write in it. */
const FIGURE = /([^ ]*\d[^ ]*)/;
/** A sentence whose amounts roll when a press changed them. At rest it is the plain sentence, and a number being typed never rolls. */
export const Figures = ({ text }: { text: string }) => <>{text.split(FIGURE).map((part, i) => (i % 2 ? <RollingTally key={i} class="figure" value={part} /> : part))}</>;

/** True in the render where `value` is not what the last one drew. */
export function useChanged(value: unknown): boolean {
  const last = useRef(value);
  useLayoutEffect(() => { last.current = value; });
  return last.current !== value;
}

/** `ref` settles when a press put something else in it. `shows` is empty while that is being read: nothing has changed yet then. */
export function useShown(ref: RefObject<HTMLElement | null>, shows: string): void {
  const last = useRef("");
  useLayoutEffect(() => {
    const was = last.current;
    if (!shows || shows === was) return;
    last.current = shows;
    if (was && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [shows]);
}

/** A bill opens beside the list, or goes: the list slides to its new place, and the bill settles into its own, as another one does. */
export function useBeside(list: RefObject<HTMLElement | null>, bill: RefObject<HTMLElement | null>, openId: string): void {
  const last = useRef(openId), left = useRef<number | null>(null);
  // Read while the page is still as it was: a render runs before its own changes reach the document.
  if (!openId !== !last.current && left.current === null && list.current && personActed()) left.current = list.current.getBoundingClientRect().left + list.current.clientWidth / 2;
  useLayoutEffect(() => {
    const was = last.current, from = left.current, el = list.current;
    last.current = openId; left.current = null;
    if (was === openId || !personActed()) return;
    // Another bill in the same card: the card stays, and what it says settles.
    if (openId && bill.current) for (const part of was ? [...bill.current.children] as HTMLElement[] : [bill.current]) settle(part, SETTLE_SM);
    if (from === null || !el || typeof el.animate !== "function" || motionLevel() !== "full") return;
    const by = from - (el.getBoundingClientRect().left + el.clientWidth / 2), css = getComputedStyle(el);
    if (Math.abs(by) < 1) return;
    el.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], { duration: Number.parseFloat(css.getPropertyValue("--dur-settle")) || 320, easing: css.getPropertyValue("--ease-settle").trim() || "ease-out" });
  }, [openId]);
}
