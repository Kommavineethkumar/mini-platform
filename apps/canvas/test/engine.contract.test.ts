// @vitest-environment happy-dom
// The engine boundary (src/engine.ts): the calls a second engine would have to answer the same way. Each is a pure
// function of what it is handed, so the page is replaced with one that throws when touched, and every call is made
// twice and compared.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  Doc, EngineBoundsOfAll, EngineDraw, EngineDrawnBounds, EngineExportScene, EngineExportSvg, EngineHitTest, EngineSize, Viewport,
} from "../src/engine";
import { EXPORT_PAD, drawnBounds, exportScene } from "../src/exportScope";
import { exportSvg } from "../src/exportSvg";
import { boundsOfAll } from "../src/fit";
import type { Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout, hitTest } from "../src/spatial";
import { FIXED_MEASURE, FIXED_PALETTE, allKindsDoc, allKindsDocWithOpaque, recorder, sceneOf } from "./fixtures/boards";

const engine: {
  draw: EngineDraw; hitTest: EngineHitTest; exportSvg: EngineExportSvg; exportScene: EngineExportScene;
  drawnBounds: EngineDrawnBounds; boundsOfAll: EngineBoundsOfAll;
} = { draw, hitTest, exportSvg, exportScene, drawnBounds, boundsOfAll };

const VP: Viewport = { x: 0, y: 0, zoom: 1 };
const SIZE: EngineSize = { w: 800, h: 600, dpr: 1 };
const PLACEHOLDER = { kind: "sparkle", parent: { id: "root", pos: "V" }, x: 600, y: 300, w: 80, h: 40 } as unknown as Shape;
const HIDDEN = { kind: "sparkle", parent: { id: "root", pos: "W" } } as unknown as Shape;

const log = (doc: Doc = allKindsDocWithOpaque()) => {
  const { g, calls } = recorder();
  engine.draw(g, sceneOf(new Layout(doc)), VP, SIZE, FIXED_PALETTE);
  return calls;
};
const svg = () => engine.exportSvg(allKindsDocWithOpaque(), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE });
/** Points across the board: on shapes, between them, and on the placeholder. */
const POINTS: [number, number][] = [];
for (let x = -20; x <= 720; x += 37) for (let y = -20; y <= 520; y += 29) POINTS.push([x, y]);

beforeAll(() => {
  for (const k of ["document", "window", "getComputedStyle"]) {
    vi.stubGlobal(k, new Proxy({}, { get() { throw new Error(`DOM access: ${k}`); } }));
  }
});
afterAll(() => { vi.unstubAllGlobals(); });

describe("the engine boundary", () => {
  it("the page really is out of reach", () => {
    expect(() => (document as unknown as { body: unknown }).body).toThrow(/DOM access/);
  });

  it("draw logs the same calls for the same scene, twice", () => {
    const a = log(), b = log();
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it("draw touches no DOM", () => {
    expect(() => log()).not.toThrow();
  });

  it("hitTest is deterministic and DOM-free", () => {
    const one = new Layout(allKindsDocWithOpaque()), two = new Layout(allKindsDocWithOpaque());
    const hits = (l: Layout) => POINTS.map(([x, y]) => engine.hitTest(l, x, y));
    const a = hits(one);
    expect(a).toEqual(hits(two));
    expect(a).toEqual(hits(one));
    expect(new Set(a).size).toBeGreaterThan(5);
    expect(engine.hitTest(one, 640, 320)).toBe("p:1");
    expect(a).not.toContain("h:1");
  });

  it("exportSvg is deterministic for a fixed TextMeasure and DOM-free", () => {
    const a = svg();
    expect(a).toBe(svg());
    expect(a).toMatch(/^<svg /);
    expect(a).not.toContain("sparkle");
  });

  it("fits a teammate's linked shapes using their visible bounds under frame clipping", () => {
    const frame = "peer:1" as ShapeId, partial = "peer:2" as ShapeId, hidden = "peer:3" as ShapeId;
    const geometry = { x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent" } as const;
    const doc: Doc = new Map<ShapeId, Shape>([
      [frame, { ...geometry, kind: "frame", parent: { id: "root", pos: "V" }, clip: true }],
      [partial, { ...geometry, kind: "rect", parent: { id: frame, pos: "V" }, x: 90, y: 20, w: 350, h: 40 }],
      [hidden, { ...geometry, kind: "rect", parent: { id: frame, pos: "W" }, x: 500, y: 20 }],
    ]);
    const layout = new Layout(doc);
    expect(engine.boundsOfAll(layout, [partial, hidden])).toEqual({ x: 90, y: 20, w: 10, h: 40 });
    expect(engine.boundsOfAll(layout, [hidden])).toBeNull();
  });

  it("exportScene and drawnBounds are DOM-free and agree on bounds", () => {
    const scene = engine.exportScene(allKindsDocWithOpaque(), { kind: "board" }, FIXED_MEASURE);
    if (!scene) throw new Error("no scene");
    expect(scene.bounds).toEqual(engine.exportScene(allKindsDocWithOpaque(), { kind: "board" }, FIXED_MEASURE)?.bounds);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of scene.layout.doc.keys()) {
      const b = engine.drawnBounds(scene.layout, id, FIXED_MEASURE);
      if (!b) continue;
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    const x = Math.floor(x0 - EXPORT_PAD), y = Math.floor(y0 - EXPORT_PAD);
    expect(scene.bounds).toEqual({ x, y, w: Math.ceil(x1 + EXPORT_PAD) - x, h: Math.ceil(y1 + EXPORT_PAD) - y });
    // The shapes' own boxes sit inside what the picture shows.
    const all = engine.boundsOfAll(scene.layout, scene.layout.doc.keys());
    if (!all) throw new Error("no bounds");
    expect(all.x).toBeGreaterThanOrEqual(scene.bounds.x);
    expect(all.y).toBeGreaterThanOrEqual(scene.bounds.y);
    expect(all.x + all.w).toBeLessThanOrEqual(scene.bounds.x + scene.bounds.w);
    expect(all.y + all.h).toBeLessThanOrEqual(scene.bounds.y + scene.bounds.h);
  });

  it("an opaque element draws the placeholder and nothing else", () => {
    const calls = log(new Map([["p:1" as ShapeId, PLACEHOLDER]]));
    expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["sparkle"]);
    expect(calls.some((c) => c.op === "fill")).toBe(false);
    expect(calls.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(true);
  });

  it("a hidden element contributes no call at all", () => {
    const doc = allKindsDoc();
    const withHidden = new Map(doc).set("h:1" as ShapeId, HIDDEN);
    expect(log(withHidden)).toEqual(log(doc));
    expect(log(new Map([["h:1" as ShapeId, HIDDEN]]))).toEqual(log(new Map()));
  });
});
