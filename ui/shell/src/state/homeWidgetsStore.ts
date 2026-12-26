// Widgets on Home (labs.keptOnHome), the store's side: which are kept, saving, and "Keep on Home" in a widget's own menu. The rules are
// state/homeWidgets.ts, the cards frame/HomeWidgets.tsx, and their data comes from state/widgets.ts as everywhere.
//
// Storage: the core setting `home.widgets`, beside `sidebar.widgets` and `topbar.widgets`, so every window agrees by the same event. Each
// change is the whole setting, one save after the other. Nothing is read or offered with the lab off, and nothing while someone else may
// be looking (`keptShown`). Lists of an account that is gone or signed out are dropped.
import { computed, effect, signal } from "@preact/signals";
import { placementsOf, type Context } from "@mini/types";
import { api } from "../api/client";
import { announce } from "./announce";
import { bringPartBack } from "./homeArrangeStore";
import { keptShown } from "./homeKeptStore";
import { addHomeWidget, dropGone, HOME_WIDGETS_KEY, parseHomeWidgets, putWidgetBack, sameWidget, serializeHomeWidgets, type HomeLists, type WidgetRef } from "./homeWidgets";
import { labKeptOnHome } from "./labSignals";
import { UNDO_MS } from "./projectsStore";
import { activeContext, appById, boot, contexts, eventTaps, failToast, readSetting, toast } from "./store";
import { titleWithChoice } from "./widgetOptions";
import { fitsHome, HOME_FULL, HOME_WIDGETS_MAX, moveShownWidget, type SidebarWidget } from "./widgetsModel";

/** Null until the setting was read, so nothing is saved over a list that is still on its way. */
const lists = signal<HomeLists | null>(null);
const here = (w: { app: string }): boolean => appById.value.has(w.app);
/** "Keep on Home" can be offered for a widget. */
export const homeTakesWidgets = computed(() => keptShown.value && !!lists.value && !!activeContext.value);
/** The widgets on the home page of the workspace in front. One whose app is not in it is kept and not shown, as in the sidebar. */
export const homeWidgets = computed<SidebarWidget[]>(() => (homeTakesWidgets.value ? (lists.value?.get(activeContext.value?.workspace ?? "")?.items ?? []).filter(here) : []));
export const homeWidgetsFull = computed(() => homeWidgets.value.length >= HOME_WIDGETS_MAX);
export const widgetOnHome = (w: WidgetRef): SidebarWidget | undefined => homeWidgets.value.find((x) => sameWidget(x, w));

// ---------------------------------------------------------------- the setting

let reads = 0, saves = 0, queue: Promise<unknown> = Promise.resolve();

export async function loadHomeWidgets(): Promise<void> {
  const mine = ++reads;
  try {
    const next = parseHomeWidgets(readSetting<unknown>(await api.coreSettings(), HOME_WIDGETS_KEY, null));
    if (mine !== reads || saves) return; // a change was made meanwhile
    const was = lists.peek();
    if (!was || JSON.stringify([...next]) !== JSON.stringify([...was])) lists.value = next;
  } catch { /* offline: keep what is shown */ }
}

function save(next: HomeLists): void {
  const was = lists.peek();
  lists.value = next;
  reads++;
  saves++;
  queue = queue.then(() => api.saveCoreSettings({ [HOME_WIDGETS_KEY]: serializeHomeWidgets(next) }))
    .catch((e) => { if (lists.peek() === next) lists.value = was; failToast(e); })
    .finally(() => { if (!--saves) void loadHomeWidgets(); });
}

/** Change the list of one workspace. False when nothing changed. */
function edit(at: Context, f: (items: SidebarWidget[]) => SidebarWidget[]): boolean {
  const all = lists.peek(), items = all?.get(at.workspace)?.items ?? [], next = f(items);
  if (!all || next === items) return false;
  const to = new Map(all);
  if (next.length) to.set(at.workspace, { ...(at.account ? { account: at.account } : {}), items: next }); else to.delete(at.workspace);
  save(to);
  return true;
}

effect(() => { if (labKeptOnHome.value && boot.value.state === "ready") void loadHomeWidgets(); });
/** The lists that were dropped last: a save that failed brings them back, and is not tried again by itself. */
let dropped = "";
effect(() => {
  const tree = contexts.value, all = lists.value;
  if (!all || !labKeptOnHome.value || !tree?.local?.length) return; // an answer without this computer's own workspace is no answer
  const left = dropGone(all, tree.accounts);
  const gone = [...all.keys()].filter((ws) => !left.has(ws)).join("|");
  if (!gone || gone === dropped) return;
  dropped = gone;
  save(left);
});
eventTaps.add((ev) => {
  if (ev.type !== "settings.changed" || !labKeptOnHome.peek()) return;
  const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
  if (!keys.length || keys.includes(HOME_WIDGETS_KEY)) void loadHomeWidgets();
});

// ---------------------------------------------------------------- actions

const defOf = (w: WidgetRef) => appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);
const nameOf = (w: WidgetRef): string => titleWithChoice(w, defOf(w)?.title ?? "Widget");

/** `name`: for a widget whose app was only just installed, so Mini may not list it yet. */
export function keepWidget(w: WidgetRef, name = nameOf(w)): boolean {
  const at = activeContext.peek();
  if (!at || !homeTakesWidgets.peek() || widgetOnHome(w)) return false;
  if (homeWidgetsFull.peek()) { toast(HOME_FULL, { icon: "warn" }); return false; }
  if (!edit(at, (items) => addHomeWidget(items, w, here))) return false;
  bringPartBack("kept");
  announce(`Kept ${name} on Home`);
  toast("Kept on Home.", { icon: "star", action: "Undo", undo: true, onAction: () => { edit(at, (items) => without(items, w)); } });
  return true;
}
const without = (items: SidebarWidget[], w: WidgetRef): SidebarWidget[] => (items.some((x) => sameWidget(x, w)) ? items.filter((x) => !sameWidget(x, w)) : items);

export function takeWidgetOff(w: SidebarWidget): void {
  const at = activeContext.peek(), name = nameOf(w);
  if (!at) return;
  const place = lists.peek()?.get(at.workspace)?.items.findIndex((x) => sameWidget(x, w)) ?? -1;
  if (!edit(at, (items) => without(items, w))) return;
  announce("Taken off Home. Undo available");
  toast("Taken off Home.", { icon: "star", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => { if (edit(at, (items) => putWidgetBack(items, w, place))) announce(`${name} is back on Home`); } });
}

/** One place left or right among the cards. False when it is at that end already. */
export function moveWidgetOnHome(w: SidebarWidget, dir: -1 | 1): boolean {
  const at = activeContext.peek(), name = nameOf(w);
  if (!at || !edit(at, (items) => moveShownWidget(items, w.id, dir, here))) { announce(`${name} is already ${dir < 0 ? "first" : "last"}`); return false; }
  const now = homeWidgets.peek();
  announce(`Moved ${name} ${dir < 0 ? "left" : "right"}, ${now.findIndex((x) => x.id === w.id) + 1} of ${now.length}`);
  return true;
}

/** The row about Home in a widget's menu in the sidebar and the top bar. Null with the lab off, or for a widget Home has no card for. */
export function homeWidgetMenu(w: WidgetRef): { words: string; /** Why it can't be kept now. */ why?: string; run: () => void } | null {
  const def = defOf(w), kept = widgetOnHome(w);
  if (kept) return { words: "Take off Home", run: () => takeWidgetOff(kept) };
  if (!homeTakesWidgets.value || !def || !fitsHome(placementsOf(def))) return null;
  return { words: "Keep on Home", ...(homeWidgetsFull.value ? { why: HOME_FULL } : {}), run: () => { keepWidget(w); } };
}
