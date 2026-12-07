// @vitest-environment happy-dom
// Every registered frame (registry.ts) drags the window from its bare chrome and leaves macOS's window buttons their room
// (actions.tsx: DragRegion, WindowBand, trafficProps; windowDrag.ts's data-window-drag delegate). Parameterised over FRAMES,
// so a frame added there without a drag region or a traffic inset fails here. The drawn geometry (that the room really clears
// the buttons) is the browser suites' (frames*.browser.mjs); happy-dom applies no stylesheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FRAMES } from "./registry";
import type { FrameDef } from "./registry";

const postMessage = vi.fn();
let root: HTMLElement | undefined;

function mount(def: FrameDef, mini: { desktop: boolean; platform: string; token: string } | undefined): HTMLElement {
  vi.stubGlobal("__MINI__", mini);
  const el = document.createElement("div");
  el.className = `shell desktop${mini?.platform === "macos" ? " traffic" : ""}`;
  document.body.append(el);
  root = el;
  act(() => render(h(def.Chrome, {}), el));
  postMessage.mockClear();
  return el;
}

const press = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init }));
const DRAG = JSON.stringify({ type: "window", op: "startDrag" });
const ZOOM = JSON.stringify({ type: "window", op: "zoom" });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("ipc", { postMessage });
});
afterEach(() => {
  if (root) { const el = root; act(() => render(null, el)); el.remove(); root = undefined; }
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const frames = Object.values(FRAMES).filter((def): def is FrameDef => !!def);

it("covers all nine frames", () => {
  expect(frames.map((d) => d.id).sort()).toEqual(["dial", "island", "lamp", "leaf", "poster", "ruler", "sheet", "tint", "wall"]);
});

describe.each(frames.map((def) => [def.id, def] as const))("%s frame", (_id, def) => {
  const mac = { desktop: true, platform: "macos", token: "t" };

  it("drags the window from its bare chrome, and a double press zooms", () => {
    const el = mount(def, mac);
    const regions = [...el.querySelectorAll("[data-window-drag]")];
    expect(regions.length, "a region marked data-window-drag").toBeGreaterThan(0);
    for (const region of [...regions, ...el.querySelectorAll("[data-window-drag] .window-drag-space")]) {
      press(region);
      expect(postMessage, region.className).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenLastCalledWith(DRAG);
      postMessage.mockClear();
      press(region, { detail: 2 });
      expect(postMessage).toHaveBeenCalledOnce();
      expect(postMessage).toHaveBeenLastCalledWith(ZOOM);
      postMessage.mockClear();
    }
  });

  it("leaves its buttons, tabs and links their own presses", () => {
    const el = mount(def, mac);
    const controls = [...el.querySelectorAll('button, a, input, [role="tab"], [tabindex], .nodrag')];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      press(control);
      for (const child of control.querySelectorAll("*")) press(child);
    }
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("does not drag on a secondary or modified press, or outside the desktop", () => {
    let el = mount(def, mac);
    const region = el.querySelector("[data-window-drag]");
    if (!region) throw new Error("no drag region");
    press(region, { button: 2 });
    press(region, { metaKey: true });
    expect(postMessage).not.toHaveBeenCalled();
    act(() => render(null, el)); el.remove();
    el = mount(def, undefined);
    for (const region of el.querySelectorAll("[data-window-drag]")) press(region);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("gives the element at the window's top-left the traffic inset on macOS only", () => {
    let el = mount(def, mac);
    expect(el.querySelectorAll("[data-traffic]").length, "an element with data-traffic on macOS").toBeGreaterThan(0);
    act(() => render(null, el)); el.remove();
    el = mount(def, { desktop: true, platform: "windows", token: "t" });
    expect(el.querySelectorAll("[data-traffic]")).toHaveLength(0);
    act(() => render(null, el)); el.remove();
    el = mount(def, undefined);
    expect(el.querySelectorAll("[data-traffic]")).toHaveLength(0);
  });
});
