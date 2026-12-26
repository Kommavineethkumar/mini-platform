// "Show 12 more" goes with its own press. The person asked for what comes after the rows they have been through, so the keyboard goes
// to the first of those, not to the top of the list and not to what stands after it.
import { useLayoutEffect, useRef } from "preact/hooks";

const CONTROL = 'a[href], button:not([disabled]), summary, [tabindex="0"]';

/** Call what this gives as the button is pressed, before the change that draws the rest. `rows`: a selector for the rows in `box`. */
export function useFirstNew(box: { readonly current: HTMLElement | null }, rows: string): () => void {
  const had = useRef<ReadonlySet<Element> | null>(null);
  useLayoutEffect(() => {
    const was = had.current;
    if (!was) return;
    had.current = null;
    const row = [...box.current?.querySelectorAll<HTMLElement>(rows) ?? []].find((r) => !was.has(r));
    (row?.matches(CONTROL) ? row : row?.querySelector<HTMLElement>(CONTROL))?.focus();
  });
  return () => { had.current = new Set(box.current?.querySelectorAll(rows)); };
}
