// @vitest-environment happy-dom
/**
 * Sidebar toggle & collapse performance benchmark + regression guard.
 * Measures:
 *  1. Pure geometry hot-paths (ns/op across 100k iterations)
 *  2. End-to-end Cmd+S toggleSidebar() commit latency & DOM work
 *  3. 60-frame sidebar glide in FrameLayer (per-frame µs, getBoundingClientRect/getComputedStyle counts)
 *  4. TopBand ResizeObserver :root CSS custom property mutation count (full-doc style recalc trigger)
 *  5. AppFrame onPlaced rect push latency & redundant layout reads
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";
import {
  apps, contexts, hideSidebarOnCollapse, layout, sidebarCollapsed, sidebarHidden,
  sidebarToggleStyle, sidebarWidth, titles, winH, winW,
} from "../state/store";
import { Frame } from "./Frame";
import { toggleSidebar } from "./TopBand";
import { FrameLayer, FrameSlot, syncFrameLayerNow } from "./layer/FrameLayer";
import { clipTo, frameRadius, hostTransform, placeIn, sameGeom } from "./layer/geometry";
import { bottomRadius, bottomRadiusFromCss, predictPageBounds, sameRect, toWindowRect } from "./rect";
import { mountedFrames, parked } from "../state/frames";
import type { ViewItem } from "../state/layout";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const makeApp = (id: string, name: string): ShellApp => ({
  id,
  version: "1.0.0",
  sha256: `sha_${id}`,
  source: "bundled",
  enabled: true,
  scope: { kind: "workspace", id: "ws-bench" },
  manifest: {
    id,
    name,
    version: "1.0.0",
    entry: { ui: "index.html" },
    views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }],
    capabilities: [{ id: "host.webview" }],
  },
} as unknown as ShellApp);

const APPS = [makeApp("dev.mini.browser", "Browser"), makeApp("dev.mini.agent", "Agent")];
const ITEMS: ViewItem[] = [
  { id: "v_b1", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 50 },
  { id: "v_b2", appId: "dev.mini.agent", viewId: "main", slot: "pane", size: 50 },
];

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}),
      saveCoreSettings: async () => ({}),
      iconUrl: () => "",
      saveLayout: async () => ({}),
    },
  };
});

function benchNs(name: string, iters: number, fn: () => void): number {
  // Warmup for JIT
  for (let i = 0; i < Math.min(5000, iters); i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  const dtMs = performance.now() - t0;
  const nsPerOp = (dtMs * 1e6) / iters;
  console.log(`[BENCH] ${name}: ${nsPerOp.toFixed(1)} ns/op (${iters} iters in ${dtMs.toFixed(2)} ms)`);
  return nsPerOp;
}

describe("sidebar toggle & collapse performance benchmark", () => {
  let root: HTMLElement;
  let resizeCallbacks: Array<{ cb: ResizeObserverCallback; targets: Set<Element> }> = [];

  beforeEach(() => {
    localStorage.setItem("mini.firstRunSeen", "true");
    resizeCallbacks = [];
    vi.stubGlobal("ResizeObserver", class MockRO {
      entry: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb, targets: new Set() };
        resizeCallbacks.push(this.entry);
      }
      observe(el: Element) { this.entry.targets.add(el); }
      unobserve(el: Element) { this.entry.targets.delete(el); }
      disconnect() { this.entry.targets.clear(); }
    });
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({}))));
    vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
    winW.value = 1440;
    winH.value = 900;
    hideSidebarOnCollapse.value = true;
    sidebarCollapsed.value = false;
    sidebarHidden.value = false;
    sidebarWidth.value = 252;
    contexts.value = { local: [{ id: "ws-bench", name: "Bench" }], accounts: [], active: { workspace: "ws-bench" } } as never;
    apps.value = APPS;
    layout.value = { mode: 2, items: ITEMS } as never;
    titles.value = { v_b1: { title: "Browser" }, v_b2: { title: "Agent" } };
    parked.value = [];
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. pure geometry hot paths (sub-microsecond targets)", () => {
    const layer = { left: 0, top: 0, right: 1440, bottom: 900 };
    const slot = { left: 252, top: 48, right: 1437, bottom: 897 };
    const main = { x: 252, y: 48, w: 1185, h: 849 };
    const rA = { x: 252, y: 48, w: 1185, h: 849 };
    const rB = { x: 252, y: 48, w: 1185, h: 849 };
    const gA = { r: rA, t: "translate(252px, 48px)", o: "0px 0px", z: 1 };
    const gB = { r: rB, t: "translate(252px, 48px)", o: "0px 0px", z: 1 };
    const style = { borderBottomLeftRadius: "14px", borderBottomRightRadius: "14px" };
    let sink = 0;

    const placeNs = benchNs("placeIn", 200_000, () => { sink += placeIn(slot, layer).w; });
    const transformNs = benchNs("hostTransform(plain)", 200_000, () => { sink += hostTransform(rA, null).transform.length; });
    const sameGeomNs = benchNs("sameGeom(hit)", 200_000, () => { sink += sameGeom(gA, gB) ? 1 : 0; });
    const clipNs = benchNs("clipTo(unclipped)", 200_000, () => { sink += clipTo(rA, main) ? 1 : 0; });
    const radiusNs = benchNs("frameRadius", 200_000, () => { sink += frameRadius({ radius: "14px", bare: false, bl: "14px", br: "14px" }).length; });
    const winRectNs = benchNs("toWindowRect", 200_000, () => { sink += toWindowRect(slot, 1).w; });
    const sameRectNs = benchNs("sameRect(hit)", 200_000, () => { sink += sameRect(rA, rB) ? 1 : 0; });
    const botRadNs = benchNs("bottomRadius", 200_000, () => { sink += bottomRadius(style, 1); });
    const botRadCssNs = benchNs("bottomRadiusFromCss", 200_000, () => { sink += bottomRadiusFromCss("0 0 14px 14px", 1); });
    const frameR = { x: 3, y: 48, w: 1434, h: 849, radius: 14 };
    const inset = { pageId: "wv_1", left: 0, top: 32, right: 0, bottom: 0 };
    const predictNs = benchNs("predictPageBounds(0-hop)", 200_000, () => { sink += predictPageBounds(frameR, inset)?.w ?? 0; });

    expect(sink).toBeGreaterThan(0);
    // All pure per-frame geometry hot paths MUST stay well under 1 microsecond (sub-microsecond).
    expect(placeNs).toBeLessThan(1000);
    expect(transformNs).toBeLessThan(1000);
    expect(sameGeomNs).toBeLessThan(1000);
    expect(clipNs).toBeLessThan(1000);
    expect(radiusNs).toBeLessThan(1000);
    expect(winRectNs).toBeLessThan(1000);
    expect(sameRectNs).toBeLessThan(1000);
    expect(botRadNs).toBeLessThan(1000);
    expect(botRadCssNs).toBeLessThan(1000);
    expect(predictNs).toBeLessThan(1000);
  });

  it("2. TopBand ResizeObserver :root CSS var mutations during 60-frame sidebar glide (must be 0)", () => {
    act(() => render(h(Frame, {}), root));
    const setPropSpy = vi.spyOn(document.documentElement.style, "setProperty");
    setPropSpy.mockClear();

    const topband = must(root.querySelector<HTMLElement>(".topband"));
    const free = topband.querySelector<HTMLElement>(".grow");
    const right = topband.querySelector<HTMLElement>(".tb-right");
    expect(topband).toBeTruthy();

    // Simulate 60 frames of .topband left gliding from 252px to 0px (right edge fixed at 1440px, asymmetric left/right clusters).
    const t0 = performance.now();
    for (let f = 0; f < 60; f++) {
      const left = Math.round(252 * (1 - f / 59));
      const width = 1440 - left;
      topband.getBoundingClientRect = () => new DOMRect(left, 0, width, 48);
      if (free) free.getBoundingClientRect = () => new DOMRect(left + 120, 0, width - 380, 48);
      if (right) right.getBoundingClientRect = () => new DOMRect(1440 - 260, 0, 260, 48);
      for (const { cb, targets } of resizeCallbacks) {
        if (free && targets.has(free)) {
          cb([{ target: free } as unknown as ResizeObserverEntry], {} as ResizeObserver);
        }
      }
    }
    const dtMs = performance.now() - t0;
    const rootWrites = setPropSpy.mock.calls.filter(([prop]) => prop === "--tb-room-w" || prop === "--tb-right-w").length;
    console.log(`[BENCH] TopBand 60-frame glide: ${dtMs.toFixed(2)} ms, :root style.setProperty calls = ${rootWrites}`);
    // Zero :root CSS var mutations during sidebar glide -> zero full-document style recalculations!
    expect(rootWrites).toBe(0);
    expect(topband.style.getPropertyValue("--tb-room-w")).not.toBe("");
    expect(dtMs).toBeLessThan(500);
  });

  it("3. FrameLayer 60-frame sidebar glide: per-frame cost & DOM read counts", () => {
    // Mount a minimal shell with 2 FrameSlots + FrameLayer
    const TestStage = () => h("div", { class: "shell" },
      h("main", { class: "main" },
        h("div", { class: "panes" },
          ITEMS.map((item) => h("div", { key: item.id, class: "pane" },
            h("div", { class: "phead" }),
            h("div", { class: "pbody" }, h(FrameSlot, { item })),
          )),
        ),
      ),
      h(FrameLayer, {}),
    );
    act(() => render(h(TestStage, {}), root));
    // Ensure frames are mounted
    expect(mountedFrames.value.size).toBeGreaterThanOrEqual(2);

    const layerEl = must(root.querySelector<HTMLElement>(".frame-layer"));
    const mainEl = must(root.querySelector<HTMLElement>(".main"));
    const slotEls = [...root.querySelectorAll<HTMLElement>(".fl-slot")];
    layerEl.getBoundingClientRect = () => new DOMRect(0, 0, 1440, 900);

    let rectReads = 0;
    let styleReads = 0;
    const origGCS = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      styleReads++;
      return origGCS.call(window, el, pseudo);
    });

    // Warm up 1 placement so caches populate
    mainEl.getBoundingClientRect = () => { rectReads++; return new DOMRect(252, 48, 1185, 849); };
    must(slotEls[0]).getBoundingClientRect = () => { rectReads++; return new DOMRect(252, 78, 592, 819); };
    must(slotEls[1]).getBoundingClientRect = () => { rectReads++; return new DOMRect(845, 78, 592, 819); };
    syncFrameLayerNow();

    rectReads = 0;
    styleReads = 0;
    const FRAMES = 120;
    const t0 = performance.now();
    for (let f = 0; f < FRAMES; f++) {
      const left = 252 * (1 - f / (FRAMES - 1));
      const stageW = 1437 - left;
      const halfW = stageW / 2;
      mainEl.getBoundingClientRect = () => { rectReads++; return new DOMRect(left, 48, stageW, 849); };
      must(slotEls[0]).getBoundingClientRect = () => { rectReads++; return new DOMRect(left, 78, halfW - 1, 819); };
      must(slotEls[1]).getBoundingClientRect = () => { rectReads++; return new DOMRect(left + halfW, 78, halfW, 819); };
      syncFrameLayerNow();
    }
    const dtMs = performance.now() - t0;
    const usPerFrame = (dtMs * 1000) / FRAMES;
    console.log(`[BENCH] FrameLayer 120-frame glide (2 panes): ${usPerFrame.toFixed(1)} µs/frame (${dtMs.toFixed(2)} ms total), rectReads/frame=${(rectReads / FRAMES).toFixed(1)}, getComputedStyle/frame=${(styleReads / FRAMES).toFixed(1)}`);
    expect(usPerFrame).toBeLessThan(10_000);
  });

  it("4. Cmd+S toggleSidebar() round-trip latency (20 toggles)", () => {
    sidebarToggleStyle.value = "instant";
    try {
      act(() => render(h(Frame, {}), root));
      // Warmup
      act(() => toggleSidebar());
      act(() => toggleSidebar());

      const TOGGLES = 20;
      const t0 = performance.now();
      for (let i = 0; i < TOGGLES; i++) {
        act(() => toggleSidebar());
      }
      const dtMs = performance.now() - t0;
      console.log(`[BENCH] toggleSidebar() docked x${TOGGLES}: ${(dtMs / TOGGLES).toFixed(3)} ms/toggle (${dtMs.toFixed(2)} ms total)`);
      expect(dtMs).toBeLessThan(5000);
    } finally {
      sidebarToggleStyle.value = "overlay";
    }
  });

  it("5. Cmd+S zero-render Overlay toggleSidebar() latency (1000 raw + 40 act toggles, zero DOM remount)", () => {
    sidebarToggleStyle.value = "overlay";
    sidebarHidden.value = true;
    try {
      act(() => render(h(Frame, {}), root));
      const host = root.querySelector(".sb-overlay-host");
      const scrim = root.querySelector(".sb-scrim.sb-scrim-clear");
      expect(host).not.toBeNull();
      expect(scrim).not.toBeNull();
      // Warmup
      act(() => toggleSidebar());
      act(() => toggleSidebar());

      // Raw 1,000-toggle burst (measures pure synchronous Cmd+S signal + direct DOM class/inert mutation, zero Preact renders)
      const RAW = 1000;
      const tRaw0 = performance.now();
      for (let i = 0; i < RAW; i++) toggleSidebar();
      const rawMs = performance.now() - tRaw0;
      const rawUs = (rawMs * 1000) / RAW;
      console.log(`[BENCH] toggleSidebar() zero-render Overlay raw x${RAW}: ${rawUs.toFixed(2)} µs/toggle (${rawMs.toFixed(2)} ms total)`);

      const TOGGLES = 40;
      const t0 = performance.now();
      for (let i = 0; i < TOGGLES; i++) {
        act(() => toggleSidebar());
      }
      const dtMs = performance.now() - t0;
      const usPerToggle = (dtMs * 1000) / TOGGLES;
      console.log(`[BENCH] toggleSidebar() zero-render Overlay act() x${TOGGLES}: ${usPerToggle.toFixed(1)} µs/toggle (${(dtMs / TOGGLES).toFixed(3)} ms/toggle, ${dtMs.toFixed(2)} ms total)`);
      // Exact same host & scrim DOM nodes kept mounted across all 1,040 toggles (0 mount/unmount stalls).
      expect(root.querySelector(".sb-overlay-host")).toBe(host);
      expect(root.querySelector(".sb-scrim.sb-scrim-clear")).toBe(scrim);
      expect(rawUs).toBeLessThan(500);
      expect(dtMs / TOGGLES).toBeLessThan(2);
    } finally {
      sidebarToggleStyle.value = "overlay";
    }
  });
});
