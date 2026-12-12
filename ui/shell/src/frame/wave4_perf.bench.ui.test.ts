// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render } from "preact";
import { act } from "preact/test-utils";
import type { Context } from "@mini/types";
import type { ShellApp } from "../api/client";
import {
  apps, contexts, layout, sidebarCollapsed, sidebarHidden, sidebarWidth,
  titles, winH, winW, switchContext, openView, focusView,
} from "../state/store";
import { stepWorkspace } from "../state/workspaceStep";
import { Panes } from "./Panes";
import { Sidebar } from "./Sidebar";
import { FrameLayer, syncFrameLayerNow } from "./layer/FrameLayer";
import { parked, visibleFrames } from "../state/frames";

import { toLayout, type ShellLayout } from "../state/layout";

const makeApp = (id: string, name: string, ws = "ws-a"): ShellApp => ({
  id,
  version: "1.0.0",
  sha256: `sha_${id}`,
  source: "bundled",
  enabled: true,
  scope: { kind: "workspace", id: ws },
  manifest: {
    id,
    name,
    version: "1.0.0",
    entry: { ui: "index.html" },
    views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"], default: "pane" }],
    capabilities: [],
  },
} as unknown as ShellApp);

const APPS_A = [makeApp("dev.mini.browser", "Browser", "ws-a"), makeApp("dev.mini.agent", "Agent", "ws-a"), makeApp("dev.mini.terminal", "Terminal", "ws-a")];
const APPS_B = [makeApp("dev.mini.notes", "Notes", "ws-b"), makeApp("dev.mini.agent", "Agent", "ws-b"), makeApp("dev.mini.browser", "Browser", "ws-b")];

const LAYOUT_A: ShellLayout = {
  mode: 2,
  items: [
    { id: "v_a1", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 50 },
    { id: "v_a2", appId: "dev.mini.agent", viewId: "main", slot: "pane", size: 50 },
  ],
};
const LAYOUT_B: ShellLayout = {
  mode: 2,
  items: [
    { id: "v_b1", appId: "dev.mini.notes", viewId: "main", slot: "pane", size: 50 },
    { id: "v_b2", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 50 },
  ],
};

let activeWs = "ws-a";
const netStats = vi.hoisted(() => ({ contexts: 0, setActive: 0, layout: 0, requests: 0, sessions: 0, appsFetch: 0 }));

const makeTree = (ws: string) => ({
  local: [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Work" }],
  accounts: [],
  active: { workspace: ws },
});

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}),
      saveCoreSettings: async () => ({}),
      iconUrl: () => "",
      contexts: vi.fn(async () => { netStats.contexts++; return makeTree(activeWs); }),
      setActive: vi.fn(async (c: Context) => { netStats.setActive++; activeWs = c.workspace; return c; }),
      layout: vi.fn(async (ws: string) => { netStats.layout++; return toLayout(ws === "ws-a" ? LAYOUT_A : LAYOUT_B); }),
      requests: vi.fn(async () => { netStats.requests++; return []; }),
      sessions: vi.fn(async () => { netStats.sessions++; return []; }),
      saveLayout: vi.fn(async () => ({})),
    },
  };
});

let root: HTMLElement;
let resizeCallbacks: Array<ResizeObserverCallback> = [];

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  activeWs = "ws-a";
  Object.assign(netStats, { contexts: 0, setActive: 0, layout: 0, requests: 0, sessions: 0, appsFetch: 0 });
  resizeCallbacks = [];
  vi.stubGlobal("ResizeObserver", class MockRO {
    cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) { this.cb = cb; resizeCallbacks.push(cb); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal("fetch", vi.fn((input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname === "/api/v1/apps") {
      netStats.appsFetch++;
      const ws = url.searchParams.get("workspace") ?? activeWs;
      return Promise.resolve(Response.json(ws === "ws-a" ? APPS_A : APPS_B));
    }
    return Promise.resolve(Response.json({}));
  }));
  winW.value = 1440;
  winH.value = 900;
  sidebarCollapsed.value = false;
  sidebarHidden.value = false;
  sidebarWidth.value = 252;
  contexts.value = makeTree("ws-a") as never;
  apps.value = APPS_A;
  layout.value = LAYOUT_A as never;
  titles.value = { v_a1: { title: "Docs" }, v_a2: { title: "Agent Chat" } };
  parked.value = [];
  root = document.createElement("div");
  document.body.appendChild(root);
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Wave 4 performance baseline", () => {
  it("benchmarks 120-frame window resize + sidebar resize re-renders in Panes and Sidebar", async () => {
    let panesRenders = 0;
    let sidebarRenders = 0;
    const prevDiff = options.diffed;
    options.diffed = (vnode) => {
      if (vnode?.type === Panes) panesRenders++;
      if (vnode?.type === Sidebar) sidebarRenders++;
      prevDiff?.(vnode);
    };
    try {
      act(() => {
        render(h("div", { class: "shell" }, h(Sidebar, { sheet: false }), h("main", { class: "main" }, h(Panes, {}))), root);
      });
      panesRenders = 0;
      sidebarRenders = 0;

      const panesEl = root.querySelector(".panes") as HTMLElement;
      const t0 = performance.now();
      for (let i = 0; i < 120; i++) {
        const w = 1200 + (i % 60) * 4;
        const hPx = 760 + (i % 40) * 4;
        act(() => {
          winW.value = w;
          winH.value = hPx;
          for (const cb of resizeCallbacks) {
            cb([{ target: panesEl, contentRect: { width: w - 260, height: hPx - 56 } } as unknown as ResizeObserverEntry], {} as ResizeObserver);
          }
        });
      }
      const elapsedMs = performance.now() - t0;
      console.log(JSON.stringify({
        bench: "wave4.window_sidebar_resize_120f",
        frames: 120,
        panesRenders,
        sidebarRenders,
        totalMs: +elapsedMs.toFixed(2),
        msPerFrame: +(elapsedMs / 120).toFixed(3),
      }));
      expect(panesRenders).toBe(0);
      expect(sidebarRenders).toBeLessThanOrEqual(6);
      expect(panesEl).toBeTruthy();
    } finally {
      options.diffed = prevDiff;
    }
  });

  it("benchmarks 120-frame FrameLayer.place() during split-pane drag (getComputedStyle & DOM reads)", async () => {
    act(() => {
      render(
        h("div", { class: "shell is-resizing" },
          h("main", { class: "main" }, h(Panes, {})),
          h(FrameLayer, {}),
        ),
        root,
      );
    });
    await act(async () => { await Promise.resolve(); });

    // Give slots real bounding boxes so FrameLayer places them.
    const slots = [...root.querySelectorAll<HTMLElement>(".fl-slot")];
    let frameIdx = 0;
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("frame-layer") || this.classList.contains("main")) {
        return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      const si = slots.indexOf(this);
      if (si >= 0) {
        const split = 400 + (frameIdx % 200);
        const left = si === 0 ? 0 : split + 1;
        const width = si === 0 ? split : 1200 - split - 1;
        return { left, top: 36, right: left + width, bottom: 800, width, height: 764, x: left, y: 36, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });

    let gcsCalls = 0;
    const origGcs = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      gcsCalls++;
      return origGcs.call(window, el, pseudo);
    });

    // Prime once
    syncFrameLayerNow();
    gcsCalls = 0;

    const t0 = performance.now();
    for (frameIdx = 1; frameIdx <= 120; frameIdx++) {
      syncFrameLayerNow();
    }
    const elapsedMs = performance.now() - t0;
      console.log(JSON.stringify({
        bench: "wave4.frame_layer_place_120f",
        frames: 120,
        getComputedStyleCalls: gcsCalls,
        totalMs: +elapsedMs.toFixed(2),
        msPerFrame: +(elapsedMs / 120).toFixed(3),
      }));
      expect(gcsCalls).toBe(0);
      expect(slots.length).toBe(2);
  });

  it("benchmarks workspace switch (dropdown + swipe) HTTP calls, flicker check, and latency", async () => {
    act(() => {
      render(
        h("div", { class: "shell" },
          h("main", { class: "main" }, h(Panes, {})),
          h(FrameLayer, {}),
        ),
        root,
      );
    });
    await act(async () => { await Promise.resolve(); });

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("frame-layer") || this.classList.contains("main")) {
        return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList.contains("fl-slot")) {
        return { left: 0, top: 36, right: 600, bottom: 800, width: 600, height: 764, x: 0, y: 36, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });
    syncFrameLayerNow();

    // Check immediate post-switch flicker BEFORE next rAF:
    // After switching to ws-b, old ws-a host should ALREADY be hidden (data-hidden="1") and new ws-b host visible.
    let ghostFramesBeforeRaf = 0;
    let titlesWiped = 0;

    // 10 round-trip switches (20 switches total: 10 via dropdown switchContext, 10 via swipe stepWorkspace)
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      await act(async () => { await switchContext({ workspace: "ws-b" }); });
      await act(async () => { await Promise.resolve(); });
      const hostA = root.querySelector<HTMLElement>('.fl-host[data-frame="v_a1"]');
      if (hostA && hostA.dataset.hidden !== "1") ghostFramesBeforeRaf++;
      if (!titles.value["v_b1"] && i > 0) titlesWiped++;
      titles.value = { ...titles.value, v_b1: { title: "Project Notes" } };
      syncFrameLayerNow();

      await act(async () => { await stepWorkspace(-1); });
      await act(async () => { await Promise.resolve(); });
      const hostB = root.querySelector<HTMLElement>('.fl-host[data-frame="v_b1"]');
      if (hostB && hostB.dataset.hidden !== "1") ghostFramesBeforeRaf++;
      if (!titles.value["v_a1"]) titlesWiped++;
      syncFrameLayerNow();
    }
    const elapsedMs = performance.now() - t0;
    const totalHttp = netStats.contexts + netStats.setActive + netStats.layout + netStats.requests + netStats.sessions + netStats.appsFetch;
    console.log(JSON.stringify({
      bench: "wave4.workspace_switch_20x",
      switches: 20,
      totalMs: +elapsedMs.toFixed(2),
      msPerSwitch: +(elapsedMs / 20).toFixed(3),
      ghostFramesBeforeRaf,
      titlesWiped,
      totalHttpCalls: totalHttp,
      breakdown: { ...netStats },
    }));
    // Permanent Wave 4 regression guards:
    // 1) Zero flicker: old workspace frame is hidden BEFORE next rAF on every switch.
    expect(ghostFramesBeforeRaf).toBe(0);
    // 2) Zero header title flashes across switches.
    expect(titlesWiped).toBe(0);
    // 3) Zero redundant GET /contexts calls; layout/apps fetched at most once for cold ws-b.
    expect(netStats.contexts).toBe(0);
    expect(netStats.appsFetch).toBeLessThanOrEqual(1);
    expect(netStats.layout).toBeLessThanOrEqual(1);
    // 4) Parked cross-workspace frames stay alive in DOM without remounting.
    expect(root.querySelector('.fl-host[data-frame="v_b1"]')).toBeTruthy();
    expect(visibleFrames.value.size).toBeGreaterThan(0);
  });

  it("guards against getComputedStyle storms during split-pane drag and sidebar swipe momentum decay", async () => {
    act(() => {
      render(
        h("div", { class: "shell is-resizing" },
          h(Sidebar, { sheet: false }),
          h("main", { class: "main" }, h(Panes, {})),
          h(FrameLayer, {}),
        ),
        root,
      );
    });
    await act(async () => { await Promise.resolve(); });
    const sidebarEl = root.querySelector<HTMLElement>(".sidebar")!;
    let gcsCalls = 0;
    const origGcs = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      gcsCalls++;
      return origGcs.call(window, el, pseudo);
    });

    // Simulate a 40-tick inertial trackpad swipe across the sidebar: should only trigger 1 workspace step and
    // perform zero getComputedStyle calls during the 40-event wheel burst.
    const startSetActive = netStats.setActive;
    gcsCalls = 0;
    for (let i = 0; i < 40; i++) {
      sidebarEl.dispatchEvent(new WheelEvent("wheel", { deltaX: 25, deltaY: 0, bubbles: true, cancelable: true }));
    }
    const wheelGcsCalls = gcsCalls;
    await act(async () => { await Promise.resolve(); });
    expect(netStats.setActive - startSetActive).toBeLessThanOrEqual(1);
    expect(wheelGcsCalls).toBe(0);

    // Opening another app & switching panes updates FrameLayer hosts synchronously before next rAF.
    const openedId = openView({ appId: "dev.mini.terminal", slot: "pane" });
    await act(async () => { await Promise.resolve(); });
    if (openedId) {
      focusView(openedId);
      await act(async () => { await Promise.resolve(); });
      expect(root.querySelector(`.fl-host[data-frame="${openedId}"]`)).toBeTruthy();
    }
  });
});
