// @vitest-environment happy-dom
// People on the overview (Labs, mapFaces.ts): who is placed where, the switch, and how the overview paints them, brings
// itself up for someone out of view, names a person under the pointer and glides to them on a click.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { facesBounds, faceAt, facesKey, facesLab, facesOf, union, type Face } from "../src/mapFaces";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { BoardOverview, OVERVIEW_KEY, overviewMap, toMini, useOverview, type OverviewApi, type OverviewHost } from "../src/Overview";
import type { Palette } from "../src/render";
import { Layout } from "../src/spatial";
import type { Viewport } from "../src/tools";

const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const palette = { ground: "g", ink: "i", muted: "m", accent: "a", sel: "s", font: "f", fills: {}, peers: ["p0", "p1", "p2"] } as unknown as Palette;

describe("People on the overview: who goes where", () => {
  it("is off unless the setting is exactly true", () => {
    expect(facesLab(undefined)).toBe(false);
    expect(facesLab({ labsMapFaces: "true" })).toBe(false);
    expect(facesLab({ labsMapFaces: true })).toBe(true);
  });

  it("places a person at their pointer, else the middle of their view, and skips someone with neither", () => {
    const faces = facesOf([
      { session: "s1", name: " Ana ", hue: 1, cursor: { x: 10, y: 20 } },
      { id: "u2", name: "Ben", hue: 2, live: { view: { cx: 500, cy: 400, zoom: 2 } } },
      { id: "u3", name: "", live: {} },
    ], 800, 600);
    expect(faces.map((f) => [f.key, f.name, f.hue, f.at])).toEqual([["s1", "Ana", 1, { x: 10, y: 20 }], ["u2", "Ben", 2, { x: 500, y: 400 }]]);
    expect(faces[0]?.view).toBeNull();
    // A shared view is drawn the size of this screen at their zoom.
    expect(faces[1]?.view).toEqual({ x: 300, y: 250, w: 400, h: 300 });
  });

  it("boxes everyone in, views included, and joins boxes", () => {
    const faces: Face[] = [
      { key: "a", name: "A", hue: 0, at: { x: -100, y: 0 }, view: null },
      { key: "b", name: "B", hue: 0, at: { x: 50, y: 50 }, view: { x: 0, y: 0, w: 400, h: 300 } },
    ];
    expect(facesBounds([])).toBeNull();
    expect(facesBounds(faces)).toEqual({ x: -100, y: 0, w: 500, h: 300 });
    expect(union(null, { x: 1, y: 2, w: 3, h: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(union({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: -5, w: 5, h: 5 })).toEqual({ x: 0, y: -5, w: 25, h: 15 });
  });

  it("finds the nearest dot under the pointer, and nobody past a few pixels", () => {
    const m = overviewMap({ x: 0, y: 0, w: 1000, h: 1000 }, { x: 0, y: 0, w: 800, h: 600 });
    const faces: Face[] = [
      { key: "a", name: "A", hue: 0, at: { x: 100, y: 100 }, view: null },
      { key: "b", name: "B", hue: 0, at: { x: 130, y: 100 }, view: null },
    ];
    const pb = toMini(m, { x: 130, y: 100 });
    expect(faceAt(m, faces, { x: pb.x + 1, y: pb.y })?.key).toBe("b");
    expect(faceAt(m, faces, { x: pb.x + 40, y: pb.y + 40 })).toBeNull();
  });

  it("changes its key only when a dot would move by a pixel, or the pointed-at person changes", () => {
    const m = overviewMap({ x: 0, y: 0, w: 1000, h: 1000 }, { x: 0, y: 0, w: 800, h: 600 });
    const at = (x: number): Face[] => [{ key: "a", name: "A", hue: 0, at: { x, y: 0 }, view: null }];
    expect(facesKey(at(100), m, null)).toBe(facesKey(at(100.5), m, null));
    expect(facesKey(at(100), m, null)).not.toBe(facesKey(at(400), m, null));
    expect(facesKey(at(100), m, null)).not.toBe(facesKey(at(100), m, "a"));
  });
});

describe("People on the overview: painting", () => {
  let root: HTMLDivElement, stage: HTMLDivElement;
  const arcs: { x: number; y: number }[] = [], texts: string[] = [], dashes: number[][] = [];
  beforeEach(() => {
    localStorage.removeItem(OVERVIEW_KEY);
    arcs.length = 0; texts.length = 0; dashes.length = 0;
    root = document.createElement("div");
    stage = document.createElement("div");
    Object.defineProperty(stage, "clientWidth", { value: 800 });
    Object.defineProperty(stage, "clientHeight", { value: 600 });
    document.body.append(root, stage);
    const ctx = {
      setTransform() {}, resetTransform() {}, clearRect() {}, strokeRect() {}, fillRect() {}, drawImage() {}, beginPath() {}, fill() {}, stroke() {},
      arc(x: number, y: number) { arcs.push({ x, y }); }, setLineDash(d: number[]) { dashes.push(d); }, measureText: (s: string) => ({ width: s.length * 5 }),
      fillText(s: string) { texts.push(s); }, globalAlpha: 1, lineWidth: 1, strokeStyle: "", fillStyle: "", font: "", textBaseline: "",
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 0, top: 0, right: 168, bottom: 112, width: 168, height: 112, x: 0, y: 0, toJSON() {} }) as DOMRect);
  });
  afterEach(() => { render(null, root); root.remove(); stage.remove(); vi.restoreAllMocks(); });

  const mount = (layout: Layout, view: { current: Viewport }, faces: { current: Face[] }) => {
    let api: OverviewApi | null = null;
    const host: OverviewHost = {
      layout: () => layout, shown: () => view.current, viewport: () => view.current, stage: () => stage, palette: () => palette,
      setViewport: vi.fn(), easeTo: vi.fn(), faces: () => faces.current,
    };
    function Probe() { const ov = useOverview(host); api = ov; return ov.on && ov.needed ? h(BoardOverview, { ov }) : null; }
    act(() => { render(h(Probe, null), root); });
    const now = (): OverviewApi => { if (!api) throw new Error("not mounted"); return api; };
    act(() => now().paint());
    return { api: now, host, box: () => root.querySelector<HTMLDivElement>(".canvas-overview"), canvas: () => root.querySelector("canvas") as HTMLCanvasElement };
  };
  const pointer = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y });

  it("comes up on a board that fits when someone is out of view, with a dot and their dashed view", () => {
    const layout = new Layout(docOf([["a1:1", shape()]]));
    const faces = { current: [] as Face[] };
    const { api, box } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } }, faces);
    expect(box()).toBeNull();
    faces.current = [{ key: "b", name: "Ben", hue: 1, at: { x: 3000, y: 300 }, view: { x: 2600, y: 0, w: 800, h: 600 } }];
    act(() => api().paint());
    expect(box()?.hasAttribute("data-shown")).toBe(true);
    expect(arcs.length).toBeGreaterThan(0);
    expect(dashes).toContainEqual([3, 2]);
    // Unchanged, it is not painted again.
    const painted = arcs.length;
    act(() => api().paint());
    expect(arcs).toHaveLength(painted);
  });

  it("names the person under the pointer and glides to them on a click", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const faces = { current: [{ key: "b", name: "Ben", hue: 1, at: { x: 3050, y: 50 }, view: null }] as Face[] };
    const { api, host, canvas } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } }, faces);
    const dot = arcs[arcs.length - 1];
    if (!dot) throw new Error("no dot painted");
    act(() => { canvas().dispatchEvent(pointer("pointermove", dot.x, dot.y)); });
    expect(canvas().title).toBe("Go to Ben");
    expect(texts).toContain("Ben");
    act(() => { canvas().dispatchEvent(pointer("pointerdown", dot.x, dot.y)); });
    act(() => { canvas().dispatchEvent(pointer("pointerup", dot.x, dot.y)); });
    expect(host.easeTo).toHaveBeenCalledWith({ zoom: 1, x: 3050 - 400, y: 50 - 300 });
    act(() => { canvas().dispatchEvent(pointer("pointerleave", 0, 0)); });
    expect(canvas().hasAttribute("title")).toBe(false);
    expect(api().on).toBe(true);
  });

  it.each(["direct leave", "same name replacement", "leave then return", "leave before repaint"] as const)("retires the exact pressed teammate on %s", change => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const initial: Face = { key: "first-session", name: "Ben", hue: 1, at: { x: 3050, y: 50 }, view: null };
    const faces = { current: [initial] };
    const { api, box, host, canvas } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } }, faces);
    const dot = arcs.at(-1);
    if (!dot) throw new Error("no dot painted");
    act(() => { canvas().dispatchEvent(pointer("pointermove", dot.x, dot.y)); });
    expect(canvas().title).toBe("Go to Ben");
    act(() => { canvas().dispatchEvent(pointer("pointerdown", dot.x, dot.y)); });
    faces.current = change === "same name replacement" ? [{ ...initial, key: "different-session", hue: 2 }] : [];
    if (change !== "leave before repaint") act(() => api().paint());
    expect(box()?.hasAttribute("data-shown")).toBe(true); // The board itself is still too large to fit.
    if (change === "leave then return") {
      faces.current = [initial];
      act(() => api().paint());
    }
    act(() => { canvas().dispatchEvent(pointer("pointerup", dot.x, dot.y)); });
    const glides = vi.mocked(host.easeTo).mock.calls;
    expect({ hover: canvas().title, glides }).toEqual({ hover: "", glides: [] });
    expect(host.setViewport).not.toHaveBeenCalled();
  });

  it("still recentres on a plain map press, and drags without trying to follow a person", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const faces = { current: [] as Face[] };
    const { host, canvas } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } }, faces);
    act(() => {
      canvas().dispatchEvent(pointer("pointerdown", 140, 56));
      canvas().dispatchEvent(pointer("pointerup", 140, 56));
    });
    expect(host.easeTo).toHaveBeenCalledTimes(1);
    act(() => {
      canvas().dispatchEvent(pointer("pointerdown", 140, 56));
      canvas().dispatchEvent(pointer("pointermove", 135, 52));
      canvas().dispatchEvent(pointer("pointerup", 135, 52));
    });
    expect(host.setViewport).toHaveBeenCalledTimes(2);
    expect(host.easeTo).toHaveBeenCalledTimes(1);
  });

  it("paints nobody once the switch is off or no one is left", () => {
    const layout = new Layout(docOf([["a1:1", shape()], ["a1:2", shape({ x: 3000 })]]));
    const faces = { current: [{ key: "b", name: "Ben", hue: 1, at: { x: 100, y: 50 }, view: null }] as Face[] };
    const { api } = mount(layout, { current: { x: 0, y: 0, zoom: 1 } }, faces);
    expect(arcs).toHaveLength(1);
    faces.current = [];
    act(() => api().paint());
    expect(arcs).toHaveLength(1);
  });
});
