// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarResizing, sidebarSheet, sidebarWidth, winW } from "../state/store";
import { sidebarDetent } from "../state/sidebarDetents";
import { politeText, resetAnnouncements } from "../state/announce";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); vi.stubGlobal("innerWidth", 1400);
  winW.value = 1400; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarHoverReveal.value = true; sidebarSheet.value = false; sidebarWidth.value = 252;
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarHidden.value = false; sidebarCollapsed.value = false; sidebarWidth.value = 252; sidebarDetent.value = null; resetAnnouncements(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const grip = () => root.querySelector<HTMLElement>(".sb-grip")!;
function pointer(target: Element, type: string, x: number) { target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, pointerId: 1 })); }
function key(target: Element, k: string, shiftKey = false) { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }

it("pulls a drag into a detent, marks it, and keeps sb-live on the shell only during the drag", async () => {
  const shell = root.querySelector(".shell")!;
  act(() => { sidebarWidth.value = 280; });
  expect(shell.classList.contains("sb-live")).toBe(false);
  act(() => { pointer(grip(), "pointerdown", 280); pointer(grip(), "pointermove", 249); });
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(sidebarWidth.value).toBe(252); expect(sidebarResizing.value).toBe(true);
  expect(shell.classList.contains("sb-live")).toBe(true);
  expect(grip().getAttribute("data-detent")).toBe("default"); expect(grip().hasAttribute("data-active")).toBe(true);
  act(() => pointer(grip(), "pointerup", 249));
  expect(sidebarWidth.value).toBe(252); expect(sidebarResizing.value).toBe(false);
  expect(shell.classList.contains("sb-live")).toBe(false);
  expect(grip().getAttribute("data-detent")).toBe("default"); expect(grip().hasAttribute("data-active")).toBe(false);
  expect(localStorage.getItem("mini.sidebarWidth")).toBe("252");
  act(() => { vi.advanceTimersByTime(700); });
  expect(grip().hasAttribute("data-detent")).toBe(false);
  await Promise.resolve();
  expect(politeText.value).toBe("Default, 252 pixels");
});

it("leaves a width outside every detent free and shows the release-to-hide state", () => {
  act(() => { pointer(grip(), "pointerdown", 252); pointer(grip(), "pointermove", 232); });
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(sidebarWidth.value).toBe(232); expect(grip().hasAttribute("data-detent")).toBe(false);
  act(() => pointer(grip(), "pointermove", 150));
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(sidebarWidth.value).toBe(200); expect(grip().getAttribute("data-release")).toBe("hide");
  expect(grip().getAttribute("aria-valuetext")).toBe("Release to hide the sidebar");
  act(() => pointer(grip(), "pointercancel", 150));
  expect(sidebarWidth.value).toBe(252); expect(grip().hasAttribute("data-release")).toBe(false);
});

it("says its value and steps with the keyboard", () => {
  const g = grip();
  expect([g.getAttribute("role"), g.getAttribute("aria-valuemin"), g.getAttribute("aria-valuemax"), g.getAttribute("aria-valuenow"), g.getAttribute("aria-valuetext")]).toEqual(["separator", "200", "320", "252", "252 pixels, Default"]);
  act(() => key(g, "ArrowLeft"));
  expect(sidebarWidth.value).toBe(236); expect(g.getAttribute("aria-valuenow")).toBe("236"); expect(g.getAttribute("aria-valuetext")).toBe("236 pixels");
  act(() => key(g, "ArrowRight", true));
  expect(sidebarWidth.value).toBe(252); expect(g.getAttribute("data-detent")).toBe("default");
  act(() => key(g, "ArrowRight", true));
  expect(sidebarWidth.value).toBe(300); expect(g.getAttribute("aria-valuetext")).toBe("300 pixels, Comfortable");
  act(() => key(g, "End")); expect(sidebarWidth.value).toBe(320);
  act(() => key(g, "Home")); expect(sidebarWidth.value).toBe(200);
  act(() => key(g, "Enter")); expect(sidebarWidth.value).toBe(252);
});

it("Shift+ArrowLeft from the compact detent collapses to the rail", () => {
  act(() => { sidebarWidth.value = 252; });
  act(() => key(grip(), "ArrowLeft", true));
  expect(sidebarWidth.value).toBe(212); expect(sidebarCollapsed.value).toBe(false);
  act(() => key(grip(), "ArrowLeft", true));
  expect(sidebarCollapsed.value).toBe(true); expect(sidebarWidth.value).toBe(212);
  expect(root.querySelector(".sb-grip")).toBeNull(); expect(root.querySelector(".sidebar.rail")).not.toBeNull();
  expect(sidebarDetent.value).toBeNull();
});
