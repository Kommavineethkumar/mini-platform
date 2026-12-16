// @vitest-environment happy-dom
// Agent storage's key where Ctrl is the modifier (Windows, Linux): Ctrl+Alt+K reaches the Browser view that has focus. The pane
// arrangement keys are also Ctrl+Alt chords, and used to end the handling of every Ctrl+Alt press, so the Browser never saw this one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.hoisted(() => { Object.defineProperty(navigator, "platform", { configurable: true, value: "Win32" }); });
const notifyView = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./appCommand", async (orig) => ({ ...(await orig<typeof import("./appCommand")>()), notifyView }));
vi.mock("./TopBand", async (orig) => ({ ...(await orig<typeof import("./TopBand")>()), TopBand: () => null }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

import { Frame } from "./Frame";
import { focusedId, layout, sidebarCollapsed, winW } from "../state/store";

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; sidebarCollapsed.value = false;
  layout.value = { mode: 1, items: [{ id: "view", appId: "dev.mini.browser", viewId: "main", slot: "pane" }] };
  focusedId.value = "view";
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.clearAllMocks(); vi.unstubAllGlobals(); });

// happy-dom answers getModifierState("AltGraph") with altKey, which would make every Ctrl+Alt press look like AltGr. A real Ctrl+Alt press on
// Windows and Linux is not AltGr, so these events say so.
const press = (init: KeyboardEventInit, altGr = false) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  e.getModifierState = (k: string) => (k === "AltGraph" ? altGr : k === "Control" ? !!init.ctrlKey : k === "Alt" ? !!init.altKey : false);
  act(() => { document.body.dispatchEvent(e); });
  return e;
};

describe("Ctrl+Alt+K in the shell", () => {
  it("asks the focused Browser view for Agent storage", () => {
    const e = press({ key: "k", code: "KeyK", ctrlKey: true, altKey: true });
    expect(notifyView).toHaveBeenCalledExactlyOnceWith("view", "browser.agentStorage");
    expect(e.defaultPrevented).toBe(true);
  });

  it("leaves it alone where Ctrl+Alt is AltGr, and for other Ctrl+Alt letters the Browser has no key for", () => {
    press({ key: "k", code: "KeyK", ctrlKey: true, altKey: true }, true);
    press({ key: "x", code: "KeyX", ctrlKey: true, altKey: true });
    expect(notifyView).not.toHaveBeenCalled();
  });

  it("still gives the pane arrangement keys their own handling", () => {
    layout.value = { mode: 2, items: [{ id: "view", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "other", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
    const e = press({ key: "ArrowRight", code: "ArrowRight", ctrlKey: true, altKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(focusedId.value).toBe("other");
    expect(notifyView).not.toHaveBeenCalled();
  });
});
