// @vitest-environment happy-dom
// The way back from a floating sidebar: "Keep sidebar open" stands where "Hide sidebar" does and docks it beside the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { toggleSidebar } from "./TopBand";
import { hideSidebarOnCollapse, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarMode, sidebarSheet, sidebarToggleStyle, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { PEEK_DELAY_MS } from "../state/sidebarPeekModel";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

let root: HTMLElement;
const size = (w: number) => { vi.stubGlobal("innerWidth", w); winW.value = w; };
const reset = () => {
  sidebarToggleStyle.value = "overlay"; hideSidebarOnCollapse.value = true; sidebarHoverReveal.value = true;
  sidebarHidden.value = false; sidebarCollapsed.value = false; sidebarSheet.value = false; layoutMode.value = "shell";
};
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  size(1400); reset();
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); reset(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const docked = () => root.querySelector<HTMLElement>(".sidebar:not(.sheet)");
const floating = () => root.querySelector<HTMLElement>(".shell > .sidebar.sheet, .sb-overlay-host.open > .sidebar.sheet");
const button = (label: string) => root.querySelector<HTMLButtonElement>(`.sidebar button[aria-label^="${label}"]`);
const keep = () => button("Keep sidebar open");
const toggle = () => act(() => toggleSidebar());

describe("keep sidebar open", () => {
  it("docks the sidebar that floats after it was hidden, and the next hide works as before", () => {
    expect(keep()).toBeNull();
    toggle(); toggle();
    expect([sidebarMode.value, !!floating()]).toEqual(["hidden", true]);
    act(() => keep()!.click());
    expect([sidebarMode.value, sidebarSheet.value, sidebarHidden.value]).toEqual(["full", false, false]);
    expect(docked()).not.toBeNull();
    expect([keep(), !!button("Hide sidebar")]).toEqual([null, true]);
    toggle();
    expect(sidebarMode.value).toBe("hidden");
  });

  it("leaves the keyboard on the button that hides it again", () => {
    toggle(); toggle();
    keep()!.focus();
    act(() => { keep()!.click(); });
    act(() => { vi.advanceTimersByTime(50); });
    expect(document.activeElement).toBe(button("Hide sidebar"));
  });

  it("docks the sidebar the pointer brought from the edge", () => {
    toggle();
    act(() => { root.querySelector(".sb-edge")!.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(PEEK_DELAY_MS); });
    act(() => keep()!.click());
    expect([sidebarMode.value, sidebarSheet.value]).toEqual(["full", false]);
  });

  it("is not offered where the window has no room to keep it", () => {
    act(() => size(1000));
    toggle();
    expect(floating()).not.toBeNull();
    expect(keep()).toBeNull();
    act(() => { size(1400); });
    expect(sidebarMode.value).toBe("full");
  });
});

describe("the icon strip with the floating style", () => {
  beforeEach(() => { act(() => { hideSidebarOnCollapse.value = false; }); });

  it("folds to the strip of icons the person asked for, floats over it, and docks again", () => {
    toggle();
    expect(sidebarMode.value).toBe("rail");
    toggle();
    expect([sidebarMode.value, !!floating()]).toEqual(["rail", true]);
    toggle();
    expect([sidebarMode.value, !!floating()]).toEqual(["rail", false]);
    toggle();
    act(() => keep()!.click());
    expect(sidebarMode.value).toBe("full");
  });

  it("never hides the strip for good in a middling window", () => {
    act(() => size(1000));
    toggle();
    expect([sidebarMode.value, sidebarSheet.value]).toEqual(["rail", true]);
    toggle();
    act(() => size(1400));
    expect(sidebarMode.value).toBe("full");
  });
});
