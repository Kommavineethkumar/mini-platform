// Widgets at a glance (labs.widgetglance), the state: whether the sheet of cards is open, and which widgets it holds. The sheet is
// frame/WidgetGlance.tsx, its commands and key frame/widgetGlanceCommands.ts.
import { computed, effect, signal } from "@preact/signals";
import { lockedNow } from "./audience";
import { labWidgetGlance } from "./labSignals";
import { isRuntimeWindow } from "./store";
import { appById, sidebarWidgets, topbarWidgets } from "./widgets";
import { instanceKey, type SidebarWidget } from "./widgetsModel";

const asked = signal(false);
/** Open now: never while Mini is locked or the lab is off. */
export const widgetGlanceOpen = computed(() => asked.value && labWidgetGlance.value && !lockedNow.value && !isRuntimeWindow);
// Locking (or turning the lab off) closes it for good: it does not come back by itself on unlock.
effect(() => { if (asked.value && (lockedNow.value || !labWidgetGlance.value)) asked.value = false; });

/** The sidebar's widgets, then the top bar's that are not there too, less those of an app this workspace does not have. */
export function glanceWidgets(side: readonly SidebarWidget[], top: readonly SidebarWidget[], has: (app: string) => boolean): SidebarWidget[] {
  const seen = new Set<string>();
  return [...side, ...top].filter((w) => {
    const k = instanceKey(w.app, w.widget, w.input);
    if (!has(w.app) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
export const widgetsAtAGlance = computed(() => glanceWidgets(sidebarWidgets.value, topbarWidgets.value, (id) => appById.value.has(id)));

export function closeWidgetGlance(): void { asked.value = false; }
/** The key and the command: open it, or close it when it is open. Nothing opens while Mini is locked. */
export function toggleWidgetGlance(): void {
  asked.value = !asked.peek() && labWidgetGlance.peek() && !lockedNow.peek() && !isRuntimeWindow;
}
