// @vitest-environment happy-dom
// Selection and resize handles that feel precise and calm: the handle under the pointer grows a little, the one in hand
// stays grown while the others fade, resizing shows the size and Shift keeps the proportions (easing there), and
// several selected shapes share one dashed box that moves to its new place instead of jumping. None of it moves with
// reduced motion.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import { groupStart } from "../src/groupResize";
import { setHover } from "../src/handleHover";
import type { Doc, Rect, ShapeId } from "../src/model";
import { CONSTRAIN_MS, HANDLE_HOVER_MS, HANDLE_HOVER_SCALE, HANDLE_IDLE_ALPHA, READOUT_FADE_MS, SELECT_BOX_MS, betweenRects, handleGrow, selectionBoxEase } from "../src/motion";
import { draw, selectionBounds } from "../src/render";
import { createSnapper } from "../src/snap";
import { Layout, handleAt, handleShown } from "../src/spatial";
import { keepAspect, resizeMiddle, resizeTurned, step, type Ctx, type Handle, type Input, type Mode } from "../src/tools";
import { useDrawLoop, type DrawLoopHost } from "../src/useDrawLoop";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "b:1" as ShapeId, C = "c:1" as ShapeId;
const size = { w: 800, h: 600, dpr: 1 }, vp = { x: 0, y: 0, zoom: 1 };

describe("handle and selection-box motion", () => {
  it("a handle grows over HANDLE_HOVER_MS as the pointer comes over it, and shrinks back after it leaves", () => {
    expect(HANDLE_HOVER_MS).toBe(100);
    expect(handleGrow(0, true)).toBe(1);
    const mid = handleGrow(HANDLE_HOVER_MS / 2, true)!;
    expect(mid).toBeGreaterThan(1);
    expect(mid).toBeLessThan(HANDLE_HOVER_SCALE);
    expect(handleGrow(HANDLE_HOVER_MS, true)).toBeNull();
    expect(handleGrow(0, false)).toBe(HANDLE_HOVER_SCALE);
    expect(handleGrow(HANDLE_HOVER_MS / 2, false)).toBeCloseTo(1 + HANDLE_HOVER_SCALE - mid);
  });

  it("the selection box eases over SELECT_BOX_MS between two boxes", () => {
    expect(SELECT_BOX_MS).toBe(120);
    expect(selectionBoxEase(0)).toBe(0);
    expect(selectionBoxEase(SELECT_BOX_MS)).toBeNull();
    const a: Rect = { x: 0, y: 0, w: 10, h: 10 }, b: Rect = { x: 10, y: 20, w: 30, h: 50 };
    expect(betweenRects(a, b, 0.5)).toEqual({ x: 5, y: 10, w: 20, h: 30 });
    expect(betweenRects(a, b, 1)).toBe(b);
  });
});

describe("Shift keeps the proportions while resizing", () => {
  const start: Rect = { x: 0, y: 0, w: 200, h: 100 };
  it("a corner follows whichever way the pointer went further, the opposite corner kept", () => {
    expect(keepAspect(start, 0, "se", { x: 0, y: 0, w: 300, h: 110 })).toEqual({ x: 0, y: 0, w: 300, h: 150 });
    expect(keepAspect(start, 0, "nw", { x: -10, y: -100, w: 210, h: 200 })).toEqual({ x: -200, y: -100, w: 400, h: 200 });
  });

  it("a side takes the other side along about its middle", () => {
    expect(keepAspect(start, 0, "e", { x: 0, y: 0, w: 400, h: 100 })).toEqual({ x: 0, y: -50, w: 400, h: 200 });
    expect(keepAspect(start, 0, "s", { x: 0, y: 0, w: 200, h: 50 })).toEqual({ x: 50, y: 0, w: 100, h: 50 });
  });

  it("dragged past the opposite side, the box flips there and still keeps its proportions", () => {
    // The east handle pulled 300 to the left: the box now lies left of where its west side was.
    expect(keepAspect(start, 0, "e", { x: -100, y: 0, w: 100, h: 100 })).toEqual({ x: -100, y: 25, w: 100, h: 50 });
  });

  it("a turned shape keeps its proportions and the corner across from the handle stays put", () => {
    const rot = Math.PI / 6, r = resizeTurned(start, rot, "se", 120, 10), kept = keepAspect(start, rot, "se", r);
    expect(kept.w / kept.h).toBeCloseTo(2, 1);
    const nw = (b: Rect) => {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2, c = Math.cos(rot), n = Math.sin(rot);
      return { x: cx + c * (-b.w / 2) - n * (-b.h / 2), y: cy + n * (-b.w / 2) + c * (-b.h / 2) };
    };
    expect(nw(kept).x).toBeCloseTo(nw(start).x, 6);
    expect(nw(kept).y).toBeCloseTo(nw(start).y, 6);
  });

  const ctx = (): Ctx => ({ tool: "select", selection: [A], viewport: vp, now: 0, readOnly: false, rectOf: () => ({ ...start }), within: () => [] });
  const run = (inputs: Input[]) => {
    let mode: Mode = { kind: "idle" };
    const effects: unknown[] = [];
    for (const i of inputs) { const r = step(mode, i, ctx()); mode = r.mode; effects.push(...r.effects); }
    return { mode, effects };
  };
  const pressSe: Input = { type: "down", at: { x: 200, y: 100 }, screen: { x: 200, y: 100 }, hit: null, handle: "se", shift: false, pan: false };
  const to = (x: number, y: number, shift?: boolean): Input => ({ type: "move", at: { x, y }, screen: { x, y }, ...(shift !== undefined ? { shift } : {}) });

  it("held with Shift, the resize is let go with the shape's proportions; let go of Shift first, as dragged", () => {
    expect(run([pressSe, to(300, 110, true), { type: "up" }]).effects).toEqual([{ type: "resize", id: A, rect: { x: 0, y: 0, w: 300, h: 150 }, final: true }]);
    expect(run([pressSe, to(300, 110, true), to(300, 110, false), { type: "up" }]).effects).toEqual([{ type: "resize", id: A, rect: { x: 0, y: 0, w: 300, h: 110 }, final: true }]);
  });

  it("the resize keeps where the pointer is and the box as dragged, for the size shown and the easing", () => {
    const { mode } = run([pressSe, to(300, 110, true)]);
    expect(mode).toMatchObject({ kind: "resizing", keep: true, at: { x: 300, y: 110 }, free: { w: 300, h: 110 }, rect: { w: 300, h: 150 } });
  });
});

describe("handles on a small shape", () => {
  const all: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const shown = (w: number, h: number, zoom = 1) => all.filter((x) => handleShown({ w, h }, x, zoom));
  it("leave out the middle of a side with no room for it, and all but one corner of a tiny shape", () => {
    expect(shown(100, 100)).toEqual(all);
    expect(shown(100, 16)).toEqual(["nw", "n", "ne", "se", "s", "sw"]);
    expect(shown(16, 16)).toEqual(["se"]);
    expect(shown(100, 100, 0.2)).toEqual(["se"]);
    expect(shown(16, 16, 4)).toEqual(all);
  });

  it("count only where they are drawn, so the rest of a tiny shape can be dragged", () => {
    const box = { x: 0, y: 0, w: 16, h: 16 };
    expect(handleAt(box, 2, 2, 6, undefined, 1)).toBeNull();
    expect(handleAt(box, 15, 15, 6, undefined, 1)).toBe("se");
    expect(handleAt(box, 2, 2, 6)).toBe("nw");
  });
});

describe("Alt resizes from the middle", () => {
  const start: Rect = { x: 0, y: 0, w: 200, h: 100 };
  const middle = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  it("the other side goes as far the other way, and past the middle the shape does not vanish", () => {
    expect(resizeMiddle(start, 0, "se", 20, 10)).toEqual({ x: -20, y: -10, w: 240, h: 120 });
    expect(resizeMiddle(start, 0, "w", 20, 50)).toEqual({ x: 20, y: 0, w: 160, h: 100 });
    expect(resizeMiddle(start, 0, "e", -100, 0).w).toBe(1);
  });

  it("holds the middle of a turned shape, and with Shift its proportions too", () => {
    const rot = Math.PI / 5, r = resizeMiddle(start, rot, "ne", 30, -40), kept = keepAspect(start, rot, "ne", r, true);
    expect(middle(r)).toEqual(middle(start));
    expect(middle(kept)).toEqual(middle(start));
    expect(kept.w / kept.h).toBeCloseTo(2, 1);
  });

  it("follows Alt pressed or let go part way", () => {
    const c: Ctx = { tool: "select", selection: [A], viewport: vp, now: 0, readOnly: false, rectOf: () => ({ ...start }), within: () => [] };
    const move = (alt: boolean, shift = false): Input => ({ type: "move", at: { x: 220, y: 100 }, screen: { x: 220, y: 100 }, alt, shift });
    let mode = step({ kind: "idle" }, { type: "down", at: { x: 200, y: 100 }, screen: { x: 200, y: 100 }, hit: null, handle: "e", shift: false, pan: false }, c).mode;
    const at = (i: Input) => { mode = step(mode, i, c).mode; return mode.kind === "resizing" ? mode.rect : null; };
    expect(at(move(true))).toEqual({ x: -20, y: 0, w: 240, h: 100 });
    expect(at(move(true, true))).toEqual({ x: -20, y: -10, w: 240, h: 120 });
    expect(at(move(false))).toEqual({ x: 0, y: 0, w: 220, h: 100 });
  });
});

describe("drawing the handles and the selection box", () => {
  const layout = new Layout();
  layout.update(new Map([[A, rect({ x: 100, y: 100 })], [B, rect({ x: 300, y: 200, w: 50, h: 50 })], [C, rect({ x: 500, y: 500 })]]) as Doc);
  /** The handle squares the frame drew, as their side lengths, and the alpha each was drawn at. */
  const squares = (calls: { op: string; args: unknown[] }[]) => {
    let alpha = 1;
    const stack: number[] = [], out: { side: number; alpha: number }[] = [];
    for (const c of calls) {
      if (c.op === "save") stack.push(alpha);
      else if (c.op === "restore") alpha = stack.pop() ?? 1;
      else if (c.op === "=globalAlpha") alpha = c.args[0] as number;
      else if (c.op === "fillRect" && (c.args[2] as number) < 20) out.push({ side: c.args[2] as number, alpha });
    }
    return out;
  };
  const frame = (over: Parameters<typeof sceneOf>[1]) => {
    const r = recorder();
    r.g.globalAlpha = 1;
    draw(r.g, sceneOf(layout, { handles: true, selection: [A], ...over }), vp, size, FIXED_PALETTE);
    return r.calls;
  };

  it("plain handles are all the same size and fully shown", () => {
    const sq = squares(frame({}));
    expect(sq).toHaveLength(8);
    expect(new Set(sq.map((s) => s.side))).toEqual(new Set([8]));
    expect(sq.every((s) => s.alpha === 1)).toBe(true);
  });

  it("the handle under the pointer is drawn larger", () => {
    const sq = squares(frame({ handleLook: { grow: { se: HANDLE_HOVER_SCALE } } }));
    expect(sq.filter((s) => s.side === 8 * HANDLE_HOVER_SCALE)).toHaveLength(1);
  });

  it("while one handle is dragged it stays grown and the others fade", () => {
    const sq = squares(frame({ handleLook: { active: "e" } }));
    expect(sq.filter((s) => s.side === 8 * HANDLE_HOVER_SCALE && s.alpha === 1)).toHaveLength(1);
    expect(sq.filter((s) => s.side === 8 && s.alpha === HANDLE_IDLE_ALPHA)).toHaveLength(7);
  });

  it("several selected shapes get one dashed box around them all and no handles", () => {
    const calls = frame({ selection: [A, B] });
    expect(squares(calls)).toHaveLength(0);
    expect(calls.some((c) => c.op === "setLineDash")).toBe(true);
    const box = selectionBounds(layout, new Map(), [A, B])!;
    expect(box).toEqual({ x: 100, y: 100, w: 250, h: 150 });
    // The dashed outline sits just outside that box.
    expect(calls.some((c) => c.op === "strokeRect" && c.args[0] === 96 && c.args[2] === 258)).toBe(true);
    expect(selectionBounds(layout, new Map(), [A])).toBeNull();
  });

  it("pictures and exports, with no selection, draw no box", () => {
    expect(frame({ selection: [], handles: false }).some((c) => c.op === "setLineDash")).toBe(false);
  });
});

describe("the draw loop around handles", () => {
  let host: DrawLoopHost, el: HTMLElement, frames: Map<number, () => void>, clock = 0, drawn: ReturnType<typeof recorder>[];
  const flush = () => { const due = [...frames.values()]; frames.clear(); for (const cb of due) cb(); };
  const later = (ms: number) => { clock += ms; flush(); };
  let api: ReturnType<typeof useDrawLoop>;
  function Probe() { api = useDrawLoop(host); return null; }
  const last = () => drawn[drawn.length - 1]!.calls;
  const texts = () => last().filter((c) => c.op === "fillText").map((c) => c.args[0]);
  const sides = () => last().filter((c) => c.op === "fillRect" && (c.args[2] as number) < 20).map((c) => c.args[2] as number);
  const paint = () => { act(() => api.invalidate()); flush(); };
  const set = (m: Mode) => { host.mode.current = m; paint(); };
  const hover = (h: Handle | null) => { setHover(host.mode, h, clock); paint(); };
  /** The dashed group box of the last paint, as stroked. */
  const groupBox = () => last().filter((c) => c.op === "strokeRect").map((c) => c.args as number[]).find((a) => a[0] === 96);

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
    (canvas as unknown as { getContext: unknown }).getContext = () => { const r = recorder(); r.g.globalAlpha = 1; drawn.push(r); return r.g; };
    el = document.createElement("div");
    document.body.append(el);
    el.append(stage);
    const store = { current: new Layout() };
    store.current.update(new Map([[A, rect({ x: 100, y: 100, w: 200, h: 100 })], [B, rect({ x: 400, y: 100 })], [C, rect({ x: 100, y: 400 })]]) as Doc);
    host = {
      roomRef: { current: { readOnly: false, presence: () => [] } as unknown as CanvasRoom },
      store, mode: { current: { kind: "idle" } as Mode }, vpRef: { current: vp }, selRef: { current: [A] },
      snapper: createSnapper(), canvasRef: { current: canvas }, stageRef: { current: stage }, annotPinsRef: { current: null },
      palette: { current: FIXED_PALETTE }, canvasRect: { current: null }, frameReq: { current: 0 }, dirty: { current: true },
      mindOver: () => null, deps: [],
    };
    act(() => { render(<Probe />, el); });
    flush();
    later(200);
    drawn = [];
  });
  afterEach(() => {
    act(() => render(null, el));
    el.remove();
    document.documentElement.removeAttribute("data-motion");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("the handle under the pointer eases larger, then the loop stops asking for frames; it shrinks back when left", () => {
    hover("se");
    expect(frames.size).toBe(1);
    later(HANDLE_HOVER_MS / 2);
    const mid = Math.max(...sides());
    expect(mid).toBeGreaterThan(8);
    expect(mid).toBeLessThan(8 * HANDLE_HOVER_SCALE);
    later(HANDLE_HOVER_MS);
    expect(Math.max(...sides())).toBe(8 * HANDLE_HOVER_SCALE);
    expect(frames.size).toBe(0);
    hover(null);
    expect(frames.size).toBe(1);
    later(HANDLE_HOVER_MS);
    expect(Math.max(...sides())).toBe(8);
    expect(frames.size).toBe(0);
  });

  it("with reduced motion the handle is grown at once and needs no frames", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    hover("e");
    expect(Math.max(...sides())).toBe(8 * HANDLE_HOVER_SCALE);
    expect(frames.size).toBe(0);
  });

  const start: Rect = { x: 100, y: 100, w: 200, h: 100 };
  const resizing = (o: Partial<Extract<Mode, { kind: "resizing" }>> = {}): Mode =>
    ({ kind: "resizing", id: A, handle: "se", from: { x: 300, y: 200 }, start, rot: 0, rect: start, written: start, writtenAt: 0, ...o });

  it("resizing shows the size beside the pointer and fades it once let go", () => {
    const from = { x: 300, y: 200 };
    set(resizing({ from }));
    expect(texts()).toEqual([]);
    set(resizing({ from, rect: { ...start, w: 240, h: 120 }, free: { ...start, w: 240, h: 120 }, at: { x: 340, y: 220 } }));
    expect(texts()).toEqual(["240 × 120"]);
    set({ kind: "idle" });
    expect(texts()).toEqual(["240 × 120"]);
    later(READOUT_FADE_MS);
    expect(texts()).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it("Shift while resizing eases the box to its kept proportions", () => {
    const from = { x: 300, y: 200 }, free = { ...start, w: 300, h: 110 }, kept = { ...start, w: 300, h: 150 };
    set(resizing({ from, free, rect: free, at: { x: 400, y: 210 } }));
    set(resizing({ from, free, rect: kept, keep: true, at: { x: 400, y: 210 } }));
    expect(texts()).toEqual(["300 × 150"]);
    expect(frames.size).toBe(1);
    later(CONSTRAIN_MS / 2);
    const outline = () => last().find((c) => c.op === "strokeRect" && c.args[0] === 100)!.args[3] as number;
    expect(outline()).toBeGreaterThan(110);
    expect(outline()).toBeLessThan(150);
    later(CONSTRAIN_MS);
    expect(outline()).toBeCloseTo(150);
    expect(frames.size).toBe(0);
  });

  it("while a handle is dragged it stays grown and the others fade", () => {
    set(resizing({ handle: "e" }));
    // Each faded handle is drawn at a share of the alpha the frame had before (the recorder does not undo saves).
    const calls = last(), faded = calls.filter((c, i) => c.op === "=globalAlpha" && calls[i - 1]?.op === "save" && calls[i + 2]?.op === "fillRect");
    expect(faded).toHaveLength(7);
    expect(new Set(faded.map((c) => c.args[0])).size).toBe(1);
    expect(sides()).toContain(8 * HANDLE_HOVER_SCALE);
  });

  it("the box around several selected shapes moves to its new place when the selection changes", () => {
    host.selRef.current = [A, B];
    paint();
    later(SELECT_BOX_MS);
    const before = groupBox()!;
    host.selRef.current = [A, B, C];
    paint();
    later(SELECT_BOX_MS / 2);
    const mid = groupBox()!;
    expect(mid[3]).toBeGreaterThan(before[3]!);
    later(SELECT_BOX_MS);
    const after = groupBox()!;
    expect(after[3]).toBeGreaterThan(mid[3]!);
    expect(frames.size).toBe(0);
  });

  it("the box round several shapes has a handle on each corner and side, and shows its size while one is dragged", () => {
    host.selRef.current = [A, B];
    paint();
    expect(sides().filter((w) => w === 8)).toHaveLength(8);
    const group = groupStart(host.store.current, [A, B]);
    if (!group) throw new Error("no box round them");
    const to = { ...group.box, w: 800, h: 200 };
    set({ kind: "resizing", id: A, handle: "se", from: { x: 500, y: 200 }, start: group.box, rot: 0, rect: to, free: to, written: group.box, writtenAt: 0, at: { x: 900, y: 300 }, group });
    expect(texts()).toEqual(["800 × 200"]);
    // The shapes are drawn where they will be, before anything is written.
    expect(last().some((c) => c.op === "strokeRect" && c.args[0] === 700.5 && c.args[2] === 200)).toBe(true);
    host.roomRef.current = { readOnly: true, presence: () => [] } as unknown as CanvasRoom;
    set({ kind: "idle" });
    expect(sides().filter((w) => w === 8)).toHaveLength(0);
  });

  it("with reduced motion the box goes to its new place at once", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    host.selRef.current = [A, B];
    paint();
    const before = groupBox()!;
    host.selRef.current = [A, B, C];
    paint();
    expect(groupBox()![3]).toBeGreaterThan(before[3]!);
    expect(frames.size).toBe(0);
  });
});
