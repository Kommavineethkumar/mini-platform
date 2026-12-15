// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { FILLS, buildTree, isBox, transact, type Doc, type DocOp, type Rect, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { draw, type Scene } from "../src/render";
import { readPalette } from "../src/palette";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };

function makeBoard(boxCount: number, connectorCount: number): Doc {
  const doc = new Map<ShapeId, Shape>();
  const cols = Math.ceil(Math.sqrt(boxCount));
  for (let i = 0; i < boxCount; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const id: ShapeId = `b:${i}`;
    doc.set(id, {
      kind: i % 4 === 0 ? "sticky" : i % 3 === 0 ? "ellipse" : "rect",
      x: col * 240,
      y: row * 160,
      w: 180,
      h: 100,
      rot: 0,
      parent: { id: "root", pos: String(i).padStart(6, "0") },
      fill: must(FILLS[i % FILLS.length]),
      stroke: must(FILLS[1]),
      text: `Shape node #${i} live collaboration item`,
    });
  }
  for (let i = 0; i < connectorCount; i++) {
    const a: ShapeId = `b:${i % boxCount}`;
    const b: ShapeId = `b:${(i + 1) % boxCount}`;
    const cid: ShapeId = `c:${i}`;
    doc.set(cid, {
      kind: "connector",
      parent: { id: "root", pos: String(boxCount + i).padStart(6, "0") },
      from: { shape: a, side: "right" },
      to: { shape: b, side: "left" },
      stroke: must(FILLS[1]),
      fromHead: "none",
      toHead: "arrow",
      route: "elbow",
      text: i % 5 === 0 ? `edge ${i}` : "",
    });
  }
  return doc;
}

function makeMockCtx() {
  const counts = { save: 0, restore: 0, fillRect: 0, stroke: 0, fill: 0, fillText: 0, measureText: 0, clip: 0, beginPath: 0 };
  const ctx = {
    canvas: { width: 1440, height: 900 },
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
    rotate() {},
    clearRect() {},
    save() { counts.save++; },
    restore() { counts.restore++; },
    fillRect() { counts.fillRect++; },
    strokeRect() { counts.stroke++; },
    beginPath() { counts.beginPath++; },
    closePath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    roundRect() {},
    ellipse() {},
    arc() {},
    clip() { counts.clip++; },
    stroke() { counts.stroke++; },
    fill() { counts.fill++; },
    setLineDash() {},
    fillText() { counts.fillText++; },
    measureText(s: string) { counts.measureText++; return { width: s.length * 7 }; },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, counts };
}

describe("Wave 7 Canvas ultra-scale spatial, render, and batching benchmark", () => {
  it("benchmarks transact(500 ops), Layout.preview(drag), GridIndex queries, and zoomed-out draw()", () => {
    const doc = makeBoard(4000, 600);
    const layout = new Layout(doc, buildTree(doc));

    // 1. Batch transact: 500 concurrent shape updates on a 4,600-shape board
    const ops: DocOp[] = [];
    for (let i = 0; i < 500; i++) {
      const id: ShapeId = `b:${i}`;
      const s = must(doc.get(id));
      if (isBox(s)) {
        ops.push({ op: "update", id, patch: { x: s.x + 12, y: s.y + 8 } });
      }
    }
    const tTx0 = performance.now();
    const res = transact(doc, ops);
    const txMs = performance.now() - tTx0;

    // 2. Layout.preview during 1-shape drag (100 frames on 4,600-shape board with 600 connectors)
    const dragId: ShapeId = "b:0";
    const dragged = must(doc.get(dragId));
    const dragChanges = new Map<ShapeId, Shape>([[dragId, isBox(dragged) ? { ...dragged, x: dragged.x + 40 } : dragged]]);
    const tPrev0 = performance.now();
    let previewCount = 0;
    for (let i = 0; i < 100; i++) {
      previewCount = layout.preview(dragChanges).size;
    }
    const previewUs = ((performance.now() - tPrev0) * 1000) / 100;

    // 3. Spatial viewport query (1,000 queries on 4,600 shapes)
    const viewSmall: Rect = { x: 200, y: 200, w: 1440, h: 900 };
    const tQuery0 = performance.now();
    let seenTotal = 0;
    for (let i = 0; i < 1000; i++) {
      seenTotal += layout.seen(viewSmall).length;
    }
    const queryUs = ((performance.now() - tQuery0) * 1000) / 1000;

    // 4. Zoomed-out draw() (zoom = 0.08 -> all 4,600 shapes visible at ~14x8px)
    const { ctx, counts } = makeMockCtx();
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
    };
    const pal = readPalette(document.documentElement);
    const tDraw0 = performance.now();
    const drawn = draw(ctx, scene, { x: -500, y: -500, zoom: 0.08 }, { w: 1440, h: 900, dpr: 2 }, pal);
    const drawMs = performance.now() - tDraw0;

    console.log(
      `[WAVE7 GUARD canvas] transact500=${txMs.toFixed(2)}ms | preview1Drag=${previewUs.toFixed(1)}us (n=${previewCount}) | seen1000Avg=${queryUs.toFixed(1)}us (hits=${seenTotal / 1000}) | zoomedDraw=${drawMs.toFixed(2)}ms (drawn=${drawn}, save=${counts.save}, clip=${counts.clip}, fillText=${counts.fillText}, measureText=${counts.measureText}, fillRect=${counts.fillRect})`,
    );

    expect(res.doc.size).toBe(doc.size);
    expect(res.applied.length).toBe(500);
    expect(drawn).toBe(4600);
    // Permanent Wave 7 regression guards (baseline was transact500=448ms, preview1Drag=1380us, save=8600, clip=4000, fillText=8000, measureText=40000):
    expect(txMs).toBeLessThan(100);
    expect(previewUs).toBeLessThan(300);
    expect(counts.save).toBe(0);
    expect(counts.clip).toBe(0);
    expect(counts.fillText).toBe(0);
    expect(counts.measureText).toBe(0);
  });
});
