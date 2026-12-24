import { listStep } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}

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
    if (!back || back === document.body || !(focusFell() || document.activeElement?.matches(":disabled"))) return;
    const can = back instanceof HTMLElement && back.isConnected && !back.matches(":disabled");
    (can ? back : to?.())?.focus({ preventScroll: true });
  }, [busy]);
}

/**
 * The rows of a list are one Tab stop: the arrow keys walk them, Home and End go to the ends. ArrowDown in a field of the same
 * box goes to the first row, ArrowUp on the first row back to it. Set on every draw of the component that draws the rows.
 */
export function useRowKeys(box: RefObject<HTMLElement>, rows: string): { onKeyDown: (e: KeyboardEvent) => void; onFocusCapture: (e: FocusEvent) => void } {
  const stop = useRef<Element | null>(null);
  const all = () => [...box.current?.querySelectorAll<HTMLElement>(rows) ?? []].filter((r) => !r.matches(":disabled"));
  const put = (to: Element | null) => {
    const list = all();
    const at = list.find((r) => r === to) ?? list.find((r) => r.matches('[aria-current="true"]')) ?? list[0] ?? null;
    stop.current = at;
    for (const r of list) r.tabIndex = r === at ? 0 : -1;
  };
  useLayoutEffect(() => put(stop.current));
  return {
    onFocusCapture: (e) => { if (e.target instanceof Element && e.target.matches(rows)) put(e.target); },
    onKeyDown: (e) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof HTMLElement)) return;
      const list = all(), at = list.indexOf(e.target), typing = e.target.matches("input");
      if (at < 0 && !(typing && e.key === "ArrowDown")) return;
      const to = typing ? 0 : listStep(e.key, at, list.length);
      if (to === null) return;
      e.preventDefault();
      if (to === at && e.key === "ArrowUp") box.current?.querySelector<HTMLElement>("input")?.focus();
      else list[to]?.focus();
    },
  };
}
