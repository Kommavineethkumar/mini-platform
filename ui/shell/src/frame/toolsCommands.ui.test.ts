// @vitest-environment happy-dom
// The side panel's commands: show or hide it, hide both side surfaces for a full view, and move it left or right.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { layout, sidebarHidden, sidebarSheet, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { registerToolsEnv, setToolsOpen, setToolsSide, sidesMemo, toolsOpen, toolsPlace, toolsSide } from "../state/toolsPanel";
import { DEFAULT_KEYS } from "../state/shortcutsModel";
import { isShellKey } from "@mini/types/shellKeys";
import { COMMANDS, PALETTE_COMMANDS } from "./commands";
import { SIDE_PANELS_SHORTCUT, TOOLS_PANEL_SHORTCUT, moveToolsPanel, toggleSidePanels, toggleToolsPanel } from "./toolsCommands";

const env = (winW: number) => registerToolsEnv(() => ({ shell: true, fullStage: true, phone: false, runtimeWindow: false, winW }));
const withPanel = () => { layout.value = { mode: 1, items: [{ id: "p1", appId: "dev.mini.notes", viewId: "main", slot: "sidebar-panel" }] } as typeof layout.value; };
const titles = (name: string) => PALETTE_COMMANDS.filter((c) => c.name === name && c.available()).map((c) => c.title);

beforeEach(() => {
  layoutMode.value = "shell"; layout.value = { mode: 1, items: [] }; toasts.value = [];
  sidebarHidden.value = false; sidebarSheet.value = false; sidesMemo.value = null;
  setToolsSide("right"); setToolsOpen(true); env(1400);
});
afterEach(() => { layout.value = { mode: 1, items: [] }; sidebarHidden.value = false; sidesMemo.value = null; setToolsSide("right"); setToolsOpen(true); toasts.value = []; });

describe("side panel commands", () => {
  it("are registered, with free default keys", () => {
    for (const name of ["toggleToolsPanel", "toggleSidePanels", "moveToolsPanel"]) expect(COMMANDS[name], name).toBeTypeOf("function");
    expect(DEFAULT_KEYS.toggleToolsPanel).toBe(TOOLS_PANEL_SHORTCUT);
    expect(DEFAULT_KEYS.toggleSidePanels).toBe(SIDE_PANELS_SHORTCUT);
    // Both are reserved shell keys, so a press inside an app frame or a native page reaches the shell (@mini/types/shellKeys).
    expect(isShellKey(TOOLS_PANEL_SHORTCUT)).toBe(true);
    expect(isShellKey(SIDE_PANELS_SHORTCUT)).toBe(true);
  });

  it("shows and hides the side panel", () => {
    withPanel();
    expect(toolsPlace.value).toBe("right");
    expect(titles("toggleToolsPanel")).toEqual(["Hide side panel"]);
    toggleToolsPanel();
    expect(toolsOpen.value).toBe(false);
    expect(toolsPlace.value).toBe("collapsed");
    expect(titles("toggleToolsPanel")).toEqual(["Show side panel"]);
    toggleToolsPanel();
    expect(toolsOpen.value).toBe(true);
  });

  it("says so when nothing is in the side panel, and leaves it alone", () => {
    toggleToolsPanel();
    expect(toolsOpen.value).toBe(true);
    expect(toasts.value.at(-1)?.text).toContain("Nothing is in the side panel yet");
    expect(titles("toggleToolsPanel")).toEqual([]);
  });

  it("says so when the panel is in the sidebar in a narrow window", () => {
    withPanel(); env(700);
    expect(toolsPlace.value).toBe("left");
    toggleToolsPanel();
    expect(toolsOpen.value).toBe(true);
    expect(toasts.value.at(-1)?.text).toBe("The side panel is in the sidebar in a window this narrow.");
    expect(titles("toggleToolsPanel")).toEqual([]);
  });

  it("hides both side panels and brings back what was showing", () => {
    withPanel(); sidebarSheet.value = true;
    expect(titles("toggleSidePanels")).toEqual(["Hide side panels"]);
    toggleSidePanels();
    expect([sidebarHidden.value, toolsOpen.value, sidebarSheet.value]).toEqual([true, false, false]);
    expect(sidesMemo.value).toEqual({ sidebarHidden: false, toolsOpen: true });
    expect(titles("toggleSidePanels")).toEqual(["Show side panels"]);
    toggleSidePanels();
    expect([sidebarHidden.value, toolsOpen.value]).toEqual([false, true]);
    expect(sidesMemo.value).toBeNull();
  });

  it("gives back only what it hid", () => {
    withPanel(); setToolsOpen(false);
    toggleSidePanels();
    expect([sidebarHidden.value, toolsOpen.value]).toEqual([true, false]);
    toggleSidePanels();
    expect([sidebarHidden.value, toolsOpen.value]).toEqual([false, false]);
  });

  it("does nothing outside the ordinary shell", () => {
    layoutMode.value = "canvas" as typeof layoutMode.value;
    toggleSidePanels();
    expect(sidebarHidden.value).toBe(false);
    expect(titles("toggleSidePanels")).toEqual([]);
  });

  it("moves the side panel between the right and the sidebar", () => {
    withPanel();
    expect(titles("moveToolsPanel")).toEqual(["Move side panel to the left"]);
    moveToolsPanel();
    expect(toolsSide.value).toBe("left");
    expect(toolsPlace.value).toBe("left");
    expect(titles("moveToolsPanel")).toEqual(["Move side panel to the right"]);
    moveToolsPanel();
    expect(toolsSide.value).toBe("right");
    expect(toolsPlace.value).toBe("right");
  });
});
