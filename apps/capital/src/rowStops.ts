// A long list of rows is one stop for Tab, not one for every button in it. Tab comes to the row the keyboard was on last, else the
// first, and goes through that row's own buttons; the arrow keys go from row to row, Home and End to the first and last.
import { listStep } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

/** The rows in `box`: not the picture of one that is fading out, and not one that is being edited, which is a form. */
const rowsIn = (box: ParentNode): HTMLElement[] => [...box.querySelectorAll<HTMLElement>("article.cap-row:not([inert])")].filter((r) => r.querySelector(".row-acts button"));
const buttonsOf = (row: HTMLElement): HTMLElement[] => [...row.querySelectorAll<HTMLElement>(".row-acts button")];

/** For focus that a key moved: WebKit draws no ring by itself when the last press was with the pointer. (`focusVisible` is newer than
 *  TypeScript's DOM types; a browser without it ignores the option.) */
export const BY_KEY = { focusVisible: true } as FocusOptions;
/** Down alone, in a search box: on to the first thing it found. */
export const isPlainDown = (e: KeyboardEvent): boolean => e.key === "ArrowDown" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.isComposing;

/** `ref`: what holds the rows, there from the first render. */
export function useRowStops(ref: RefObject<HTMLElement>): void {
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    let last: HTMLElement | null = null;
    const set = () => {
      const rows = rowsIn(box), stop = last && rows.includes(last) ? last : rows[0];
      for (const r of rows) for (const b of buttonsOf(r)) { const to = r === stop ? 0 : -1; if (b.tabIndex !== to) b.tabIndex = to; }
    };
    const follow = (e: FocusEvent) => { const r = (e.target as HTMLElement).closest<HTMLElement>("article.cap-row"); if (r && r !== last) { last = r; set(); } };
    const move = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      const rows = rowsIn(box), at = rows.findIndex((r) => r.contains(e.target as Node));
      const from = rows[at], n = from ? buttonsOf(from).indexOf(e.target as HTMLElement) : -1, to = rows[listStep(e.key, at, rows.length) ?? -1];
      if (!from || n < 0 || !to) return;
      e.preventDefault();
      // The menu stays the menu: it is the last button of every row, and not every row has the one before it.
      const mine = buttonsOf(to);
      (n === buttonsOf(from).length - 1 ? mine.at(-1) : mine[0])?.focus();
    };
    set();
    box.addEventListener("focusin", follow);
    box.addEventListener("keydown", move);
    const watch = new MutationObserver(set);
    watch.observe(box, { childList: true, subtree: true });
    return () => { box.removeEventListener("focusin", follow); box.removeEventListener("keydown", move); watch.disconnect(); };
  }, []);
}
