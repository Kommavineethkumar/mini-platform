// Whether a person's pointer or keyboard is on a list, so that its rows stay where they are meanwhile (core/steady.ts).
import { useRef } from "preact/hooks";
import { inOrder } from "../core/steady";

export interface Held {
  /** True while the pointer is over the list, or something in it has the keyboard. */
  now(): boolean;
  on: { onPointerEnter(): void; onPointerLeave(): void; onFocusIn(): void; onFocusOut(e: FocusEvent): void };
}

/** Nothing is drawn again when it changes: the next reading, at most a few seconds later, puts the rows in order. */
export function useHeld(): Held {
  const ref = useRef<Held | null>(null);
  if (!ref.current) {
    let over = false, focus = false;
    ref.current = {
      now: () => over || focus,
      on: {
        onPointerEnter: () => { over = true; },
        onPointerLeave: () => { over = false; },
        onFocusIn: () => { focus = true; },
        onFocusOut: (e) => { focus = (e.currentTarget as Element | null)?.contains(e.relatedTarget as Node | null) ?? false; },
      },
    };
  }
  return ref.current;
}

/** `rows` as given, or, while a hand is on the list, in the order they were last drawn in. Another `by` (the person chose another order) always counts. */
export function useSteady<T>(rows: T[], id: (row: T) => string, held: Held, by = ""): T[] {
  const last = useRef<{ by: string; ids: string[] } | null>(null);
  const out = held.now() && last.current?.by === by ? inOrder(rows, last.current.ids, id) : rows;
  last.current = { by, ids: out.map(id) };
  return out;
}
