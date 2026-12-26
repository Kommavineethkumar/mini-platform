// The keyboard in the calendar. The days are one Tab stop and the arrows go between them; Enter goes into a day, where Up and Down go
// from card to card and Escape comes back out. Alt with an arrow moves the card itself, a day or a week.
import { monthsOn, type Mode, spanOf } from "./months";

export interface KeyActs {
  mode: Mode; day: number;
  /** To another day, with the keyboard. */
  go(day: number): void;
  /** The first card of the day, or its "+". False when there is nothing to go to. */
  into(): boolean;
  move(row: number, by: number): void;
  menu(row: number, el: HTMLElement): void;
}
const ARROWS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
export const paged = (day: number, mode: Mode, by: number): number => (mode === "week" ? day + 7 * by : monthsOn(day, by));

export function onKeys(e: KeyboardEvent, a: KeyActs): void {
  const at = e.target as HTMLElement, stop = at.closest<HTMLElement>("[data-stop]"), cell = at.closest<HTMLElement>("[data-day]"), row = stop?.dataset.row === undefined ? -1 : Number(stop.dataset.row), by = ARROWS[e.key];
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || (!stop && at !== cell)) return;
  const done = (): void => { e.preventDefault(); e.stopPropagation(); };
  if (e.altKey) { if (by && row >= 0) { done(); a.move(row, by); } return; }
  if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { if (row >= 0 && stop) { done(); a.menu(row, stop); } return; }
  if (e.key === "PageUp" || e.key === "PageDown") { done(); a.go(paged(a.day, a.mode, e.key === "PageUp" ? -1 : 1)); return; }
  if (stop) {
    if (e.key === "Escape") { done(); a.go(a.day); return; }
    if (by === 7 || by === -7) {
      const all = [...(stop.closest("[data-of]")?.querySelectorAll<HTMLElement>("[data-stop]") ?? [])], next = all[all.indexOf(stop) + Math.sign(by)];
      done();
      if (next) next.focus(); else if (by < 0) a.go(a.day);
    } else if (by && stop.closest("[data-day]")) { done(); a.go(a.day + by); }
    return;
  }
  if (by) { done(); a.go(a.day + by); }
  else if (e.key === "Home" || e.key === "End") { const [from, to] = spanOf(a.day, "week"); done(); a.go(e.key === "Home" ? from : to); }
  else if ((e.key === "Enter" || e.key === " ") && a.into()) done();
}
