// Widgets in the command bar: "Widgets at a glance" (labs.widgetglance; state/widgetGlance.ts), and one card at a time in the sidebar.
// Spread into frame/commands.ts. The glance's key, ⇧⌘' (Ctrl+Shift+'), is WIDGET_GLANCE in state/shortcutsModel.ts `platformKeys`:
// it is bound only while the lab is on (state/shortcuts.ts), and run by name while the lab is off the command does nothing.
import { labWidgetGlance } from "../state/labSignals";
import { WIDGET_GLANCE } from "../state/shortcutsModel";
import { paletteOpen } from "../state/store";
import { toggleWidgetGlance } from "../state/widgetGlance";
import { appById, setSidebarStack, sidebarStack, sidebarWidgets } from "../state/widgets";

export const WIDGETS_ONE = "widgets.oneAtATime";
export const WIDGETS_ALL = "widgets.showAll";

export const WIDGET_GLANCE_COMMANDS: Record<string, () => void> = {
  // After the command bar has closed and given the focus back, so Escape returns there and not to the bar.
  [WIDGET_GLANCE]: () => { if (!labWidgetGlance.peek()) return; paletteOpen.value = false; setTimeout(toggleWidgetGlance, 0); },
  [WIDGETS_ONE]: () => { paletteOpen.value = false; setSidebarStack(true); },
  [WIDGETS_ALL]: () => { paletteOpen.value = false; setSidebarStack(false); },
};

export const WIDGET_GLANCE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: WIDGET_GLANCE, title: "Widgets at a glance", sub: "All your widgets, over what you are doing", keywords: ["widgets", "glance", "overview", "cards", "all widgets", "dashboard", "labs"], icon: "grid", available: () => labWidgetGlance.value },
  { name: WIDGETS_ONE, title: "Show sidebar widgets one at a time", sub: "The one that matters now in front", keywords: ["widgets", "sidebar", "stack", "one", "single", "smart"], icon: "layers", available: () => !sidebarStack.value && sidebarWidgets.value.filter((w) => appById.value.has(w.app)).length > 1 },
  { name: WIDGETS_ALL, title: "Show all sidebar widgets", sub: "Every card in the list", keywords: ["widgets", "sidebar", "stack", "list", "one at a time"], icon: "list", available: () => sidebarStack.value },
];
