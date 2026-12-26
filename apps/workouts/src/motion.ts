// What Workouts adds to the kit's motion (docs/design/design-system/motion.md): the one mark or number a press changed pops once. Sets,
// exercises and the rest timer come and go with the kit's useListMotion. Nothing moves while someone types, or by itself.
import { bump, personActed } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

export function usePop(ref: RefObject<HTMLElement | null>, value: unknown): void {
  const last = useRef(value);
  useLayoutEffect(() => {
    if (last.current === value) return;
    last.current = value;
    if (ref.current && personActed()) bump(ref.current);
  }, [value]);
}
