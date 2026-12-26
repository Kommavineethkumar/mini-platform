// The resting box of an animating overlay is solved from its transform, and an overlay frame never waits on a late
// animation frame (overlay.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextOverlayFrame, OVERLAY_FRAME_MS, restingBox } from "./overlay";

/** `DOMMatrixReadOnly` for the transforms used here: matrix(), and translate, translateX, translateY and scale in px. Like the
 *  real one it refuses a percentage. */
class Matrix {
  is2D = true; a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
  constructor(t: string) {
    const parts = [...t.matchAll(/(\w+)\(([^)]*)\)/g)];
    if (t !== "none" && !parts.length) throw new Error("bad");
    for (const [, fn, args = ""] of parts) {
      if (args.includes("%")) throw new Error("a percentage has no matrix");
      const v = args.split(",").map((n) => Number.parseFloat(n));
      const [p = 0, q] = v;
      if (fn === "matrix") [this.a, this.b, this.c, this.d, this.e, this.f] = v as [number, number, number, number, number, number];
      else if (fn === "translateX") this.e += this.a * p;
      else if (fn === "translateY") this.f += this.d * p;
      else if (fn === "translate") { this.e += this.a * p; this.f += this.d * (q ?? 0); }
      else if (fn === "scale") { this.a *= p; this.d *= q ?? p; }
      else throw new Error(`no ${fn} here`);
    }
  }
}

interface Moving { to?: string; playState?: string; iterations?: number }
/** An element whose layout box is `l`, drawn through `transform` about `origin`, with these animations on it. */
function box(l: { x: number; y: number; w: number; h: number }, transform: string, { origin = "0px 0px", matrix = Matrix as unknown, moving = [] as Moving[] } = {}) {
  const m = transform === "none" ? null : new Matrix(transform);
  const [ox, oy] = origin.split(" ").map((v) => Number.parseFloat(v)) as [number, number];
  const map = (x: number, y: number) => (m ? [l.x + ox + m.a * (x - l.x - ox) + m.e, l.y + oy + m.d * (y - l.y - oy) + m.f] : [x, y]) as [number, number];
  const [left, top] = map(l.x, l.y), [right, bottom] = map(l.x + l.w, l.y + l.h);
  const drawn = { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top } as DOMRect;
  const view = { DOMMatrixReadOnly: matrix, getComputedStyle: () => ({ transform, transformOrigin: origin }) };
  const getAnimations = () => moving.map(({ to, playState = "running", iterations = 1 }) => ({
    playState, effect: { getTiming: () => ({ iterations }), getKeyframes: () => [{ opacity: "0" }, { opacity: "1", ...(to !== undefined && { transform: to }) }] },
  }));
  return { el: { ownerDocument: { defaultView: view }, getBoundingClientRect: () => drawn, getAnimations } as unknown as Element, drawn };
}
const edges = (el: Element) => { const b = restingBox(el); return [b.left, b.top, b.right, b.bottom].map((v) => Math.round(v * 1000) / 1000); };

describe("restingBox", () => {
  it("covers the menu's resting box from the first frame of its entrance (scale 0.97, 2 px up, top-left origin)", () => {
    const { el } = box({ x: 100, y: 50, w: 200, h: 300 }, "matrix(0.97, 0, 0, 0.97, 0, -2)", { moving: [{ to: "none" }] });
    expect(edges(el)).toEqual([100, 48, 300, 350]);
  });

  it("solves a centred origin the same way", () => {
    const { el } = box({ x: 10, y: 20, w: 100, h: 40 }, "matrix(0.5, 0, 0, 0.5, 0, 0)", { origin: "50px 20px", moving: [{ to: "none" }] });
    expect(edges(el)).toEqual([10, 20, 110, 60]);
  });

  // The command bar over a web page: 780 px wide, centred with left: 50% and translateX(-50%) in a window of 1280.
  const bar = { x: 640, y: 112, w: 780, h: 560 };
  it("a box at rest is where it is drawn: the transform that centres it makes no room to its right", () => {
    const { el } = box(bar, "matrix(1, 0, 0, 1, -390, 0)", { origin: "390px 0px" });
    expect(edges(el)).toEqual([250, 112, 1030, 672]);
    // Also once its entrance is over, whether or not the browser still lists it.
    const { el: after } = box(bar, "matrix(1, 0, 0, 1, -390, 0)", { origin: "390px 0px", moving: [{ to: "translateX(-50%) scale(1)", playState: "finished" }] });
    expect(edges(after)).toEqual([250, 112, 1030, 672]);
  });

  it("a centred box that is coming in covers its centred place, and nothing beside it", () => {
    const { el } = box(bar, "matrix(0.98, 0, 0, 0.98, -390, -6)", { origin: "390px 0px", moving: [{ to: "translateX(-50%) scale(1)" }] });
    expect(edges(el)).toEqual([250, 106, 1030, 672]);
  });

  it("covers the whole box when WebKit calls the entrance finished but still draws it part-way", () => {
    const { el } = box(bar, "matrix(0.98, 0, 0, 0.98, -390, -6)", { origin: "390px 0px", moving: [{ to: "translate(-50%) scale(1)", playState: "finished" }] });
    expect(edges(el)).toEqual([250, 106, 1030, 672]);
  });

  it("follows a transition to a place that is no 'none' (a toast moved up by the one below it)", () => {
    const { el } = box({ x: 900, y: 700, w: 300, h: 44 }, "matrix(1, 0, 0, 1, 0, -20)", { moving: [{ to: "translateY(-56px)" }] });
    expect(edges(el)).toEqual([900, 644, 1200, 724]);
  });

  it("leaves a box as drawn when only its opacity moves, when it never comes to rest, or when its end has no matrix", () => {
    for (const moving of [[{}], [{ to: "none", iterations: Infinity }], [{ to: "translateX(calc(10% + 4px))" }], [{ to: "rotate(4deg)" }]]) {
      const { el } = box(bar, "matrix(1, 0, 0, 1, -390, 0)", { origin: "390px 0px", moving });
      expect(edges(el)).toEqual([250, 112, 1030, 672]);
    }
  });

  it("leaves an untransformed box, a rotation, a flip or a missing DOMMatrix as drawn", () => {
    for (const [t, matrix] of [["none", Matrix], ["matrix(0, 1, -1, 0, 0, 0)", Matrix], ["matrix(-1, 0, 0, 1, 0, 0)", Matrix], ["matrix(0.5, 0, 0, 0.5, 0, 0)", null]] as const) {
      const { el, drawn } = box({ x: 5, y: 5, w: 50, h: 50 }, t, { matrix, moving: [{ to: "none" }] });
      expect(restingBox(el)).toEqual({ left: drawn.left, top: drawn.top, right: drawn.right, bottom: drawn.bottom });
    }
  });
});

describe("nextOverlayFrame", () => {
  afterEach(() => vi.useRealTimers());

  it("runs once on the frame when it comes first", () => {
    vi.useFakeTimers();
    let frame: (() => void) | null = null;
    const win = { requestAnimationFrame: (f: () => void) => { frame = f; return 1; }, cancelAnimationFrame: vi.fn() } as unknown as Window & typeof globalThis;
    const fn = vi.fn();
    nextOverlayFrame(fn, win);
    frame!();
    vi.advanceTimersByTime(OVERLAY_FRAME_MS * 2);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("runs once on the timer when frames are throttled, and cancels the frame", () => {
    vi.useFakeTimers();
    const cancelAnimationFrame = vi.fn();
    const win = { requestAnimationFrame: () => 7, cancelAnimationFrame } as unknown as Window & typeof globalThis;
    const fn = vi.fn();
    nextOverlayFrame(fn, win);
    vi.advanceTimersByTime(OVERLAY_FRAME_MS);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(7);
  });

  it("does nothing once cancelled", () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const cancel = nextOverlayFrame(fn, { requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} } as unknown as Window & typeof globalThis);
    cancel();
    vi.advanceTimersByTime(OVERLAY_FRAME_MS * 2);
    expect(fn).not.toHaveBeenCalled();
  });
});
