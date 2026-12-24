// Depth on the live board: a sticky rests on a soft shadow, a shape in hand lifts on a deeper one and settles back
// once let go, and a sticky in hand leans a little with the drag. Pure arithmetic, then what the painter does with it,
// and that a picture or export (a scene without depth) is drawn flat, as before.
import { describe, expect, it } from "vitest";
import { LIFT_MS, SWAY_MAX, liftEase, sway } from "../src/motion";
import type { Shape, ShapeId } from "../src/model";
import { DEPTH_MAX_SHAPES, DEPTH_MIN_ZOOM, draw, type Palette } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const S = "a:1" as ShapeId, R = "a:2" as ShapeId;
const SIZE = { w: 800, h: 600, dpr: 1 };
const VP = { x: 0, y: 0, zoom: 1 };
const SHADED: Palette = { ...FIXED_PALETTE, shadow: "rgba(0,0,0,.2)" };
const board = () => new Layout(new Map<ShapeId, Shape>([
  [S, rect({ kind: "sticky", x: 100, y: 100, w: 120, h: 120, fill: "progress", stroke: "none" })],
  [R, rect({ x: 300, y: 100, w: 100, h: 50, parent: { id: "root", pos: "W" } })],
]));
/** Each fill drawn with a shadow under it: the shadow's blur and drop. */
const shadows = (calls: { op: string; args: unknown[] }[]) => {
  const out: { blur: number; drop: number }[] = [];
  let blur = 0, drop = 0;
  for (const c of calls) {
    if (c.op === "=shadowBlur") blur = c.args[0] as number;
    if (c.op === "=shadowOffsetY") drop = c.args[0] as number;
    if (c.op === "restore") { blur = 0; drop = 0; }
    if (c.op === "fill" && blur > 0) out.push({ blur, drop });
  }
  return out;
};

describe("lift and sway", () => {
  it("lifts a shape picked up from 0 to 1, settles it from 1 to 0, and is done after LIFT_MS", () => {
    expect(liftEase(0, true)).toBe(0);
    expect(liftEase(LIFT_MS / 2, true) ?? 0).toBeGreaterThan(0.5);
    expect(liftEase(LIFT_MS, true)).toBeNull();
    expect(liftEase(0, false)).toBe(1);
    expect(liftEase(LIFT_MS / 2, false) ?? 1).toBeLessThan(0.5);
    expect(liftEase(LIFT_MS, false)).toBeNull();
  });

  it("leans the way the hand pulls, never past SWAY_MAX, and comes upright once the hand stops", () => {
    let a = 0;
    for (let i = 0; i < 20; i++) a = sway(a, 3, 16);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThanOrEqual(SWAY_MAX);
    expect(sway(0, -100, 1000)).toBeCloseTo(-SWAY_MAX);
    for (let i = 0; i < 40; i++) a = sway(a, 0, 16);
    expect(Math.abs(a)).toBeLessThan(0.0005);
    expect(sway(0.02, 1, 0)).toBe(0.02);
  });
});

describe("a folded mind map node", () => {
  const map = (folded: boolean) => {
    const link = (to: ShapeId, pos: string): Shape => ({ kind: "connector", parent: { id: "root", pos }, from: { shape: S, side: "right" }, to: { shape: to, side: "left" }, route: "elbow", fromHead: "none", toHead: "none", stroke: "accent" });
    return new Layout(new Map<ShapeId, Shape>([
      [S, rect({ x: 100, y: 100, w: 100, h: 50, text: "Plan", mind: { dir: "right", ...(folded ? { folded } : {}) } })],
      [R, rect({ x: 300, y: 60, w: 100, h: 50, parent: { id: "root", pos: "W" }, mind: {} })],
      ["a:3" as ShapeId, rect({ x: 300, y: 140, w: 100, h: 50, parent: { id: "root", pos: "X" }, mind: {} })],
      ["a:4" as ShapeId, link(R, "Y")], ["a:5" as ShapeId, link("a:3" as ShapeId, "Z")],
    ]));
  };
  const words = (layout: Layout, live: boolean) => {
    const { g, calls } = recorder();
    draw(g, sceneOf(layout, live ? { crisp: true } : {}), VP, SIZE, SHADED);
    return calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
  };

  it("says how many nodes it hides, on the board only", () => {
    expect(words(map(true), true)).toContain("+2");
    expect(words(map(false), true)).not.toContain("+2");
    expect(words(map(true), false)).not.toContain("+2");
  });
});

describe("drawing depth", () => {
  it("puts a soft shadow under a sticky on the live board, and none under other shapes", () => {
    const { g, calls } = recorder();
    draw(g, sceneOf(board(), { depth: true }), VP, SIZE, SHADED);
    expect(shadows(calls)).toHaveLength(1);
    // The shadow is cast by ground under the fill, so a see-through fill does not show its own shadow.
    const shade = calls.findIndex((c) => c.op === "=shadowColor");
    expect(calls.slice(shade).find((c) => c.op === "=fillStyle")?.args[0]).toBe(SHADED.ground);
  });

  it("draws pictures, exports and themes without a shade flat", () => {
    for (const [scene, pal] of [[{}, SHADED], [{ depth: true }, FIXED_PALETTE]] as const) {
      const { g, calls } = recorder();
      draw(g, sceneOf(board(), scene), VP, SIZE, pal);
      expect(calls.some((c) => c.op === "=shadowColor")).toBe(false);
    }
  });

  // Cast by the see-through fill itself, the note was painted twice and stood out twice as strong.
  it("paints a note once without the depth too, so board history shows it as pale as the board does", () => {
    const { g, calls } = recorder(), pal: Palette = { ...FIXED_PALETTE, hair: "rgba(0,0,0,.1)" };
    draw(g, sceneOf(board()), VP, SIZE, pal);
    const shade = calls.findIndex((c) => c.op === "=shadowColor");
    expect(calls.slice(shade).find((c) => c.op === "=fillStyle")?.args[0]).toBe(pal.ground);
  });

  it("lifts a shape in hand on a deeper, longer shadow than one at rest, even when it is not a sticky", () => {
    const rest = recorder(), held = recorder();
    draw(rest.g, sceneOf(board(), { depth: true }), VP, SIZE, SHADED);
    draw(held.g, sceneOf(board(), { depth: true, lift: new Map([[S, 1], [R, 1]]) }), VP, SIZE, SHADED);
    const [still] = shadows(rest.calls), up = shadows(held.calls), [first] = up;
    expect(up).toHaveLength(2);
    expect(first?.blur ?? 0).toBeGreaterThan(still?.blur ?? Infinity);
    expect(first?.drop ?? 0).toBeGreaterThan(still?.drop ?? Infinity);
  });

  it("leaves the resting shadows out zoomed far out or with a crowded view, but keeps the one in hand", () => {
    const far = recorder();
    draw(far.g, sceneOf(board(), { depth: true }), { x: 0, y: 0, zoom: DEPTH_MIN_ZOOM / 2 }, SIZE, SHADED);
    expect(shadows(far.calls)).toHaveLength(0);
    const many = new Map<ShapeId, Shape>();
    for (let i = 0; i <= DEPTH_MAX_SHAPES; i++) many.set(`a:${i + 10}` as ShapeId, rect({ kind: "sticky", x: (i % 30) * 25, y: Math.floor(i / 30) * 25, w: 20, h: 20, parent: { id: "root", pos: `V${String(i).padStart(4, "0")}` } }));
    const crowd = recorder();
    draw(crowd.g, sceneOf(new Layout(many), { depth: true, lift: new Map([["a:10" as ShapeId, 1]]) }), VP, SIZE, SHADED);
    expect(shadows(crowd.calls)).toHaveLength(1);
  });

  it("leans a sticky in hand by the sway, as far as it is lifted, and its outline with it", () => {
    const { g, calls } = recorder();
    draw(g, sceneOf(board(), { depth: true, lift: new Map([[S, 1]]), sway: 0.04, selection: [S] }), VP, SIZE, SHADED);
    const turns = calls.filter((c) => c.op === "transform").map((c) => Math.atan2(c.args[1] as number, c.args[0] as number));
    // Once for the sticky, once for its selection outline.
    expect(turns).toHaveLength(2);
    for (const a of turns) expect(a).toBeCloseTo(0.04);
    const flat = recorder();
    draw(flat.g, sceneOf(board(), { depth: true, lift: new Map([[R, 1]]), sway: 0.04 }), VP, SIZE, SHADED);
    expect(flat.calls.some((c) => c.op === "transform")).toBe(false);
  });
});
