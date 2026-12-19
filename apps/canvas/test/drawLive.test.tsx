// @vitest-environment happy-dom
// Drawing a shape feels alive: its size shows beside the pointer while it is dragged out and fades once let go, Shift
// eases it to a square (or a line to 45 degrees) instead of jumping, and none of it moves with reduced motion.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import type { Doc, ShapeId } from "../src/model";
import { CONSTRAIN_MS, READOUT_FADE_MS, constrainEase, readoutFade, sizeText } from "../src/motion";
import { READOUT_FINGER_GAP, READOUT_GAP, draw, readoutBox } from "../src/render";
import { setFinger } from "../src/handleHover";
import { createSnapper } from "../src/snap";
import { Layout } from "../src/spatial";
import { TALLY_PULSE_MS } from "../src/tallies";
import { angleTo, squareTo, step, type Ctx, type Input, type Mode } from "../src/tools";
import { useDrawLoop, type DrawLoopHost } from "../src/useDrawLoop";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const ctx = (o: Partial<Ctx> = {}): Ctx => ({ tool: "rect", selection: [], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: () => undefined, within: () => [], ...o });
const down = (x: number, y: number, shift = false): Input => ({ type: "down", at: { x, y }, screen: { x, y }, hit: null, handle: null, shift, pan: false });
function requireFixture<T>(value: T | null | undefined, description: string): T {
  if (value === null || value === undefined) throw new Error(`Missing test fixture: ${description}`);
  return value;
}

const move = (x: number, y: number, shift?: boolean): Input => ({ type: "move", at: { x, y }, screen: { x, y }, ...(shift !== undefined ? { shift } : {}) });
function run(inputs: Input[], o: Partial<Ctx> = {}) {
  let mode: Mode = { kind: "idle" };
  const effects: unknown[] = [];
  for (const i of inputs) { const r = step(mode, i, ctx(o)); mode = r.mode; effects.push(...r.effects); }
  return { mode, effects };
}

describe("held square while drawing", () => {
  it("squareTo keeps the longer side, the way the pointer went", () => {
    expect(squareTo({ x: 0, y: 0 }, { x: 80, y: 30 })).toEqual({ x: 80, y: 80 });
    expect(squareTo({ x: 0, y: 0 }, { x: -20, y: 50 })).toEqual({ x: -50, y: 50 });
  });

  it("angleTo turns a point onto the nearest eighth of a turn, at the same distance", () => {
    expect(angleTo({ x: 0, y: 0 }, { x: 100, y: 10 })).toEqual({ x: Math.hypot(100, 10), y: 0 });
    const d = angleTo({ x: 0, y: 0 }, { x: 90, y: 100 });
    expect(d.x).toBeCloseTo(d.y);
    expect(angleTo({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
  });

  it("a box drawn with Shift held is let go as a square; let go of Shift first, as dragged", () => {
    expect(run([down(0, 0), move(80, 30, true), { type: "up" }]).effects).toEqual([{ type: "create", kind: "rect", rect: { x: 0, y: 0, w: 80, h: 80 } }]);
    expect(run([down(0, 0, true), move(80, 30), { type: "up" }]).effects).toEqual([{ type: "create", kind: "rect", rect: { x: 0, y: 0, w: 80, h: 80 } }]);
    expect(run([down(0, 0), move(80, 30, true), move(80, 30, false), { type: "up" }]).effects).toEqual([{ type: "create", kind: "rect", rect: { x: 0, y: 0, w: 80, h: 30 } }]);
  });

  it("a click with the tool still places a shape of the default size", () => {
    expect(run([down(10, 10, true), { type: "up" }], { tool: "ellipse" }).effects).toEqual([{ type: "create", kind: "ellipse", rect: { x: 10, y: 10, w: 100, h: 100 } }]);
  });

  it("a new connector's loose end drawn with Shift lies flat, upright or at 45 degrees", () => {
    const r = run([down(0, 0), move(100, 8, true), { type: "up" }], { tool: "connector" });
    expect(r.effects).toEqual([{ type: "connect", id: null, end: "to", fixed: { at: { x: 0, y: 0 } }, tip: { at: { x: Math.hypot(100, 8), y: 0 } } }]);
    const free = run([down(0, 0), move(100, 8), { type: "up" }], { tool: "connector" });
    expect(free.effects).toEqual([{ type: "connect", id: null, end: "to", fixed: { at: { x: 0, y: 0 } }, tip: { at: { x: 100, y: 8 } } }]);
  });
});

describe("drawing motion", () => {
  it("constrainEase eases between dragged and square over CONSTRAIN_MS, then is done", () => {
    expect(CONSTRAIN_MS).toBe(100);
    expect(constrainEase(0, 1, 0)).toBe(0);
    const mid = requireFixture(constrainEase(0, 1, CONSTRAIN_MS / 2), "constraint midpoint");
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
    expect(constrainEase(1, 0, CONSTRAIN_MS / 2)).toBeCloseTo(1 - mid);
    expect(constrainEase(0, 1, CONSTRAIN_MS)).toBeNull();
    expect(constrainEase(1, 1, 0)).toBeNull();
  });

  it("readoutFade goes from shown to gone over READOUT_FADE_MS", () => {
    expect(READOUT_FADE_MS).toBe(120);
    expect(readoutFade(0)).toBe(1);
    expect(readoutFade(READOUT_FADE_MS / 2)).toBeLessThan(0.5);
    expect(readoutFade(READOUT_FADE_MS)).toBeNull();
    expect(sizeText(240.4, -119.6)).toBe("240 × 120");
  });

  it("only a scene that asks for it draws the size: pictures and exports never do", () => {
    const layout = new Layout(), size = { w: 800, h: 600, dpr: 1 };
    const plain = recorder();
    draw(plain.g, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, size, FIXED_PALETTE);
    expect(plain.calls.some((c) => c.op === "fillText")).toBe(false);
    const live = recorder();
    draw(live.g, sceneOf(layout, { readout: { text: "240 × 120", at: { x: 790, y: 590 } } }), { x: 0, y: 0, zoom: 1 }, size, FIXED_PALETTE);
    const text = requireFixture(live.calls.find((c) => c.op === "fillText"), "readout text call");
    expect(text.args[0]).toBe("240 × 120");
    // Kept inside the board near its corner, not drawn off the edge.
    expect(text.args[1] as number).toBeLessThan(800);
    expect(text.args[2] as number).toBeLessThan(600);
  });
});

describe("the size pill under a finger", () => {
  const board = { w: 390, h: 680 };
  it("sits beside a mouse pointer, and above a finger, centred on it, where the finger does not hide it", () => {
    expect(readoutBox(100, 300, 60, 20, board)).toEqual({ x: 100 + READOUT_GAP, y: 300 + READOUT_GAP });
    expect(readoutBox(100, 300, 60, 20, board, true)).toEqual({ x: 70, y: 300 - READOUT_FINGER_GAP - 20 });
  });
  it("goes below a finger at the top edge, and stays inside the board", () => {
    expect(readoutBox(100, 30, 60, 20, board, true)).toEqual({ x: 70, y: 30 + READOUT_FINGER_GAP });
    expect(readoutBox(385, 300, 60, 20, board, true).x).toBe(390 - 60 - 4);
    expect(readoutBox(10, 300, 60, 20, board, true).x).toBe(4);
  });
});

describe("the draw loop while drawing", () => {
  const A = "a:1" as ShapeId;
  let host: DrawLoopHost, el: HTMLElement, frames: Map<number, () => void>, clock = 0, drawn: ReturnType<typeof recorder>[];
  const flush = () => { const due = [...frames.values()]; frames.clear(); for (const cb of due) cb(); };
  const later = (ms: number) => { clock += ms; flush(); };
  let api: ReturnType<typeof useDrawLoop>;
  function Probe() { api = useDrawLoop(host); return null; }
  const texts = (i: number) => requireFixture(drawn[i], `paint ${i}`).calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
  const lastPaint = () => requireFixture(drawn.at(-1), "last paint");
  /** How far down the draft outline reaches, as the last paint traced it (after its dashes are set). */
  const draftBottom = () => {
    const calls = lastPaint().calls, from = calls.findIndex((c) => c.op === "setLineDash"), upto = calls.findIndex((c, i) => i > from && c.op === "stroke");
    return Math.max(...calls.slice(from, upto).flatMap((c) => (c.op === "rect" ? [(c.args[1] as number) + (c.args[3] as number)] : c.op === "lineTo" || c.op === "moveTo" ? [c.args[1] as number] : [])));
  };
  const set = (m: Mode) => { host.mode.current = m; act(() => api.invalidate()); flush(); };

  beforeEach(() => {
    let n = 0;
    clock = 0;
    frames = new Map();
    drawn = [];
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++n, cb); return n; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const canvas = document.createElement("canvas"), stage = document.createElement("div");
    Object.defineProperty(stage, "clientWidth", { value: 800 });
    Object.defineProperty(stage, "clientHeight", { value: 600 });
    (canvas as unknown as { getContext: unknown }).getContext = () => { const r = recorder(); drawn.push(r); return r.g; };
    el = document.createElement("div");
    document.body.append(el);
    el.append(stage);
    const store = { current: new Layout() };
    store.current.update(new Map([[A, rect({ x: 600, y: 400 })]]) as Doc);
    host = {
      roomRef: { current: { readOnly: false, presence: () => [] } as unknown as CanvasRoom },
      store, mode: { current: { kind: "idle" } as Mode }, vpRef: { current: { x: 0, y: 0, zoom: 1 } }, selRef: { current: [] },
      snapper: createSnapper(), canvasRef: { current: canvas }, stageRef: { current: stage }, annotPinsRef: { current: null },
      palette: { current: FIXED_PALETTE }, canvasRect: { current: null }, frameReq: { current: 0 }, dirty: { current: true },
      mindOver: () => null, deps: [],
    };
    act(() => { render(<Probe />, el); });
    flush();
    drawn = [];
  });
  afterEach(() => {
    act(() => render(null, el));
    el.remove();
    document.documentElement.removeAttribute("data-motion");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const from = { x: 10, y: 10 };
  it("shows the size beside the pointer while dragging, none for a press that has not moved, and fades it once let go", () => {
    set({ kind: "drawing", shape: "rect", from, to: { x: 11, y: 11 } });
    expect(texts(0)).toEqual([]);
    set({ kind: "drawing", shape: "rect", from, to: { x: 250, y: 130 } });
    expect(texts(1)).toEqual(["240 × 120"]);
    expect(frames.size).toBe(0);
    set({ kind: "idle" });
    // Still there, fading, and asking for frames until it has gone.
    expect(texts(2)).toEqual(["240 × 120"]);
    expect(frames.size).toBe(1);
    later(READOUT_FADE_MS / 2);
    expect(texts(3)).toEqual(["240 × 120"]);
    later(READOUT_FADE_MS);
    expect(texts(4)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it("draws the size above the point when a finger draws, and beside it for a mouse", () => {
    const pill = (i: number) => drawn[i]!.calls.find((c) => c.op === "fillText")!.args[2] as number;
    setFinger(host.mode, true);
    set({ kind: "drawing", shape: "rect", from, to: { x: 250, y: 130 } });
    expect(pill(0)).toBeLessThan(130);
    setFinger(host.mode, false);
    set({ kind: "drawing", shape: "rect", from, to: { x: 250, y: 131 } });
    expect(pill(1)).toBeGreaterThan(131);
  });

  it("Shift eases the draft to a square over a few frames and the size says the square", () => {
    const m: Mode = { kind: "drawing", shape: "rect", from, to: { x: 210, y: 60 } };
    set(m);
    set({ ...m, square: true });
    expect(texts(1)).toEqual(["200 × 200"]);
    expect(frames.size).toBe(1);
    later(CONSTRAIN_MS / 2);
    // Part of the way there: taller than dragged, not yet square.
    expect(draftBottom()).toBeGreaterThan(60);
    expect(draftBottom()).toBeLessThan(210);
    later(CONSTRAIN_MS);
    expect(draftBottom()).toBeCloseTo(210);
    expect(frames.size).toBe(0);
  });

  it("pulses the painted frame count on a later frame when a synthetic snapshot changes it", () => {
    host.talliesRef = { current: true };
    const frame = "t:1" as ShapeId, child = "t:2" as ShapeId, second = "t:3" as ShapeId;
    const first: Doc = new Map([
      [frame, rect({ kind: "frame", x: 100, y: 100, w: 500, h: 350, text: "Fixture frame" })],
      [child, rect({ x: 35, y: 65, parent: { id: frame, pos: "V" } })],
      [second, rect({ x: 700, y: 200, parent: { id: "root", pos: "W" } })],
    ]);
    const next = new Map(first);
    next.set(second, rect({ x: 200, y: 65, parent: { id: frame, pos: "W" } }));
    const show = (doc: Doc) => {
      host.store.current.update(doc);
      act(() => api.invalidate());
      flush();
    };
    const countInk = (count: string) => {
      const { calls } = lastPaint();
      const at = calls.findIndex(c => c.op === "fillText" && c.args[0] === count);
      if (at < 0) throw new Error(`missing painted frame tally ${count}`);
      return calls.slice(0, at).reverse().find(c => c.op === "=fillStyle")?.args[0];
    };
    show(first);
    expect(countInk("1")).toBe(FIXED_PALETTE.muted);
    later(TALLY_PULSE_MS);
    show(next);
    // A valid pulse starts at zero; the changed count still paints immediately.
    expect(countInk("2")).toBe(FIXED_PALETTE.muted);
    // No explicit invalidate here: the tally animation itself has to request this frame.
    later(TALLY_PULSE_MS / 4);
    const movingInk = countInk("2");
    later(TALLY_PULSE_MS);
    expect(countInk("2")).toBe(FIXED_PALETTE.muted);
    expect(movingInk).toBe(FIXED_PALETTE.accent);
  });

  it("with reduced motion the square is reached at once and the size goes as soon as the drag lets go", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const m: Mode = { kind: "drawing", shape: "rect", from, to: { x: 210, y: 60 } };
    set(m);
    set({ ...m, square: true });
    expect(frames.size).toBe(0);
    set({ kind: "idle" });
    expect(texts(drawn.length - 1)).toEqual([]);
    expect(frames.size).toBe(0);
  });
});
