// What moves in Flashcards, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press, and none of it is
// waited on: the next key counts from the first frame, and cuts what is still under way short.
import { bump, personActed, RollingTally, settle, type SettleOptions, SETTLE_SM } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The words of a count, "2 of 12": the digits that changed roll, the rest stands. */
export const Counted = ({ text }: { text: string }) => <>{text.split(/(\d+)/).map((part, i) => (i % 2 ? <RollingTally key={i} value={part} /> : part))}</>;

/** The element in `ref` settles when `key` changes. */
export function useSettled(ref: RefObject<HTMLElement | null>, key: unknown, how: SettleOptions = SETTLE_SM): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (ref.current && personActed()) settle(ref.current, how);
  }, [key]);
}

/** Whether `key` is another one in this render, to keep a list still for it. */
export function useChanged(key: unknown): boolean {
  const last = useRef(key), now = last.current !== key;
  useLayoutEffect(() => { last.current = key; });
  return now;
}

/** Whether only more rows of the same list were drawn, because the person scrolled: those were not added, so nothing moves for them. */
export function useScrolledOn(total: number, shown: number): boolean {
  const last = useRef({ total, shown }), now = last.current.total === total && last.current.shown !== shown;
  useLayoutEffect(() => { last.current = { total, shown }; });
  return now;
}

/** By then the screen that says it can be read. */
const COUNT_AFTER_MS = 160;

/** The end of a deck: how many cards that was pops once, in its place. */
export function CountDone({ text }: { text: string }) {
  const n = useRef<HTMLSpanElement>(null), [, count = "", rest = text] = /^(\S+)(.*)$/.exec(text) ?? [];
  useLayoutEffect(() => { if (n.current && personActed()) bump(n.current)?.effect?.updateTiming({ delay: COUNT_AFTER_MS }); }, []);
  return <><span ref={n} class="done-count">{count}</span>{rest}</>;
}
