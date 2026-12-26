// The keyboard keeps its place on the board. A card that moves to another column is drawn anew there, a deleted card and
// the "Add task" form go away, and "Undo", "Clear filters" and "Show all tasks" leave with what they did: the browser then
// drops the keyboard to the page, and the next Tab starts from the top. This puts it back where the person was working:
// on the same card, on the next one when it is gone, or on the control the form or the button came from. Focus that is
// somewhere, and a window that does not have the keyboard, are left alone.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { RefObject } from "preact";

/** What had the keyboard, and the part of the board it was in, read while it was still there. */
interface Place { el: Element; zone: "add" | "filters" | "no-match" | null; column: Element | null }
interface CardPlace { id: string; near: string[] }

/** How many frames a card is looked for while its view loads (about two seconds). */
const LOOK_FRAMES = 120;

const cards = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>("[data-task]")];
const usable = (el: HTMLElement | null | undefined): el is HTMLElement => !!el?.isConnected && !el.closest("[hidden], [inert]");

/** Follows what has the keyboard inside `root`, and brings it back after a render that took it away. */
export function useKeepPlace(root: RefObject<HTMLElement>): void {
  const last = useRef<Place | null>(null);
  const card = useRef<CardPlace | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => {
      const t = e.target, box = root.current;
      if (!(t instanceof Element) || !box?.contains(t)) return;
      // The small add box (Q) gives the keyboard back itself: to nothing, when nothing had it, so Q opens it again.
      if (t.closest(".qc-box")) return;
      // The bar of picked tasks and its menus look after the keyboard themselves.
      if (t.closest(".sel-bar")) { last.current = null; return; }
      const lost = last.current;
      last.current = {
        el: t, column: t.closest(".col"),
        zone: t.closest(".quick") ? "add" : t.closest(".tb-filters, .tb-clear") ? "filters" : t.closest(".tb-nomatch") ? "no-match" : null,
      };
      const id = t.closest<HTMLElement>("[data-task], .task-wrap")?.querySelector<HTMLElement>("[data-task]")?.dataset.task
        ?? (t as HTMLElement).dataset.task ?? t.closest<HTMLElement>("[data-undo]")?.dataset.undo;
      if (!id) return;
      // A sheet that closes after its card moved to another column finds the card it was opened from gone, and gives the keyboard
      // to the one that followed it. The card itself is still on the board: the keyboard goes there.
      const was = card.current, from = lost?.el;
      if (was && from && !from.isConnected && from.matches("[data-task]") && was.id !== id && was.near.includes(id)) {
        const same = cards(box).find((n) => n.dataset.task === was.id && usable(n));
        // Once the sheet has finished handing over, which may try more than one control.
        if (same) { last.current = lost; queueMicrotask(() => same.focus()); return; }
      }
      // The cards after this one, then the ones before it, nearest first: where to go when it is gone.
      const ids = cards(t.closest(".col") ?? box).map((n) => n.dataset.task ?? ""), i = ids.indexOf(id);
      card.current = { id, near: [...ids.slice(i + 1), ...ids.slice(0, Math.max(0, i)).reverse()] };
    };
    document.addEventListener("focusin", on, true);
    return () => document.removeEventListener("focusin", on, true);
  }, [root]);
  const again = useRef(0);
  useEffect(() => () => cancelAnimationFrame(again.current), []);
  useEffect(() => {
    cancelAnimationFrame(again.current);
    // Another view may still be loading its part: the card is looked for again for a moment, while nothing has the keyboard.
    const recover = (tries: number) => {
      const box = root.current, lost = last.current, doc = box?.ownerDocument;
      if (!box || !doc || !lost || usable(lost.el as HTMLElement)) return;
      // A Labs view covers the board and keeps the keyboard itself: not to a card behind it.
      if (box.querySelector(".tb-lab")) return;
      const at = doc.activeElement;
      if (at && at !== doc.body && at !== doc.documentElement && at !== lost.el) return;
      if (!doc.hasFocus()) return;
      const find = (sel: string) => [...box.querySelectorAll<HTMLElement>(sel)].find(usable);
      const byId = (id: string) => cards(box).find((n) => n.dataset.task === id && usable(n));
      const search = '.tb-find input[type="search"]', { zone, column } = lost, was = card.current;
      if (!zone && was && tries > 0 && !cards(box).some(usable)) { again.current = requestAnimationFrame(() => recover(tries - 1)); return; }
      last.current = null;
      const to = zone === "add" ? (column?.isConnected ? column.querySelector<HTMLElement>(".col-add") : null) ?? find(".tb-head .btn.primary")
        : zone === "filters" ? find(".tb-bar > .btn[aria-expanded]")
        : zone === "no-match" ? find(search)
        : (was && (byId(was.id) ?? was.near.map(byId).find(Boolean))) ?? find(".col-add") ?? find(search);
      to?.focus();
    };
    recover(LOOK_FRAMES);
  });
}

/**
 * For a list whose rows are moved and removed by buttons in them: `focusAfter(pick)` gives the keyboard to what `pick`
 * finds once the change is drawn, so the same button can be pressed again and a removed row hands over to its neighbour.
 */
export function useFocusAfter(): (pick: () => HTMLElement | null | undefined) => void {
  const next = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useLayoutEffect(() => {
    const pick = next.current;
    next.current = null;
    pick?.()?.focus();
  });
  return (pick) => { next.current = pick; };
}
