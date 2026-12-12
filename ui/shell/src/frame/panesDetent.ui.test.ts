// @vitest-environment happy-dom
// Grips rest on detents (magnetic-layout-and-runtimes.md § 3.1) and have a keyboard path (collaborative-sdk-and-accessibility.md § 6.2).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes, resizing } from "./Panes";
import { columns, weights, type ShellLayout, type ViewItem } from "../state/layout";
import { apps, detentCaught, focusedId, layout, winH, winW } from "../state/store";

const ROW = 1200;
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const item = (appId: string, slot: ViewItem["slot"] = "pane", size?: number): ViewItem => ({ id: `${appId}1`, appId, viewId: "main", slot, ...(size ? { size } : {}) }) as ViewItem;
const root = document.createElement("div");
document.body.appendChild(root);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  // happy-dom lays nothing out: panes get the width their weight gives them in a 1200 px row.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = (width: number, height: number) => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }) as DOMRect;
    const id = this.dataset?.pane;
    if (id) {
      const cols = columns(layout.value), w = weights(cols), sum = w.reduce((a, b) => a + b, 0) || 1;
      const k = cols.findIndex((c) => c.id === id);
      return box(k < 0 ? ROW : (w[k]! / sum) * ROW, 600);
    }
    return this.classList?.contains("panes") ? box(ROW, 800) : box(0, 0);
  });
  // A grip drag draws the grid once per animation frame (Panes `frameCoalescer`) and writes the layout once, on release;
  // happy-dom has no frames, so each frame runs at once and every pointer move is drawn before the next assertion.
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(performance.now()); return 0; });
  winW.value = 1400; winH.value = 858; // the panes area is 800 px before and after the first render
  apps.value = [app("a", "Alpha"), app("b", "Beta"), app("d", "Dock")];
  detentCaught.value = 0;
});
afterEach(() => { act(() => render(null, root)); apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
const grip = (sel = ".grip.v") => root.querySelector<HTMLElement>(sel)!;
const ptr = (type: string, x: number, o: PointerEventInit = {}) => act(() => { grip().dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, pointerId: 1, ...o })); });
const key = (k: string, o: KeyboardEventInit = {}, sel?: string) => act(() => { grip(sel).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const sizes = () => columns(layout.value).map((c) => c.size);
/** The column widths on the grid right now: what a drag shows before its release writes them to the layout. */
const drawn = () => {
  const cols = root.querySelector<HTMLElement>(".panes")!.style.gridTemplateColumns;
  // At rest the shell writes whole-pixel tracks (pixelTracks): every column in px but the last, which takes the rest of the row.
  if (/^\d+px /.test(cols)) {
    const px = cols.split(" 1px ").slice(0, -1).map((t) => Number.parseInt(t, 10));
    return [...px, ROW - px.reduce((a, b) => a + b, 0) - px.length];
  }
  return [...cols.matchAll(/(\d+)fr/g)].map((m) => Number(m[1]));
};
const two = (): ShellLayout => ({ mode: 2, items: [item("a"), item("b")] });

describe("dragging a grip", () => {
  describe.each([".grip.v", ".grip.h"])("%s lifecycle", (selector) => {
    it.each(["pointerup", "blur"])("ends an uncaptured drag outside the grip on %s", end => {
      show({ ...two(), items: [...two().items, item("d", "dock", 200)] });
      const g = grip(selector);
      g.setPointerCapture = () => { throw new DOMException("No capture", "NotFoundError"); };
      const send = (target: HTMLElement, type: string, delta: number) => act(() => {
        target.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerId: 3, clientX: 600 + delta, clientY: 600 - delta, altKey: true,
        }));
      });
      send(g, "pointerdown", 0);
      send(document.body, "pointermove", 75);
      if (end === "blur") act(() => { window.dispatchEvent(new Event("blur")); });
      else send(document.body, "pointerup", 75);
      expect(resizing.value).toBe(false);
      expect(g.classList.contains("on")).toBe(false);
      if (selector === ".grip.v") expect(sizes()).toEqual([675, 525]);
      else expect(layout.value.items.find(i => i.slot === "dock")?.size).toBe(275);
      const settled = layout.value;
      send(document.body, "pointermove", 150);
      send(document.body, "pointerup", 150);
      expect(layout.value).toBe(settled);
    });

    it("keeps a replacement drag alive when the previous pointer loses capture late", () => {
      show({ ...two(), items: [...two().items, item("d", "dock", 200)] });
      const g = grip(selector);
      const release = vi.fn();
      g.setPointerCapture = vi.fn();
      g.releasePointerCapture = release;
      const dispatch = (type: string, pointerId: number) => act(() => {
        g.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX: 600, clientY: 600 }));
      });
      dispatch("pointerdown", 1);
      dispatch("pointerdown", 2);
      expect(release).toHaveBeenCalledExactlyOnceWith(1);
      const activeLayout = layout.value;
      dispatch("pointermove", 1);
      expect(layout.value).toBe(activeLayout);
      dispatch("lostpointercapture", 1);
      dispatch("pointercancel", 1);
      dispatch("pointerup", 1);
      expect(resizing.value).toBe(true);
      expect(release).toHaveBeenCalledTimes(1);
      dispatch("pointerup", 2);
      dispatch("lostpointercapture", 2);
      expect(resizing.value).toBe(false);
      expect(release.mock.calls).toEqual([[1], [2]]);
      expect(root.querySelector(".snap-ticks")).toBeNull();
    });

    it.each(["lostpointercapture", "pointercancel", "unmount", "remove grip"])("cancels queued moves on %s and cleans up once", (end) => {
      const frames: FrameRequestCallback[] = [];
      vi.mocked(window.requestAnimationFrame).mockImplementation((f) => { frames.push(f); return frames.length; });
      const cancelFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
      show({ ...two(), items: [...two().items, item("d", "dock", 200)] });
      const g = grip(selector);
      const release = vi.fn();
      g.setPointerCapture = vi.fn();
      g.releasePointerCapture = release;
      const dispatch = (type: string, delta = 0) => act(() => { g.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 1, clientX: 600 + delta, clientY: 600 - delta, altKey: true,
      })); });
      dispatch("pointerdown");
      dispatch("pointermove", 50);
      expect(resizing.value).toBe(true);
      expect(frames).toHaveLength(1);
      if (end === "unmount") act(() => render(null, root));
      else if (end === "remove grip") act(() => { layout.value = selector === ".grip.v"
        ? { ...layout.value, mode: 1 }
        : { ...layout.value, items: two().items }; });
      else dispatch(end);
      const endedLayout = layout.value;
      expect(resizing.value).toBe(false);
      expect(g.classList.contains("on")).toBe(false);
      expect(g.dataset.snapped).toBeUndefined();
      expect(root.querySelector(".snap-ticks")).toBeNull();
      expect(cancelFrame).toHaveBeenCalledWith(1);
      expect(release).toHaveBeenCalledExactlyOnceWith(1);
      // A stale frame or event must not write geometry after cleanup.
      act(() => frames[0]!(16));
      dispatch("pointermove", 100);
      dispatch("pointerup");
      dispatch("lostpointercapture");
      expect(layout.value).toBe(endedLayout);
      expect(release).toHaveBeenCalledTimes(1);
      expect(frames).toHaveLength(1);
      if (end === "unmount") show(two());
      expect(root.querySelector(".snap-ticks")).toBeNull();
    });
  });

  it("shows the detent ticks while dragging and removes them after", () => {
    show(two());
    expect(root.querySelector(".snap-ticks")).toBeNull();
    ptr("pointerdown", 600);
    expect([...root.querySelectorAll(".snap-tick .lbl")].map((e) => e.textContent)).toEqual(["25%", "33%", "50%", "67%", "75%"]);
    ptr("pointerup", 600);
    expect(root.querySelector(".snap-ticks")).toBeNull();
  });
  it("catches within 10px, holds to 18px, then lets go", () => {
    show(two());
    ptr("pointerdown", 600);
    ptr("pointermove", 795);
    expect(drawn()).toEqual([800, 400]);
    expect(grip().dataset.snapped).toBe("1");
    expect(root.querySelector(".snap-tick.on .lbl")!.textContent).toBe("67%");
    ptr("pointermove", 815);
    expect(drawn()).toEqual([800, 400]);
    ptr("pointermove", 820);
    expect(drawn()).toEqual([820, 380]);
    expect(grip().dataset.snapped).toBeUndefined();
    expect(root.querySelector(".snap-tick.on")).toBeNull();
    ptr("pointerup", 820);
    expect(sizes()).toEqual([820, 380]);
    expect(detentCaught.value).toBe(0);
  });
  it("counts a grip that came to rest on a detent", () => {
    show(two());
    ptr("pointerdown", 600);
    ptr("pointermove", 405);
    expect(drawn()).toEqual([400, 800]);
    ptr("pointerup", 405);
    expect(sizes()).toEqual([400, 800]);
    expect(detentCaught.value).toBe(1);
    expect(grip().dataset.snapped).toBeUndefined();
  });
  it("Alt resizes freely", () => {
    show(two());
    ptr("pointerdown", 600);
    ptr("pointermove", 795, { altKey: true });
    expect(drawn()).toEqual([795, 405]);
    expect(grip().dataset.snapped).toBeUndefined();
    ptr("pointerup", 795);
    expect(sizes()).toEqual([795, 405]);
  });
  it("never goes below the minimum pane width", () => {
    show(two());
    ptr("pointerdown", 600);
    ptr("pointermove", 20, { altKey: true });
    expect(drawn()).toEqual([280, 920]);
    ptr("pointerup", 20);
    expect(sizes()).toEqual([280, 920]);
  });
  it("draws once per animation frame, with the latest pointer, and writes the layout once, on release, with the last move", () => {
    const frames: FrameRequestCallback[] = [];
    vi.mocked(window.requestAnimationFrame).mockImplementation((f) => { frames.push(f); return frames.length; });
    const writes = vi.fn();
    const stop = layout.subscribe(writes);
    writes.mockClear();
    show(two());
    writes.mockClear();
    ptr("pointerdown", 600);
    expect(resizing.value).toBe(true);
    ptr("pointermove", 700, { altKey: true });
    ptr("pointermove", 720, { altKey: true });
    ptr("pointermove", 730, { altKey: true });
    expect(writes).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    act(() => frames.shift()!(16));
    // The tracks are on the grid in that frame; the layout (and with it every render, the save timer and the other windows) waits for the release.
    expect(root.querySelector<HTMLElement>(".panes")!.style.gridTemplateColumns).toBe("minmax(280px, 730fr) 1px minmax(280px, 470fr)");
    expect(writes).not.toHaveBeenCalled();
    expect(sizes()).toEqual([undefined, undefined]); // still the even split it started from
    ptr("pointermove", 760, { altKey: true });
    ptr("pointerup", 760);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(sizes()).toEqual([760, 440]);
    expect(drawn()).toEqual([760, 440]); // happy-dom has no layout width (clientWidth 0), so the tracks stay in fr here
    expect(resizing.value).toBe(false);
    stop();
  });
});

describe("a grip from the keyboard", () => {
  it("is a separator that says its value", () => {
    show(two());
    const g = grip();
    expect(g.getAttribute("role")).toBe("separator");
    expect(g.getAttribute("aria-orientation")).toBe("vertical");
    expect(g.tabIndex).toBe(0);
    expect(g.getAttribute("aria-controls")).toBe("pane-a1");
    expect(g.getAttribute("aria-valuenow")).toBe("50");
    expect(g.getAttribute("aria-valuetext")).toBe("Alpha 50 percent, Beta 50 percent");
  });
  it("Arrow moves 24px, Shift+Arrow goes to the next snap, Home/End to the ends, Escape restores", () => {
    show(two());
    act(() => { grip().focus(); });
    key("ArrowRight");
    expect(sizes()).toEqual([624, 576]);
    key("ArrowRight", { shiftKey: true });
    expect(sizes()).toEqual([800, 400]);
    expect(grip().getAttribute("aria-valuenow")).toBe("67");
    key("ArrowLeft", { shiftKey: true });
    expect(sizes()).toEqual([600, 600]);
    key("Home");
    expect(sizes()).toEqual([280, 920]);
    key("End");
    expect(sizes()).toEqual([920, 280]);
    key("Escape");
    expect(sizes()).toEqual([600, 600]);
  });
  it("Enter lists the snap points and choosing one applies it", () => {
    show(two());
    key("Enter");
    const menu = document.querySelector('[role="menu"][aria-label="Snap points"]')!;
    const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rows).toHaveLength(7);
    expect(rows[2]!.textContent).toContain("One third");
    act(() => rows[2]!.click());
    expect(sizes()).toEqual([400, 800]);
    expect(document.querySelector('[role="menu"][aria-label="Snap points"]')).toBeNull();
  });
  it("the dock grip is horizontal and resizes by height", () => {
    show({ mode: 2, items: [item("a"), item("b"), item("d", "dock", 200)] });
    const g = grip(".grip.h");
    expect(g.getAttribute("aria-orientation")).toBe("horizontal");
    expect(g.getAttribute("aria-label")).toBe("Resize the dock");
    expect(g.getAttribute("aria-valuetext")).toBe("Dock 25 percent of the height");
    key("ArrowUp", {}, ".grip.h");
    expect(layout.value.items.find((i) => i.slot === "dock")!.size).toBe(224);
    key("ArrowUp", { shiftKey: true }, ".grip.h");
    expect(layout.value.items.find((i) => i.slot === "dock")!.size).toBe(267);
  });
});
