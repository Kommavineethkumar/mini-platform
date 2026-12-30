// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { FILLS, transact, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { readPalette } from "../src/palette";
import type { Scene } from "../src/render";
import { Layout } from "../src/spatial";
import type { Mat } from "../src/transform";
import { MAX_BACKING_PIXELS, ViewportCache } from "../src/viewportCache";

function makeCanvasCtx(w = 1280, h = 720) {
  const ops: string[] = [];
  const ctx = {
    canvas: { width: w, height: h },
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    font: "14px sans-serif",
    textAlign: "left",
    textBaseline: "top",
    resetTransform() {},
    setTransform() {},
    transform() {},
    translate() {},
    scale() {},
    rotate() {},
    clearRect() {},
    save() {},
    restore() {},
    fillRect() { ops.push("fillRect"); },
    strokeRect() { ops.push("strokeRect"); },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    roundRect() {},
    ellipse() {},
    arc() {},
    clip() {},
    stroke() { ops.push("stroke"); },
    fill() { ops.push("fill"); },
    setLineDash() {},
    fillText() {},
    measureText(s: string) { return { width: s.length * 7 }; },
    drawImage() { ops.push("drawImage"); },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, ops };
}

function makeDoc(n = 200): Doc {
  const doc = new Map<ShapeId, Shape>();
  for (let i = 0; i < n; i++) {
    doc.set(`s:${i}`, {
      kind: "rect",
      x: (i % 20) * 200,
      y: Math.floor(i / 20) * 140,
      w: 140,
      h: 90,
      rot: 0,
      parent: { id: "root", pos: String(i).padStart(6, "0") },
      fill: FILLS[i % (FILLS.length - 1)]!,
      stroke: FILLS[1]!,
      text: `Node ${i}`,
    });
  }
  return doc;
}

function sceneOf(layout: Layout, extra: Partial<Scene> = {}): Scene {
  return {
    layout,
    moved: new Map(),
    selection: [],
    peers: [],
    guides: [],
    editing: null,
    draft: null,
    marquee: null,
    handles: false,
    grid: false,
    crisp: true,
    ...extra,
  };
}

describe("ViewportCache synchronous overscanned pan & static-layer caching", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubOffscreenCanvas() {
    class FakeOffscreen {
      width: number;
      height: number;
      private mock = makeCanvasCtx();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        (this.mock.ctx as unknown as { canvas: { width: number; height: number } }).canvas = this;
      }
      getContext() { return this.mock.ctx; }
    }
    vi.stubGlobal("OffscreenCanvas", FakeOffscreen);
  }

  it("resolves panning within overscan margin as a 1-drawImage cache hit and shifts + synchronously fills edge strips beyond margin", () => {
    stubOffscreenCanvas();
    const layout = new Layout(makeDoc(400));
    const pal = readPalette(document.documentElement);
    const cache = new ViewportCache();
    const { ctx, ops } = makeCanvasCtx(800, 600);
    const size = { w: 800, h: 600, dpr: 1 };

    // Frame 1: initial full synchronous paint into overscanned backing buffer.
    cache.render(ctx, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, size, pal);
    expect(cache.stats.fullPaints).toBe(1);
    expect(cache.stats.hits).toBe(0);
    expect(ops).toContain("drawImage");

    // Frames 2..4: pan within overscan margin -> pure drawImage hits (0 re-paints, already loaded!).
    cache.render(ctx, sceneOf(layout), { x: 40, y: 20, zoom: 1 }, size, pal);
    cache.render(ctx, sceneOf(layout), { x: 90, y: 50, zoom: 1 }, size, pal);
    cache.render(ctx, sceneOf(layout), { x: 120, y: 80, zoom: 1 }, size, pal);
    expect(cache.stats.hits).toBe(3);
    expect(cache.stats.fullPaints).toBe(1);

    // Frame 5: fast pan past overscan margin -> shift-blit + synchronous edge strip fill (still no full repaint!).
    cache.render(ctx, sceneOf(layout), { x: 400, y: 260, zoom: 1 }, size, pal);
    expect(cache.stats.shiftBlits).toBe(1);
    expect(cache.stats.fullPaints).toBe(1);

    // Frame 6: continuing rightward benefits from predictive directional overscan -> immediate hit!
    cache.render(ctx, sceneOf(layout), { x: 520, y: 310, zoom: 1 }, size, pal);
    expect(cache.stats.hits).toBe(4);

    // Frame 7: zoom change invalidates and performs full synchronous paint.
    cache.render(ctx, sceneOf(layout), { x: 520, y: 310, zoom: 0.5 }, size, pal);
    expect(cache.stats.fullPaints).toBe(2);

    // Frame 8: doc edit increments layout.version -> invalidates cleanly.
    const next = transact(layout.doc, [{ op: "update", id: "s:0", patch: { x: 500 } }]);
    layout.update(next.doc);
    cache.render(ctx, sceneOf(layout), { x: 520, y: 310, zoom: 0.5 }, size, pal);
    expect(cache.stats.fullPaints).toBe(3);

    cache.dispose();
  });

  it("draws a turned shape in hand under what lies over it, wherever its turn takes it", () => {
    stubOffscreenCanvas();
    // A long thin shape, turned upside down: it reaches to the left of and above its own first corner.
    const doc: Doc = new Map<ShapeId, Shape>([
      ["s:1", { kind: "rect", x: 3000, y: 3000, w: 1200, h: 40, rot: Math.PI, parent: { id: "root", pos: "A" }, fill: FILLS[0]!, stroke: FILLS[1]! }],
      ["s:2", { kind: "rect", x: 220, y: 270, w: 80, h: 60, rot: 0, parent: { id: "root", pos: "B" }, fill: FILLS[0]!, stroke: FILLS[1]! }],
    ]);
    const layout = new Layout(doc), shape = doc.get("s:1") as BoxShape, pal = readPalette(document.documentElement), cache = new ViewportCache(), size = { w: 800, h: 600, dpr: 1 };
    // The corner in hand at 1400, 300: the shape covers 200 to 1400 across, and so the other shape.
    const m: Mat = [-1, 0, 0, -1, 1400, 300];
    cache.render(makeCanvasCtx(800, 600).ctx, sceneOf(layout, { moved: new Map([["s:1" as ShapeId, { shape, m, clips: [] }]]) }), { x: 0, y: 0, zoom: 1 }, size, pal);
    expect(cache.stats).toMatchObject({ bypasses: 1, fullPaints: 0 });
  });

  it("enforces bounded backing surface VRAM budget even on extreme display dimensions", () => {
    stubOffscreenCanvas();
    const allocated: { w: number; h: number }[] = [];
    class TrackingOffscreen {
      width: number;
      height: number;
      private mock = makeCanvasCtx();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        allocated.push({ w, h });
        (this.mock.ctx as unknown as { canvas: { width: number; height: number } }).canvas = this;
      }
      getContext() { return this.mock.ctx; }
    }
    vi.stubGlobal("OffscreenCanvas", TrackingOffscreen);

    const layout = new Layout(makeDoc(50));
    const pal = readPalette(document.documentElement);
    const cache = new ViewportCache();
    const { ctx } = makeCanvasCtx(4000, 3000);

    // 4000x3000 @ dpr=2 exceeds MAX_BACKING_PIXELS -> must safely bypass instead of allocating huge VRAM.
    cache.render(ctx, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 4000, h: 3000, dpr: 2 }, pal);
    expect(cache.stats.bypasses).toBe(1);
    for (const a of allocated) expect(a.w * a.h).toBeLessThanOrEqual(MAX_BACKING_PIXELS);

    // 1440x900 @ dpr=2 fits comfortably within MAX_BACKING_PIXELS.
    cache.render(ctx, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 1440, h: 900, dpr: 2 }, pal);
    expect(cache.stats.fullPaints).toBe(1);
    for (const a of allocated) expect(a.w * a.h).toBeLessThanOrEqual(MAX_BACKING_PIXELS);
    cache.dispose();
  });

  it("bypasses cleanly when drawImage is unavailable (e.g. headless recorder contexts)", () => {
    const layout = new Layout(makeDoc(20));
    const pal = readPalette(document.documentElement);
    const cache = new ViewportCache();
    const { ctx } = makeCanvasCtx(800, 600);
    delete (ctx as unknown as Record<string, unknown>).drawImage;

    const drawn = cache.render(ctx, sceneOf(layout), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 600, dpr: 1 }, pal);
    expect(cache.stats.bypasses).toBe(1);
    expect(drawn).toBeGreaterThan(0);
  });
});
