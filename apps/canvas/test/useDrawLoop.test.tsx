// @vitest-environment happy-dom
// The draw loop on its own: a change asks for one frame however often it is asked, a board nobody touches
// paints nothing, the theme is read again when <html> changes, and a teammate's drag in flight moves what is drawn.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasRoom } from "../src/collab";
import type { Doc, Shape, ShapeId } from "../src/model";
import { ARRIVE_MS, GUIDE_FADE_MS, LEAVE_MS, SELECT_FADE_MS } from "../src/motion";
import { createSnapper } from "../src/snap";
import { Layout, placedBounds } from "../src/spatial";
import type { Mode } from "../src/tools";
import { useDrawLoop, type DrawLoopApi, type DrawLoopHost } from "../src/useDrawLoop";
import { LOOP_MARK } from "../src/loops";
import * as renderer from "../src/render";
import { connector, FIXED_PALETTE, recorder, rect } from "./fixtures/boards";

const A = "a:1" as ShapeId, B = "a:2" as ShapeId;
/** The value, or a failed test where there is none. */
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const sized = <T extends HTMLElement>(node: T): T => {
  Object.defineProperty(node, "clientWidth", { value: 800 });
  Object.defineProperty(node, "clientHeight", { value: 600 });
  return node;
};

let api: DrawLoopApi;
let host: DrawLoopHost;
let el: HTMLElement;
let frames: Map<number, () => void>;
let cancelled: number[];
let getContext: ReturnType<typeof vi.fn>;
let presence: unknown[];

const paints = () => getContext.mock.calls.length;
/** Run the frames asked for so far (not the ones they ask for in turn). */
const flush = () => { const due = [...frames.values()]; frames.clear(); for (const cb of due) cb(); };

function Probe() { api = useDrawLoop(host); return null; }
const mount = () => {
  const canvas = document.createElement("canvas"), stage = sized(document.createElement("div"));
  getContext = vi.fn(() => recorder().g);
  (canvas as unknown as { getContext: unknown }).getContext = getContext;
  el.append(stage);
  const store = { current: new Layout() };
  store.current.update(new Map([[A, rect({ x: 10, y: 20 })], [B, rect({ x: 300, y: 20 })]]) as Doc);
  host = {
    roomRef: { current: { readOnly: false, presence: () => presence } as unknown as CanvasRoom },
    store, mode: { current: { kind: "idle" } as Mode }, vpRef: { current: { x: 0, y: 0, zoom: 1 } }, selRef: { current: [] },
    snapper: createSnapper(), canvasRef: { current: canvas }, stageRef: { current: stage }, annotPinsRef: { current: null },
    palette: { current: FIXED_PALETTE }, canvasRect: { current: null }, frameReq: { current: 0 }, dirty: { current: true },
    mindOver: () => null, deps: [],
  };
  act(() => { render(<Probe />, el); });
  // Mounting asks for the first picture: paint it, and count from there.
  flush();
  getContext.mockClear();
};

beforeEach(() => {
  let n = 0;
  frames = new Map();
  cancelled = [];
  presence = [];
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.set(++n, cb); return n; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { cancelled.push(id); frames.delete(id); });
  el = document.createElement("div");
  document.body.append(el);
});
afterEach(() => {
  act(() => render(null, el));
  el.remove();
  document.documentElement.className = "";
  vi.unstubAllGlobals();
});

describe("useDrawLoop", () => {
  it("draws only the return link while Loops is on and drops its mark when the cycle breaks", () => {
    mount();
    const layout = host.store.current;
    const line = (a: ShapeId, b: ShapeId) => connector({ from: { shape: a, side: "auto" }, to: { shape: b, side: "auto" } });
    const doc = new Map(layout.doc);
    doc.set("l:1" as ShapeId, line(A, B));
    doc.set("l:2" as ShapeId, line(B, A));
    layout.update(doc);
    const marks = (on: boolean) => {
      host.loopsRef = { current: on };
      const r = recorder();
      getContext.mockReturnValue(r.g);
      api.invalidate(); flush();
      return r.calls.filter((c) => c.op === "arc" && c.args[2] === LOOP_MARK).length;
    };
    expect(marks(false)).toBe(0);
    expect(marks(true)).toBe(1);
    expect(marks(false)).toBe(0);
    expect(marks(true)).toBe(1);
    const open = new Map(doc);
    open.delete("l:2" as ShapeId);
    layout.update(open);
    expect(marks(true)).toBe(0);
    expect(doc.size).toBe(4);
  });

  it.each(["departure", "replacement"] as const)("keeps Lantern fades within their board visit (%s)", (change) => {
    let time = 100;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
    const draw = vi.spyOn(renderer, "draw");
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const paint = () => {
      time += 16;
      api.invalidate();
      flush();
      const scene = must(draw.mock.lastCall?.[1]);
      expect(scene.grid).toBe(true);
      return scene.lanterns ?? [];
    };
    try {
      mount();
      const epoch = { current: 0 };
      host.boardEpoch = epoch;
      host.lanternRef = { current: true };
      const room = host.roomRef.current;
      presence = [{ id: "old-fixture", hue: 2, cursor: { x: 120, y: 140 } }];
      const first = paint();
      expect(first).toEqual([expect.objectContaining({ x: 120, y: 140, strength: expect.any(Number) })]);
      expect(first[0]?.strength).toBeGreaterThan(0);
      presence = [];
      if (change === "replacement") {
        epoch.current++;
        host.store.current.update(new Map([[A, rect({ x: 220, y: 40 })]]) as Doc);
      }
      expect(host.roomRef.current).toBe(room);
      const next = paint();
      if (change === "departure") {
        expect(next).toEqual([expect.objectContaining({ x: 120, y: 140 })]);
        expect(next[0]?.strength).toBeGreaterThan(0);
        expect(next[0]?.strength).toBeLessThan(must(first[0]).strength);
      } else {
        expect(next).toEqual([]);
        presence = [{ id: "new-fixture", hue: 3, cursor: { x: 300, y: 200 } }];
        const fresh = paint();
        expect(fresh).toEqual([expect.objectContaining({ x: 300, y: 200 })]);
        expect(fresh[0]?.strength).toBeGreaterThan(0);
      }
    } finally {
      draw.mockRestore();
      clock.mockRestore();
    }
  });

  it("mounting paints the board once", () => {
    mount();
    expect(frames.size).toBe(0);
    expect(host.dirty.current).toBe(false);
    expect(host.frameReq.current).toBe(0);
  });

  it("invalidate schedules one frame however often it is called, and paints once", () => {
    mount();
    api.invalidate(); api.invalidate(); api.invalidate();
    expect(frames.size).toBe(1);
    flush();
    expect(paints()).toBe(1);
    expect(frames.size).toBe(0);
  });

  it("an idle board paints 0 times", () => {
    mount();
    flush();
    expect(paints()).toBe(0);
    expect(frames.size).toBe(0);
  });

  it("sizes the canvas to the stage and the screen's pixel ratio", () => {
    mount();
    expect(host.canvasRef.current?.width).toBe(Math.round(800 * (window.devicePixelRatio || 1)));
    expect(host.canvasRef.current?.height).toBe(Math.round(600 * (window.devicePixelRatio || 1)));
  });

  it("paints a new stage size in the same frame, so the old picture is never shown stretched, and asks for no frame", () => {
    let resized: (() => void) | undefined;
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} unobserve() {} });
    mount();
    api.invalidate();
    expect(frames.size).toBe(1);
    host.canvasRect.current = {} as DOMRect;
    must(resized)();
    expect(paints(), "painted at once, not at the next frame").toBe(1);
    expect(frames.size, "the frame asked for before is no longer needed").toBe(0);
    expect(host.canvasRect.current).toBeNull();
    flush();
    expect(paints()).toBe(1);
  });

  it("a change of <html> classes forgets the palette and repaints", async () => {
    mount();
    document.documentElement.className = "dark";
    await tick();
    expect(frames.size).toBe(1);
    // Forgotten when the theme changed; read again by the paint that follows.
    const forgotten = host.palette.current;
    flush();
    expect(forgotten).toBeNull();
    expect(host.palette.current).not.toBeNull();
    expect(paints()).toBe(1);
  });

  it("a window resize or scroll forgets where the canvas is on screen", () => {
    mount();
    host.canvasRect.current = new DOMRect(0, 0, 800, 600);
    window.dispatchEvent(new Event("resize"));
    expect(host.canvasRect.current).toBeNull();
    host.canvasRect.current = new DOMRect(0, 0, 800, 600);
    window.dispatchEvent(new Event("scroll"));
    expect(host.canvasRect.current).toBeNull();
  });

  it("moved() is empty while nothing is in flight", () => {
    mount();
    expect(api.moved().size).toBe(0);
  });

  it("moved() shifts a peer's live drag", () => {
    mount();
    const before = must(host.store.current.bounds(A));
    presence = [{ id: "p", name: "Pat", hue: 2, live: { drag: { ids: [A], dx: 10, dy: 5 } } }];
    const placed = api.moved().get(A);
    expect(placed).toBeDefined();
    const b = must(placedBounds(must(placed)));
    expect(b.x).toBe(before.x + 10);
    expect(b.y).toBe(before.y + 5);
    expect(api.moved().has(B)).toBe(false);
    expect(api.peers()).toHaveLength(1);
  });

  it("moved() shifts my own drag by what the room has not been told yet", () => {
    mount();
    const before = must(host.store.current.bounds(B));
    host.mode.current = { kind: "dragging", ids: [B], moved: true, dx: 30, dy: 12, written: { x: 10, y: 2 } } as unknown as Mode;
    const b = must(placedBounds(must(api.moved().get(B))));
    expect(b.x).toBe(before.x + 20);
    expect(b.y).toBe(before.y + 10);
  });

  it("localRect gives a drawn box back in its parent's space", () => {
    mount();
    expect(api.localRect(A, { x: 40, y: 50, w: 60, h: 70 })).toEqual({ x: 40, y: 50, w: 60, h: 70 });
  });

  it("placePins puts a marker on its frame's corner as drawn, and hides one whose shape is gone", () => {
    mount();
    const here = document.createElement("div"), gone = document.createElement("div");
    here.dataset.frame = A;
    gone.dataset.frame = "a:9";
    api.pinsRef.current = document.createElement("div");
    api.pinsRef.current.append(here, gone);
    api.placePins(api.moved());
    const b = must(host.store.current.bounds(A));
    expect(here.style.visibility).toBe("");
    expect(here.style.transform).toContain(`translate(${b.x + b.w}px, ${b.y}px)`);
    expect(gone.style.visibility).toBe("hidden");
  });

  it("leaves a marker that was off the stage and still is where it was, and places it again once it shows", () => {
    mount();
    const pin = document.createElement("div");
    pin.dataset.frame = A;
    api.pinsRef.current = document.createElement("div");
    api.pinsRef.current.append(pin);
    const at = (x: number) => { host.vpRef.current = { x, y: 0, zoom: 1 }; api.placePins(api.moved()); return pin.style.transform; };
    const b = must(host.store.current.bounds(A)), right = b.x + b.w;
    // The stage is 800 wide: panned far to the right, the marker is off its left edge.
    const off = at(2000);
    expect(off).toContain(`translate(${right - 2000}px, ${b.y}px)`);
    // Further still: off then and now, so it is not moved (moving it would cost a style recalc for nothing).
    expect(at(3000)).toBe(off);
    // Back where it shows: placed again.
    expect(at(0)).toContain(`translate(${right}px, ${b.y}px)`);
    // The focused one is always placed, wherever it is.
    pin.tabIndex = 0;
    document.body.append(api.pinsRef.current);
    pin.focus();
    at(2000);
    expect(at(3000)).toContain(`translate(${right - 3000}px, ${b.y}px)`);
    api.pinsRef.current.remove();
  });

  it("hides both comment pins when a teammate folds their branch and restores them on unfold", () => {
    mount();
    const line = "a:3" as ShapeId;
    const board = (folded: boolean): Doc => new Map<ShapeId, Shape>([
      [A, rect({ mind: folded ? { folded: true } : {} })],
      [B, rect({ x: 300, mind: {} })],
      [line, { kind: "connector", parent: { id: "root", pos: "c" }, from: { shape: A, side: "right" },
        to: { shape: B, side: "left" }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" }],
    ]);
    const comment = document.createElement("div"), annotation = document.createElement("div");
    comment.dataset.shape = B;
    annotation.dataset.shape = B;
    api.pinsRef.current = document.createElement("div");
    host.annotPinsRef.current = document.createElement("div");
    api.pinsRef.current.append(comment);
    host.annotPinsRef.current.append(annotation);
    const show = (folded: boolean) => {
      host.store.current.update(board(folded));
      api.invalidate();
      flush();
    };
    const markers = () => [comment.style.visibility, annotation.style.visibility];
    show(false);
    expect(markers()).toEqual(["", ""]);
    show(true);
    expect(host.store.current.hidden.has(B)).toBe(true);
    expect(markers()).toEqual(["hidden", "hidden"]);
    show(false);
    expect(markers()).toEqual(["", ""]);
  });

  it("unmount disconnects the observers and cancels the frame", async () => {
    mount();
    api.invalidate();
    const pending = host.frameReq.current;
    expect(pending).not.toBe(0);
    act(() => render(null, el));
    expect(cancelled).toEqual([pending]);
    expect(host.frameReq.current).toBe(0);
    // Nothing is listening any more: neither the theme nor the window asks for a picture.
    host.canvasRect.current = new DOMRect(0, 0, 1, 1);
    window.dispatchEvent(new Event("resize"));
    document.documentElement.className = "dark";
    await tick();
    expect(host.canvasRect.current).not.toBeNull();
    expect(frames.size).toBe(0);
  });
});

describe("useDrawLoop motion", () => {
  let clock = 0;
  /** What each paint drew, as the recorder saw it. */
  let drawn: ReturnType<typeof recorder>[];
  const later = (ms: number) => { clock += ms; flush(); };
  /** The alpha a plain paint sets on its own (the dot grid's), before any motion. */
  let grid = 0;
  /** The alphas paint `i` set for motion: past the dot grid's, which comes first. */
  const alphas = (i: number) => must(drawn[i]).calls.filter((c) => c.op === "=globalAlpha").map((c) => c.args[0] as number).slice(grid);
  beforeEach(() => {
    clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    mount();
    drawn = [];
    getContext.mockImplementation(() => { const r = recorder(); drawn.push(r); return r.g; });
    api.invalidate();
    flush();
    grid = must(drawn[0]).calls.filter((c) => c.op === "=globalAlpha").length;
    drawn = [];
    getContext.mockClear();
  });
  afterEach(() => { document.documentElement.removeAttribute("data-motion"); vi.restoreAllMocks(); });

  it("a shape just placed settles in over a few frames, then the board stops asking for frames", () => {
    act(() => api.arrive(A));
    expect(frames.size).toBe(1);
    later(ARRIVE_MS / 2);
    expect(paints()).toBe(1);
    // Drawn smaller about its middle and faint, and asked to be drawn again.
    expect(must(drawn[0]).calls.some((c) => c.op === "transform" && (c.args[0] as number) < 1)).toBe(true);
    expect(alphas(0).length).toBeGreaterThan(0);
    expect(frames.size).toBe(1);
    later(ARRIVE_MS);
    expect(paints()).toBe(2);
    expect(alphas(1)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  /** A copy put on the board and handed the selection at once, as Duplicate does. */
  const C = "a:3" as ShapeId;
  const duplicate = () => {
    host.store.current.update(new Map([[A, rect({ x: 10, y: 20 })], [B, rect({ x: 300, y: 20 })], [C, rect({ x: 34, y: 44 })]]) as Doc);
    host.selRef.current = [C];
    api.invalidate();
  };
  const shrunk = (i: number) => must(drawn[i]).calls.some((c) => c.op === "transform" && (c.args[0] as number) < 1);

  it("a copy new on the board and selected at once settles in, then the board stops asking for frames", () => {
    duplicate();
    later(ARRIVE_MS / 2);
    expect(shrunk(0)).toBe(true);
    later(ARRIVE_MS);
    later(ARRIVE_MS);
    expect(shrunk(drawn.length - 1)).toBe(false);
    expect(frames.size).toBe(0);
  });

  it("selecting a shape already on the board, or a new one nobody selected, does not settle it in", () => {
    host.selRef.current = [B];
    api.invalidate();
    later(ARRIVE_MS / 2);
    expect(shrunk(0)).toBe(false);
    later(ARRIVE_MS);
    host.store.current.update(new Map([[A, rect({ x: 10, y: 20 })], [B, rect({ x: 300, y: 20 })], [C, rect({ x: 34, y: 44 })]]) as Doc);
    api.invalidate();
    later(ARRIVE_MS / 2);
    expect(shrunk(drawn.length - 1)).toBe(false);
  });

  it("with reduced motion a copy is there at once", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    duplicate();
    later(1);
    expect(shrunk(0)).toBe(false);
    expect(frames.size).toBe(0);
  });

  it("a new selection's outline fades in; a selection that stays is not faded again", () => {
    host.selRef.current = [A];
    api.invalidate();
    later(SELECT_FADE_MS / 2);
    const first = alphas(0);
    expect(first).toHaveLength(1);
    expect(first[0]).toBeGreaterThan(0);
    expect(first[0]).toBeLessThan(1);
    expect(frames.size).toBe(1);
    later(SELECT_FADE_MS);
    expect(alphas(1)).toEqual([]);
    expect(frames.size).toBe(0);
    // The same shape still selected, as a new list: drawn in full at once.
    host.selRef.current = [A];
    api.invalidate();
    later(1);
    expect(alphas(2)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it("while a drag is under way the selection outline shows in full and asks for no extra frames", () => {
    host.selRef.current = [A];
    host.mode.current = { kind: "dragging", ids: [A], moved: false, dx: 0, dy: 0, written: { x: 0, y: 0 } } as unknown as Mode;
    api.invalidate();
    later(1);
    expect(alphas(0)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  /** Take A off the board, as a change from the room does: the draw loop hears of it first, then the store drops it. */
  const remove = () => {
    act(() => api.leave([A]));
    host.store.current.update(new Map([[B, rect({ x: 300, y: 20 })]]) as Doc);
    api.invalidate();
  };

  it("a shape taken off fades away over a few frames, then the board stops asking for frames", () => {
    remove();
    later(LEAVE_MS / 2);
    const first = alphas(0);
    expect(first).toHaveLength(1);
    expect(first[0]).toBeGreaterThan(0);
    expect(first[0]).toBeLessThan(1);
    expect(frames.size).toBe(1);
    later(LEAVE_MS);
    expect(alphas(1)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it("a shape that faded away and comes back, as an undo brings it, settles in", () => {
    remove();
    later(LEAVE_MS * 2);
    later(LEAVE_MS * 2);
    expect(frames.size).toBe(0);
    host.store.current.update(new Map([[A, rect({ x: 10, y: 20 })], [B, rect({ x: 300, y: 20 })]]) as Doc);
    act(() => api.rejoin([A, B]));
    const before = drawn.length;
    later(ARRIVE_MS / 2);
    // Only A settles in: B never left.
    expect(must(drawn[before]).calls.filter((c) => c.op === "=globalAlpha").slice(grid)).toHaveLength(1);
    expect(frames.size).toBe(1);
    // A second time back is plain: it is no longer remembered as gone.
    later(ARRIVE_MS);
    act(() => api.rejoin([A]));
    expect(frames.size).toBe(0);
  });

  it("snap guides fade out after the drag lets go of them instead of vanishing", () => {
    const guides = vi.spyOn(host.snapper, "guides").mockReturnValue([{ x1: 0, y1: 10, x2: 200, y2: 10 }]);
    api.invalidate();
    later(1);
    expect(alphas(0)).toEqual([]);
    expect(frames.size).toBe(0);
    guides.mockReturnValue([]);
    api.invalidate();
    later(1);
    later(GUIDE_FADE_MS / 2);
    const mid = alphas(2);
    expect(mid).toHaveLength(1);
    expect(mid[0]).toBeGreaterThan(0);
    expect(mid[0]).toBeLessThan(1);
    later(GUIDE_FADE_MS);
    expect(alphas(3)).toEqual([]);
    expect(must(drawn[3]).calls.some((c) => c.op === "lineTo" && c.args[0] === 200)).toBe(false);
    expect(frames.size).toBe(0);
  });

  it("with reduced motion a shape taken off and a guide let go of are gone at once", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const guides = vi.spyOn(host.snapper, "guides").mockReturnValue([{ x1: 0, y1: 10, x2: 200, y2: 10 }]);
    api.invalidate();
    later(1);
    guides.mockReturnValue([]);
    remove();
    later(1);
    expect(alphas(1)).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it("with reduced motion nothing settles or fades, and no extra frame is asked for", () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    act(() => api.arrive(A));
    host.selRef.current = [B];
    api.invalidate();
    later(1);
    expect(paints()).toBe(1);
    expect(alphas(0)).toEqual([]);
    expect(frames.size).toBe(0);
  });
});
