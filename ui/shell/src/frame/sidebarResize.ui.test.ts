// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { effect } from "@preact/signals";
import { Grip } from "./sidebar/Grip";
import { Frame } from "./Frame";
import { toggleSidebar } from "./TopBand";
import { hideSidebarOnCollapse, sidebarCollapsed, sidebarHidden, sidebarHoverReveal, sidebarResizing, sidebarSheet, sidebarToggleStyle, sidebarWidth, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { occlusionReasons } from "../state/occlusion";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
let root: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); vi.stubGlobal("innerWidth", 1400);
  winW.value = 1400; sidebarToggleStyle.value = "instant"; sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarHoverReveal.value = true; sidebarSheet.value = false; sidebarWidth.value = 252;
  root = document.createElement("div"); document.body.appendChild(root); act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); sidebarToggleStyle.value = "overlay"; sidebarHidden.value = false; sidebarHoverReveal.value = true; sidebarSheet.value = false; layoutMode.value = "shell"; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function pointer(target: Element, type: string, x: number) { target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, pointerId: 1 })); }

it("coalesces 121 pointer moves into one width update per frame and persists the release coordinate once", () => {
  const grip = root.querySelector(".sb-grip")!;
  const widths: number[] = [];
  const stop = effect(() => { widths.push(sidebarWidth.value); });
  const writes = vi.spyOn(localStorage, "setItem");
  try {
    widths.length = 0;
    act(() => {
      pointer(grip, "pointerdown", 252);
      for (let i = 0; i < 120; i++) pointer(grip, "pointermove", 260 + i % 28);
      pointer(grip, "pointermove", 287);
    });
    expect(widths).toEqual([]);
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(widths).toEqual([287]);
    act(() => { pointer(grip, "pointermove", 150); pointer(grip, "pointermove", 277); });
    expect(widths).toEqual([287]);
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(widths).toEqual([287, 274]);
    expect(grip.getAttribute("data-detent")).toBe("default");
    expect(grip.hasAttribute("data-release")).toBe(false);
    expect(writes.mock.calls.filter(([key]) => key === "mini.sidebarWidth")).toHaveLength(0);
    act(() => { pointer(grip, "pointermove", 280); pointer(grip, "pointerup", 230); });
    expect(widths).toEqual([287, 274, 230]);
    expect(sidebarWidth.value).toBe(230);
    expect(writes.mock.calls.filter(([key]) => key === "mini.sidebarWidth")).toEqual([["mini.sidebarWidth", "230"]]);
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(widths).toEqual([287, 274, 230]);
  } finally { stop(); }
});

for (const end of ["pointercancel", "lostpointercapture", "unmount", "registered cancel"] as const) {
  it(`discards a queued grip preview on ${end} without committing`, () => {
    const pending = new Map<number, FrameRequestCallback>();
    let seq = 0;
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { pending.set(++seq, callback); return seq; }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => { pending.delete(id); }));
    let cancel: (() => void) | undefined;
    const onPreview = vi.fn(), onCancel = vi.fn(), onCommit = vi.fn();
    act(() => render(h(Grip, { width: 252, onStart: vi.fn(), onPreview, onCancel, onCommit, onSet: vi.fn(), onReset: vi.fn(), onCollapse: vi.fn(), registerCancel: (fn) => { cancel = fn; } }), root));
    const grip = root.querySelector(".sb-grip")!;
    act(() => { pointer(grip, "pointerdown", 252); pointer(grip, "pointermove", 280); });
    expect(onPreview).not.toHaveBeenCalled();
    expect(pending.size).toBe(1);
    act(() => {
      if (end === "unmount") render(null, root);
      else if (end === "registered cancel") cancel!();
      else pointer(grip, end, 280);
    });
    expect(pending.size).toBe(0);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
    act(() => { pointer(grip, "pointermove", 300); pointer(grip, "pointerup", 300); });
    expect(onPreview).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(cancel).toBeUndefined();
  });
}
it("snaps only after dragging past the threshold, preserves width, and reuses hover occlusion", () => {
  const grip = root.querySelector(".sb-grip")!;
  act(() => { pointer(grip, "pointerdown", 252); pointer(grip, "pointermove", 220); pointer(grip, "pointerup", 220); });
  expect(sidebarWidth.value).toBe(220); expect(sidebarHidden.value).toBe(false);
  act(() => { pointer(grip, "pointerdown", 220); pointer(grip, "pointermove", 150); pointer(grip, "pointerup", 150); });
  expect(sidebarHidden.value).toBe(true); expect(sidebarWidth.value).toBe(220);
  expect(localStorage.getItem("mini.sidebarWidth")).toBe("220");
  const edge = root.querySelector<HTMLElement>(".sb-edge")!;
  act(() => { edge.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  const sheet = root.querySelector<HTMLElement>(".sidebar.sheet")!;
  expect(sheet).not.toBeNull(); expect(occlusionReasons.value).toContain("sidebar-sheet");
  act(() => { edge.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: sheet })); sheet.dispatchEvent(new MouseEvent("mouseenter")); });
  expect(sidebarSheet.value).toBe(true);
  act(() => { sheet.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body })); });
  expect(sidebarSheet.value).toBe(false); expect(occlusionReasons.value).not.toContain("sidebar-sheet");
  act(() => toggleSidebar());
  expect(sidebarHidden.value).toBe(false); expect(sidebarWidth.value).toBe(220);
});
it("cancels a drag and disables hover without disabling the toggle", () => {
  const grip = root.querySelector(".sb-grip")!;
  const writes = vi.spyOn(localStorage, "setItem");
  act(() => { pointer(grip, "pointerdown", 252); pointer(grip, "pointermove", 100); });
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(sidebarWidth.value).toBe(200);
  act(() => pointer(grip, "pointercancel", 100));
  expect(writes.mock.calls.filter(([key]) => key === "mini.sidebarWidth")).toHaveLength(0);
  writes.mockRestore();
  expect(sidebarHidden.value).toBe(false); expect(sidebarWidth.value).toBe(252);
  expect(localStorage.getItem("mini.sidebarWidth")).toBe("252");
  act(() => { sidebarHidden.value = true; sidebarHoverReveal.value = false; });
  expect(root.querySelector(".sb-edge")).toBeNull();
  expect(localStorage.getItem("mini.sidebarHoverReveal")).toBe("false");
  act(() => toggleSidebar()); expect(sidebarHidden.value).toBe(false);
  act(() => { sidebarCollapsed.value = true; });
  const rail = root.querySelector<HTMLElement>(".sidebar.rail")!;
  act(() => { rail.dispatchEvent(new MouseEvent("mouseenter")); vi.advanceTimersByTime(400); });
  expect(sidebarSheet.value).toBe(false);
});

for (const scenario of [{ width: 799, mode: "shell" }, { width: 1400, mode: "browser" }] as const) {
  it(`opens the sheet on the first toggle after snap at ${scenario.width}px in ${scenario.mode} mode`, () => {
    act(() => { sidebarHidden.value = true; winW.value = scenario.width; layoutMode.value = scenario.mode; });
    act(() => toggleSidebar());
    expect(sidebarHidden.value).toBe(false); expect(sidebarSheet.value).toBe(true);
    expect(root.querySelector(".sidebar.sheet")).not.toBeNull();
  });
}
it("uses a strict snap boundary and rolls back on lost capture", () => {
  const grip = root.querySelector(".sb-grip")!;
  act(() => { pointer(grip, "pointerdown", 252); pointer(grip, "pointerup", 160); });
  expect(sidebarHidden.value).toBe(false); expect(sidebarWidth.value).toBe(200);
  act(() => { pointer(grip, "pointerdown", 200); pointer(grip, "pointermove", 300); pointer(grip, "lostpointercapture", 300); });
  expect(sidebarWidth.value).toBe(200); expect(localStorage.getItem("mini.sidebarWidth")).toBe("200");
  act(() => { pointer(grip, "pointerdown", 200); pointer(grip, "pointerup", 159); });
  expect(sidebarHidden.value).toBe(true); expect(sidebarWidth.value).toBe(200);
});

for (const width of [1000, 799]) {
  it(`cancels an active drag when the grip disappears at ${width}px`, () => {
    const grip = root.querySelector(".sb-grip")!;
    act(() => { pointer(grip, "pointerdown", 252); pointer(grip, "pointermove", 300); });
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(sidebarWidth.value).toBe(300); expect(sidebarResizing.value).toBe(true);
    act(() => { winW.value = width; });
    expect(root.querySelector(".sb-grip")).toBeNull();
    expect(sidebarWidth.value).toBe(252); expect(sidebarResizing.value).toBe(false);
    act(() => { pointer(grip, "pointerup", 310); winW.value = 1400; });
    expect(sidebarWidth.value).toBe(252);
    act(() => { sidebarWidth.value = 280; });
    expect(localStorage.getItem("mini.sidebarWidth")).toBe("280");
  });
}

for (const width of [800, 1099, 1100]) {
  it(`restores the docked sidebar without opening a sheet at ${width}px`, () => {
    hideSidebarOnCollapse.value = false;
    act(() => { sidebarHidden.value = true; winW.value = width; });
    act(() => toggleSidebar());
    expect(sidebarHidden.value).toBe(false); expect(sidebarSheet.value).toBe(false);
    expect(root.querySelector(width < 1100 ? ".sidebar.rail" : ".sidebar:not(.rail)")).not.toBeNull();
  });
}
