// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { TopbarActions } from "./TopbarActions";
import { apps, focusedId, layout, sidebarCollapsed, sidebarSheet, winW } from "../state/store";
import { api } from "../api/client";
import { storedSettings } from "../state/topbarActions";

vi.hoisted(() => { Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" }); });
vi.mock("./TopBand", async (orig) => ({ ...await orig<typeof import("./TopBand")>(), TopBand: () => null }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, invoke: vi.fn(async () => ({ status: "ok" })), saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  winW.value = 1400; sidebarCollapsed.value = false; sidebarSheet.value = false;
  apps.value = [{ id: "app", enabled: true, scope: { kind: "personal" }, manifest: { name: "App", views: [], actions: [{ id: "app.save", title: "Save" }], topbar: { actions: [{ id: "save", title: "Save", icon: "save", action: "app.save", shortcut: "Mod+S" }] } } } as never];
  layout.value = { mode: 1, items: [{ id: "view", appId: "app", viewId: "main", slot: "pane" }] };
  focusedId.value = "view";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { for (const el of Array.from(root.children)) act(() => render(null, el)); act(() => render(null, root)); root.remove(); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; storedSettings.value = {}; vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

for (const order of ["frame-first", "app-first"] as const) {
  it(`gives the app save priority with ${order} listener order`, () => {
    const frame = document.createElement("div"), actions = document.createElement("div");
    root.append(frame, actions);
    if (order === "frame-first") { act(() => render(h(Frame, {}), frame)); act(() => render(h(TopbarActions, {}), actions)); }
    else { act(() => render(h(TopbarActions, {}), actions)); act(() => render(h(Frame, {}), frame)); }
    const chrome = document.createElement("button"); root.appendChild(chrome); chrome.focus();
    expect(document.activeElement).toBe(chrome);
    const e = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
    act(() => { chrome.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(true);
    expect(api.invoke).toHaveBeenCalledOnce();
    expect(sidebarCollapsed.value).toBe(false);
    act(() => { render(null, frame); render(null, actions); });
  });
}

it("leaves save to a focused editor even when the app declares Mod+S", () => {
  act(() => render(h(Frame, {}), root));
  const other = document.createElement("div"); root.appendChild(other);
  act(() => render(h(TopbarActions, {}), other));
  const editor = document.createElement("textarea"); root.appendChild(editor); editor.focus();
  const save = vi.fn(); editor.addEventListener("keydown", save);
  const e = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
  act(() => { editor.dispatchEvent(e); });
  expect(save).toHaveBeenCalledOnce();
  expect(e.defaultPrevented).toBe(false);
  expect(api.invoke).not.toHaveBeenCalled();
  expect(sidebarCollapsed.value).toBe(false);
  act(() => render(null, other));
});

it("reserves canonical Super+S even in More, but not a hidden action", () => {
  const app = apps.value[0]!;
  apps.value = [{ ...app, manifest: { ...app.manifest, topbar: { actions: [{ id: "save", title: "Save", icon: "save", action: "app.save", shortcut: "Super+S" }] } } }];
  winW.value = 700;
  const frame = document.createElement("div"), actions = document.createElement("div"); root.append(frame, actions);
  act(() => { render(h(Frame, {}), frame); render(h(TopbarActions, {}), actions); });
  const chrome = document.createElement("button"); root.appendChild(chrome); chrome.focus();
  const press = () => { const e = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true }); act(() => { chrome.dispatchEvent(e); }); return e; };
  expect(press().defaultPrevented).toBe(true);
  expect(api.invoke).toHaveBeenCalledOnce();
  expect(sidebarCollapsed.value).toBe(false);
  storedSettings.value = { "topbar.actions.app": { show: { save: false } } };
  expect(press().defaultPrevented).toBe(true);
  expect(api.invoke).toHaveBeenCalledOnce();
  expect(sidebarSheet.value).toBe(true);
});
