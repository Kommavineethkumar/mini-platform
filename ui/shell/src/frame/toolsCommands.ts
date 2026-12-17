// The side panel's commands (state/toolsPanel.ts): show or hide it, hide both side surfaces so the view has the whole
// window, and move the panel between the right of the window and the sidebar. Run from the palette and by key.
import { announce } from "../state/announce";
import { layout, sidebarHidden, sidebarSheet, toast } from "../state/store";
import { sidePanelOf } from "../state/layout";
import { hideSidePanels, setToolsOpen, setToolsSide, showSidePanels, sidesHidden, sidesMemo, toolsOpen, toolsPlace, toolsSide } from "../state/toolsPanel";
import { focusModeAvailable } from "./focusMode";

export const TOOLS_PANEL_SHORTCUT = "Mod+Alt+B";
export const SIDE_PANELS_SHORTCUT = "Mod+Alt+.";

/** A view is in the side panel. */
export const hasSidePanel = (): boolean => !!sidePanelOf(layout.value);
/** The side panel has its own column to show or hide (it is not drawn inside the sidebar). */
export const toolsPanelToggles = (): boolean => hasSidePanel() && toolsPlace.value !== "left";
/** The sidebar and the side panel are both out of the way. */
/** The right column is on screen: with no view in it, or drawn inside the sidebar, there is nothing of its own to hide. */
const toolsShowing = (): boolean => toolsPanelToggles() && toolsOpen.value;
export const sidePanelsHidden = (): boolean => sidesHidden({ sidebarHidden: sidebarHidden.value, toolsOpen: toolsShowing() });

/** Show or hide the side panel on the right. */
export function toggleToolsPanel(): void {
  if (!hasSidePanel()) { toast("Nothing is in the side panel yet. Open a view's menu and choose to move it there."); return; }
  if (toolsPlace.value === "left") {
    const said = toolsSide.value === "left" ? "The side panel is in the sidebar." : "The side panel is in the sidebar in a window this narrow.";
    toast(said);
    return;
  }
  const open = !toolsOpen.value;
  setToolsOpen(open);
  sidesMemo.value = null;
  announce(open ? "Side panel shown." : "Side panel hidden.");
}

/** Hide the sidebar and the side panel together so the view has the whole window; again brings back what was showing. */
export function toggleSidePanels(): void {
  if (!focusModeAvailable()) return;
  const now = { sidebarHidden: sidebarHidden.value, toolsOpen: toolsShowing(), memo: sidesMemo.value };
  const hiding = !sidesHidden(now);
  const next = hiding ? hideSidePanels(now) : showSidePanels(now);
  sidebarHidden.value = next.sidebarHidden;
  sidebarSheet.value = false;
  // An empty or sidebar-held panel keeps its own open state: only a column that was on screen is closed and reopened.
  if (toolsPanelToggles() && next.toolsOpen !== toolsOpen.value) setToolsOpen(next.toolsOpen);
  sidesMemo.value = next.memo;
  announce(hiding ? "Side panels hidden. The view has the whole window." : "Side panels shown.");
}

/** Move the side panel between the right of the window and the sidebar. */
export function moveToolsPanel(): void {
  const right = toolsSide.value !== "right";
  setToolsSide(right ? "right" : "left");
  if (right) setToolsOpen(true);
  announce(right ? "Side panel moved to the right." : "Side panel moved to the left, inside the sidebar.");
}

export const TOOLS_COMMANDS: Record<string, () => void> = { toggleToolsPanel, toggleSidePanels, moveToolsPanel };

/** A command listed twice (one row per state) names its key once, as focus mode does: the palette lists each chord once. */
export const TOOLS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: "toggleToolsPanel", title: "Show side panel", sub: "Open the panel on the right of the window", keywords: ["inspector", "tools", "right sidebar", "properties", "panel", "side panel", "show", "open"], icon: "sidebar", available: () => toolsPanelToggles() && !toolsOpen.value, shortcut: TOOLS_PANEL_SHORTCUT },
  { name: "toggleToolsPanel", title: "Hide side panel", sub: "Close the panel on the right of the window", keywords: ["inspector", "tools", "right sidebar", "properties", "panel", "side panel", "hide", "close"], icon: "sidebar", available: () => toolsPanelToggles() && toolsOpen.value },
  { name: "toggleSidePanels", title: "Hide side panels", sub: "Give the view the whole window", keywords: ["fullscreen", "full screen", "zen", "focus", "distraction", "canvas", "hide ui", "sidebar", "side panel"], icon: "window", available: () => focusModeAvailable() && !sidePanelsHidden(), shortcut: SIDE_PANELS_SHORTCUT },
  { name: "toggleSidePanels", title: "Show side panels", sub: "Bring the sidebar and side panel back", keywords: ["fullscreen", "full screen", "zen", "focus", "distraction", "canvas", "hide ui", "show ui", "sidebar", "side panel", "exit"], icon: "window", available: () => focusModeAvailable() && sidePanelsHidden() },
  { name: "moveToolsPanel", title: "Move side panel to the left", sub: "Keep it inside the sidebar", keywords: ["inspector", "tools", "right sidebar", "panel", "side panel", "move", "left"], icon: "sidebar", available: () => hasSidePanel() && toolsSide.value === "right" },
  { name: "moveToolsPanel", title: "Move side panel to the right", sub: "Give it its own column beside the view", keywords: ["inspector", "tools", "right sidebar", "panel", "side panel", "move", "right"], icon: "sidebar", available: () => hasSidePanel() && toolsSide.value !== "right" },
];
