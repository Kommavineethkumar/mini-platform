// What moves in Text tools, on the kit's blocks (docs/design/design-system/motion.md): the other view, a step that is added or taken off, and
// the result when it becomes the text. All of it answers a press. The result itself follows the typing and never moves.
import { personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The parts under `root` that `parts` names settle when `shows` changes. The parts do so and not the page, which holds the menus and messages too. */
export function useSwapped(root: RefObject<HTMLElement | null>, shows: string | number, parts: string): void {
  const last = useRef(shows);
  useLayoutEffect(() => {
    if (last.current === shows) return;
    last.current = shows;
    if (personActed()) for (const el of root.current?.querySelectorAll<HTMLElement>(parts) ?? []) settle(el, SETTLE_SM);
  }, [shows]);
}

/** A name for each step that stays with it when another is taken off: its title, and how many of the same come before it. */
export function stepKeys(titles: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return titles.map((t) => { const n = seen.get(t) ?? 0; seen.set(t, n + 1); return `${n} ${t}`; });
}

/** True in the render where `value` is not what the last one drew. */
export function useChanged(value: unknown): boolean {
  const last = useRef(value);
  useLayoutEffect(() => { last.current = value; });
  return last.current !== value;
}
