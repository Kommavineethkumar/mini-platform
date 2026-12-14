// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { hideSidebarOnCollapse, sidebarCollapsed, sidebarHidden, sidebarMode, sidebarSheet, sidebarToggleStyle, winW } from "../state/store";

vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  winW.value = 1400; vi.stubGlobal("innerWidth", 1400); sidebarCollapsed.value = false;
  // Every test starts from the shipped default (Overlay, nothing hidden, no sheet) so order never matters.
  sidebarToggleStyle.value = "overlay"; sidebarHidden.value = false; sidebarSheet.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function press(target: EventTarget = document.body, options: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true, ...options });
  act(() => { target.dispatchEvent(e); });
  return e;
}

it("toggles only unmodified, nonrepeating Cmd+S in the focused macOS shell", () => {
  expect(press().defaultPrevented).toBe(true);
  expect(sidebarHidden.value).toBe(true);
  // Overlay is the default: the sidebar stays hidden and the next press opens it as a sheet over the page.
  expect(press().defaultPrevented).toBe(true);
  expect(sidebarMode.value).toBe("hidden");
  expect(sidebarSheet.value).toBe(true);
  expect(press().defaultPrevented).toBe(true);
  expect(sidebarSheet.value).toBe(false);
  for (const options of [{ ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }, { metaKey: false, ctrlKey: true }]) {
    expect(press(document.body, options).defaultPrevented).toBe(false);
    expect(sidebarCollapsed.value).toBe(false);
  }
  vi.stubGlobal("__MINI__", { desktop: true, platform: "windows" });
  expect(press().defaultPrevented).toBe(false);
  vi.stubGlobal("__MINI__", { desktop: false, platform: "macos" });
  expect(press().defaultPrevented).toBe(false);
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.mocked(document.hasFocus).mockReturnValue(false);
  expect(press().defaultPrevented).toBe(false);
  expect(sidebarCollapsed.value).toBe(false);
});

it("keeps the icon strip when enabled and restores the full sidebar on the next press", () => {
  hideSidebarOnCollapse.value = false;
  sidebarToggleStyle.value = "slide";
  try {
    press();
    expect(sidebarMode.value).toBe("rail");
    expect(root.querySelector(".sidebar.rail")).not.toBeNull();
    press();
    expect(sidebarMode.value).toBe("full");
    expect(root.querySelector(".sidebar")).not.toBeNull();
  } finally {
    hideSidebarOnCollapse.value = true;
    sidebarHidden.value = false;
  }
});

it("leaves save to forms, editable content, and app frames", () => {
  for (const tag of ["input", "textarea", "select"]) {
    const el = document.createElement(tag); document.body.appendChild(el); el.focus();
    const save = vi.fn(); el.addEventListener("keydown", save);
    expect(press(el).defaultPrevented).toBe(false);
    expect(save).toHaveBeenCalledOnce();
    expect(sidebarCollapsed.value).toBe(false);
    el.remove();
  }
  const form = document.createElement("form"); form.innerHTML = '<button type="button">Save</button><div contenteditable="true"><span>text</span></div>';
  document.body.appendChild(form);
  for (const el of [form.querySelector("button")!, form.querySelector("span")!]) {
    expect(press(el).defaultPrevented).toBe(false);
    expect(sidebarCollapsed.value).toBe(false);
  }
  form.remove();
  const iframe = document.createElement("iframe");
  vi.spyOn(document, "activeElement", "get").mockReturnValue(iframe);
  expect(press(window).defaultPrevented).toBe(false);
  expect(sidebarCollapsed.value).toBe(false);
});
