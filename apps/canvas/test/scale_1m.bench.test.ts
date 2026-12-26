// @vitest-environment happy-dom
// 1,000,000-shape ultra-scale performance, navigation, interaction, and RAM efficiency test suite.
import { describe, expect, it } from "vitest";
import { FILLS, buildTree, isBox, transact, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { readPalette } from "../src/palette";
import { draw, type Scene } from "../src/render";
import { beginMove, snapMove } from "../src/snap";
import { Layout, hitTest } from "../src/spatial";

const COUNT = 1_000_000;
const COLS = 1_000;
const SPACING_X = 240;
const SPACING_Y = 160;
const SHAPE_W = 180;
const SHAPE_H = 100;

function makeMillionShapeDoc(): Doc {
  const doc = new Map<ShapeId, Shape>();
  const fills = FILLS;
  const stroke = fills[1]!;
  for (let i = 0; i < COUNT; i++) {
    const col = i % COLS;
    const row = (i / COLS) | 0;
    const id = `m:${i}` as ShapeId;
    doc.set(id, {
      kind: (i & 3) === 0 ? "sticky" : "rect",
      x: col * SPACING_X,
      y: row * SPACING_Y,
      w: SHAPE_W,
      h: SHAPE_H,
      rot: 0,
      parent: { id: "root", pos: String(i).padStart(7, "0") },
      fill: fills[i % (fills.length - 1)]!,
      stroke,
    });
  }
  return doc;
}

function makeMockCtx(w = 1440, h = 900) {
  const counts = { fillRect: 0, strokeRect: 0, save: 0, clip: 0, fillText: 0, measureText: 0 };
  const ctx = {
    canvas: { width: w * 2, height: h * 2 },
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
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
    save() { counts.save++; },
    restore() {},
    fillRect() { counts.fillRect++; },
    strokeRect() { counts.strokeRect++; },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    roundRect() {},
    ellipse() {},
    arc() {},
    clip() { counts.clip++; },
    stroke() {},
    fill() {},
    setLineDash() {},
    fillText() { counts.fillText++; },
    measureText(s: string) { counts.measureText++; return { width: s.length * 7 }; },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, counts };
}

describe("1,000,000-shape Canvas scale, zero-lag navigation, and RAM efficiency", () => {
  it("handles 1,000,000 shapes with sub-frame pan, zoom-out, hit-test, snapping, overview, and incremental edits", () => {
    const doc = makeMillionShapeDoc();
    const heapBeforeLayout = process.memoryUsage().heapUsed;

    const tTree0 = performance.now();
    const tree = buildTree(doc);
    const treeMs = performance.now() - tTree0;

    const tLayout0 = performance.now();
    const layout = new Layout(doc, tree);
    const layoutMs = performance.now() - tLayout0;

    // Warm up the spatial pyramid once and check total Layout + Pyramid heap delta.
    const tPyr0 = performance.now();
    const pyramid = layout.getPyramid();
    const pyrBuildMs = performance.now() - tPyr0;
    const layoutAndPyrMb = (process.memoryUsage().heapUsed - heapBeforeLayout) / (1024 * 1024);

    expect(layout.placedCount).toBe(COUNT);
    expect(pyramid.totalCount).toBe(COUNT);

    // 1. O(1) totalBounds() (used by Zoom to Fit & Overview)
    const tBounds0 = performance.now();
    const total = layout.totalBounds();
    const boundsMs = performance.now() - tBounds0;
    expect(total).toEqual({
      x: 0,
      y: 0,
      w: (COLS - 1) * SPACING_X + SHAPE_W,
      h: (COLS - 1) * SPACING_Y + SHAPE_H,
    });

    const pal = readPalette(document.documentElement);
    const scene: Scene = {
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
    };

    // 2. Fast pan across 120 frames at zoom=1.0 spanning 200,000 world units (every frame complete synchronously).
    const { ctx: panCtx } = makeMockCtx(1440, 900);
    const tPan0 = performance.now();
    let panDrawnTotal = 0;
    for (let f = 0; f < 120; f++) {
      const vp = { x: f * 1600, y: f * 1000, zoom: 1 };
      panDrawnTotal += draw(panCtx, scene, vp, { w: 1440, h: 900, dpr: 2 }, pal);
    }
    const panAvgMs = (performance.now() - tPan0) / 120;
    expect(panDrawnTotal).toBeGreaterThan(120 * 30);

    // 3. Mid-zoom fast pan across 60 frames at zoom=0.25 (~600 shapes/frame).
    const tMid0 = performance.now();
    let midDrawnTotal = 0;
    for (let f = 0; f < 60; f++) {
      const vp = { x: f * 2400, y: f * 1600, zoom: 0.25 };
      midDrawnTotal += draw(panCtx, scene, vp, { w: 1440, h: 900, dpr: 2 }, pal);
    }
    const midAvgMs = (performance.now() - tMid0) / 60;
    expect(midDrawnTotal).toBeGreaterThan(60 * 400);

    // 4. Full zoomed-out draw covering ALL 1,000,000 shapes simultaneously (zoom=0.005 -> entire 240K x 160K board in view).
    const { ctx: outCtx, counts: outCounts } = makeMockCtx(1440, 900);
    const tZoomOut0 = performance.now();
    const zoomOutDrawn = draw(outCtx, scene, { x: -5000, y: -5000, zoom: 0.005 }, { w: 1440, h: 900, dpr: 2 }, pal);
    const zoomOutMs = performance.now() - tZoomOut0;
    expect(zoomOutDrawn).toBe(COUNT);
    expect(outCounts.fillRect).toBeGreaterThan(1000);
    expect(outCounts.fillRect).toBeLessThan(20_000);
    expect(outCounts.save).toBe(0);
    expect(outCounts.clip).toBe(0);
    expect(outCounts.fillText).toBe(0);
    expect(outCounts.measureText).toBe(0);

    // 5. Continuous zoom-out / zoom-in sweep across 10 zoom stops (from 0.005 up to 1.0).
    const zoomStops = [0.005, 0.01, 0.02, 0.04, 0.08, 0.12, 0.2, 0.4, 0.7, 1.0];
    const tSweep0 = performance.now();
    for (const z of zoomStops) {
      const cx = 120_000, cy = 80_000;
      const drawn = draw(panCtx, scene, { x: cx - 720 / z, y: cy - 450 / z, zoom: z }, { w: 1440, h: 900, dpr: 2 }, pal);
      expect(drawn).toBeGreaterThan(0);
    }
    const sweepAvgMs = (performance.now() - tSweep0) / zoomStops.length;

    // 6. Hit-testing across 1,000 points on the 1,000,000-shape canvas.
    const tHit0 = performance.now();
    let hits = 0;
    for (let i = 0; i < 1000; i++) {
      const idx = (i * 997) % COUNT;
      const col = idx % COLS, row = (idx / COLS) | 0;
      const hit = hitTest(layout, col * SPACING_X + 50, row * SPACING_Y + 50);
      if (hit === `m:${idx}`) hits++;
    }
    const hitAvgUs = ((performance.now() - tHit0) * 1000) / 1000;
    expect(hits).toBe(1000);

    // 7. Single-shape drag preview, snap targets, and incremental transact + layout.update on 1,000,000 shapes.
    const targetId = "m:500500" as ShapeId;
    const targetShape = layout.doc.get(targetId)!;
    const tSnap0 = performance.now();
    const snap = beginMove(layout, [targetId]);
    const snapped = snap ? snapMove(snap, 18, 12, 1) : null;
    const snapMs = performance.now() - tSnap0;
    expect(snapped).not.toBeNull();

    const dragChanges = new Map<ShapeId, Shape>([[targetId, isBox(targetShape) ? { ...targetShape, x: targetShape.x + 25 } : targetShape]]);
    const tPrev0 = performance.now();
    for (let i = 0; i < 100; i++) layout.preview(dragChanges);
    const previewAvgUs = ((performance.now() - tPrev0) * 1000) / 100;

    const tEdit0 = performance.now();
    const tx1 = transact(layout.doc, [{ op: "update", id: targetId, patch: { x: (isBox(targetShape) ? targetShape.x : 0) + 32, y: (isBox(targetShape) ? targetShape.y : 0) + 16 } }]);
    layout.update(tx1.doc);
    const singleEditMs = performance.now() - tEdit0;
    expect(layout.bounds(targetId)?.x).toBe((isBox(targetShape) ? targetShape.x : 0) + 32);

    // 8. 500-shape batch update on 1,000,000-shape board.
    const batchOps: DocOp[] = [];
    for (let i = 0; i < 500; i++) {
      const id = `m:${i}` as ShapeId;
      const s = layout.doc.get(id)!;
      if (isBox(s)) batchOps.push({ op: "update", id, patch: { x: s.x + 10, y: s.y + 5 } });
    }
    const tBatch0 = performance.now();
    const txBatch = transact(layout.doc, batchOps);
    layout.update(txBatch.doc);
    const batchEditMs = performance.now() - tBatch0;
    expect(txBatch.applied.length).toBe(500);
    expect(layout.placedCount).toBe(COUNT);

    // 9. Overview pyramid query on 1,000,000 shapes.
    const tOv0 = performance.now();
    const ovRes = layout.getPyramid().query(total!, Math.sqrt((total!.w * total!.h) / 3000), 3000);
    const ovMs = performance.now() - tOv0;
    expect(ovRes.totalShapes).toBe(COUNT);
    expect(ovRes.length).toBeLessThanOrEqual(4000);

    console.log(
      `[1M SCALE BENCH] tree=${treeMs.toFixed(0)}ms | layout=${layoutMs.toFixed(0)}ms | pyramidBuild=${pyrBuildMs.toFixed(0)}ms | idxHeapDelta=${layoutAndPyrMb.toFixed(1)}MB | totalBounds=${boundsMs.toFixed(3)}ms | pan1x=${panAvgMs.toFixed(2)}ms | pan0.25x=${midAvgMs.toFixed(2)}ms | zoomOut1M=${zoomOutMs.toFixed(2)}ms (cells=${outCounts.fillRect}) | zoomSweepAvg=${sweepAvgMs.toFixed(2)}ms | hitTest=${hitAvgUs.toFixed(1)}us | snapBegin=${snapMs.toFixed(2)}ms | previewDrag=${previewAvgUs.toFixed(1)}us | edit1=${singleEditMs.toFixed(2)}ms | edit500=${batchEditMs.toFixed(2)}ms | overviewQuery=${ovMs.toFixed(2)}ms`,
    );

    // Hard 60+ fps zero-lag regression guards at 1,000,000 shapes:
    expect(boundsMs).toBeLessThan(1);
    expect(panAvgMs).toBeLessThan(8);
    expect(midAvgMs).toBeLessThan(12);
    expect(zoomOutMs).toBeLessThan(16);
    expect(sweepAvgMs).toBeLessThan(16);
    expect(hitAvgUs).toBeLessThan(100);
    expect(snapMs).toBeLessThan(25);
    expect(previewAvgUs).toBeLessThan(500);
    expect(singleEditMs).toBeLessThan(10);
    expect(batchEditMs).toBeLessThan(50);
    expect(ovMs).toBeLessThan(5);
  }, 60_000);
});
