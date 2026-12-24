// A long list is one stop for Tab, not one for every button in it. Tab comes to the row the keyboard was on last, else the first,
// and goes through that row's own buttons; the arrow keys go from row to row.
import { listStep } from "./keys";
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** `ref`: what holds the lists, there from the first render. A row is an item of a list with a `data-col` control in it;
 *  a button in it marked `data-off` is reached with the arrow keys alone. */
export function useRowStops(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const last = new WeakMap<Element, Element>();
    const set = () => {
      for (const list of box.querySelectorAll("ul, ol")) {
        const rows = [...list.children].filter((li) => li.querySelector("[data-col]"));
        const was = last.get(list), stop = was && rows.includes(was) ? was : rows[0];
        for (const li of rows) for (const b of li.querySelectorAll<HTMLElement>("button, input")) { const to = li === stop && !("off" in b.dataset) ? 0 : -1; if (b.tabIndex !== to) b.tabIndex = to; }
      }
    };
    const follow = (e: FocusEvent) => {
      const li = (e.target as HTMLElement).closest("li");
      if (li?.parentElement && last.get(li.parentElement) !== li) { last.set(li.parentElement, li); set(); }
    };
    set();
    box.addEventListener("focusin", follow);
    const watch = new MutationObserver(set);
    watch.observe(box, { childList: true, subtree: true });
    return () => { box.removeEventListener("focusin", follow); watch.disconnect(); };
  }, []);
}

/** For focus that a key moved: WebKit draws no ring by itself when the last press in the list was with the pointer. (`focusVisible` is
 *  newer than TypeScript's DOM types; a browser without it ignores the option.) */
export const BY_KEY = { focusVisible: true } as FocusOptions;

/** Up and Down go to the same control of the row above or below, Home and End to the first and last row. */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0 && li.querySelector("[data-col]"));
  const to = rows[listStep(e.key, rows.indexOf(row), rows.length) ?? -1];
  if (!to || to === row) return;
  const target = to.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? to.querySelector<HTMLElement>("[data-col]");
  e.preventDefault();
  (target?.matches("button") ? target : target?.querySelector<HTMLElement>("button"))?.focus(BY_KEY);
}
