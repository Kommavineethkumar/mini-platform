import { describe, expect, it } from "vitest";
import { layeredLayout, squarify } from "../src/core/layout";
import { specToText } from "../src/core/render";
import { bars, graph, table, tree } from "../src/core/views";

describe("layeredLayout", () => {
  it("puts each node one layer after its predecessors", () => {
    const l = layeredLayout(["a", "b", "c", "d"], [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }, { from: "c", to: "d" }], { nodeW: 10, nodeH: 4 });
    expect(["a", "b", "d"].map((id) => l.positions.get(id)!.x)).toEqual([0, 66, 132]);
    expect(l.positions.get("b")!.y).not.toBe(l.positions.get("c")!.y);
    expect(l.width).toBe(142);
  });
  it("survives cycles, self loops, unknown ids and isolated nodes", () => {
    const l = layeredLayout(["a", "b", "z"], [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "a", to: "a" }, { from: "a", to: "nope" }], { nodeW: 10, nodeH: 4 });
    expect(l.positions.size).toBe(3);
    expect(l.positions.get("b")!.x).toBeGreaterThan(l.positions.get("a")!.x);
  });
  it("handles an empty graph", () => expect(layeredLayout([], [], { nodeW: 10, nodeH: 4 })).toMatchObject({ width: 0, height: 0 }));
});

describe("squarify", () => {
  it("fills the box in proportion to the sizes", () => {
    const rects = squarify([6, 6, 4, 3, 2, 2, 1], 600, 400);
    const area = rects.reduce((s, r) => s + r.w * r.h, 0);
    expect(area).toBeCloseTo(600 * 400, 3);
    expect(rects[0].w * rects[0].h).toBeCloseTo((6 / 24) * 240000, 3);
    for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(-1e-9); expect(r.x + r.w).toBeLessThanOrEqual(600 + 1e-9); expect(r.y + r.h).toBeLessThanOrEqual(400 + 1e-9); }
  });
  it("gives empty rects to zero sizes and handles no input", () => {
    expect(squarify([0, 5], 10, 10)[0]).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(squarify([], 10, 10)).toEqual([]);
    expect(squarify([1], 0, 10)).toEqual([{ x: 0, y: 0, w: 0, h: 0 }]);
  });
});

describe("specToText", () => {
  it("renders tables, graphs, bars and trees compactly", () => {
    expect(specToText(table([{ a: 1, b: "x" }]))).toBe("a | b\n1 | x");
    const n = { name: "root", kids: [{ name: "leaf", kids: [] }] };
    expect(specToText(tree([n], (x) => x.kids, (x) => x.name))).toBe("root\n  leaf");
    const a = { n: "A", to: [] as unknown[] }; const b = { n: "B", to: [a] };
    expect(specToText(graph([a, b], (x) => x.to, (x) => x.n))).toBe("2 nodes, 1 edges\nB → A");
    expect(specToText(bars([{ k: "x", v: 2 }], (r) => r.v, (r) => r.k, "s"))).toBe("x: 2s");
  });
  it("truncates long lists", () => {
    expect(specToText(table(Array.from({ length: 50 }, (_, i) => ({ i }))), 3).split("\n")).toHaveLength(5);
  });
});
