// My sets, the shell's side (the model is state/mySets.ts): switch the sidebar to a set, keep, rename, update and remove one, each with
// one Undo that says what became of the widgets that were there, and bring a set at the times and in the project the person gave it.
// Everything is one save with the sidebar's list, in the core settings (state/widgets.ts `saveMySets`).
import { effect, signal, untracked } from "@preact/signals";
import { lockedNow, presenting } from "./audience";
import {
  follows, freeSetName, keepSet, keptAs, placeProject, putBackSet, removeSet, renameSet, sameShown, setProject, setsFull, setWhen, showingSet, switchSet, turnWidgets, undoSwitch, updateSet, whenWords,
  MY_SET_MIN_WIDGETS, MY_SETS_MAX, type MySet, type MySets, type SetWhen, type Shown,
} from "./mySets";
import { placeName, placeNow } from "./projectsStore";
import { unfold, WIDGETS_FOLD } from "./sidebar";
import { appById, dismissToast, toast } from "./store";
import { mySets, saveMySets, sidebarLoaded, sidebarStack, sidebarWidgets, widgetHere, widgetNow } from "./widgets";
import { addSidebarWidget, SIDEBAR_WIDGETS_MAX, type SidebarWidget } from "./widgetsModel";
import { windowSlot } from "./windowSlot";

/** What the sidebar shows now. */
export const shownNow = (): Shown => ({ items: sidebarWidgets.value, one: sidebarStack.value });
const peekShown = (): Shown => ({ items: sidebarWidgets.peek(), one: sidebarStack.peek() });

/** The dialog that is open: a name for a new set, another name, when one shows by itself, or a set for a project (frame/sidebar/WidgetSetDialogs.tsx). */
export type SetAsk = { kind: "keep" } | { kind: "rename" | "when"; id: string } | { kind: "project"; /** `placeKey` */ project: string };
export const setAsk = signal<SetAsk | null>(null);

/** Minutes of the day in the person's clock: "9 AM", "8:30 AM", "09:00". */
export function clockWords(min: number): string {
  const d = new Date(2000, 0, 1, 0, min);
  const h24 = !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
  return d.toLocaleTimeString(undefined, { hour: "numeric", ...(min % 60 || h24 ? { minute: "2-digit" } : {}) });
}
export const setWhenWords = (w: SetWhen): string => whenWords(w, clockWords);
/** When a set shows by itself, for its row: "9 AM to 6 PM on weekdays", "In Website". A project that is not in this workspace is left out. */
export function showsWords(s: MySet): string[] {
  const name = placeName(s.project);
  return [...(s.when ? [setWhenWords(s.when)] : []), ...(name ? [`In ${name}`] : [])];
}

/** The sidebar holds something worth keeping: two widgets or more of apps that are here. */
export const canKeepNow = (): boolean => sidebarWidgets.value.filter((w) => appById.value.has(w.app)).length >= MY_SET_MIN_WIDGETS;
/** These widgets are one of the person's own sets already. */
export const keptNow = (): boolean => { const s = keptAs(mySets.value, shownNow()); return !!s && !s.auto; };
/** Sets have a place on screen: there is one, or there is something to keep. */
export const setsApply = (): boolean => mySets.value.sets.length > 0 || canKeepNow();
export const FULL_WORDS = `You have ${MY_SETS_MAX} sets. Remove one to keep another.`;

/** A notice that names a set or a project: the person's own words, so a shorter one is shown while anyone else may be looking. */
const say = (text: string, o: Parameters<typeof toast>[1] = {}): number => toast(text, { private: true, ...o });
let lastSaid: number | undefined;
/** The sidebar shows another set. One notice for all of these: the one before it goes, so Undo is always for the last change. */
function sayShown(text: string, onAction: () => void): void {
  if (lastSaid !== undefined) dismissToast(lastSaid);
  lastSaid = say(text, { undo: true, action: "Undo", onAction });
}

/** Put back the list from before, with what was added since after it. */
function undoShow(wasSets: MySets, was: Shown, afterSets: MySets, after: Shown): void {
  const now = peekShown();
  const since = now.items.filter((w) => !after.items.some((x) => x.id === w.id));
  const items = since.reduce((list: SidebarWidget[], { id: _id, ...w }) => addSidebarWidget(list, w, SIDEBAR_WIDGETS_MAX, widgetHere), was.items);
  // A set that takes the changes made while it shows keeps the ones made in these seconds too.
  const sets = mySets.peek(), shown = sets.sets.find((x) => x.id === afterSets.on);
  const edited = shown && follows(shown) && sets.on === shown.id && now.items.length > 0 && !sameShown(now, after);
  const back = undoSwitch(wasSets, afterSets, sets);
  saveMySets(edited ? { ...back, sets: back.sets.map((x) => (x.id === shown.id ? { ...x, ...now } : x)) } : back, { items, one: was.one });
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
  sayShown(`${r.set.name} is in the sidebar.${kept}`, () => undoShow(wasSets, was, after, r.show));
  return true;
}

/** Keep what the sidebar shows as a set of the person's. */
export function keepShown(name: string): void {
  const next = keepSet(mySets.peek(), peekShown(), name, true);
  if (next === mySets.peek()) return;
  saveMySets(next);
  say(`${next.sets[next.sets.length - 1]?.name} is kept. Show it again from the widget gallery or a widget's menu.`);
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
  say(`${was.name} is now what your sidebar shows`, { undo: true, action: "Undo", onAction: () => {
    const now = mySets.peek();
    saveMySets({ ...now, ...(on ? { on } : {}), sets: now.sets.map((x) => (x.id === id ? { ...x, items: was.items, one: was.one } : x)) });
  } });
}
/** Remove a set. The sidebar stays as it is. */
export function removeMySet(id: string): void {
  const was = mySets.peek(), index = was.sets.findIndex((x) => x.id === id), set = was.sets[index];
  if (!set) return;
  saveMySets(removeSet(was, id));
  say(`${set.name} removed. Your sidebar is as it was.`, { undo: true, action: "Undo", onAction: () => {
    // Out of its project meanwhile: it is not waiting to be left any more.
    const { place, placeBack, ...rest } = was, still = !!place && placeProject(place) === placeNow.peek();
    saveMySets(putBackSet(mySets.peek(), set, index, still ? { ...rest, place, placeBack } : rest));
  } });
}
/** When a set shows by itself: its times, and the project (`placeKey`) it belongs to. In that project now, it shows at once. */
export function saveShows(id: string, o: { when: SetWhen | null; project: string | null }): void {
  const s = mySets.peek(), was = s.sets.find((x) => x.id === id);
  if (!was) return;
  const timed = JSON.stringify(was.when ?? null) === JSON.stringify(o.when) ? s : setWhen(s, id, o.when, Date.now());
  const next = setProject(timed, id, o.project);
  if (next !== s) saveMySets(next);
  if (o.project && next !== timed) askTheClock(Date.now(), true);
}
/** Keep widgets as the set of a project, in one press. It shows at once when the person is in that project. */
export function keepForProject(project: string, name: string, items: SidebarWidget[]): void {
  const was = mySets.peek(), kept = keepSet(was, { items, one: false }, freeSetName(was, name), false);
  const set = kept.sets[kept.sets.length - 1];
  if (kept === was || !set) { toast(FULL_WORDS); return; }
  saveMySets(setProject(kept, set.id, project));
  const here = placeNow.peek() === project;
  askTheClock(Date.now(), true);
  if (!here) say(`Your ${set.name} widgets are kept. They show while you are in ${name}.`, { icon: "check", undo: true, action: "Undo", onAction: () => removeAgain(set.id, was) });
}
/** The Undo of keeping one: it goes, and a set that gave up its project for it has it back. */
function removeAgain(id: string, was: MySets): void {
  const had = was.sets.find((x) => x.project && x.project === mySets.peek().sets.find((y) => y.id === id)?.project);
  const next = removeSet(mySets.peek(), id);
  saveMySets(had?.project ? setProject(next, had.id, had.project) : next);
}
/** The set is on screen and nothing says what follows it, so it stays when its time is over, or its project is left (`inPlace`). */
export function staysAfter(id: string, inPlace = false): boolean {
  const s = mySets.value;
  return showingSet(s, shownNow())?.set.id === id && !(inPlace ? s.placeBack : s.back);
}

// ---------------------------------------------------------------- by itself

/** The person is on the widgets: pointer, keyboard or typed words. Nothing is changed under them. */
function inUse(): boolean {
  const el = typeof document === "undefined" ? null : document.querySelector(".sb-widgets");
  if (!el) return false;
  return el.matches(":hover") || el.contains(document.activeElement) || [...el.querySelectorAll("input")].some((i) => i.value.trim() !== "");
}
/**
 * The project this window last dealt with. The sets are one setting for all windows, and two of them can be in different projects: only
 * a move in this window counts here, so they never pull the sidebar back and forth.
 */
let dealt: string | null | undefined;
/** Test hook. */
export const forgetPlace = (): void => { dealt = undefined; };

function whyWords(t: { set?: MySet; ended?: boolean; place?: true }): string {
  if (t.place && t.set) return `Your ${t.set.name} widgets are in the sidebar while you are in ${placeName(t.set.project) ?? "this project"}.`;
  return !t.ended && t.set?.when ? `${t.set.name} is in the sidebar, as you set: ${setWhenWords(t.set.when)}.` : "Your sidebar is back to the widgets from before.";
}
/**
 * Ask the clock and the project once. Nothing changes while Mini is locked or presenting, nor while the person is on the widgets: it is
 * asked again after. `again`: the project was given a set while the person is in it.
 */
export function askTheClock(now = Date.now(), again = false): void {
  if (again) dealt = undefined;
  const wasSets = mySets.peek();
  if (!sidebarLoaded.peek() || lockedNow.peek() || presenting.peek()) return;
  const slot = windowSlot();
  if (typeof slot !== "string") { void slot.then(() => askTheClock(Date.now(), again)); return; }
  const here = placeNow.peek();
  // Starting in no project ends the set of the one that was open when Mini was closed. Not in a second window: the first is still in it.
  const moved = here !== undefined && here !== dealt && !(dealt === undefined && here === null && !again && slot);
  if (!(wasSets.turn || wasSets.place || wasSets.sets.some((x) => x.when || x.project))) { dealt = here; return; }
  const was = peekShown();
  const t = turnWidgets(wasSets, was, now, moved ? here : placeProject(wasSets.place) ?? null);
  if (t?.show && inUse()) return;
  dealt = here;
  if (!t) return;
  if (!t.show) {
    saveMySets(t.state);
    const waits = t.waits;
    if (waits) say(`Your ${waits.name} widgets did not come: the ones there now are in no set.`, { action: "Show them", onAction: () => { showSet(waits.id); } });
    return;
  }
  saveMySets(t.state, t.show);
  const after = mySets.peek(), show = t.show;
  sayShown(whyWords(t), () => undoShow(wasSets, was, after, show));
}
/** While the sidebar's widgets are on screen: once now, on coming into a project or leaving it, and with the clock that keeps "Updated 14 min ago" honest. */
export const watchSetTimes = (): (() => void) => effect(() => {
  void widgetNow.value; void lockedNow.value; void presenting.value; void sidebarLoaded.value; void placeNow.value;
  untracked(() => askTheClock());
});

export { setsFull };
