// What moves in Habits, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press: a tick from the
// launcher, a new day or another window changes what is shown and moves nothing.
import { bump, personActed, RollingTally } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The words of a count, "2 of 5 done": the digits that changed roll, the rest stands. */
export const Counted = ({ text }: { text: string }) => <>{text.split(/(\d+)/).map((part, i) => (i % 2 ? <RollingTally key={i} value={part} /> : part))}</>;

/** The mark in `ref` pops once when `value` changes. */
export function usePop(ref: RefObject<HTMLElement | null>, value: unknown): void {
  const last = useRef(value);
  useLayoutEffect(() => {
    if (last.current === value) return;
    last.current = value;
    if (ref.current && personActed()) bump(ref.current);
  }, [value]);
}

/** Whether a fold was opened or closed in this render: the fold moves its own rows (the kit's unfold.ts). */
export function useFolding(open: boolean): boolean {
  const last = useRef(open), now = last.current !== open;
  useLayoutEffect(() => { last.current = open; });
  return now;
}

/** How much later each next tick pops, going out from the one that was pressed, and how many of them take their turn. */
const NEXT_MS = 45;
const TURNS = 8;

/** The day's last tick: the ticks beside it answer, one after the other. They pop where they are and nothing waits for them. */
export function useDayDone(root: RefObject<HTMLElement | null>, done: number, total: number): void {
  const last = useRef(done);
  useLayoutEffect(() => {
    const more = done > last.current;
    last.current = done;
    if (!more || done < total || !root.current || !personActed()) return;
    const ticks = [...root.current.querySelectorAll<HTMLElement>('.rows .tick[data-state="done"]')];
    // They go out from the pressed one, whose mark is on its way already.
    const from = Math.max(0, ticks.findIndex((el) => el.firstElementChild?.getAnimations?.().length));
    ticks.forEach((el, i) => { bump(el)?.effect?.updateTiming({ delay: Math.min(Math.abs(i - from), TURNS) * NEXT_MS }); });
  }, [done, total]);
}
