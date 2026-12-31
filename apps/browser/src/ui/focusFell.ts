import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}

/** Focus fell, or is on a control that is turned off now: the browser takes it off that one next. */
export const focusLeaves = (): boolean => focusFell() || (document.hasFocus() && !!document.activeElement?.matches(":disabled"));

/**
 * A control that turns itself off while its work runs loses the keyboard. Once `busy` is over focus goes back to it, or to
 * `to` when it is gone or still off. Focus that has moved on meanwhile is left alone.
 */
export function useFocusBack(busy: boolean, to?: () => HTMLElement | null | undefined): void {
  const was = useRef(false);
  const from = useRef<Element | null>(null);
  // Read before this render turns the control off.
  if (busy && !was.current) from.current = document.activeElement;
  useLayoutEffect(() => {
    const over = was.current && !busy;
    was.current = busy;
    if (!over) return;
    const back = from.current;
    from.current = null;
    if (!back || back === document.body || !focusLeaves()) return;
    const can = back instanceof HTMLElement && back.isConnected && !back.matches(":disabled");
    (can ? back : to?.())?.focus({ preventScroll: true });
  }, [busy]);
}

/**
 * "Show more" goes away or down with the rows it brings: the keyboard goes on at the first of `rows` in `box` that was not there
 * before, not at the top of the list. Call what this returns in that press.
 */
export function useGoOn(box: RefObject<HTMLElement>, rows: string): () => void {
  const had = useRef<ReadonlySet<Element> | null>(null);
  useLayoutEffect(() => {
    const was = had.current;
    had.current = null;
    if (was) [...(box.current?.querySelectorAll<HTMLElement>(rows) ?? [])].find((r) => !was.has(r))?.focus({ preventScroll: true });
  });
  return () => { had.current = new Set(box.current?.querySelectorAll(rows)); };
}
