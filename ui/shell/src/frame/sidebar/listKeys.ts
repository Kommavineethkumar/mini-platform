// More of the keys a list has everywhere else, for the sidebar's (rows.tsx `onListKey` calls these after the arrows): type the first
// letters of a name to go to it, Left from a row to the heading it stands under and Right from an open heading to its first row, and
// Delete to close the row the keyboard is on, with the same Undo as its ×.
import { createTypeahead, matchTypeahead, typeaheadChar } from "@mini/kit";
import { labProjects } from "../../state/labSignals";
import { closeOpenApp, openRows } from "../../state/openApps";
import { pickedRows } from "../../state/makeStack";
import { sidebarLayoutEntries } from "../../state/sidebar";
import { formatChord } from "../../state/shortcutsModel";
import { shortcutOs } from "../../state/shortcuts";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { canCloseRow, closeRow } from "./closeUndo";
import { sbKeyLift } from "./dnd";
import { focusStop, stopAt } from "./listStops";
import { closeRows, pickedWith } from "./pickedActs";

const typed = createTypeahead();
/** A query is still being typed: a letter that is a shortcut on its own is then one more letter. */
let until = 0;
const TYPING_MS = 500;

/** The name a stop shows, without what else its row says (its site, its count, its state). */
const nameOf = (el: HTMLElement): string =>
  (el.matches(".t") ? el : el.querySelector(".t, .nm, .sb-inbox-text > span, .grow") ?? el).textContent ?? "";

/** Type to go to a name, as in a file list. Answers whether the key was taken: a letter no name starts with goes on to whoever else listens. */
export function typeToRow(ev: KeyboardEvent, stops: readonly HTMLElement[], at: HTMLElement): boolean {
  const ch = typeaheadChar(ev);
  if (ch === null || ev.repeat || sbKeyLift.peek()) return false;
  const now = Date.now(), going = now < until;
  // P is "Add to project" on a row, while projects are on (Projects.tsx `projectRowKey`).
  if (!going && labProjects.peek() && ch.toLowerCase() === "p" && at.closest("[data-entry]")) return false;
  const to = matchTypeahead(stops.map(nameOf), typed.push(ch), stops.indexOf(at));
  if (to < 0 && !going) { typed.reset(); return false; }
  until = now + TYPING_MS;
  ev.preventDefault();
  if (to >= 0) { focusStop(stops[to]); stops[to]?.scrollIntoView?.({ block: "nearest" }); }
  return true;
}

/** A stop that holds the rows after it, and is open. */
const opened = (el: HTMLElement): boolean =>
  (el.hasAttribute("aria-expanded") ? el : el.closest(".sb-item")?.querySelector("button.sb-disc[aria-expanded]"))?.getAttribute("aria-expanded") === "true";
const level = (el: HTMLElement): number => Number(el.closest<HTMLElement>(".sb-item")?.style.getPropertyValue("--l") || 0);
/** Not a row: a section, a group or the Later line, which every row after it is under until the next one. */
const heading = (el: HTMLElement): boolean => !el.closest(".sb-item");

/** The open row or heading a stop stands under, or null at the top. */
export function parentStop(stops: readonly HTMLElement[], at: HTMLElement): HTMLElement | null {
  if (heading(at)) return null;
  const box = at.closest(".sb-appitems");
  for (let i = stops.indexOf(at) - 1; i >= 0; i--) {
    const el = stops[i] as HTMLElement;
    if (heading(el)) return opened(el) ? el : null;
    // The rows of an open app are in a box of their own under its row, however deep each of them is.
    if (box && !box.contains(el)) return opened(el) ? el : null;
    if (level(el) < level(at) && opened(el)) return el;
  }
  return null;
}

/** Left and Right where nothing folds or unfolds: out to the heading, and in to the first row under it. */
export function stepTree(ev: KeyboardEvent, stops: readonly HTMLElement[], at: HTMLElement): boolean {
  const next = stops[stops.indexOf(at) + 1];
  const to = ev.key === "ArrowLeft" ? parentStop(stops, at) : opened(at) && next && parentStop(stops, next) === at ? next : null;
  if (!to) return false;
  ev.preventDefault();
  focusStop(to);
  return true;
}

const MAC = shortcutOs === "mac";
/** The key that closes a row: Delete, and on a Mac the key of that name, which the browser calls Backspace. */
const isCloseKey = (ev: KeyboardEvent): boolean => ev.key === "Delete" || (MAC && ev.key === "Backspace");
/** How a menu writes it. */
export const CLOSE_KEY_SHOWN = formatChord(MAC ? "Backspace" : "Delete", shortcutOs);

/** Delete closes the row the keyboard is on (all of the picked tabs, from one of them), or the open app of its row. */
export function closeAtKey(ev: KeyboardEvent, at: HTMLElement): boolean {
  if (!isCloseKey(ev) || ev.repeat || sbKeyLift.peek() || ev.target !== stopAt(at)) return false;
  const app = at.closest<HTMLElement>("[data-open-app]")?.dataset.openApp;
  if (app && openRows.peek().some((r) => r.appId === app)) { ev.preventDefault(); closeOpenApp(app); return true; }
  const key = at.closest<HTMLElement>("[data-entry]")?.dataset.entry;
  const list = sidebarLayoutEntries.peek();
  const e: SbEntry | undefined = key ? list.find((x) => keyOf(x) === key) : undefined;
  if (!e || !canCloseRow(e)) return false;
  ev.preventDefault();
  const many = pickedWith(e, list, pickedRows.peek());
  if (many) void closeRows(many); else void closeRow(e);
  return true;
}
export const resetTypingForTest = (): void => { typed.reset(); until = 0; };
