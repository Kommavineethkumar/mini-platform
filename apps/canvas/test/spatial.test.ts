import { describe, expect, it } from "vitest";
import type { Doc, BoxShape as Shape, ShapeId } from "../src/model";
import { GridIndex, Layout, hitTest, intersects, within } from "../src/spatial";

const shape = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o });

describe("grid index", () => {
  it("culls to the shapes near the viewport, never missing one that intersects it", () => {
    const doc = new Map<ShapeId, Shape>();
    for (let i = 0; i < 2000; i++) doc.set(`a:${i}`, shape({ x: (i % 50) * 200, y: Math.floor(i / 50) * 200, w: 50 + (i % 7) * 40, h: 40 }));
    doc.set("big:1", shape({ x: -50_000, y: -50_000, w: 100_000, h: 100_000 }));
    const index = new Layout(doc).index;
    const view = { x: 1000, y: 1000, w: 800, h: 600 };
    const found = index.query(view);
    const truth = [...doc].filter(([, s]) => intersects(s, view)).map(([id]) => id);
    for (const id of truth) expect(found.has(id)).toBe(true);
    expect(found.size).toBeLessThan(doc.size / 10);
    expect(found.has("big:1")).toBe(true);

    index.set("a:0", { x: 1200, y: 1200, w: 10, h: 10 });
    expect(index.query(view).has("a:0")).toBe(true);
    index.delete("a:0");
    expect(index.query(view).has("a:0")).toBe(false);
    expect(index.size).toBe(doc.size - 1);
  });

  it("a query larger than the index scans it once instead of cell by cell", () => {
    const index = new GridIndex(10);
    index.set("a:1", { x: 0, y: 0, w: 5, h: 5 });
    expect([...index.query({ x: -1e9, y: -1e9, w: 2e9, h: 2e9 })]).toEqual(["a:1"]);
  });
});

describe("hit testing", () => {
  const doc: Doc = new Map<ShapeId, Shape>([
    ["a:1", shape({ w: 100, h: 100, parent: { id: "root", pos: "A" } })],
    ["a:2", shape({ kind: "ellipse", x: 50, y: 50, w: 100, h: 100, parent: { id: "root", pos: "B" } })],
    ["a:3", shape({ x: 300, y: 0, w: 100, h: 20, rot: Math.PI / 2, parent: { id: "root", pos: "C" } })],
  ]);
  const layout = new Layout(doc);

  it("picks the topmost shape and respects the ellipse's outline", () => {
    expect(hitTest(layout, 90, 90)).toBe("a:2");
    expect(hitTest(layout, 55, 55)).toBe("a:1"); // inside a:2's box, outside its ellipse
    expect(hitTest(layout, 10, 10)).toBe("a:1");
    expect(hitTest(layout, 600, 600)).toBeNull();
  });

  it("rotates the point into the shape's frame", () => {
    // 100 by 20 turned a quarter: now 20 wide and 100 tall around (350, 10)
    expect(hitTest(layout, 350, -30)).toBe("a:3");
    expect(hitTest(layout, 310, 10)).toBeNull();
    expect(layout.bounds("a:3")).toMatchObject({ w: expect.closeTo(20, 6), h: expect.closeTo(100, 6) });
  });

  it("a marquee takes the shapes wholly inside it", () => {
    expect(within(layout, { x: -1, y: -1, w: 160, h: 160 }).sort()).toEqual(["a:1", "a:2"]);
    expect(within(layout, { x: -1, y: -1, w: 120, h: 120 })).toEqual(["a:1"]);
  });
});

describe("an element of a kind this build does not know, with no box", () => {
  it("is left out of the index: 2,000 boxes and one hidden element index 2,000 ids", () => {
    const doc = new Map<ShapeId, unknown>();
    for (let i = 0; i < 2000; i++) doc.set(`a:${i}`, shape({ x: (i % 50) * 200, y: Math.floor(i / 50) * 200 }));
    doc.set("h:1", { kind: "sparkle", parent: { id: "root", pos: "Y" }, future: true });
    const layout = new Layout(doc as unknown as Doc);
    expect(layout.index.query({ x: -1e7, y: -1e7, w: 2e7, h: 2e7 }).size).toBe(2000);
    expect(layout.doc.size).toBe(2001);
  });
});
