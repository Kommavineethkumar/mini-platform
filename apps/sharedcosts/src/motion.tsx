// How Shared costs moves (docs/design/design-system/motion.md): amounts that a press changed roll, what a press put on screen settles,
// and what a choice in the cost form opens makes room for itself. Rows follow the kit's useListMotion. Nothing moves by itself or
// while someone types.
import { afterUnfold, beforeUnfold, personActed, RollingTally, SETTLE_SM, settle, type Unfold } from "@mini/kit";
import type { ComponentChildren, RefObject } from "preact";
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

/** A part of a form that a choice opens, closes or replaces. `shows` names what it holds ("" is nothing). What appears drops in, and what stands around it slides to its new place. */
export function Reveal({ shows, children }: { shows: string; children?: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null), last = useRef(shows), before = useRef<Unfold | null>(null);
  if (shows !== last.current && !before.current && ref.current) {
    before.current = beforeUnfold(ref.current, !shows);
    // What it holds now is about to go.
    for (const el of before.current?.stood.keys() ?? []) if (ref.current.contains(el)) before.current?.stood.delete(el);
  }
  useLayoutEffect(() => {
    last.current = shows;
    const was = before.current, box = ref.current;
    before.current = null;
    if (was && box) afterUnfold({ ...was, open: !!shows }, [...box.children] as HTMLElement[]);
  }, [shows]);
  return <div ref={ref} class="reveal">{children}</div>;
}
