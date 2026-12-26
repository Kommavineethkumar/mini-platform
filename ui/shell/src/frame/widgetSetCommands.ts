// The person's sets of sidebar widgets in the command bar (state/mySets.ts): "Show my Work widgets", one row per set, and keeping what
// the sidebar shows now as a set. Read by frame/commands.ts.
import { showingSet } from "../state/mySets";
import { canKeepNow, keptNow, setAsk, setsFull, shownNow, showSet } from "../state/mySetsStore";
import { paletteOpen } from "../state/store";
import { mySets } from "../state/widgets";

export const WIDGET_SET_PREFIX = "widgetset:";
export const WIDGET_SET_KEEP = "widgetset.keep";

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
export function widgetSetPaletteCommands(): Row[] {
  const s = mySets.value;
  const showing = showingSet(s, shownNow());
  return [
    ...s.sets.map((x) => ({
      name: `${WIDGET_SET_PREFIX}${x.id}`, title: `Show my ${x.name} widgets`, sub: "In the sidebar, in place of the ones there now", icon: "layers",
      keywords: ["widgets", "sidebar", "set", "show", "switch", ...x.name.toLowerCase().split(/\s+/)], available: () => showing?.set.id !== x.id || showing.changed,
    })),
    { name: WIDGET_SET_KEEP, title: "Keep these sidebar widgets as a set", sub: "To show them again in one press", icon: "plus", keywords: ["widgets", "sidebar", "set", "save", "keep", "group"],
      available: () => canKeepNow() && !keptNow() && !setsFull(mySets.value) },
  ];
}
export function runWidgetSetCommand(name: string): boolean {
  paletteOpen.value = false;
  if (name === WIDGET_SET_KEEP) { if (canKeepNow()) setAsk.value = { kind: "keep" }; return true; }
  return showSet(name.slice(WIDGET_SET_PREFIX.length));
}
