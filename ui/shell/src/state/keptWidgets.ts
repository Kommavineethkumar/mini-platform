// Keep a widget on screen (labs.keepwidget), the state: which cards are up, and putting one there, moving it and taking it off. The
// list is a core setting (state/keptModel.ts), read and saved with the sidebar's widgets (state/widgets.ts). frame/KeptWidgets.tsx
// draws the cards; the menus and the command bar ask `keepToggle`.
import { computed } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { keepClearRev, keepClearWhole } from "./keepClear";
import { freeCorner, KEPT_MAX, placeWords, type KeptSize, type KeptWidget } from "./keptModel";
import { labKeepWidget } from "./labSignals";
import { shellStageMode } from "./stageMode";
import { appById, isRuntimeWindow, layout, phoneMode, toast } from "./store";
import { recordWidgetUse } from "./usage";
import { titleWithChoice } from "./widgetOptions";
import { keptWidgets, saveKept } from "./widgets";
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
  const w = keptWidgets.peek().find((x) => x.id === id);
  if (!w) return;
  saveKept(keptWidgets.peek().filter((x) => x !== w));
  announce(`${titleOf(w)} is off the screen.`);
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
