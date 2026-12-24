// What moves in Chores, on the kit's blocks (docs/design/design-system/motion.md). All of it answers a press: what the Agent or
// another window changed is simply there.
import { personActed, RollingTally, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The words of a count, "3 due, 1 soon": the digits that changed roll, the rest stands. */
export const Counted = ({ text }: { text: string }) => <>{text.split(/(\d+)/).map((part, i) => (i % 2 ? <RollingTally key={i} value={part} /> : part))}</>;

/** The element in `ref` settles when `key` changes. `arrives`: also when it is first drawn. */
export function useSettled(ref: RefObject<HTMLElement | null>, key: unknown, arrives = false): void {
  const last = useRef(arrives ? undefined : key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [key]);
}

/** Whether a fold was opened or closed in this render: the fold moves its own rows (the kit's unfold.ts). */
export function useFolding(open: boolean): boolean {
  const last = useRef(open), now = last.current !== open;
  useLayoutEffect(() => { last.current = open; });
  return now;
}
