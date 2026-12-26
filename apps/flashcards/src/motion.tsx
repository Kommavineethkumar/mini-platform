// What moves in Flashcards, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press, and none of it is
// waited on: the next key counts from the first frame, and cuts what is still under way short.
import { arrive, bump, personActed, RollingTally, settle, type SettleOptions, SETTLE_SM } from "@mini/kit";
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

/** How many cards were put back to be seen again in this sitting: it fades in with the first one, and rolls with the next. */
export function AgainCount({ n }: { n: number }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (box.current && personActed()) arrive(box.current); }, []);
  return <span ref={box} class="muted num"><Counted text={`${n} to see again`} /></span>;
}

/** Whether the person pressed for what `on` says, once it is on. In a round the last one to choose shows the answer to everyone: for the
 *  others it comes by itself. */
export function useAsked(on: boolean): boolean {
  const was = useRef(false), asked = useRef(false);
  if (on !== was.current) { was.current = on; asked.current = on && personActed(); }
  return asked.current;
}

/** By then the screen that says it can be read. */
const COUNT_AFTER_MS = 160;

/** The end of a deck: how many cards that was pops once, in its place. */
export function CountDone({ text }: { text: string }) {
  const n = useRef<HTMLSpanElement>(null), [, count = "", rest = text] = /^(\S+)(.*)$/.exec(text) ?? [];
  useLayoutEffect(() => { if (n.current && personActed()) bump(n.current)?.effect?.updateTiming({ delay: COUNT_AFTER_MS }); }, []);
  return <><span ref={n} class="done-count">{count}</span>{rest}</>;
}
