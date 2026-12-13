// @vitest-environment happy-dom
// Flow SHL-30, a narrow window: under 800 px the sidebar leaves the side and the top band's sidebar button opens it as a sheet.
// Escape or a press outside closes it, focus goes into it and back, and widening past 800 px puts a left-open sheet away.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { leavesNarrow } from "./narrowSheet";
import { NARROW_W } from "../state/packLayout";
import { apps, focusedId, layout, maxPanes, hideSidebarOnCollapse, sidebarCollapsed, sidebarMode, sidebarSheet, winW } from "../state/store";
import { sidebarEntries } from "../state/sidebar";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

describe("leaving the narrow window", () => {
  it("is only the step from narrow to wide", () => {
    expect(leavesNarrow(true, false)).toBe(true);
    expect(leavesNarrow(false, false)).toBe(false);
    expect(leavesNarrow(false, true)).toBe(false);
    expect(leavesNarrow(true, true)).toBe(false);
  });
});

describe("the sidebar in a narrow window", () => {
  let root: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [] } } as never];
    hideSidebarOnCollapse.value = false; winW.value = NARROW_W - 100; sidebarCollapsed.value = false; sidebarSheet.value = false;
    layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
    sidebarEntries.value = [{ appId: "browser", id: "a", kind: "tab", title: "Narrow tab", state: { active: true } }];
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(h(Frame, {}), root));
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); sidebarSheet.value = false; winW.value = 1000; vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
  const toggle = () => root.querySelector<HTMLButtonElement>('.topband [aria-label="Show sidebar"]') as HTMLButtonElement;
  const open = () => { act(() => { toggle().click(); vi.advanceTimersByTime(50); }); };

  it("takes the sidebar off the side and keeps one pane", () => {
    expect(sidebarMode.value).toBe("hidden");
    expect(maxPanes.value).toBe(1);
    expect(root.querySelector(".sidebar")).toBeNull();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens as a sheet from the sidebar button, takes focus, and Escape closes it and gives focus back", () => {
    toggle().focus();
    open();
    const sheet = root.querySelector<HTMLElement>(".sidebar.sheet");
    expect(sheet).not.toBeNull();
    expect(root.querySelector(".sb-scrim")).not.toBeNull();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(sheet?.contains(document.activeElement)).toBe(true);
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); vi.advanceTimersByTime(50); });
    expect(root.querySelector(".sidebar.sheet")).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it("closes on a press outside it", () => {
    open();
    act(() => { root.querySelector<HTMLElement>(".sb-scrim")?.click(); });
    expect(sidebarSheet.value).toBe(false);
    expect(root.querySelector(".sidebar.sheet")).toBeNull();
  });

  it("goes back to the side when the window widens past 800 px", () => {
    open();
    expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
    act(() => { winW.value = NARROW_W + 100; });
    expect(sidebarSheet.value).toBe(false);
    expect(root.querySelector(".sidebar.sheet")).toBeNull();
    expect(root.querySelector(".sidebar.rail")).not.toBeNull();
    // Narrow again, the sheet waits for the button.
    act(() => { winW.value = NARROW_W - 100; });
    expect(root.querySelector(".sidebar")).toBeNull();
  });
});
