// A long list of rows that each hold a button or two (a switch for every app, a Record for every command) is one stop for Tab, not one
// for every button in it. Tab comes to the row the keyboard was on last, else the first, and goes through that row's own controls. Up
// and Down go to the same control of the next row, Home and End to the first and last row. A list whose rows are the button itself
// uses `stepRows` (rowKeys.ts).
import { listStep } from "@mini/kit";
import { useEffect } from "preact/hooks";

/** A list no longer than this keeps a stop for every control, as the settings around it do. */
export const STOPS_FROM = 8;

/** On a control that is no Tab stop only because the keyboard is on another row: it can still be given the keyboard (keepPlace.ts). */
export const ROW_OFF = "data-row-off";

const CONTROLS = "button, summary, a[href]";
/** A row with something to type in or choose from needs the arrow keys itself: it is left as it is. */
const FIELDS = "input, select, textarea, [contenteditable]";

/** The control of another row that stands for `b`: of the same look, counted from the end, since what a row lacks is at its start. */
function twin(b: HTMLElement, from: readonly HTMLElement[], to: readonly HTMLElement[]): HTMLElement | undefined {
  const like = (list: readonly HTMLElement[]) => list.filter((x) => x.tagName === b.tagName && x.className === b.className);
  const mine = like(from), theirs = like(to);
  return theirs[theirs.length - (mine.length - mine.indexOf(b))] ?? theirs[0];
}

/** `box` gives what holds the rows, `rows` a selector for them. `on` false (a short list) leaves every Tab stop alone. */
export function useRowStops(box: () => HTMLElement | null | undefined, rows: string, on: boolean): void {
  useEffect(() => {
    const root = on ? box() : null;
    if (!root) return;
    const mine = new Set<HTMLElement>();
    // "Show all" has put the keyboard on a row already.
    const now = document.activeElement?.closest<HTMLElement>(rows);
    let last: HTMLElement | null = now && root.contains(now) ? now : null, place = 0;
    const plain = (b: HTMLElement) => { if (mine.delete(b)) { b.removeAttribute("tabindex"); b.removeAttribute(ROW_OFF); } };
    const controls = (row: Element) => [...row.querySelectorAll<HTMLElement>(CONTROLS)].filter((b) => mine.has(b) || b.getAttribute("tabindex") !== "-1");
    const usable = (row: Element) => controls(row).filter((b) => !(b as HTMLButtonElement).disabled);
    const list = () => [...root.querySelectorAll<HTMLElement>(rows)].filter((r) => {
      if (!r.querySelector(FIELDS)) return true;
      for (const b of r.querySelectorAll<HTMLElement>(CONTROLS)) plain(b);
      return false;
    });
    const set = () => {
      for (const b of mine) if (!root.contains(b)) mine.delete(b);
      const all = list(), at = last ? all.indexOf(last) : -1;
      if (at >= 0) place = at;
      // The row it was on is gone: the one that took its place is next.
      const near = all[Math.min(place, all.length - 1)];
      const stop = [last && at >= 0 ? last : near, ...all].find((r) => r && usable(r).length > 0) ?? near;
      for (const r of all) for (const b of controls(r)) if (r === stop) plain(b); else if (!mine.has(b) || b.tabIndex !== -1) { mine.add(b); b.tabIndex = -1; b.setAttribute(ROW_OFF, ""); }
    };
    const follow = (e: FocusEvent) => { const r = (e.target as HTMLElement).closest<HTMLElement>(rows); if (r && r !== last && root.contains(r)) { last = r; set(); } };
    const move = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      const all = list(), b = e.target as HTMLElement, at = all.findIndex((r) => r.contains(b)), row = all[at], here = row ? controls(row) : [];
      const to = here.includes(b) ? listStep(e.key, at, all.length) : null;
      if (to === null) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" || e.key === "Home" ? 1 : -1;
      // A row where nothing can be pressed now is passed over.
      for (let i = to, r = all[i]; r && i !== at; i += step, r = all[i]) {
        const can = usable(r);
        if (!can.length) continue;
        (twin(b, here, can) ?? can[0])?.focus();
        return;
      }
    };
    set();
    root.addEventListener("focusin", follow);
    root.addEventListener("keydown", move);
    const watch = new MutationObserver(set);
    watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      watch.disconnect();
      root.removeEventListener("focusin", follow);
      root.removeEventListener("keydown", move);
      for (const b of [...mine]) plain(b);
    };
  }, [on]);
}
