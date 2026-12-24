// My sets, the shell's side (the model is state/mySets.ts): switch the sidebar to a set, keep, rename, update and remove one, each with
// one Undo that says what became of the widgets that were there, and bring a set at the times the person gave it. Everything is one
// save with the sidebar's list, in the core settings (state/widgets.ts `saveMySets`).
import { effect, signal, untracked } from "@preact/signals";
import { lockedNow, presenting } from "./audience";
import {
  follows, freeSetName, keepSet, keptAs, putBackSet, removeSet, renameSet, setsFull, setWhen, showingSet, switchSet, turnSets, undoSwitch, updateSet, whenWords,
  MY_SET_MIN_WIDGETS, MY_SETS_MAX, type MySets, type SetWhen, type Shown,
} from "./mySets";
import { unfold, WIDGETS_FOLD } from "./sidebar";
import { appById, toast } from "./store";
import { mySets, saveMySets, sidebarLoaded, sidebarStack, sidebarWidgets, widgetNow } from "./widgets";
import { addSidebarWidget, type SidebarWidget } from "./widgetsModel";

/** What the sidebar shows now. */
export const shownNow = (): Shown => ({ items: sidebarWidgets.value, one: sidebarStack.value });
const peekShown = (): Shown => ({ items: sidebarWidgets.peek(), one: sidebarStack.peek() });

/** The dialog that is open: a name for a new set, another name, or the times of one (frame/sidebar/WidgetSetDialogs.tsx). */
export type SetAsk = { kind: "keep" } | { kind: "rename" | "when"; id: string };
export const setAsk = signal<SetAsk | null>(null);

/** Minutes of the day in the person's clock: "9 AM", "8:30 AM", "09:00". */
export function clockWords(min: number): string {
  const d = new Date(2000, 0, 1, 0, min);
  const h24 = !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
  return d.toLocaleTimeString(undefined, { hour: "numeric", ...(min % 60 || h24 ? { minute: "2-digit" } : {}) });
}
export const setWhenWords = (w: SetWhen): string => whenWords(w, clockWords);

/** The sidebar holds something worth keeping: two widgets or more of apps that are here. */
export const canKeepNow = (): boolean => sidebarWidgets.value.filter((w) => appById.value.has(w.app)).length >= MY_SET_MIN_WIDGETS;
/** These widgets are one of the person's own sets already. */
export const keptNow = (): boolean => { const s = keptAs(mySets.value, shownNow()); return !!s && !s.auto; };
/** Sets have a place on screen: there is one, or there is something to keep. */
export const setsApply = (): boolean => mySets.value.sets.length > 0 || canKeepNow();
export const FULL_WORDS = `You have ${MY_SETS_MAX} sets. Remove one to keep another.`;

/** Put back the list from before, with what was added since after it. */
function undoShow(wasSets: MySets, was: Shown, afterSets: MySets, after: Shown): void {
  const now = peekShown();
  const since = now.items.filter((w) => !after.items.some((x) => x.id === w.id));
  const items = since.reduce((list: SidebarWidget[], { id: _id, ...w }) => addSidebarWidget(list, w), was.items);
  saveMySets(undoSwitch(wasSets, afterSets, mySets.peek()), { items, one: was.one });
}

/** Show a set in the sidebar, in place of what is there. */
export function showSet(id: string): boolean {
  const wasSets = mySets.peek(), was = peekShown();
  const r = switchSet(wasSets, was, id);
  if (!r) return false;
  unfold(WIDGETS_FOLD);
  saveMySets(r.state, r.show);
  const after = mySets.peek();
  const kept = r.kept ? ` What was there is kept as ${r.kept.name}${r.lost ? `, in place of ${r.lost}` : ""}.` : "";
  toast(`${r.set.name} is in the sidebar.${kept}`, { undo: true, action: "Undo", onAction: () => undoShow(wasSets, was, after, r.show) });
  return true;
}

/** Keep what the sidebar shows as a set of the person's. */
export function keepShown(name: string): void {
  const next = keepSet(mySets.peek(), peekShown(), name, true);
  if (next === mySets.peek()) return;
  saveMySets(next);
  toast(`${next.sets[next.sets.length - 1]?.name} is kept. Show it again from the widget gallery or a widget's menu.`);
}
/** Keep a ready-made set as one of the person's, without showing it. */
export function keepReadyMade(title: string, items: SidebarWidget[]): void {
  const was = mySets.peek();
  const next = keepSet(was, { items, one: false }, freeSetName(was, title), false);
  const set = next.sets[next.sets.length - 1];
  if (next === was || !set) { toast(FULL_WORDS); return; }
  saveMySets(next);
  toast(`${set.name} is kept in your sets`, { action: "Show it", onAction: () => { showSet(set.id); } });
}
export const renameMySet = (id: string, name: string): void => saveMySets(renameSet(mySets.peek(), id, name));

/** Make a set what the sidebar shows now. */
export function updateToShown(id: string): void {
  const was = mySets.peek().sets.find((x) => x.id === id), on = mySets.peek().on;
  if (!was) return;
  saveMySets(updateSet(mySets.peek(), id, peekShown()));
  toast(`${was.name} is now what your sidebar shows`, { undo: true, action: "Undo", onAction: () => {
    const now = mySets.peek();
    saveMySets({ ...now, ...(on ? { on } : {}), sets: now.sets.map((x) => (x.id === id ? { ...x, items: was.items, one: was.one } : x)) });
  } });
}
/** Remove a set. The sidebar stays as it is. */
export function removeMySet(id: string): void {
  const was = mySets.peek(), index = was.sets.findIndex((x) => x.id === id), set = was.sets[index];
  if (!set) return;
  saveMySets(removeSet(was, id));
  toast(`${set.name} removed. Your sidebar is as it was.`, { undo: true, action: "Undo", onAction: () => saveMySets(putBackSet(mySets.peek(), set, index, was)) });
}
export function saveWhen(id: string, when: SetWhen | null): void {
  saveMySets(setWhen(mySets.peek(), id, when, Date.now()));
}
/** The set is on screen and nothing says what follows it, so it stays when its time is over. */
export function staysAfter(id: string): boolean {
  const s = mySets.value;
  return showingSet(s, shownNow())?.set.id === id && !s.back;
}

// ---------------------------------------------------------------- by itself

/** The person is on the widgets: pointer, keyboard or typed words. Nothing is changed under them. */
function inUse(): boolean {
  const el = typeof document === "undefined" ? null : document.querySelector(".sb-widgets");
  if (!el) return false;
  return el.matches(":hover") || el.contains(document.activeElement) || [...el.querySelectorAll("input")].some((i) => i.value.trim() !== "");
}
/** Ask the clock once. Nothing changes while Mini is locked or presenting: it is asked again after. */
export function askTheClock(now = Date.now()): void {
  const wasSets = mySets.peek();
  if (!sidebarLoaded.peek() || lockedNow.peek() || presenting.peek() || !(wasSets.turn || wasSets.sets.some((x) => x.when))) return;
  const was = peekShown();
  const t = turnSets(wasSets, was, now);
  if (!t) return;
  if (!t.show) { saveMySets(t.state); return; }
  if (inUse()) return;
  saveMySets(t.state, t.show);
  const after = mySets.peek(), show = t.show;
  const why = !t.ended && t.set?.when ? `${t.set.name} is in the sidebar, as you set: ${setWhenWords(t.set.when)}.` : "Your sidebar is back to the widgets from before.";
  toast(why, { undo: true, action: "Undo", onAction: () => undoShow(wasSets, was, after, show) });
}
/** While the sidebar's widgets are on screen: once now, then with the clock that keeps "Updated 14 min ago" honest. */
export const watchSetTimes = (): (() => void) => effect(() => {
  void widgetNow.value; void lockedNow.value; void presenting.value; void sidebarLoaded.value;
  untracked(() => askTheClock());
});

export { follows, setsFull };
