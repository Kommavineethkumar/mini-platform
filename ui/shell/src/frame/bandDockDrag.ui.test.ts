// @vitest-environment happy-dom
// Dragging the docked strip's lower edge: the frames must not re-render on every pointer move, and the drag still ends
// at the height the pointer left it.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, hiddenFrames, layout, winH } from "../state/store";
import { BAND_DOCK_H, bandDock, clearBandDock, foldBandDock, setBandDock, sizeBandDock } from "../state/bandDock";
import { mountedFrames } from "../state/frames";
import type { ViewItem } from "../state/layout";
import { BandDock, bandDockHeight } from "./BandDock";
import { FrameLayer, FrameSlot } from "./layer/FrameLayer";

const renders = vi.hoisted(() => ({ count: 0 }));
vi.mock("./AppFrame", () => ({ AppFrame: ({ item }: { item: { id: string } }) => { renders.count++; return h("div", { "data-item": item.id }); } }));

const APP = "dev.test.app";
const items: ViewItem[] = ["a", "b", "c"].map((id) => ({ id, appId: APP, viewId: "main", slot: "pane" }));
const frames: FrameRequestCallback[] = [];
const runFrames = () => { for (const cb of frames.splice(0)) cb(performance.now()); };
let root: HTMLDivElement;

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames[id - 1] = () => {}; });
  HTMLElement.prototype.setPointerCapture ??= () => {};
  apps.value = [{
    id: APP, version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "test", sha256: "", installedAt: 0, dir: "",
    manifest: { id: APP, name: "Test", version: "1.0.0", publisher: { id: "test", name: "Test" }, entry: { ui: "index.html" }, views: [{ id: "main", title: "Test", slots: ["pane"] }], actions: [], capabilities: [] },
  }];
  layout.value = { mode: 1, items };
  clearBandDock();
  setBandDock({ appId: APP, viewId: "main" });
  root = document.createElement("div");
  document.body.appendChild(root);
  act(() => render(h("div", {}, h("main", { id: "main", class: "main" }, h(BandDock, {}), ...items.map((item) => h(FrameSlot, { item }))), h(FrameLayer, {})), root));
  await Promise.resolve();
  await Promise.resolve();
  runFrames();
});
afterAll(() => {
  act(() => render(null, root));
  root.remove();
  clearBandDock();
  apps.value = [];
  layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals();
});

const pointer = (type: string, clientY: number) => new PointerEvent(type, { bubbles: true, button: 0, clientY, pointerId: 1 });
const grip = () => root.querySelector<HTMLElement>(".band-dock-grip") as HTMLElement;
const main = () => root.querySelector<HTMLElement>("#main") as HTMLElement;
const cssHeight = () => main().style.getPropertyValue("--bdock-h");
const stored = () => JSON.parse(localStorage.getItem("mini.shell.bandDock") ?? "null");
function counting() {
  const n = { dockWrites: -1, mountedChanges: -1 };
  const stop = [effect(() => { void bandDock.value; n.dockWrites++; }), effect(() => { void mountedFrames.value; n.mountedChanges++; })];
  renders.count = 0;
  return { get: () => ({ ...n, appFrameRenders: renders.count }), stop: () => { for (const s of stop) s(); } };
}
function dragTo(...ys: number[]) {
  act(() => { grip().dispatchEvent(pointer("pointerdown", 500)); });
  for (const y of ys) act(() => { grip().dispatchEvent(pointer("pointermove", y)); runFrames(); });
}

describe("dragging the docked strip", () => {
  it("re-renders no frame and changes no signal per pointer move, follows through the strip's CSS height, and commits once on release", () => {
    expect(root.querySelectorAll("[data-item]")).toHaveLength(4);
    const n = counting();
    dragTo(...Array.from({ length: 100 }, (_, i) => 501 + i));
    // Was 400 frame renders, 100 strip writes (each re-rendering the whole shell, Frame.tsx) and 100 new frame maps.
    expect(n.get()).toEqual({ appFrameRenders: 0, dockWrites: 0, mountedChanges: 0 });
    expect(cssHeight()).toBe(`${BAND_DOCK_H + 100}px`);
    expect(grip().getAttribute("aria-valuenow")).toBe(String(BAND_DOCK_H + 100));
    act(() => { grip().dispatchEvent(pointer("pointerup", 600)); runFrames(); });
    expect(n.get()).toEqual({ appFrameRenders: 0, dockWrites: 1, mountedChanges: 0 });
    n.stop();
    expect(bandDock.value?.height).toBe(BAND_DOCK_H + 100);
    expect(stored()?.height).toBe(BAND_DOCK_H + 100);
    expect(cssHeight()).toBe(`${BAND_DOCK_H + 100}px`);
  });

  it("goes back to the height it had when the drag is cancelled, or released where it started", () => {
    const start = bandDock.value?.height;
    dragTo(530, 560);
    expect(cssHeight()).toBe(`${(start ?? 0) + 60}px`);
    act(() => { grip().dispatchEvent(pointer("pointercancel", 560)); });
    expect(bandDock.value?.height).toBe(start);
    expect(cssHeight()).toBe(`${start}px`);
    expect(grip().getAttribute("aria-valuenow")).toBe(String(start));
    dragTo(560, 500);
    act(() => { grip().dispatchEvent(pointer("pointerup", 500)); runFrames(); });
    expect(bandDock.value?.height).toBe(start);
    expect(cssHeight()).toBe(`${start}px`);
    expect(grip().getAttribute("aria-valuenow")).toBe(String(start));
  });
});

describe("the mounted frames", () => {
  it("keep the same map while the same frames are mounted, and make a new one when one comes or goes", () => {
    const n = counting();
    const map = mountedFrames.value;
    sizeBandDock(222);
    act(() => { foldBandDock(true); });
    act(() => { foldBandDock(false); });
    act(() => { layout.value = { ...layout.value }; });
    expect(mountedFrames.value).toBe(map);
    expect(n.get()).toEqual({ appFrameRenders: 0, dockWrites: 3, mountedChanges: 0 });
    act(() => { hiddenFrames.value = [{ id: "h1", appId: APP, viewId: "main" }]; });
    const withHidden = mountedFrames.value;
    expect(withHidden).not.toBe(map);
    expect(withHidden.get("h1")?.kind).toBe("transient");
    act(() => { sizeBandDock(260); hiddenFrames.value = [...hiddenFrames.value]; });
    expect(mountedFrames.value).toBe(withHidden);
    act(() => { hiddenFrames.value = []; });
    expect(mountedFrames.value.has("h1")).toBe(false);
    expect(n.get().mountedChanges).toBe(2); // the hidden frame coming and going, not the resize between
    n.stop();
  });
});

describe("keyboard resizing in a shorter window", () => {
  it("resizes from the visible height and keeps the remembered size at a visible limit", () => {
    const beforeHeight = bandDock.value?.height ?? BAND_DOCK_H;
    const beforeWindow = winH.peek();
    const key = (key: string) => act(() => { grip().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    try {
      act(() => { sizeBandDock(500); winH.value = 520; });
      grip().focus();
      expect(bandDockHeight()).toBe(240);
      expect(grip().getAttribute("aria-valuenow")).toBe("240");
      expect(grip().getAttribute("aria-valuemax")).toBe("240");
      key("ArrowDown"); key("End");
      expect(stored()?.height).toBe(500);
      key("ArrowUp");
      expect(bandDockHeight()).toBe(224);
      expect(grip().getAttribute("aria-valuenow")).toBe("224");
      expect(document.activeElement).toBe(grip());
      expect(stored()?.height).toBe(224);
      key("End");
      expect(stored()?.height).toBe(240);
      key("Home");
      expect(bandDockHeight()).toBe(120);
    } finally { act(() => { winH.value = beforeWindow; sizeBandDock(beforeHeight); }); }
  });
});
