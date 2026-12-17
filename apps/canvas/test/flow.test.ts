// Follow the flow (Labs): which way each connector carries the flow, the walk from the selection along the arrows,
// what a screen reader hears, and what the painter draws: dots along the lines and step numbers on the shapes.
import { describe, expect, it } from "vitest";
import { FLOW_HUSH, FLOW_HUSH_IN_MS, FLOW_HUSH_OUT_MS, FLOW_MAX_STEPS, FLOW_RUN_MS, NO_FLOW, flowLab, flowSummary, followFlow, hopsOf, hushAt } from "../src/flow";
import type { Connector, Shape, ShapeId } from "../src/model";
import { FLOW_GAP, dotsAlong, draw, flowShown } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, connector, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (n: string) => `a:${n}` as ShapeId;
const link = (from: string, to: string, o: Partial<Connector> = {}): Connector =>
  connector({ from: { shape: id(from), side: "auto" }, to: { shape: id(to), side: "auto" }, ...o });
/** A, B, C, D boxes; A→B, B→C, C→D, X→A, plus a loop D→B. */
const board = (): Map<ShapeId, Shape> => {
  const doc = new Map<ShapeId, Shape>();
  for (const [i, n] of ["A", "B", "C", "D", "X"].entries()) doc.set(id(n), rect({ x: i * 200, y: 0, w: 100, h: 60, parent: { id: "root", pos: `V${i}` } }));
  doc.set(id("ab"), link("A", "B")); doc.set(id("bc"), link("B", "C")); doc.set(id("cd"), link("C", "D"));
  doc.set(id("xa"), link("X", "A")); doc.set(id("db"), link("D", "B"));
  return doc;
};

describe("which way a connector carries the flow", () => {
  it("follows its arrow, both ways with no arrow or two, and none with a loose end", () => {
    expect(hopsOf(id("l"), link("A", "B"))).toEqual([{ line: id("l"), from: id("A"), to: id("B"), reverse: false }]);
    expect(hopsOf(id("l"), link("A", "B", { fromHead: "arrow", toHead: "none" }))).toEqual([{ line: id("l"), from: id("B"), to: id("A"), reverse: true }]);
    expect(hopsOf(id("l"), link("A", "B", { toHead: "none" }))).toHaveLength(2);
    expect(hopsOf(id("l"), link("A", "B", { fromHead: "arrow" }))).toHaveLength(2);
    expect(hopsOf(id("l"), connector())).toEqual([]);
    expect(hopsOf(id("l"), link("A", "A"))).toEqual([]);
  });
});

describe("following the flow from the selection", () => {
  it("numbers each shape by its fewest steps, runs dots down every line it takes, and quieter ones on lines leading in", () => {
    const f = followFlow(board(), [id("A")]);
    expect([...f.steps]).toEqual([[id("B"), 1], [id("C"), 2], [id("D"), 3]]);
    expect([...f.out.keys()].sort()).toEqual([id("ab"), id("bc"), id("cd"), id("db")].sort());
    expect(f.out.get(id("ab"))).toEqual({ reverse: false, step: 1 });
    expect([...f.in.keys()]).toEqual([id("xa")]);
  });

  it("starts from every selected shape, never numbers one of them, and skips connectors and missing shapes", () => {
    const f = followFlow(board(), [id("A"), id("C"), id("ab"), id("gone")]);
    expect(f.steps.has(id("A")) || f.steps.has(id("C"))).toBe(false);
    expect(f.steps.get(id("B"))).toBe(1);
    expect(f.steps.get(id("D"))).toBe(1);
    expect(followFlow(board(), [id("ab")])).toBe(NO_FLOW);
  });

  it("stops a long chain after FLOW_MAX_STEPS", () => {
    const doc = new Map<ShapeId, Shape>();
    for (let i = 0; i < FLOW_MAX_STEPS + 5; i++) {
      doc.set(id(`n${i}`), rect({ x: i * 150, parent: { id: "root", pos: `V${String(i).padStart(3, "0")}` } }));
      if (i) doc.set(id(`l${i}`), link(`n${i - 1}`, `n${i}`));
    }
    const f = followFlow(doc, [id("n0")]);
    expect(Math.max(...f.steps.values())).toBe(FLOW_MAX_STEPS);
  });

  it("says in words where the selection leads", () => {
    expect(flowSummary(followFlow(board(), [id("A")]))).toBe("Leads to 3 shapes in 3 steps; 1 line comes in.");
    expect(flowSummary(followFlow(board(), [id("X")]))).toBe("Leads to 4 shapes in 4 steps.");
    // From C the loop comes back round: the line into C is downstream too, so it carries the bright dots.
    expect(flowSummary(followFlow(board(), [id("C")]))).toBe("Leads to 2 shapes in 2 steps.");
    expect(flowSummary(NO_FLOW)).toBeNull();
  });

  it("is a Labs switch: only an explicit true turns it on", () => {
    expect(flowLab({ labsFlow: true })).toBe(true);
    expect(flowLab({ labsFlow: "true" })).toBe(false);
    expect(flowLab(null)).toBe(false);
  });
});

describe("drawing the flow", () => {
  it("places dots a gap apart along a line, from its start or its end", () => {
    const line = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }];
    expect(dotsAlong(line, 20, 5, false)).toEqual([{ x: 5, y: 0 }, { x: 25, y: 0 }, { x: 45, y: 0 }, { x: 50, y: 15 }, { x: 50, y: 35 }]);
    expect(dotsAlong(line, 20, 5, true)[0]).toEqual({ x: 50, y: 45 });
    expect(dotsAlong(line, 0, 0, false)).toEqual([]);
  });

  it("ripples out a step at a time", () => {
    expect(flowShown(1, 0)).toBe(0);
    expect(flowShown(1, 0.5)).toBe(0.5);
    expect(flowShown(2, 1)).toBe(0);
    expect(flowShown(3, Infinity)).toBe(1);
  });

  it("draws dots and step numbers on the live board only, and nothing before the flow reaches them", () => {
    const layout = new Layout(board()), f = followFlow(board(), [id("A")]);
    const live = recorder();
    draw(live.g, sceneOf(layout, { flow: { ...f, phase: 0.5, reach: Infinity } }), { x: -50, y: -100, zoom: 1 }, { w: 1200, h: 400, dpr: 1 }, FIXED_PALETTE);
    const numbers = live.calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(numbers).toEqual(["1", "2", "3"]);
    expect(live.calls.filter((c) => c.op === "arc").length).toBeGreaterThan(3 + 200 / FLOW_GAP);
    const early = recorder();
    draw(early.g, sceneOf(layout, { flow: { ...f, phase: 0, reach: 1 } }), { x: -50, y: -100, zoom: 1 }, { w: 1200, h: 400, dpr: 1 }, FIXED_PALETTE);
    expect(early.calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["1"]);
    const flat = recorder();
    draw(flat.g, sceneOf(layout), { x: -50, y: -100, zoom: 1 }, { w: 1200, h: 400, dpr: 1 }, FIXED_PALETTE);
    expect(flat.calls.some((c) => c.op === "arc")).toBe(false);
  });

  it("hushes the rest of the board while the dots run, in quickly and back before they rest", () => {
    expect(hushAt(0, false)).toBe(0);
    expect(hushAt(FLOW_HUSH_IN_MS, false)).toBe(1);
    expect(hushAt(FLOW_RUN_MS / 2, false)).toBe(1);
    expect(hushAt(FLOW_RUN_MS - FLOW_HUSH_OUT_MS / 2, false)).toBeGreaterThan(0);
    expect(hushAt(FLOW_RUN_MS - FLOW_HUSH_OUT_MS / 2, false)).toBeLessThan(1);
    expect(hushAt(FLOW_RUN_MS, false)).toBe(0);
    expect(hushAt(FLOW_RUN_MS / 2, true)).toBe(0);
  });

  it("dims only what is off the path: the shape that feeds in stays lit, the one two lines back steps back", () => {
    const layout = new Layout(board()), f = followFlow(board(), [id("B")]);
    expect([...f.in.values()].map((v) => v.from)).toEqual([id("A")]);
    const alphas = (hush?: number) => {
      const r = recorder();
      draw(r.g, sceneOf(layout, { selection: [id("B")], flow: { ...f, phase: 0.5, reach: Infinity, ...(hush === undefined ? {} : { hush }) } }), { x: -50, y: -100, zoom: 1 }, { w: 1200, h: 400, dpr: 1 }, FIXED_PALETTE);
      return r.calls.filter((c) => c.op === "=globalAlpha" && Math.abs((c.args[0] as number) - FLOW_HUSH) < 1e-9).length;
    };
    // X and the line from X to A are the only things off the path.
    expect(alphas(1)).toBe(2);
    expect(alphas()).toBe(0);
  });
});
