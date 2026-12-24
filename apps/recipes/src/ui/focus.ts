import { listStep, reducedMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Focus was in something that has just gone: it is on the page itself, where the next Tab would start from the top. */
export function focusFell(): boolean {
  const at = document.activeElement;
  return document.hasFocus() && (!at || at === document.body);
}

/** A press takes its own button away: focus goes to the first button left there, `where`. `offers`: what can be pressed now. */
export function useFocusStays(offers: string, where: string): void {
  const was = useRef(offers);
  useLayoutEffect(() => { if (was.current && was.current !== offers && focusFell()) document.querySelector<HTMLElement>(where)?.focus({ preventScroll: true }); was.current = offers; }, [offers]);
}

/** Scroll what just arrived to the top of what it scrolls in, or only as far as it needs. Still where the person asks for less motion. */
export function bringIntoView(el: Element | null | undefined): void {
  el?.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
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
 * The rows of a list to choose from are one Tab stop: the arrow keys walk them, Home and End go to the ends. ArrowDown in the
 * list's own search goes to the first row, ArrowUp on the first row back to it. For a box drawn anew with its rows.
 */
export function useRowKeys(box: RefObject<HTMLElement>, rows: string): { onKeyDown: (e: KeyboardEvent) => void; onFocusCapture: (e: FocusEvent) => void } {
  const stop = useRef<Element | null>(null);
  const all = () => [...box.current?.querySelectorAll<HTMLElement>(rows) ?? []].filter((r) => !r.matches(":disabled"));
  const put = (to?: Element | null) => {
    const list = all();
    const at = list.find((r) => r === (to ?? stop.current)) ?? list.find((r) => r.matches('[aria-pressed="true"]')) ?? list[0] ?? null;
    stop.current = at;
    for (const r of list) r.tabIndex = r === at ? 0 : -1;
  };
  // The rows come and go with what is read and typed.
  useLayoutEffect(() => {
    put();
    if (!box.current || typeof MutationObserver === "undefined") return;
    const watch = new MutationObserver(() => put());
    watch.observe(box.current, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);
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
