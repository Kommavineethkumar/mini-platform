// @vitest-environment happy-dom
// The draw loop gliding shapes to where Align, Distribute or Tidy put them, with the connectors they hold following,
// and a freshly drawn connector growing along its line over the dashed line it was drawn with: the doc and hit-testing
// have the end state at once, the picture eases there, and the board stops asking for frames once it has.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import type { Doc, Shape, ShapeId } from "../src/model";
import { onGlide } from "../src/glideSignal";
import { GLIDE_MS, GROW_MS } from "../src/motion";
import { createSnapper } from "../src/snap";
import { Layout } from "../src/spatial";
import type { Mode } from "../src/tools";
import { useDrawLoop, type DrawLoopApi, type DrawLoopHost } from "../src/useDrawLoop";
import { FIXED_PALETTE, connector, recorder, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "a:2" as ShapeId, L = "a:3" as ShapeId;
const sized = <T extends HTMLElement>(node: T): T => {
  Object.defineProperty(node, "clientWidth", { value: 800 });
  Object.defineProperty(node, "clientHeight", { value: 600 });
  return node;
};

let api: DrawLoopApi, host: DrawLoopHost, el: HTMLElement, frames: Map<number, () => void>, clock = 0;
let drawn: ReturnType<typeof recorder>[];
const must = <T,>(v: T | undefined): T => { if (v === undefined) throw new Error("nothing there"); return v; };
const flush = () => { const due = [...frames.values()]; frames.clear(); for (const cb of due) cb(); };
/** `ms` go by with a paint every sixtieth of a second, as on a screen. */
const later = (ms: number) => { for (let left = ms; left > 0; left -= 16) { clock += Math.min(16, left); flush(); } };
function Probe() { api = useDrawLoop(host); return null; }

/** A and B joined by a line from A's right side to B's left; B lower down, as before an Align top. */
const board = (by: number): Doc => new Map<ShapeId, Shape>([
  [A, rect({ x: 10, y: 20 })], [B, rect({ x: 300, y: by })],
  [L, connector({ from: { shape: A, side: "right" }, to: { shape: B, side: "left" }, toHead: "none" })],
]) as Doc;
/** Where the pin on B's top-left corner is put, in screen pixels: B as drawn. */
let pin: HTMLElement;
const pinY = () => Number(/translate\([^,]+, ([-\d.]+)px\)/.exec(pin.style.transform)?.[1]);
/** The y of the line's end near B's left side, in the last paint. */
const lineEndY = () => {
  const ends = drawn[drawn.length - 1].calls.filter((c) => c.op === "lineTo" && Math.abs((c.args[0] as number) - 300) < 12);
  return ends.length ? (ends[ends.length - 1].args[1] as number) : NaN;
};

beforeEach(() => {
  let n = 0;
  clock = 0;
  frames = new Map();
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++n, cb); return n; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  el = document.createElement("div");
  document.body.append(el);
  const canvas = document.createElement("canvas"), stage = sized(document.createElement("div"));
  drawn = [];
  (canvas as unknown as { getContext: unknown }).getContext = () => { const r = recorder(); drawn.push(r); return r.g; };
  el.append(stage);
  const store = { current: new Layout() };
  store.current.update(board(200));
  pin = document.createElement("div");
  pin.dataset.shape = B;
  const annot = document.createElement("div");
  annot.append(pin);
  host = {
    roomRef: { current: { readOnly: false, presence: () => [] } as unknown as CanvasRoom },
    store, mode: { current: { kind: "idle" } as Mode }, vpRef: { current: { x: 0, y: 0, zoom: 1 } }, selRef: { current: [] },
    snapper: createSnapper(), canvasRef: { current: canvas }, stageRef: { current: stage }, annotPinsRef: { current: annot },
    palette: { current: FIXED_PALETTE }, canvasRect: { current: null }, frameReq: { current: 0 }, dirty: { current: true },
    mindOver: () => null, deps: [],
  };
  act(() => { render(<Probe />, el); });
  flush();
});
afterEach(() => {
  act(() => render(null, el));
  el.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Align top, as the app does it: the draw loop hears first, then the doc moves B up at once. */
const alignTop = () => {
  act(() => api.glide([A, B]));
  host.store.current.update(board(20));
  api.invalidate();
};

describe("useDrawLoop glide", () => {
  it("a shape Align moved glides there over a few frames, the line it holds follows, then frames stop", () => {
    expect(pinY()).toBe(200);
    expect(lineEndY()).toBeCloseTo(250);
    alignTop();
    // The doc and hit-testing have the end state at once.
    expect(host.store.current.bounds(B)?.y).toBe(20);
    expect(api.moved().size).toBe(0);
    later(GLIDE_MS / 2);
    const midPin = pinY(), midLine = lineEndY();
    expect(midPin).toBeGreaterThan(20);
    expect(midPin).toBeLessThan(200);
    expect(Math.abs(midLine - (midPin + 50))).toBeLessThanOrEqual(1); // to the nearest screen pixel
    expect(frames.size).toBe(1);
    later(GLIDE_MS);
    expect(pinY()).toBe(20);
    expect(lineEndY()).toBeCloseTo(70);
    expect(frames.size).toBe(0);
  });

  it("on a board slow to paint, the change itself takes nothing off the start and every part of the way still shows", () => {
    alignTop();
    // The change took longer than a glide is.
    clock += GLIDE_MS * 1.5;
    flush();
    expect(pinY()).toBeGreaterThan(130);
    const seen = [pinY()];
    while (frames.size) { clock += 70; flush(); seen.push(pinY()); }
    expect(seen.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThan(must(seen[i - 1]));
    expect(seen.at(-1)).toBe(20);
  });

  it("counts only the shapes that come by what is on screen: a few of a great many glide, and a great many in sight do not", () => {
    const many = (at: (i: number) => { x: number; y: number }, down: number): Doc => new Map<ShapeId, Shape>([
      [B, rect({ x: 300, y: 200 - down })], ...Array.from({ length: 300 }, (_, i): [ShapeId, Shape] => { const p = at(i); return [`b:${i}` as ShapeId, rect({ x: p.x, y: p.y + down })]; }),
    ]) as Doc;
    const goes = (at: (i: number) => { x: number; y: number }) => {
      host.store.current.update(many(at, 0));
      api.invalidate();
      later(16);
      act(() => api.glide([...host.store.current.doc.keys()]));
      host.store.current.update(many(at, 100));
      api.invalidate();
      later(16);
      const y = pinY();
      later(GLIDE_MS * 2);
      expect(pinY()).toBe(100);
      return y;
    };
    expect(goes((i) => ({ x: 5000 + i * 120, y: 9000 }))).toBeGreaterThan(150);
    expect(goes((i) => ({ x: (i % 20) * 30, y: Math.floor(i / 20) * 30 }))).toBe(100);
  });

  it("tells what sits over the board (the colour bar) how long the glide takes; nothing with reduced motion", () => {
    const heard: number[] = [];
    const off = onGlide((ms) => heard.push(ms));
    try {
      alignTop();
      expect(heard).toEqual([GLIDE_MS]);
      later(GLIDE_MS * 2);
      document.documentElement.setAttribute("data-motion", "reduced");
      act(() => api.glide([A, B]));
      host.store.current.update(board(200));
      expect(heard).toEqual([GLIDE_MS]);
    } finally { off(); }
  });

  it("draws a shape on its way to another frame above the rest until it is there", () => {
    const said = () => drawn.at(-1)?.calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    const words = (x: number): Doc => new Map<ShapeId, Shape>([[A, rect({ x, y: 20, text: "under" })], [B, rect({ x: 300, y: 20, text: "above" })]]) as Doc;
    host.store.current.update(words(500));
    act(() => api.glide([A], [A]));
    host.store.current.update(words(10));
    api.invalidate();
    later(GLIDE_MS / 4);
    expect(said()).toEqual(["above", "under"]);
    later(GLIDE_MS);
    expect(said()).toEqual(["under", "above"]);
  });

  it("with reduced motion the shape is in place at once, and no extra frame is asked for", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    alignTop();
    later(1);
    expect(pinY()).toBe(20);
    expect(frames.size).toBe(0);
  });

  it("a drag that starts mid-glide takes over at once", () => {
    alignTop();
    later(GLIDE_MS / 4);
    host.mode.current = { kind: "dragging", ids: [A], moved: false, dx: 0, dy: 0, written: { x: 0, y: 0 } } as unknown as Mode;
    api.invalidate();
    later(1);
    expect(pinY()).toBe(20);
    expect(frames.size).toBe(0);
  });
});

describe("useDrawLoop grow", () => {
  const free = new Map<ShapeId, Shape>([[L, connector({ from: { x: 0, y: 555 }, to: { x: 100, y: 555 }, toHead: "none" })]]) as Doc;
  const tipX = () => {
    const tips = drawn[drawn.length - 1].calls.filter((c) => c.op === "lineTo" && c.args[1] === 555);
    return tips.length ? (tips[tips.length - 1].args[0] as number) : NaN;
  };

  it("a connector just drawn grows from its start to its end, then frames stop", () => {
    host.store.current.update(free);
    act(() => api.grow(L));
    later(GROW_MS / 2);
    expect(tipX()).toBeGreaterThan(0);
    expect(tipX()).toBeLessThan(100);
    expect(frames.size).toBe(1);
    later(GROW_MS);
    expect(tipX()).toBe(100);
    expect(frames.size).toBe(0);
  });

  it("the dashed line it was drawn with stays under it and fades as it grows, so the line never pulls back", () => {
    host.store.current.update(new Map() as Doc);
    // Drawing it: the dashed line from the press to the pointer.
    host.mode.current = { kind: "connecting", id: null, end: "to", fixed: { at: { x: 0, y: 555 } }, start: { x: 0, y: 555 }, tip: { at: { x: 100, y: 555 } } } as Mode;
    api.invalidate();
    later(1);
    const dashedTo = (r: ReturnType<typeof recorder>) => r.calls.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)
      && r.calls.some((c) => c.op === "lineTo" && c.args[1] === 555 && Math.abs((c.args[0] as number) - 100) < 12);
    expect(dashedTo(drawn[drawn.length - 1])).toBe(true);
    // Let go: the connector is in the doc and grows; the dashed line is still drawn under it, fainter.
    host.mode.current = { kind: "idle" } as Mode;
    host.store.current.update(free);
    act(() => api.grow(L));
    later(GROW_MS / 2);
    const mid = drawn[drawn.length - 1];
    expect(dashedTo(mid), "the whole line still shows, dashed").toBe(true);
    const alphas = mid.calls.filter((c) => c.op === "=globalAlpha").map((c) => c.args[0] as number);
    expect(alphas.some((a) => a > 0 && a < 1)).toBe(true);
    later(GROW_MS);
    expect(dashedTo(drawn[drawn.length - 1]), "gone once the connector is whole").toBe(false);
    expect(tipX()).toBe(100);
    expect(frames.size).toBe(0);
  });

  it("a connector grown without a line drawn first (nothing painted while drawing) grows alone", () => {
    host.store.current.update(free);
    host.mode.current = { kind: "idle" } as Mode;
    api.invalidate();
    later(1);
    act(() => api.grow(L));
    later(GROW_MS / 2);
    expect(drawn[drawn.length - 1].calls.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(false);
  });

  it("with reduced motion it is drawn whole at once", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    host.store.current.update(free);
    act(() => api.grow(L));
    api.invalidate();
    later(1);
    expect(tipX()).toBe(100);
    expect(frames.size).toBe(0);
  });
});

describe("useDrawLoop glide while words are typed", () => {
  /** Tab in a mind map: a new branch opens its words while the ones beside it make room. */
  const nameBranch = (id: ShapeId) => { host.mode.current = { kind: "editingText", id } as Mode; };

  it("the others keep making room while a new branch is being named", () => {
    act(() => api.glide([B]));
    host.store.current.update(board(20));
    nameBranch(A);
    api.invalidate();
    later(GLIDE_MS / 4);
    expect(pinY()).toBeGreaterThan(20);
    expect(pinY()).toBeLessThan(200);
    later(GLIDE_MS);
    expect(pinY()).toBe(20);
  });

  it("the shape being typed in stands where its field is, at once", () => {
    nameBranch(B);
    act(() => api.glide([B]));
    host.store.current.update(board(20));
    api.invalidate();
    later(GLIDE_MS / 4);
    expect(pinY()).toBe(20);
  });
});

describe("useDrawLoop sight", () => {
  const words = (hide: boolean): Doc => new Map<ShapeId, Shape>([
    [A, rect({ x: 10, y: 20, text: "stays" })], [B, rect({ x: 300, y: 20, text: "folds", ...(hide ? { hidden: true } : {}) })],
  ]) as Doc;
  const said = () => drawn.at(-1)?.calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
  const show = (hide: boolean) => () => { host.store.current.update(words(hide)); return true; };
  beforeEach(() => { host.store.current.update(words(false)); api.invalidate(); flush(); });

  it("a shape that is hidden is drawn a moment longer, then is gone and no frame is asked for", () => {
    act(() => { expect(api.sight(show(true))).toBe(true); });
    expect(host.store.current.hidden.has(B)).toBe(true);
    later(16);
    expect(said()).toContain("folds");
    later(1000);
    later(16);
    expect(said()).toEqual(["stays"]);
    expect(frames.size).toBe(0);
  });

  it("shown again, it settles in and then rests", () => {
    host.store.current.update(words(true));
    act(() => { api.sight(show(false)); });
    later(16);
    expect(frames.size).toBe(1);
    later(1000);
    later(16);
    expect(said()).toEqual(["stays", "folds"]);
    expect(frames.size).toBe(0);
  });

  it("goes at once with reduced motion, and does nothing when the board refused the change", () => {
    act(() => { expect(api.sight(() => false)).toBe(false); });
    expect(frames.size).toBe(0);
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => { api.sight(show(true)); });
    api.invalidate();
    later(16);
    expect(said()).toEqual(["stays"]);
  });
});
