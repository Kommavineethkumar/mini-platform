// @vitest-environment happy-dom
// The side panel as the right column (ToolsPanel.tsx): what is drawn in each placement, the tab that reopens it, and its
// resize edge by keyboard.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { layout, openView } from "../state/store";
import { TOOLS_KEY_STEP, TOOLS_MAX_W, TOOLS_MIN_W, registerToolsEnv, setToolsOpen, setToolsSide, setToolsWidth, toolsOpen, toolsWidth } from "../state/toolsPanel";
import { ToolsPanel } from "./ToolsPanel";

const env = (over: Partial<{ shell: boolean; fullStage: boolean; phone: boolean; runtimeWindow: boolean; winW: number }> = {}) =>
  registerToolsEnv(() => ({ shell: true, fullStage: true, phone: false, runtimeWindow: false, winW: 1440, ...over }));
const withPanel = () => { layout.value = { mode: 1, items: [{ id: "p1", appId: "core", viewId: "settings", slot: "sidebar-panel" }] } as typeof layout.value; };
let root: HTMLElement;
const draw = async () => { await act(() => { render(h(ToolsPanel, {}), root); }); };
const key = async (el: Element, k: string, shiftKey = false) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  layout.value = { mode: 1, items: [] }; setToolsSide("right"); setToolsOpen(true); setToolsWidth(300); env();
});
afterEach(() => { render(null, root); root.remove(); layout.value = { mode: 1, items: [] }; setToolsSide("right"); setToolsOpen(true); setToolsWidth(300); });

describe("the side panel on the right", () => {
  it("draws nothing without a view: no empty column, no tab", async () => {
    await draw();
    expect(root.innerHTML).toBe("");
  });

  it("is a named column holding the view, with a resize edge and a Hide button", async () => {
    withPanel(); await draw();
    const panel = root.querySelector("aside.tools-panel.sb-panel");
    expect(panel?.getAttribute("aria-label")).toBe("Side panel");
    expect(panel?.getAttribute("data-pane")).toBe("p1");
    expect(root.querySelector('[role="separator"][aria-label="Resize side panel"]')).toBeTruthy();
    expect(root.querySelector('button[aria-label="Hide side panel"]')).toBeTruthy();
    expect(root.querySelector(".pbody")).toBeTruthy();
  });

  it("is not drawn here when it lives in the sidebar: by choice, in a narrow window, on a phone, in a runtime window", async () => {
    withPanel();
    setToolsSide("left"); await draw(); expect(root.innerHTML).toBe("");
    setToolsSide("right");
    for (const over of [{ winW: 899 }, { phone: true }, { runtimeWindow: true }, { shell: false }]) {
      env(over); await draw();
      expect(root.innerHTML, JSON.stringify(over)).toBe("");
    }
  });

  it("closes to a tab that opens it again", async () => {
    withPanel(); await draw();
    await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Hide side panel"]')?.click(); });
    expect(toolsOpen.value).toBe(false);
    expect(root.querySelector(".tools-panel")).toBeNull();
    const tab = root.querySelector<HTMLButtonElement>('button.tools-tab[aria-label="Show side panel"]') as HTMLButtonElement;
    expect(tab.getAttribute("aria-expanded")).toBe("false");
    await act(() => { tab.click(); });
    expect(toolsOpen.value).toBe(true);
    expect(root.querySelector(".tools-panel")).toBeTruthy();
  });

  it("opens for a view asked for in it, also when that view is already there behind the tab", async () => {
    withPanel(); setToolsOpen(false); await draw();
    await act(() => { openView({ appId: "core", viewId: "settings" }); });
    expect(toolsOpen.value).toBe(false); // the same page, in the main area
    await act(() => { openView({ appId: "core", viewId: "settings", slot: "sidebar-panel" }); });
    expect(toolsOpen.value).toBe(true);
    expect(root.querySelector(".tools-panel")?.getAttribute("data-pane")).toBe("p1");
  });

  it("is a tab, not a column, while one view fills the window", async () => {
    withPanel(); env({ fullStage: false }); await draw();
    expect(root.querySelector(".tools-panel")).toBeNull();
    expect(root.querySelector(".tools-tab")).toBeTruthy();
    expect(toolsOpen.value).toBe(true); // its own state is kept for when the shell comes back
  });

  it("resizes from the keyboard and stays inside its limits", async () => {
    withPanel(); await draw();
    const grip = root.querySelector('[role="separator"]') as Element;
    await key(grip, "ArrowLeft");
    expect(toolsWidth.value).toBe(300 + TOOLS_KEY_STEP);
    await key(grip, "ArrowRight"); await key(grip, "ArrowRight");
    expect(toolsWidth.value).toBe(300 - TOOLS_KEY_STEP);
    await key(grip, "ArrowLeft", true);
    expect(toolsWidth.value).toBe(300 - TOOLS_KEY_STEP + TOOLS_KEY_STEP * 4);
    await key(grip, "Home"); expect(toolsWidth.value).toBe(TOOLS_MIN_W);
    await key(grip, "ArrowRight"); expect(toolsWidth.value).toBe(TOOLS_MIN_W);
    await key(grip, "End"); expect(toolsWidth.value).toBe(TOOLS_MAX_W);
    await key(grip, "ArrowLeft"); expect(toolsWidth.value).toBe(TOOLS_MAX_W);
    expect(grip.getAttribute("aria-valuenow")).toBe(String(TOOLS_MAX_W));
  });

  it("gives the stage its minimum in a small window, whatever width was remembered", async () => {
    withPanel(); setToolsWidth(520);
    Object.defineProperty(window, "innerWidth", { value: 920, configurable: true });
    const { winW } = await import("../state/store");
    const before = winW.value; winW.value = 920;
    await draw();
    expect(Number(root.querySelector('[role="separator"]')?.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(920 - 360);
    winW.value = before;
  });

  it("closes from the resize edge with Enter", async () => {
    withPanel(); await draw();
    await key(root.querySelector('[role="separator"]') as Element, "Enter");
    expect(toolsOpen.value).toBe(false);
  });
});
