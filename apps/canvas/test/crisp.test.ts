// What the live board draws sits on whole screen pixels, so a frame's edge is one sharp line at every zoom and wherever
// the board has been moved to; pictures and exports keep the exact places. A label too long for its shape says so, one
// shape's words never show through another's, and a mark on a connector follows its line.
import { describe, expect, it } from "vitest";
import { elbow, type Anchor } from "../src/connector";
import type { Shape, ShapeId } from "../src/model";
import { draw, fitLines } from "../src/render";
import { layerRowName } from "../src/review";
import { Layout } from "../src/spatial";
import { STARTER_GAP, clearMiddle, starterRoom } from "../src/starters";
import { FIXED_PALETTE, connector, recorder, rect, sceneOf } from "./fixtures/boards";

const boardOf = (shapes: Record<string, Shape>) => { const l = new Layout(); l.update(new Map(Object.entries(shapes)) as Map<ShapeId, Shape>); return l; };
const A = "a:1" as ShapeId, B = "a:2" as ShapeId, C = "a:3" as ShapeId;
const run = (layout: Layout, over: Parameters<typeof sceneOf>[1], vp = { x: 0, y: 0, zoom: 1 }, dpr = 1) => {
  const { g, calls } = recorder();
  draw(g, sceneOf(layout, over), vp, { w: 800, h: 600, dpr }, FIXED_PALETTE);
  return calls;
};

describe("a crisp frame", () => {
  for (const [zoom, dpr, x, y] of [[1, 1, 0, 0], [0.82, 1, 13.37, 7.9], [1.37, 1, -3.3, 9.1], [0.82, 2, 13.37, 7.9], [2.13, 2, 5.55, 1.2]] as const) {
    it(`puts a stroked edge on whole screen pixels at ${zoom * 100}% on a ${dpr}x screen`, () => {
      const calls = run(boardOf({ [A]: rect({ x: 11, y: 23, w: 97, h: 61 }) }), { crisp: true }, { x, y, zoom }, dpr);
      const [s, , , , ox, oy] = (calls.filter((c) => c.op === "setTransform").at(-1)?.args ?? []) as number[];
      const r = calls.find((c) => c.op === "rect")?.args as [number, number, number, number], width = (calls.find((c) => c.op === "=lineWidth")?.args[0] as number) * (s ?? 0);
      expect(width).toBeCloseTo(Math.round(width));
      for (const [v, o] of [[r[0], ox], [r[0] + r[2], ox], [r[1], oy], [r[1] + r[3], oy]] as const) {
        const edge = v * (s ?? 0) + (o ?? 0) - width / 2;
        expect(edge).toBeCloseTo(Math.round(edge));
      }
    });
  }

  it("leaves a picture's shapes exactly where they are", () => {
    expect(run(boardOf({ [A]: rect({ x: 11, y: 23, w: 97, h: 61 }) }), {}, { x: 13.37, y: 7.9, zoom: 0.82 }).find((c) => c.op === "rect")?.args).toEqual([11, 23, 97, 61]);
  });

  it("lays the board's ground under a see-through fill, so the words below do not show through", () => {
    const calls = run(boardOf({ [A]: rect({ fill: "ok" }) }), { crisp: true });
    expect(calls.filter((c) => c.op === "fill")).toHaveLength(2);
    expect(run(boardOf({ [A]: rect({ fill: "none" }) }), { crisp: true }).filter((c) => c.op === "fill")).toHaveLength(0);
  });

  it("leaves the outline to the text field while a shape is typed into", () => {
    const layout = boardOf({ [A]: rect() });
    expect(run(layout, { selection: [A], handles: true, crisp: true }).some((c) => c.op === "strokeRect")).toBe(true);
    expect(run(layout, { selection: [A], handles: true, editing: A, crisp: true }).some((c) => c.op === "strokeRect")).toBe(false);
  });

  it("marks someone's connector along its line, not with a box round it", () => {
    const layout = boardOf({ [A]: rect(), [B]: rect({ x: 300, y: 200 }), [C]: connector({ from: { shape: A, side: "right" }, to: { shape: B, side: "left" }, route: "elbow" }) });
    const peer = (id: ShapeId) => [{ hue: 0, name: "Asha", selection: [id] }];
    expect(run(layout, { peers: peer(A) }).some((c) => c.op === "strokeRect")).toBe(true);
    expect(run(layout, { peers: peer(C) }).some((c) => c.op === "strokeRect")).toBe(false);
  });
});

describe("a locked shape that is selected", () => {
  const locked = { locked: true };
  const arcs = (calls: ReturnType<typeof run>) => calls.filter((c) => c.op === "arc").map((c) => c.args.slice(0, 3).map((n) => Math.round((n as number) * 10) / 10));
  it("has a small lock on the corner of its outline, turned shapes too, as large at any zoom", () => {
    const one = boardOf({ [A]: rect({ x: 10, y: 20, ...locked }), [B]: rect({ x: 300, y: 20, rot: Math.PI, ...locked }) });
    expect(arcs(run(one, { selection: [A] }))[0]).toEqual([110, 20, 9]);
    expect(arcs(run(one, { selection: [A] }, { x: 0, y: 0, zoom: 2 }))[0]).toEqual([110, 20, 4.5]);
    expect(arcs(run(one, { selection: [B] }))[0]).toEqual([300, 120, 9]);
    expect(arcs(run(one, { selection: [] }))).toEqual([]);
  });
  it("has it at the start of a line, and not on a shape too small to carry it or one that is free", () => {
    const l = boardOf({ [A]: rect({ w: 10, h: 10, ...locked }), [B]: rect(), [C]: connector({ from: { x: 200, y: 200 }, to: { x: 400, y: 200 }, ...locked }) });
    expect(arcs(run(l, { selection: [C] }))[0]).toEqual([200, 200, 9]);
    expect(arcs(run(l, { selection: [A, B] }))).toEqual([]);
  });
});

describe("a label too long for its shape", () => {
  const width = (t: string) => t.length;
  it("shows its start and ends in an ellipsis inside the width", () => {
    expect(fitLines(["one two", "three four", "five"], 40, 20, 10, width)).toEqual(["one two", "three fou…"]);
  });
  it("is left alone when it fits, and keeps one line however small the shape", () => {
    expect(fitLines(["one", "two"], 40, 20, 10, width)).toEqual(["one", "two"]);
    expect(fitLines(["one", "two"], 5, 20, 10, width)).toEqual(["one…"]);
  });
});

describe("a line between two sides that are all but level", () => {
  const out = (x: number, y: number, dir: 1 | -1): Anchor => ({ p: { x, y }, side: null, dir: { x: dir, y: 0 } });
  it("is one straight line, with no kink of a pixel in the middle", () => {
    expect(elbow(out(0, 50, 1), out(100, 50.5, -1))).toEqual([{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    expect(elbow(out(0, 50, 1), out(100, 60, -1))).toHaveLength(4);
  });
});

describe("where a layout goes", () => {
  const at = { x: 500, y: 300 }, size = { w: 200, h: 100 };
  it("is the middle of the view while that is clear", () => {
    expect(clearMiddle(at, size, [])).toEqual(at);
    expect(clearMiddle(at, size, [{ x: 0, y: 0, w: 100, h: 100 }])).toEqual(at);
  });
  it("is beside what is in the way, on the nearest side, with a gap", () => {
    expect(clearMiddle(at, size, [{ x: 400, y: 280, w: 180, h: 60 }])).toEqual({ x: 500, y: 280 - STARTER_GAP - 50 });
  });
  it("knows how much room each layout takes", () => {
    for (const id of ["brainstorm", "retro", "flow", "journey"] as const) { const r = starterRoom(id); expect(r.w).toBeGreaterThan(300); expect(r.h).toBeGreaterThan(90); }
  });
});

describe("a connector's row in Layers", () => {
  const shapes = new Map<ShapeId, Shape>([[A, rect({ text: "Start" })], [B, rect({ kind: "diamond" })]]);
  const get = (id: ShapeId) => shapes.get(id);
  it("is named by what it joins, or by its own words when it has some", () => {
    const c = connector({ from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } });
    expect(layerRowName(c, get)).toBe("Connector: Start to Diamond");
    expect(layerRowName({ ...c, text: "yes" }, get)).toBe("Connector: yes");
    expect(layerRowName(connector({ from: { shape: A, side: "auto" } }), get)).toBe("Connector");
  });
});
