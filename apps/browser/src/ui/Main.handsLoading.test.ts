// @vitest-environment happy-dom
// The previous document's Visible hands must not cover a replacement still loading in the same surface.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Tab } from "../core/types";

const deny = vi.hoisted(() => ({
  bridge: vi.fn(() => { throw new Error("Unexpected bridge operation in the Hands fixture"); }),
  agent: vi.fn(() => { throw new Error("Unexpected Agent operation in the Hands fixture"); }),
}));
vi.mock("../mini", async (orig) => {
  const actual = await orig<typeof import("../mini")>();
  const local = () => () => {};
  return {
    ...actual, standalone: true, onSidebar: local, onSlot: local,
    iframeRect: async () => null, viewInstance: () => "hands-fixture",
    engineAction: deny.bridge, hostGet: deny.bridge, hostRole: deny.bridge,
    mini: {
      context: { workspace: "hands-fixture" }, app: { id: "dev.mini.browser" },
      on: local, handle: local, cap: deny.bridge, request: deny.bridge,
      kv: { get: async () => undefined, set: deny.bridge, delete: deny.bridge },
      ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: deny.bridge },
    },
  };
});
vi.mock("../agent", () => ({
  openAction: deny.agent, pauseAgent: deny.agent, resume: deny.agent, takeOver: deny.agent, stopAgent: deny.agent,
  runOf: deny.agent, registerAgentActions: deny.agent, loadAgentActions: deny.agent,
}));
vi.mock("./ControlBar", () => ({ AccessBar: () => null, ControlBar: () => null, PersonalTabBar: () => null }));
vi.mock("./Offscreen", () => ({ OffscreenPages: () => null }));
vi.mock("../pages", async (orig) => ({
  ...(await orig<typeof import("../pages")>()), startPageEffects: () => [],
  setContainer: () => {}, scheduleBounds: () => {},
}));
vi.mock("../engines/offscreen", async (orig) => ({
  ...(await orig<typeof import("../engines/offscreen")>()), focusSurface: () => {},
}));
vi.mock("../engines/switch", async (orig) => ({
  ...(await orig<typeof import("../engines/switch")>()), startPendingSwitches: () => () => {}, requestEngine: deny.bridge,
}));
vi.mock("../engines/registry", async (orig) => ({
  ...(await orig<typeof import("../engines/registry")>()), saveRule: deny.bridge, loadEngines: deny.bridge,
}));
// Main removes its idle snooze timer on mount; no scheduler is part of this fixture.
vi.mock("../sidebar", async (orig) => ({
  ...(await orig<typeof import("../sidebar")>()), dropWakeScheduleIfIdle: async () => {},
}));
vi.mock("../state", async (orig) => ({
  ...(await orig<typeof import("../state")>()), refreshTabs: async () => {}, dispatch: deny.bridge,
}));

import { Main } from "./Main";
import { handsTracks } from "../hands";
import { activeShellPage } from "../pageSelectors";
import { pages } from "../pages";
import { activeTab, settings, tabs } from "../state";

const original: Tab = {
  id: "hands-tab", url: "https://hands-fixture.invalid/old", title: "Original document",
  pinned: false, private: false, agent: true, control: "agent", lastActive: 1,
};
const replacement: Tab = { ...original, url: "https://hands-fixture.invalid/new", title: "Replacement document" };
const wvId = "hands-synthetic-view";

it("does not show the previous document's Visible hands on a replacement that is still loading", async () => {
  vi.stubGlobal("fetch", deny.bridge);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const root = document.body.appendChild(document.createElement("div"));
  const layer = () => root.querySelector('[data-testid="hands-layer"]');
  const cursor = () => root.querySelector<HTMLButtonElement>(".hands-grab");
  const trail = () => [...root.querySelectorAll<HTMLElement>(".hands-trail")].map(mark => mark.style.left);
  const surface = { wvId, adapter: "offscreen" as const, engine: "fixture" };

  try {
    settings.value = { ...settings.peek(), labsHands: true };
    tabs.value = { ...tabs.peek(), tabs: [original], activeId: original.id };
    pages.value = { [original.id]: { ...surface, loading: false, loadStart: 1, loadCompletion: 1 } };
    handsTracks.value = { [wvId]: { cursor: { x: 80, y: 90 }, trail: [{ x: 30, y: 40 }] } };
    await act(() => { render(h(Main, {}), root); });
    expect(cursor()?.style.left).toBe("74px");
    expect(trail()).toEqual(["26px"]);

    await act(() => {
      tabs.value = { ...tabs.peek(), tabs: [replacement] };
      pages.value = { [original.id]: { ...surface, loading: true, loadStart: 2, loadCompletion: 1 } };
    });
    expect(activeTab.peek()?.url).toBe(replacement.url);
    expect(activeShellPage.peek()).toMatchObject({ wvId, loading: true });
    expect(layer()).toBeNull();
    expect(cursor()).toBeNull();
    expect(trail()).toEqual([]);

    await act(() => {
      // Model the normal completed-load clear and fresh display marks without firing an engine event.
      pages.value = { [replacement.id]: { ...surface, loading: false, loadStart: 2, loadCompletion: 2 } };
      handsTracks.value = { [wvId]: { cursor: { x: 170, y: 190 }, trail: [{ x: 130, y: 150 }] } };
    });
    expect(cursor()?.style.left).toBe("164px");
    expect(trail()).toEqual(["126px"]);
    expect(root.querySelector("iframe,canvas")).toBeNull();
  } finally {
    await act(() => { render(null, root); });
    root.remove();
    vi.unstubAllGlobals();
    expect(deny.agent).not.toHaveBeenCalled();
    expect(deny.bridge).not.toHaveBeenCalled();
  }
});
