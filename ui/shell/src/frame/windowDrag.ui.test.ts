// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { sidebarCollapsed, sidebarSheet, winW } from "../state/store";

vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
let root: HTMLElement;
const postMessage = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage });
  winW.value = 1400; sidebarCollapsed.value = false; sidebarSheet.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
  postMessage.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("sends native drag only for primary presses on empty chrome", () => {
  const press = (selector: string, init: MouseEventInit = {}) => {
    const el = root.querySelector(selector);
    expect(el, selector).not.toBeNull();
    el!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init }));
  };
  for (const selector of [".topband", ".topband .window-drag-space", ".tb-title", ".tb-title .a", ".sidebar .drag", ".sidebar .drag .window-drag-space"]) press(selector);
  expect(postMessage).toHaveBeenCalledTimes(6);
  expect(postMessage).toHaveBeenLastCalledWith(JSON.stringify({ type: "window", op: "startDrag" }));
  postMessage.mockClear();
  for (const selector of [".topband button", ".tb-center", ".sidebar .drag button", ".sb-grip"]) press(selector);
  const title = root.querySelector(".tb-title")!;
  const nested = document.createElement("span");
  title.querySelector(".a")!.append(nested);
  nested.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  expect(postMessage).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ type: "window", op: "startDrag" }));
  postMessage.mockClear();
  for (const html of ['<button><span></span></button>', '<a href="#"><span></span></a>', '<input>', '<span contenteditable="true"><span></span></span>', '<span tabindex="0"><span></span></span>', '<span role="button"><span></span></span>', '<span class="selectable"><span></span></span>', '<span style="user-select: text"></span>']) {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    title.append(holder);
    holder.querySelector("span span, button span, a span, input, [style]")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    holder.remove();
  }
  press(".topband", { button: 2 });
  press(".topband", { ctrlKey: true });
  expect(postMessage).not.toHaveBeenCalled();
  vi.stubGlobal("__MINI__", { desktop: true, platform: "windows" });
  press(".topband"); press(".sidebar .drag");
  expect(postMessage).toHaveBeenCalledTimes(2);
  postMessage.mockClear();
  vi.stubGlobal("__MINI__", undefined);
  press(".topband");
  expect(postMessage).not.toHaveBeenCalled();
});
