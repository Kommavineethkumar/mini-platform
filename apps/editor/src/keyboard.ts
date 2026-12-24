// Keyboard helpers the Editor's own chrome shares: the row of open files as one Tab stop, and focus that is never dropped
// on the page when the control that had it goes away (a closed tab, Save once saved, a dismissed notice).
import { useEffect, useRef, useState, type MutableRef } from "preact/hooks";
import type { JSX } from "preact";

const lost = (): boolean => {
  const at = document.activeElement;
  return !at || at === document.body;
};

/**
 * After a render in which the element of `scope` that had the keyboard left the page, and the keyboard went nowhere, calls
 * `recover` with that element (detached, so `closest` still finds what it was in). Same rule as Creative's keepFocus.ts.
 */
export function useKeepFocus(scope: MutableRef<HTMLElement | null>, recover: (gone: Element) => void): void {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => { if (e.target instanceof Element && scope.current?.contains(e.target)) last.current = e.target; };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [scope]);
  useEffect(() => {
    const gone = last.current;
    if (!gone || gone.isConnected || !lost() || !document.hasFocus()) return;
    last.current = null;
    recover(gone);
  });
}

/** For a panel that opens over the page: when it closes with the keyboard still in it, what had the keyboard gets it back. */
export function useGiveBack(panel: MutableRef<HTMLElement | null>): void {
  const opener = useRef(document.activeElement);
  useEffect(() => {
    const el = panel.current;
    return () => {
      const from = opener.current;
      if ((lost() || el?.contains(document.activeElement)) && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, []);
}

/**
 * The row of open files. One Tab stop, on the open file until the arrows move it (they move the keyboard, not the file:
 * Enter opens); Home and End go to the ends, Delete closes. `props` go on the row, whose tabs carry `data-tab`.
 */
export function useTabRow(paths: readonly string[], active: string | null, close: (path: string) => void) {
  const [at, setAt] = useState<string | null>(null);
  const stop = at !== null && paths.includes(at) ? at : active !== null && paths.includes(active) ? active : paths[0];
  const pathOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-tab]")?.dataset.tab : undefined);
  const props = {
    onFocusIn: (e: JSX.TargetedFocusEvent<HTMLElement>) => { const p = pathOf(e.target); if (p !== undefined) setAt(p); },
    onFocusOut: (e: JSX.TargetedFocusEvent<HTMLElement>) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setAt(null); },
    onKeyDown: (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const path = pathOf(e.target), i = path === undefined ? -1 : paths.indexOf(path);
      if (i < 0 || path === undefined) return;
      const n = paths.length;
      const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
      if (to < 0 && e.key !== "Delete") return;
      e.preventDefault();
      if (to < 0) close(path);
      else e.currentTarget.querySelectorAll<HTMLElement>("[data-tab]:not([data-exit]) button.name")[to]?.focus();
    },
  };
  return { props, tabIndex: (path: string): 0 | -1 => (path === stop ? 0 : -1) };
}
