// @vitest-environment happy-dom
// The lens is a review of the tab that opened it, not of whichever tab a keyboard shortcut selects next.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Tab } from "../core/types";
import type { EngineInfo } from "../engines/model";

const deny = vi.hoisted(() => ({
  bridge: vi.fn(() => { throw new Error("Unexpected bridge operation in the lens fixture"); }),
  engine: vi.fn(() => { throw new Error("Unexpected engine activation in the lens fixture"); }),
  save: vi.fn(() => { throw new Error("Unexpected preference save in the lens fixture"); }),
}));
vi.mock("../mini", async (orig) => {
  const actual = await orig<typeof import("../mini")>();
  const local = () => () => {};
  return {
    ...actual, standalone: true, onSidebar: local, onSlot: local,
    iframeRect: async () => null, viewInstance: () => "lens-fixture",
    engineAction: deny.bridge, hostGet: deny.bridge, hostRole: deny.bridge,
    mini: {
      context: { workspace: "lens-fixture" }, app: { id: "dev.mini.browser" },
      on: local, handle: local, cap: deny.bridge, request: deny.bridge,
      kv: { get: async () => undefined, set: deny.bridge, delete: deny.bridge },
      ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: deny.bridge },
    },
  };
});
vi.mock("../pages", async (orig) => ({
  ...(await orig<typeof import("../pages")>()), startPageEffects: () => [],
  setContainer: () => {}, scheduleBounds: () => {},
}));
vi.mock("../engines/switch", async (orig) => ({
  ...(await orig<typeof import("../engines/switch")>()), startPendingSwitches: () => () => {}, requestEngine: deny.engine,
}));
vi.mock("../engines/registry", async (orig) => ({
  ...(await orig<typeof import("../engines/registry")>()), saveRule: deny.save, loadEngines: deny.bridge,
}));
vi.mock("../shell", async (orig) => ({
  ...(await orig<typeof import("../shell")>()), occlude: () => () => {},
}));
// Main removes its idle snooze timer on mount; isolate that unrelated scheduler integration.
vi.mock("../sidebar", async (orig) => ({
  ...(await orig<typeof import("../sidebar")>()), dropWakeScheduleIfIdle: async () => {},
}));
vi.mock("../state", async (orig) => {
  const actual = await orig<typeof import("../state")>();
  return {
    ...actual, refreshTabs: async () => {},
    dispatch: vi.fn(async (...actions: Parameters<typeof actual.dispatch>) => {
      const [action] = actions;
      if (actions.length !== 1 || action?.type !== "activate") throw new Error("Only in-memory tab selection is allowed");
      const old = actual.tabs.peek();
      if (!old.tabs.some(tab => tab.id === action.id)) throw new Error("Unknown fixture tab");
      actual.tabs.value = { ...old, activeId: action.id };
      return actual.tabs.peek();
    }),
  };
});

import { Main } from "./Main";
import { currentEngine, engines } from "../engines/registry";
import { pages } from "../pages";
import { dispatch, settings, tabs } from "../state";

const page = (id: string, host: string): Tab => ({
  id, title: id, url: `https://${host}.invalid/lens`, pinned: false, private: false, agent: false, lastActive: 1,
});
const a = page("tab-a", "lens-a");
const b = page("tab-b", "lens-b");
const builtin: EngineInfo = { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, available: true, downloaded: true };
const chromium: EngineInfo = { id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, available: true, downloaded: true };

it("retires the engine lens on the next-tab shortcut until the new ring is opened", async () => {
  vi.stubGlobal("fetch", deny.bridge);
  const root = document.body.appendChild(document.createElement("div"));
  const ring = () => {
    const el = root.querySelector<HTMLButtonElement>('[data-testid="lens-ring"]');
    if (!el) throw new Error("Missing the Browser engine ring");
    return el;
  };
  const panel = () => document.querySelector<HTMLElement>('[data-testid="lens-panel"]');
  const step = async (key: "PageUp" | "PageDown", target: EventTarget = ring()) => {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true });
    await act(() => { target.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  };

  try {
    settings.value = { ...settings.peek(), labsLens: true };
    tabs.value = { ...tabs.peek(), tabs: [a, b], activeId: a.id };
    engines.value = [builtin, chromium];
    currentEngine.value = builtin.id;
    pages.value = { [a.id]: { loading: false, engine: builtin.id }, [b.id]: { loading: false, engine: chromium.id } };
    await act(() => { render(h(Main, {}), root); });

    expect(ring().getAttribute("aria-label")).toContain("Engine lens: Built-in");
    await act(() => ring().click());
    const choice = panel()?.querySelector<HTMLButtonElement>("button.lens-opt");
    if (!choice) throw new Error("Missing the original engine review");
    choice.focus();
    expect(panel()?.querySelector("[data-testid=lens-why]")?.textContent).toContain("Built-in");
    await step("PageDown", choice);
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "activate", id: b.id }));
    expect(tabs.peek().activeId).toBe(b.id);
    expect(ring().getAttribute("aria-label")).toContain("Engine lens: Chromium");
    expect(panel()).toBeNull();

    await step("PageUp");
    expect(tabs.peek().activeId).toBe(a.id);
    expect(panel()).toBeNull();
    await step("PageDown");
    expect(tabs.peek().activeId).toBe(b.id);
    expect(panel()).toBeNull();
    await act(() => ring().click());
    expect(panel()?.querySelector("[data-testid=lens-why]")?.textContent).toContain("Chromium");
    expect(deny.engine).not.toHaveBeenCalled();
    expect(deny.save).not.toHaveBeenCalled();
    expect(root.querySelector("iframe")).toBeNull();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
    vi.unstubAllGlobals();
    expect(deny.bridge).not.toHaveBeenCalled();
  }
});
