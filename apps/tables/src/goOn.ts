// "Show 200 more" goes away or down with the rows it brings, and the keyboard would fall back to the first row of the list: it goes
// on at the first row that was not there before.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Call what this returns in the press that brings more of `rows` into `box`. */
export function useGoOn(box: RefObject<HTMLElement>, rows: string): () => void {
  const had = useRef<ReadonlySet<Element> | null>(null);
  useLayoutEffect(() => {
    const was = had.current;
    had.current = null;
    if (was) [...(box.current?.querySelectorAll<HTMLElement>(rows) ?? [])].find((r) => !was.has(r))?.focus({ preventScroll: true });
  });
  return () => { had.current = new Set(box.current?.querySelectorAll(rows)); };
}
