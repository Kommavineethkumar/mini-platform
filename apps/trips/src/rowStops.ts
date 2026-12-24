// A long list is one stop for Tab, not one for every button in it. Tab comes to the row the keyboard was on last, else the first,
// and goes through that row's own buttons; the arrow keys go from row to row.
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** `ref`: what holds the lists, there from the first render. A row is an item of a list with a `data-col` control in it. */
export function useRowStops(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const last = new WeakMap<Element, Element>();
    const set = () => {
      for (const list of box.querySelectorAll("ul")) {
        const rows = [...list.children].filter((li) => li.querySelector("[data-col]"));
        const was = last.get(list), stop = was && rows.includes(was) ? was : rows[0];
        for (const li of rows) for (const b of li.querySelectorAll<HTMLElement>("button, input")) { const to = li === stop ? 0 : -1; if (b.tabIndex !== to) b.tabIndex = to; }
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
