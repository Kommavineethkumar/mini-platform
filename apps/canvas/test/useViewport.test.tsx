// @vitest-environment happy-dom
// The viewport hook on its own: where the board is scrolled to and how far it is zoomed, the
// clamp on zoom, the debounce between the painted viewport and the rendered one, and the wheel.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Shape, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { ZOOM_EASE_MS } from "../src/motion";
import { HOME, useViewport, VP_DEBOUNCE_MS, type ViewportApi, type ViewportHost, ZOOM_MAX, ZOOM_MIN } from "../src/useViewport";
import { rect } from "./fixtures/boards";

let api: ViewportApi;
let host: HTMLElement;
let layout: Layout;
let painted = 0;
const stage = { clientWidth: 800, clientHeight: 600 } as HTMLDivElement;

function Probe() {
  const h: ViewportHost = {
    stageRef: { current: stage },
    layout: () => layout,
    invalidate: () => { painted++; },
    local: (e) => ({ x: e.clientX, y: e.clientY }),
  };
  api = useViewport(h);
  return null;
}

const unmount = () => act(() => render(null, host));
const wheel = (o: Partial<WheelEvent>) => {
  const e = { deltaX: 0, deltaY: 0, clientX: 0, clientY: 0, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), ...o };
  act(() => api.onWheel(e as unknown as WheelEvent));
  return e;
};

beforeEach(() => {
  vi.useFakeTimers();
  layout = new Layout(new Map<ShapeId, Shape>());
  painted = 0;
  host = document.createElement("div");
  document.body.append(host);
  act(() => render(<Probe />, host));
});
afterEach(() => { unmount(); host.remove(); vi.useRealTimers(); });

describe("useViewport", () => {
  it("starts at HOME and names its limits", () => {
    expect(api.vp).toEqual(HOME);
    expect(api.vpRef.current).toEqual(HOME);
    expect([ZOOM_MIN, ZOOM_MAX, VP_DEBOUNCE_MS, HOME]).toEqual([0.1, 8, 100, { x: -40, y: -40, zoom: 1 }]);
  });

  it("clamps zoom to 0.1..8", () => {
    act(() => api.setViewport({ x: 0, y: 0, zoom: 50 }, true));
    expect(api.vpRef.current.zoom).toBe(8);
    act(() => api.setViewport({ x: 0, y: 0, zoom: 0.001 }, true));
    expect(api.vpRef.current.zoom).toBe(0.1);
  });

  it("updates the ref now and the state after 100 ms, asking for a paint at once", () => {
    act(() => api.setViewport({ x: 5, y: 6, zoom: 2 }));
    expect(api.vpRef.current).toEqual({ x: 5, y: 6, zoom: 2 });
    expect(painted).toBe(1);
    expect(api.vp).toEqual(HOME);
    act(() => { vi.advanceTimersByTime(99); });
    expect(api.vp).toEqual(HOME);
    act(() => { vi.advanceTimersByTime(1); });
    expect(api.vp).toEqual({ x: 5, y: 6, zoom: 2 });
  });

  it("an immediate change cancels a pending debounced one", () => {
    act(() => api.setViewport({ x: 5, y: 6, zoom: 2 }));
    act(() => api.setViewport({ x: 7, y: 8, zoom: 1 }, true));
    expect(api.vp).toEqual({ x: 7, y: 8, zoom: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("zoomAt keeps the point under the cursor fixed", () => {
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
    act(() => api.zoomAt({ x: 100, y: 50 }, 2, true));
    expect(api.vpRef.current).toEqual({ x: 50, y: 25, zoom: 2 });
  });

  it("zoomBy zooms about the middle of the stage, at once", () => {
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
    act(() => api.zoomBy(2));
    expect(api.vp).toEqual({ x: 200, y: 150, zoom: 2 });
  });

  it("fit on an empty board goes HOME at once; on one 100x100 rect in an 800x600 stage it centres at zoom 1", () => {
    act(() => api.setViewport({ x: 9, y: 9, zoom: 3 }, true));
    act(() => api.fit());
    expect(api.vp).toEqual(HOME);
    layout = new Layout(new Map<ShapeId, Shape>([["a:1" as ShapeId, rect({ w: 100, h: 100 })]]));
    act(() => api.fit());
    expect(api.vp).toEqual({ x: -350, y: -250, zoom: 1 });
  });

  it("fits safely when a shared board contains only an unsupported shape without drawable bounds", () => {
    const id = "peer:1" as ShapeId;
    layout = new Layout(new Map<ShapeId, Shape>([[id, {
      kind: "future-sparkle", parent: { id: "root", pos: "V" }, sparkle: "newer teammate shape",
    } as unknown as Shape]]));
    expect(layout.doc.size).toBe(1);
    expect(layout.bounds(id)).toBeUndefined();

    act(() => api.setViewport({ x: 25, y: 25, zoom: 2 }, true));
    act(() => api.fit());
    expect(api.vp).toEqual(HOME);
    expect(api.vpRef.current).toEqual(HOME);
    wheel({ deltaX: 10, deltaY: 20 });
    expect(api.vpRef.current).toEqual({ x: -30, y: -20, zoom: 1 });
    expect(layout.doc.has(id)).toBe(true);
  });

  it("fit never zooms in past 1 and zooms out to show a wide board with 40 px a side", () => {
    layout = new Layout(new Map<ShapeId, Shape>([["a:1" as ShapeId, rect({ w: 7200, h: 100 })]]));
    act(() => api.fit());
    expect(api.vp.zoom).toBeCloseTo(0.1, 10);
    expect(api.vp.x).toBeCloseTo(3600 - 400 / 0.1, 6);
  });

  it("fit shows shapes also when they are farther apart than it can zoom out, most of them and not the one that strayed", () => {
    const near = Array.from({ length: 5 }, (_, i): [ShapeId, Shape] => [`f:${i + 1}`, rect({ x: i * 200 })]), stray: [ShapeId, Shape] = ["f:9", rect({ x: 900_000, y: 40_000 })];
    layout = new Layout(new Map<ShapeId, Shape>([stray, ...near]));
    act(() => api.fit());
    const { x, y, zoom } = api.vpRef.current;
    expect(zoom).toBe(ZOOM_MIN);
    for (const [, s] of near) {
      const b = s as { x: number; y: number };
      expect(b.x).toBeGreaterThan(x); expect(b.x + 100).toBeLessThan(x + 800 / zoom);
      expect(b.y).toBeGreaterThan(y); expect(b.y + 100).toBeLessThan(y + 600 / zoom);
    }
  });

  it("does not go to a view that is no place", () => {
    act(() => api.setViewport({ x: 5, y: 6, zoom: 2 }, true));
    for (const v of [{ x: Number.NaN, y: 0, zoom: 1 }, { x: 0, y: Infinity, zoom: 1 }, { x: 0, y: 0, zoom: Number.NaN }]) act(() => api.setViewport(v, true));
    expect(api.vpRef.current).toEqual({ x: 5, y: 6, zoom: 2 });
  });

  it("wheel: plain pans by delta/zoom, ctrl zooms by exp(-deltaY*0.01)", () => {
    act(() => api.setViewport({ x: 0, y: 0, zoom: 2 }, true));
    const e = wheel({ deltaX: 20, deltaY: 40 });
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(api.vpRef.current).toEqual({ x: 10, y: 20, zoom: 2 });
    wheel({ ctrlKey: true, deltaY: -100 });
    expect(api.vpRef.current.zoom).toBeCloseTo(2 * Math.E, 10);
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
    wheel({ metaKey: true, deltaY: -100, clientX: 100, clientY: 50 });
    expect(api.vpRef.current.x).toBeCloseTo(100 - 100 / Math.E, 10);
    expect(api.vpRef.current.y).toBeCloseTo(50 - 50 / Math.E, 10);
  });

  it("a pinch rests at 100% on its way past, goes on from there, and keeps the point under the pointer still throughout", () => {
    act(() => api.setViewport({ x: 0, y: 0, zoom: 0.9 }, true));
    const under = () => { const v = api.vpRef.current; return [v.x + 300 / v.zoom, v.y + 200 / v.zoom]; }, start = under(), seen: number[] = [];
    for (let i = 0; i < 20; i++) {
      wheel({ ctrlKey: true, deltaY: -1, clientX: 300, clientY: 200 });
      seen.push(api.vpRef.current.zoom);
      expect(under()[0]).toBeCloseTo(start[0] as number, 6);
      expect(under()[1]).toBeCloseTo(start[1] as number, 6);
    }
    expect(seen.filter((z) => z === 1).length).toBeGreaterThan(3);
    // What it went while resting is not lost: it ends where it would have.
    expect(seen.at(-1)).toBeCloseTo(0.9 * Math.exp(0.2), 6);
    // One that begins at 100% moves from the first step.
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
    wheel({ ctrlKey: true, deltaY: -1, clientX: 300, clientY: 200 });
    expect(api.vpRef.current.zoom).toBeCloseTo(Math.exp(0.01), 10);
  });

  it("unmount leaves no timer behind", () => {
    act(() => api.setViewport({ x: 1, y: 1, zoom: 1 }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useViewport easing", () => {
  let frames: Map<number, () => void>;
  let clock = 0;
  /** Run the frames asked for so far, `ms` later. */
  const frame = (ms = 16) => { clock += ms; const due = [...frames.values()]; frames.clear(); act(() => { for (const cb of due) cb(); }); };
  beforeEach(() => {
    let n = 0;
    frames = new Map();
    clock = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++n, cb); return n; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    act(() => api.setViewport({ x: 0, y: 0, zoom: 1 }, true));
  });
  afterEach(() => { document.documentElement.removeAttribute("data-motion"); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("a zoom button is where it is going at once, while what is painted eases there and then stops asking for frames", () => {
    act(() => api.zoomBy(2));
    const to = { x: 200, y: 150, zoom: 2 };
    expect(api.vp).toEqual(to);
    expect(api.vpRef.current).toEqual(to);
    expect(api.shownRef.current).toEqual({ x: 0, y: 0, zoom: 1 });
    frame(ZOOM_EASE_MS / 2);
    const mid = api.shownRef.current;
    expect(mid.zoom).toBeGreaterThan(1);
    expect(mid.zoom).toBeLessThan(2);
    // About the middle of the stage the whole way.
    expect(mid.x + 400 / mid.zoom).toBeCloseTo(400, 9);
    frame(ZOOM_EASE_MS);
    expect(api.shownRef.current).toBe(api.vpRef.current);
    expect(frames.size).toBe(0);
  });

  it("Zoom to fit eases too", () => {
    layout = new Layout(new Map<ShapeId, Shape>([["a:1" as ShapeId, rect({ w: 100, h: 100 })]]));
    act(() => api.fit());
    expect(api.vp).toEqual({ x: -350, y: -250, zoom: 1 });
    expect(api.shownRef.current).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(frames.size).toBe(1);
    frame(ZOOM_EASE_MS);
    expect(api.shownRef.current).toEqual({ x: -350, y: -250, zoom: 1 });
    expect(frames.size).toBe(0);
  });

  it("a second press eases on from where the picture is, not from where it was going", () => {
    act(() => api.zoomBy(2));
    frame(ZOOM_EASE_MS / 2);
    const mid = api.shownRef.current;
    act(() => api.zoomBy(2));
    expect(api.vpRef.current.zoom).toBe(4);
    expect(api.shownRef.current).toEqual(mid);
    expect(frames.size).toBe(1);
  });

  it("a wheel, a pan or a press on the board ends the easing on the spot", () => {
    act(() => api.zoomBy(2));
    frame();
    wheel({ deltaX: 10 });
    expect(api.shownRef.current).toBe(api.vpRef.current);
    expect(frames.size).toBe(0);
    act(() => api.zoomBy(2));
    frame();
    act(() => { window.dispatchEvent(new Event("pointerdown")); });
    expect(api.shownRef.current).toBe(api.vpRef.current);
    expect(frames.size).toBe(0);
  });

  it("with reduced motion the picture jumps there at once", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => api.zoomBy(2));
    expect(api.shownRef.current).toBe(api.vpRef.current);
    expect(frames.size).toBe(0);
  });

  it("unmount mid-way leaves no frame behind", () => {
    act(() => api.zoomBy(2));
    expect(frames.size).toBe(1);
    unmount();
    expect(frames.size).toBe(0);
  });
});
