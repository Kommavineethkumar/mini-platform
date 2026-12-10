// @vitest-environment happy-dom
// Every registered frame (registry.ts) drags the window from its bare chrome and leaves macOS's window buttons their room
// (actions.tsx: DragRegion, WindowBand, trafficProps; windowDrag.ts's data-window-drag delegate), and releases that room in full
// screen (state/fullScreen.ts), where macOS hides the buttons. Parameterised over FRAMES,
// so a frame added there without a drag region or a traffic inset fails here. The drawn geometry (that the room really clears
// the buttons) is the browser suites' (frames*.browser.mjs); happy-dom applies no stylesheet.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fullScreen, receiveFullScreen } from "../../state/fullScreen";
import { titles } from "../../state/store";
import { FRAMES } from "./registry";
import type { FrameDef } from "./registry";
import { must } from "../../testSupport";

const postMessage = vi.fn();
let root: HTMLElement | undefined;

function mount(def: FrameDef, mini: { desktop: boolean; platform: string; token: string } | undefined): HTMLElement {
  vi.stubGlobal("__MINI__", mini);
  const el = document.createElement("div");
  el.className = `shell desktop${mini?.platform === "macos" ? " traffic" : ""}`;
  document.body.append(el);
  root = el;
  // Dial draws no top bar and no band: the window's drag and its buttons' room belong to the first pane's head.
  const head = def.id === "dial" && def.PaneHead
    ? h(def.PaneHead, { item: { id: "v1", appId: "dev.mini.dashboard", slot: "pane" } as never, focusedPane: true, multi: false, pos: "first", onPointerDown: () => {} })
    : null;
  act(() => render(h(Fragment, {}, h(def.Chrome, {}), head), el));
  postMessage.mockClear();
  return el;
}

const press = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init }));
const DRAG = JSON.stringify({ type: "window", op: "startDrag" });
// A double press asks for the user's title-bar double-click action (the desktop reads the OS setting).
const ZOOM = JSON.stringify({ type: "window", op: "titleDoubleClick" });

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

  it("releases the traffic inset in full screen, where macOS hides the buttons, and takes it back after", () => {
    const el = mount(def, mac);
    const marked = el.querySelectorAll("[data-traffic]").length;
    expect(marked).toBeGreaterThan(0);
    act(() => { expect(receiveFullScreen(true)).toBe(true); });
    expect(el.querySelectorAll("[data-traffic]"), "no data-traffic in full screen").toHaveLength(0);
    act(() => { receiveFullScreen(false); });
    expect(el.querySelectorAll("[data-traffic]")).toHaveLength(marked);
  });
});

// Found on the real macOS window: a pane head that drags the window is filled edge to edge by its own boxes (the title, the
// groups of buttons), so a press almost never lands on the head itself. Those boxes are its bare ground too.
describe("a pane head at the window's top drags from its title and between its buttons", () => {
  const mac = { desktop: true, platform: "macos", token: "t" };
  const item = { id: "v1", appId: "dev.mini.notes", slot: "pane" } as never;
  afterEach(() => { titles.value = {}; });

  function mountHead(def: FrameDef): HTMLElement {
    vi.stubGlobal("__MINI__", mac);
    const el = document.createElement("div");
    el.className = "shell desktop traffic";
    document.body.append(el);
    root = el;
    titles.value = { v1: { title: "Shopping list" } }; // a view with a name of its own, so the head draws a title
    act(() => render(h(must(def.PaneHead), { item, focusedPane: true, multi: false, pos: "first", onPointerDown: () => {} }), el));
    postMessage.mockClear();
    return el;
  }

  it.each([["tint", [".tint-start", ".tint-ttl", ".tint-tools"]], ["dial", [".dl-ttl"]]] as const)("%s", (id, boxes) => {
    const el = mountHead(must(FRAMES[id]));
    for (const selector of boxes) {
      const box = must(el.querySelector(selector), selector);
      expect(box, selector).not.toBeNull();
      expect(box.closest("[data-window-drag]"), `${selector} inside the head's drag region`).not.toBeNull();
      press(box);
      expect(postMessage, selector).toHaveBeenLastCalledWith(DRAG);
      postMessage.mockClear();
      press(box, { detail: 2 });
      expect(postMessage, selector).toHaveBeenLastCalledWith(ZOOM);
      postMessage.mockClear();
    }
    for (const control of el.querySelectorAll("button")) press(control);
    expect(postMessage, "the head's buttons keep their presses").not.toHaveBeenCalled();
  });
});

describe("Matte under macOS's window buttons (sheet.css)", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sheet", "sheet.css"), "utf8");

  it("drags the window from the row above the sheet, which is as tall as the room the sheet leaves", () => {
    const el = mount(must(FRAMES.sheet), { desktop: true, platform: "macos", token: "t" });
    const row = must(el.querySelector(".mt-winrow"));
    expect(row?.getAttribute("data-window-drag")).toBe("");
    press(row);
    expect(postMessage).toHaveBeenLastCalledWith(DRAG);
    expect(css).toContain(':root[data-frame="sheet"] .mt-winrow { position: absolute; top: 0; right: 0; left: var(--mt-strip); height: 0; }');
    expect(css).toContain(':root[data-frame="sheet"] .shell.traffic .mt-winrow { height: var(--mt-top); }');
  });

  it("starts the list below that row, clear of the zoom button", () => {
    // The buttons end at y = 32 (macos.rs: centre 25, 14px tall); the row the sheet leaves them must be at least that tall.
    expect(css).toMatch(/:root\[data-frame="sheet"\]:has\(\.shell\.traffic\) \{ --mt-top: 36px; \}/);
    expect(css).toContain(':root[data-frame="sheet"] .shell.traffic .mt-list { margin-top: var(--mt-top); }');
  });
});

describe("full screen (state/fullScreen.ts)", () => {
  afterEach(() => { act(() => { receiveFullScreen(false); }); });

  it("takes only a boolean from the desktop, and marks <html> for the CSS keyed there", () => {
    expect(receiveFullScreen("yes")).toBe(false);
    expect(receiveFullScreen(1)).toBe(false);
    expect(fullScreen.value).toBe(false);
    expect(receiveFullScreen(true)).toBe(true);
    expect(fullScreen.value).toBe(true);
    expect(document.documentElement.classList.contains("mini-fullscreen")).toBe(true);
    receiveFullScreen(false);
    expect(document.documentElement.classList.contains("mini-fullscreen")).toBe(false);
  });

  it("keeps a pop-out's title bar room only outside full screen", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "pop.css"), "utf8");
    expect(css).toContain("html.mini-macos.mini-fullscreen .pop-bar { padding-left: var(--sp-3); }");
  });

  it("is wired to the desktop's call, window.__MINI_SHELL__.fullScreen", () => {
    const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "main.tsx"), "utf8");
    expect(main).toContain("fullScreen: receiveFullScreen,");
  });
});
