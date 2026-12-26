// Widgets in the command bar: "Widgets at a glance" (labs.widgetglance; state/widgetGlance.ts), one card at a time in
// the sidebar, and each of the person's widgets by name.
// Spread into frame/commands.ts. The glance's key, ⇧⌘' (Ctrl+Shift+'), is WIDGET_GLANCE in state/shortcutsModel.ts `platformKeys`:
// it is bound only while the lab is on (state/shortcuts.ts), and run by name while the lab is off the command does nothing.
import { lockedNow } from "../state/audience";
import { labWidgetGlance } from "../state/labSignals";
import { WIDGET_GLANCE } from "../state/shortcutsModel";
import { openCore, paletteOpen, toast } from "../state/store";
import { toggleWidgetGlance, widgetsAtAGlance } from "../state/widgetGlance";
import { titleWithChoice } from "../state/widgetOptions";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";
import { appById, keptWidgets, openWidgetTarget, setSidebarStack, sidebarStack, sidebarWidgets } from "../state/widgets";
import { anyShownForNow, coverWidgets, widgetsCovered } from "../state/widgetsCovered";
import { menubarChoices } from "../state/menubarPrefs";

/** One of the person's own widgets by name: its card beside the list (palette/WidgetBeside.tsx), and Return opens what the card opens. */
export const WIDGET_SHOW_PREFIX = "widget.show:";
/** `name` is whatever a palette row holds as its command: an app's own command is an object there, and no widget's. */
export const widgetOfCommand = (name: unknown): SidebarWidget | undefined =>
  typeof name === "string" && name.startsWith(WIDGET_SHOW_PREFIX) ? widgetsAtAGlance.value.find((w) => `${WIDGET_SHOW_PREFIX}${instanceKey(w.app, w.widget, w.input)}` === name) : undefined;
export function widgetPaletteCommands(): typeof WIDGET_GLANCE_PALETTE_COMMANDS {
  return widgetsAtAGlance.value.flatMap((w) => {
    const app = appById.value.get(w.app)?.manifest, def = app?.widgets?.find((x) => x.id === w.widget);
    if (!app || !def) return [];
    return [{ name: `${WIDGET_SHOW_PREFIX}${instanceKey(w.app, w.widget, w.input)}`, title: titleWithChoice(w, def.title), sub: `Your ${app.name} widget`, icon: "grid", keywords: ["widget", "card", ...app.name.toLowerCase().split(/\s+/)], available: () => !lockedNow.value }];
  });
}
export function runWidgetShow(name: string): boolean {
  const w = widgetOfCommand(name), detail = w && appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget)?.detail;
  if (!w) return false;
  paletteOpen.value = false;
  openWidgetTarget({ app: w.app, view: detail?.view, params: detail?.params });
  return true;
}

export const WIDGETS_ONE = "widgets.oneAtATime";
export const WIDGETS_ALL = "widgets.showAll";
/** Every widget's words covered, and back (state/widgetsCovered.ts). */
export const WIDGETS_COVER = "widgets.hideWords";
export const WIDGETS_UNCOVER = "widgets.showWords";
const anyWidget = (): boolean => widgetsAtAGlance.value.length > 0 || keptWidgets.value.length > 0 || menubarChoices.value.widgets.length > 0;
/** Size and theme of the sidebar's widgets: their rows in the Widget Gallery have both. */
export const WIDGETS_LOOK = "widgets.look";

export const WIDGET_GLANCE_COMMANDS: Record<string, () => void> = {
  // After the command bar has closed and given the focus back, so Escape returns there and not to the bar.
  [WIDGET_GLANCE]: () => { if (!labWidgetGlance.peek()) return; paletteOpen.value = false; setTimeout(toggleWidgetGlance, 0); },
  [WIDGETS_ONE]: () => { paletteOpen.value = false; setSidebarStack(true); },
  [WIDGETS_ALL]: () => { paletteOpen.value = false; setSidebarStack(false); },
  [WIDGETS_COVER]: () => { paletteOpen.value = false; coverWidgets(true); toast("Widgets show their names only. Press one to show it for now."); },
  [WIDGETS_UNCOVER]: () => { paletteOpen.value = false; coverWidgets(false); },
  [WIDGETS_LOOK]: () => { paletteOpen.value = false; openCore("widgets"); },
};

export const WIDGET_GLANCE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: WIDGET_GLANCE, title: "Widgets at a glance", sub: "All your widgets, over what you are doing", keywords: ["widgets", "glance", "overview", "cards", "all widgets", "dashboard", "labs"], icon: "grid", available: () => labWidgetGlance.value },
  { name: WIDGETS_ONE, title: "Show sidebar widgets one at a time", sub: "The one that matters now in front", keywords: ["widgets", "sidebar", "stack", "one", "single", "smart"], icon: "layers", available: () => !sidebarStack.value && sidebarWidgets.value.filter((w) => appById.value.has(w.app)).length > 1 },
  { name: WIDGETS_ALL, title: "Show all sidebar widgets", sub: "Every card in the list", keywords: ["widgets", "sidebar", "stack", "list", "one at a time"], icon: "list", available: () => sidebarStack.value },
  { name: WIDGETS_COVER, title: "Hide what widgets say", sub: "Names and icons only, while you share your screen or someone is near", keywords: ["widgets", "privacy", "private", "cover", "blur", "share", "screen", "stranger"], icon: "eyeoff", available: () => (!widgetsCovered.value && anyWidget()) || anyShownForNow() },
  { name: WIDGETS_UNCOVER, title: "Show what widgets say", sub: "They are covered now", keywords: ["widgets", "privacy", "private", "uncover", "hide", "covered", "share", "screen"], icon: "eye", available: () => widgetsCovered.value },
  { name: WIDGETS_LOOK, title: "Change how sidebar widgets look", sub: "Compact or taller, light or dark", keywords: ["widgets", "sidebar", "look", "theme", "size", "compact", "taller", "light", "dark", "style"], icon: "eye", available: () => sidebarWidgets.value.some((w) => appById.value.has(w.app)) },
];
