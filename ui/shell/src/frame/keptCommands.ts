// "Keep on screen" in the command bar (labs.keepwidget; state/keptWidgets.ts): one row for each widget of the sidebar and the top bar,
// and one to take off each card that is up. Read by frame/commands.ts; with the lab off there is none, and one run by name does nothing.
import { keepOffered, keepToggle, takeOffScreen } from "../state/keptWidgets";
import { paletteOpen } from "../state/store";
import { widgetsAtAGlance } from "../state/widgetGlance";
import { titleWithChoice } from "../state/widgetOptions";
import { appById, keptWidgets } from "../state/widgets";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";

export const KEEP_PREFIX = "keepwidget.keep:";
export const UNKEEP_PREFIX = "keepwidget.close:";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const nameOf = (w: Pick<SidebarWidget, "app" | "widget" | "input">): string | undefined => {
  const title = appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget)?.title;
  return title && titleWithChoice(w, title);
};
export function keptPaletteCommands(): Row[] {
  if (!keepOffered.value) return [];
  const up = new Set(keptWidgets.value.map((w) => instanceKey(w.app, w.widget, w.input)));
  const words = ["widget", "float", "floating", "pin", "on top", "keep", "screen"];
  return [
    ...keptWidgets.value.flatMap((w): Row[] => { const t = nameOf(w); return t ? [{ name: `${UNKEEP_PREFIX}${w.id}`, title: `Take ${t} off the screen`, sub: "Closes its card", icon: "x", keywords: [...words, "close", "remove"], available: () => true }] : []; }),
    ...widgetsAtAGlance.value.flatMap((w): Row[] => { const t = nameOf(w); return t && !up.has(instanceKey(w.app, w.widget, w.input)) ? [{ name: `${KEEP_PREFIX}${w.id}`, title: `Keep ${t} on screen`, sub: "Its card stays over the app you are in", icon: "pin", keywords: words, available: () => true }] : []; }),
  ];
}
export function runKeptCommand(name: string): boolean {
  if (!keepOffered.peek()) return false;
  paletteOpen.value = false;
  if (name.startsWith(UNKEEP_PREFIX)) { takeOffScreen(name.slice(UNKEEP_PREFIX.length)); return true; }
  const w = widgetsAtAGlance.peek().find((x) => x.id === name.slice(KEEP_PREFIX.length));
  if (!w) return false;
  keepToggle(w);
  return true;
}
