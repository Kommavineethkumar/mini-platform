// The keyboard is never dropped on the page: when the control that had it goes away (the PDF chosen on the start screen,
// a closed sidebar, a removed Study card), it goes on to a place nearby that the caller names. Same rule as Creative's
// keepFocus.ts. Focus that is somewhere, such as the find field, is left alone.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, type MutableRef } from "preact/hooks";

/** `recover` gets the region (`data-mini-region`) the lost control was in, "" for a dialog or anything outside one. */
export function useKeepFocus(scope: MutableRef<HTMLElement | null>, recover: (region: string) => void): void {
  const last = useRef<{ el: Element; region: string } | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const el = e.target;
      if (el instanceof Element && scope.current?.contains(el)) last.current = { el, region: el.closest<HTMLElement>("[data-mini-region]")?.dataset.miniRegion ?? "" };
    };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [scope]);
  useEffect(() => {
    const was = last.current, at = document.activeElement;
    if (!was || was.el.isConnected || (at && at !== document.body) || !document.hasFocus()) return;
    last.current = null;
    recover(was.region);
  });
}

/** Nothing has the keyboard, or what has it is turned off, and the browser takes it off that next. */
export const focusLost = (): boolean => { const at = document.activeElement; return document.hasFocus() && (!at || at === document.body || at.matches(":disabled")); };

/**
 * A control that turns itself off while its work runs loses the keyboard. Once `busy` is over focus goes back to it. Focus
 * that has moved on meanwhile is left alone.
 */
export function useFocusBack(busy: boolean): void {
  const was = useRef(false);
  const from = useRef<Element | null>(null);
  // Read before this render turns the control off.
  if (busy && !was.current) from.current = document.activeElement;
  useLayoutEffect(() => {
    const over = was.current && !busy;
    was.current = busy;
    if (over && from.current instanceof HTMLElement && from.current !== document.body && focusLost()) from.current.focus({ preventScroll: true });
  }, [busy]);
}

/**
 * "Show all" goes with its press: the keyboard goes on at the first of `rows` in `box` that was not there before, not at the top of
 * the list. Call what this returns in that press.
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
