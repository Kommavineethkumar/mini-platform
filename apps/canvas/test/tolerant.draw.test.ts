// What the canvas makes of a kind this build has never heard of: one with a box is a dashed, labelled outline that can
// be hit and bounded like a box; one without is kept in the document and is nowhere on the canvas.
import { describe, expect, it } from "vitest";
import { exportSvg } from "../src/exportSvg";
import type { Doc, ShapeId } from "../src/model";
import { draw, placeholderLabel } from "../src/render";
import { Layout, hitTest } from "../src/spatial";
import { FIXED_MEASURE, FIXED_PALETTE, connector, recorder, rect, sceneOf } from "./fixtures/boards";

const PH = { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 200, y: 0, w: 80, h: 40, future: { k: [1] } };
const HID = { kind: "sparkle", parent: { id: "root", pos: "Y" }, future: true };
const docOf = (entries: [string, unknown][]) => new Map(entries) as unknown as Doc;
const VP = { x: 0, y: 0, zoom: 1 }, SIZE = { w: 800, h: 600, dpr: 1 };

describe("drawing and hit-testing a kind this build does not know", () => {
  it("draws a placeholder as a dashed labelled outline and nothing else", () => {
    const { g, calls } = recorder();
    draw(g, sceneOf(new Layout(docOf([["p:1", PH]]))), VP, SIZE, FIXED_PALETTE);
    expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["sparkle"]);
    expect(calls.some((c) => c.op === "setLineDash" && JSON.stringify(c.args[0]) === "[4,3]")).toBe(true);
    expect(calls.some((c) => c.op === "fill")).toBe(false);
  });

  it("a selected placeholder is outlined without resize handles", () => {
    const layout = new Layout(docOf([["p:1", PH]]));
    const ops = (handles: boolean) => { const { g, calls } = recorder(); draw(g, sceneOf(layout, { selection: ["p:1" as ShapeId], handles }), VP, SIZE, FIXED_PALETTE); return calls.map((c) => c.op); };
    const bare = (() => { const { g, calls } = recorder(); draw(g, sceneOf(layout), VP, SIZE, FIXED_PALETTE); return calls.length; })();
    expect(ops(true)).toEqual(ops(false));
    expect(ops(true).length).toBeGreaterThan(bare);
  });

  it("a hidden element is not drawn, indexed, bounded or hit", () => {
    const layout = new Layout(docOf([["h:1", HID], ["a:1", rect()]]));
    expect(layout.bounds("h:1" as ShapeId)).toBeUndefined();
    expect(layout.transform("h:1" as ShapeId)).toBeUndefined();
    expect(layout.seen({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })).toEqual(["a:1"]);
    expect(hitTest(layout, 0, 0, 1e6)).not.toBe("h:1");
    expect(layout.doc.has("h:1" as ShapeId)).toBe(true);
    const { g } = recorder();
    expect(draw(g, sceneOf(layout), VP, SIZE, FIXED_PALETTE)).toBe(1);
  });

  it("an element that gains or loses its box on an update joins or leaves the canvas", () => {
    const layout = new Layout(docOf([["p:1", PH]]));
    expect(layout.bounds("p:1" as ShapeId)).toEqual({ x: 200, y: 0, w: 80, h: 40 });
    layout.update(docOf([["p:1", HID]]));
    expect(layout.bounds("p:1" as ShapeId)).toBeUndefined();
    expect(layout.seen({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })).toEqual([]);
    layout.update(docOf([["p:1", { ...PH, x: 300 }]]));
    expect(layout.bounds("p:1" as ShapeId)).toEqual({ x: 300, y: 0, w: 80, h: 40 });
  });

  it("a placeholder is bounded and hit like a box, honouring a turn it carries", () => {
    const layout = new Layout(docOf([["p:1", PH], ["q:1", { ...PH, x: 0, y: 200, w: 100, h: 20, rot: Math.PI / 2 }]]));
    expect(hitTest(layout, 240, 20)).toBe("p:1");
    expect(hitTest(layout, 300, 20)).toBeNull();
    const b = layout.bounds("q:1" as ShapeId);
    expect(b && [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]).toEqual([40, 160, 20, 100]);
  });

  it("placeholderLabel is one short line and never a table lookup", () => {
    expect(placeholderLabel("x".repeat(5000))).toBe(`${"x".repeat(40)}…`);
    expect(placeholderLabel("a\n\t b")).toBe("a b");
    for (const k of ["constructor", "toString", "__proto__"]) expect(placeholderLabel(k)).toBe(k);
  });

  it("a known child of an unknown container is drawn at its stored place, top level", () => {
    const doc = docOf([["u:1", PH], ["k:1", rect({ parent: { id: "u:1" as ShapeId, pos: "V" }, x: 5, y: 6 })]]);
    expect(new Layout(doc).bounds("k:1" as ShapeId)).toMatchObject({ x: 5, y: 6 });
  });

  it("a connector attached to a placeholder is drawn and hit", () => {
    const doc = docOf([["r:1", rect({ x: 0, y: 0, w: 100, h: 50 })], ["p:1", PH], ["c:1", connector({ from: { shape: "r:1" as ShapeId, side: "auto" }, to: { shape: "p:1" as ShapeId, side: "auto" } })]]);
    const layout = new Layout(doc);
    expect(layout.path("c:1" as ShapeId)).toBeDefined();
    expect(hitTest(layout, 150, 25, 4)).toBe("c:1");
  });

  it("export skips a placeholder and does not throw", () => {
    expect(exportSvg(docOf([["p:1", PH], ["a:1", rect()]]), { kind: "board" }, { palette: FIXED_PALETTE, text: FIXED_MEASURE })).not.toContain("sparkle");
  });
});

it("still draws the visible tail of a teammate's long connector label with the line offscreen", () => {
  const text = "handoff details ".repeat(8).trim();
  const layout = new Layout(docOf([["peer:1", connector({
    route: "straight", from: { x: 0, y: 80 }, to: { x: 120, y: 80 }, text,
  })]]));
  const { g, calls } = recorder();
  const drawn = draw(g, sceneOf(layout), { x: 390, y: 0, zoom: 1 }, { w: 80, h: 140, dpr: 1 }, FIXED_PALETTE);
  expect(drawn).toBe(1);
  expect(calls.some(c => c.op === "fillText" && c.args[0] === text)).toBe(true);
});
