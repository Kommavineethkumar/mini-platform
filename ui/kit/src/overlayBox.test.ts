// The resting box of an animating overlay is solved from its transform, and an overlay frame never waits on a late
// animation frame (overlay.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextOverlayFrame, OVERLAY_FRAME_MS, restingBox } from "./overlay";

class Matrix {
  is2D = true; a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
  constructor(t: string) {
    const v = /^matrix\(([^)]+)\)$/.exec(t)?.[1]?.split(",").map(Number);
    if (!v || v.length !== 6) throw new Error("bad");
    [this.a, this.b, this.c, this.d, this.e, this.f] = v as [number, number, number, number, number, number];
  }
}

/** An element whose layout box is `l`, drawn through `transform` about `origin`. */
function box(l: { x: number; y: number; w: number; h: number }, transform: string, origin = "0px 0px", matrix: unknown = Matrix) {
  const m = transform === "none" ? null : new Matrix(transform);
  const [ox, oy] = origin.split(" ").map((v) => Number.parseFloat(v)) as [number, number];
  const map = (x: number, y: number) => (m ? [l.x + ox + m.a * (x - l.x - ox) + m.e, l.y + oy + m.d * (y - l.y - oy) + m.f] : [x, y]) as [number, number];
  const [left, top] = map(l.x, l.y), [right, bottom] = map(l.x + l.w, l.y + l.h);
  const drawn = { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top } as DOMRect;
  const view = { DOMMatrixReadOnly: matrix, getComputedStyle: () => ({ transform, transformOrigin: origin }) };
  return { el: { ownerDocument: { defaultView: view }, getBoundingClientRect: () => drawn } as unknown as Element, drawn };
}

describe("restingBox", () => {
  it("covers the menu's resting box from the first frame of its entrance (scale 0.97, 2 px up, top-left origin)", () => {
    const { el } = box({ x: 100, y: 50, w: 200, h: 300 }, "matrix(0.97, 0, 0, 0.97, 0, -2)");
    const b = restingBox(el);
    expect(b.left).toBeCloseTo(100); expect(b.top).toBeCloseTo(48);
    expect(b.right).toBeCloseTo(300); expect(b.bottom).toBeCloseTo(350);
  });

  it("solves a centred origin the same way", () => {
    const { el } = box({ x: 10, y: 20, w: 100, h: 40 }, "matrix(0.5, 0, 0, 0.5, 0, 0)", "50px 20px");
    const b = restingBox(el);
    expect([b.left, b.top, b.right, b.bottom].map((v) => Math.round(v * 1000) / 1000)).toEqual([10, 20, 110, 60]);
  });

  it("leaves an untransformed box, a rotation, a flip or a missing DOMMatrix as drawn", () => {
    for (const [t, matrix] of [["none", Matrix], ["matrix(0, 1, -1, 0, 0, 0)", Matrix], ["matrix(-1, 0, 0, 1, 0, 0)", Matrix], ["matrix(0.5, 0, 0, 0.5, 0, 0)", null]] as const) {
      const { el, drawn } = box({ x: 5, y: 5, w: 50, h: 50 }, t, "0px 0px", matrix);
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
