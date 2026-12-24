// Keep a widget on screen (labs.keepwidget), the state: which cards are up, and putting one there, moving it and taking it off. The
// list is a core setting (state/keptModel.ts), read and saved with the sidebar's widgets (state/widgets.ts). frame/KeptWidgets.tsx
// draws the cards; the menus and the command bar ask `keepToggle`.
import { computed, effect } from "@preact/signals";
import { placementsOf } from "@mini/types";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { keepClearRev, keepClearWhole } from "./keepClear";
import { freeCorner, KEPT_MAX, placeWords, type KeptSize, type KeptWidget } from "./keptModel";
import { labKeepWidget } from "./labSignals";
import { shellStageMode } from "./stageMode";
import { appById, isRuntimeWindow, layout, phoneMode, toast } from "./store";
import { recordWidgetUse } from "./usage";
import { titleWithChoice } from "./widgetOptions";
import { keptWidgets, saveKept, sidebarWidgets, topbarWidgets } from "./widgets";
import { instanceKey, type SidebarWidget } from "./widgetsModel";

type Ref = Pick<SidebarWidget, "app" | "widget" | "input"> & { size?: KeptSize; style?: SidebarWidget["style"] };
const keyOf = (w: Pick<Ref, "app" | "widget" | "input">): string => instanceKey(w.app, w.widget, w.input);
const titleOf = (w: Pick<Ref, "app" | "widget" | "input">): string => titleWithChoice(w, appById.peek().get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget)?.title ?? "The widget");

/** Offered at all: the lab is on, in Mini's main window, at a size with room for a card beside the work. */
export const keepOffered = computed(() => labKeepWidget.value && !isRuntimeWindow && !phoneMode.value);

/** One view has the whole window or its whole pane for a show (full screen for a view, the Themes page, a slide show): nothing stands over it. */
export const wholeView = computed(() => {
  void keepClearRev.value;
  return shellStageMode.value !== "full-shell" || keepClearWhole() || layout.value.items.some((i) => i.appId === "core" && i.viewId === "themes");
});
/** The cards to draw now. Those of an app this workspace does not have wait in the setting, as the sidebar's do; none while Mini is locked. */
export const keptShown = computed<KeptWidget[]>(() =>
  keepOffered.value && !lockedNow.value && !wholeView.value ? keptWidgets.value.filter((w) => appById.value.has(w.app)) : []);

const here = (): KeptWidget[] => keptWidgets.peek().filter((w) => appById.peek().has(w.app));
/** Read in a component: this widget, showing this, is on screen. */
export const isKept = (w: Pick<Ref, "app" | "widget" | "input">): boolean => { const k = keyOf(w); return keptWidgets.value.some((x) => keyOf(x) === k); };

export function changeKept(id: string, patch: Partial<Pick<KeptWidget, "place" | "size" | "folded">>): void {
  const list = keptWidgets.peek();
  if (!list.some((w) => w.id === id)) return;
  saveKept(list.map((w) => {
    if (w.id !== id) return w;
    const { folded, ...rest } = { ...w, ...patch };
    return folded ? { ...rest, folded } : rest;
  }));
}
export function takeOffScreen(id: string): void {
  const list = keptWidgets.peek(), w = list.find((x) => x.id === id);
  if (!w) return;
  saveKept(list.filter((x) => x !== w));
  // Its place, its size and what was chosen for it are gone with it, so one press brings all of it back.
  toast(`${titleOf(w)} is off the screen.`, { icon: "pin", action: "Undo", undo: true, onAction: () => putBack(w) });
}
function putBack(w: KeptWidget): void {
  const now = keptWidgets.peek();
  if (now.length < KEPT_MAX && !now.some((x) => keyOf(x) === keyOf(w))) saveKept([...now, w]);
}

// What is typed in a card's box, in this window's memory and nowhere else. It goes with the card, and when Mini is locked.
const typed = new Map<string, string>();
export const typedIn = (id: string): string => typed.get(id) ?? "";
export function keepTyped(id: string, text: string): void { if (text) typed.set(id, text); else typed.delete(id); }
effect(() => { if (lockedNow.value) typed.clear(); else for (const id of [...typed.keys()]) if (!keptWidgets.value.some((w) => w.id === id)) typed.delete(id); });

/** What of one app can be kept on screen, for the menu of its view and the command bar: as the person has it in the sidebar, or as it is. */
export function keepable(app: string): { w: Ref; title: string }[] {
  if (!keepOffered.value) return [];
  const mine = [...sidebarWidgets.value, ...topbarWidgets.value];
  const { widgets = [], actions = [] } = appById.value.get(app)?.manifest ?? {};
  return widgets.filter((d) => placementsOf(d).includes("sidebar")).flatMap((d) => {
    const has = mine.find((x) => x.app === app && x.widget === d.id);
    const needs = (actions.find((a) => a.id === d.action)?.input as { required?: unknown[] } | undefined)?.required;
    if (!has?.input && needs?.length) return []; // it shows nothing until it is set up
    const w: Ref = { app, widget: d.id, ...(has?.input ? { input: has.input } : {}), ...(has?.style ? { style: has.style } : {}) };
    return [{ w, title: titleWithChoice(w, d.title) }];
  });
}

let counter = 0;
/** "Keep on screen" in a menu: put it there, or take it off when it is there. A third is refused in words, and nothing is taken away for it. */
export function keepToggle(w: Ref): void {
  if (!keepOffered.peek()) return;
  const k = keyOf(w), there = keptWidgets.peek().find((x) => keyOf(x) === k);
  if (there) { takeOffScreen(there.id); return; }
  const mine = here();
  if (mine.length >= KEPT_MAX) { toast(`${KEPT_MAX} widgets are on screen already. Close one of them first.`); return; }
  const place = freeCorner(mine), title = titleOf(w);
  const one: KeptWidget = { id: `kw${Date.now().toString(36)}${(counter++).toString(36)}`, app: w.app, widget: w.widget, ...(w.input ? { input: w.input } : {}), ...(w.style ? { style: w.style } : {}), size: w.size ?? "m", place };
  // The two at most are the ones of this workspace; one waiting for another workspace gives way when the list is full.
  saveKept([...mine, one, ...keptWidgets.peek().filter((x) => !mine.includes(x))].slice(0, KEPT_MAX));
  recordWidgetUse(w.app);
  announce(`${title} stays on screen, ${placeWords(place).toLowerCase()}. It comes after the page when you press Tab.`);
}
