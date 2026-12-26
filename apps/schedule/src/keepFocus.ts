// Keyboard focus stays with the person when what had it goes away: an event moved to another day (Alt+arrows) or deleted from
// its dialog is drawn anew or gone, "Today" goes once today shows, and a day opened from the month takes the month with it.
// Then focus lands on the same event where it is now, else on what took its place in that day, else on the view switch.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

interface Was { el: HTMLElement; event?: string; day?: string; at: number; group: Element | null; /** In Fit my tasks: the panel, the list of the row, the row's place in it and the button's in the row. */ fit?: { panel: HTMLElement; list: Element | null; row: number; button: number } }

const cardsIn = (el: ParentNode): HTMLElement[] => [...el.querySelectorAll<HTMLElement>("button[data-event]")];
const dayOf = (el: Element): string | undefined => el.closest<HTMLElement>("[data-day]")?.dataset.day;
const free = (): boolean => { const a = document.activeElement; return !a || a === document.body; };
/** How far apart two `YYYY-MM-DD` days are, for the nearest repeat of a series. */
const apart = (a = "", b = ""): number => Math.abs(Date.parse(a) - Date.parse(b)) || 0;

/** The controls of a row or a panel that are on now, in order. */
const controls = (el: ParentNode): HTMLElement[] => [...el.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled])")];
const fitPlace = (el: HTMLElement): Was["fit"] => {
  const panel = el.closest<HTMLElement>(".fit-panel"), row = el.closest(".fit-body li"), list = row?.parentElement ?? null;
  return panel ? { panel, list, row: row && list ? [...list.children].indexOf(row) : 0, button: row ? controls(row).indexOf(el) : 0 } : undefined;
};

function landing(root: HTMLElement, was: Was): HTMLElement | null {
  if (was.fit?.panel.isConnected) {
    const { panel, list, row, button } = was.fit;
    const rows = list?.isConnected ? [...list.children] : [];
    const next = rows[Math.min(row, rows.length - 1)];
    // All of them are off while what was pressed is written: the next draw tries again.
    if (panel.querySelector(":scope button[disabled]") && next && !controls(next).length) return null;
    return (next ? controls(next)[button] ?? controls(next)[0] : undefined) ?? controls(panel.querySelector(".fit-body") ?? panel)[0] ?? panel;
  }
  if (was.event) {
    const same = cardsIn(root).filter((c) => c.dataset.event === was.event).sort((a, b) => apart(dayOf(a), was.day) - apart(dayOf(b), was.day))[0];
    if (same) return same;
  }
  if (was.day) {
    const day = root.querySelector<HTMLElement>(`[data-day="${was.day}"]`);
    const cards = day ? cardsIn(day) : [];
    const next = cards[Math.min(was.at, cards.length - 1)] ?? day?.querySelector<HTMLElement>("button");
    if (next) return next;
  }
  if (was.group?.isConnected) return [...was.group.querySelectorAll<HTMLElement>("button:not([disabled])")].pop() ?? null;
  return root.querySelector<HTMLElement>('.bar [role="tab"][aria-selected="true"]');
}

/** Call once in the app: after each draw, focus that fell to the page is put back near where it was in `root`. */
export function useKeepFocus(root: RefObject<HTMLElement>): void {
  const last = useRef<Was | null>(null);
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      // A dialog or a menu gives focus back to its opener by itself; the opener is what is remembered.
      if (!(el instanceof HTMLElement) || !root.current?.contains(el) || el.closest('[role="dialog"], [role="menu"]')) return;
      const day = el.closest("[data-day]");
      last.current = { el, event: el.dataset.event, day: dayOf(el), at: day ? Math.max(0, cardsIn(day).indexOf(el)) : 0, group: el.closest(".bar .group"), fit: fitPlace(el) };
    };
    // A press on empty ground lets go of focus on purpose.
    const onPointerDown = () => { last.current = null; };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => { document.removeEventListener("focusin", onFocusIn); document.removeEventListener("pointerdown", onPointerDown, true); };
  }, []);
  useLayoutEffect(() => {
    const was = last.current, box = root.current;
    // `hasFocus`: the person may have gone on to the shell round this frame, which also leaves the page without focus here.
    if (!was || !box || !free() || !document.hasFocus() || box.querySelector('[role="dialog"]')) return;
    // Still there: it was only moved among its neighbours as they were put in order, which takes focus away too.
    const to = was.el.isConnected ? was.el : landing(box, was);
    if (!was.el.isConnected && to) last.current = null;
    to?.focus();
  });
}
