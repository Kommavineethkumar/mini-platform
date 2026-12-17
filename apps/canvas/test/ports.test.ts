// Side dots (Labs): which side a line's end is aimed at, which dots show while a line is in hand, that a pinned side is
// written into the connector, and that the painter draws the dots at a steady size with the taken one filled.
import { describe, expect, it } from "vitest";
import { connectorBetween, reattachOps } from "../src/connectorOps";
import type { Doc, Shape, ShapeId } from "../src/model";
import { PORT_CATCH, PORT_DOT, PORT_DOT_ON, PORT_MIN_ZOOM, PORT_NEAR, aimPort, portMarks, portsLab, portsOf } from "../src/ports";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { step, type Ctx, type Input, type Mode } from "../src/tools";
import { FIXED_PALETTE, connector, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
// Two boxes side by side with a gap of 100 between them, and one far away.
const board = () => new Layout(docOf([
  ["a:1", rect({ x: 0, y: 0, w: 100, h: 50 })],
  ["a:2", rect({ x: 200, y: 0, w: 100, h: 50 })],
  ["a:3", rect({ x: 2000, y: 2000, w: 100, h: 50 })],
  ["a:4", connector({ from: { shape: id("a:1"), side: "auto" }, to: { shape: id("a:2"), side: "auto" } })],
]));

describe("side dots", () => {
  it("is on only for an explicit true", () => {
    expect(portsLab({ labsPorts: true })).toBe(true);
    expect(portsLab({ labsPorts: 1 })).toBe(false);
    expect(portsLab(undefined)).toBe(false);
  });

  it("puts a dot in the middle of each side of a box, and none on a line", () => {
    const w = board();
    expect(portsOf(w, id("a:1")).map((p) => [p.side, p.at.x, p.at.y])).toEqual([["top", 50, 0], ["right", 100, 25], ["bottom", 50, 50], ["left", 0, 25]]);
    expect(portsOf(w, id("a:4"))).toEqual([]);
    expect(portsOf(w, id("a:9"))).toEqual([]);
  });

  it("takes a side only when the pointer is near its dot, a steady distance on screen", () => {
    const w = board();
    expect(aimPort(w, { x: 52, y: 4 }, 1, id("a:1"))?.side).toBe("top");
    expect(aimPort(w, { x: 97, y: 30 }, 1, id("a:1"))?.side).toBe("right");
    // The middle of the shape takes no side: Mini picks the nearest, as before.
    expect(aimPort(w, { x: 50, y: 25 }, 1, id("a:1"))).toBeNull();
    // Zoomed in, the same canvas distance is further on screen.
    expect(aimPort(w, { x: 50, y: PORT_CATCH - 2 }, 1, id("a:1"))?.side).toBe("top");
    expect(aimPort(w, { x: 50, y: PORT_CATCH - 2 }, 2, id("a:1"))).toBeNull();
    // Too far out to aim at a side at all.
    expect(aimPort(w, { x: 50, y: 0 }, PORT_MIN_ZOOM / 2, id("a:1"))).toBeNull();
  });

  it("catches a line from just outside a shape, but not the shape the line starts from", () => {
    const w = board();
    expect(aimPort(w, { x: 190, y: 26 }, 1, null)).toMatchObject({ shape: "a:2", side: "left" });
    expect(aimPort(w, { x: 190, y: 26 }, 1, null, id("a:2"))).toBeNull();
    expect(aimPort(w, { x: 150, y: 26 }, 1, null)).toBeNull();
  });

  it("writes a pinned side into the line, and leaves an unpinned end to Mini", () => {
    const w = board();
    const c = connectorBetween(w, { shape: id("a:1"), side: "bottom" }, { shape: id("a:2") });
    expect(c?.from).toEqual({ shape: "a:1", side: "bottom" });
    expect(c?.to).toEqual({ shape: "a:2", side: "auto" });
    expect(reattachOps(w, id("a:4"), "to", { shape: id("a:2"), side: "top" })).toEqual([{ op: "update", id: "a:4", patch: { to: { shape: "a:2", side: "top" } } }]);
  });

  it("carries the aimed side from the press and the let go into the line drawn", () => {
    const ctx: Ctx = { tool: "connector", selection: [], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false, rectOf: () => undefined, within: () => [] };
    const down: Input = { type: "down", at: { x: 99, y: 25 }, screen: { x: 99, y: 25 }, hit: null, handle: null, shift: false, pan: false, over: id("a:1"), side: "right" };
    let mode: Mode = step({ kind: "idle" }, down, ctx).mode;
    mode = step(mode, { type: "move", at: { x: 195, y: 25 }, screen: { x: 195, y: 25 }, over: id("a:2"), side: "left" }, ctx).mode;
    expect(mode).toMatchObject({ kind: "connecting", at: { x: 195, y: 25 }, tip: { shape: "a:2", side: "left" } });
    const r = step(mode, { type: "up", release: { at: { x: 196, y: 25 }, over: id("a:2"), side: "left" } }, ctx);
    expect(r.effects).toEqual([{ type: "connect", id: null, end: "to", fixed: { shape: "a:1", side: "right" }, tip: { shape: "a:2", side: "left" } }]);
    // Without side dots nothing is pinned, as before.
    const plain = step(step({ kind: "idle" }, { ...down, side: null }, ctx).mode, { type: "up", release: { at: { x: 250, y: 25 }, over: id("a:2") } }, ctx);
    expect(plain.effects[0]).toMatchObject({ fixed: { shape: "a:1" }, tip: { shape: "a:2" } });
    const made = plain.effects[0];
    expect(made?.type === "connect" && made.fixed && "side" in made.fixed).toBe(false);
  });

  it("shows dots on the shape aimed at and, fainter, on shapes near the pointer", () => {
    const w = board();
    const marks = portMarks(w, { x: 150, y: 25 }, 1, null);
    const shapes = new Set(marks.map((m) => m.key.split(":").slice(0, 2).join(":")));
    expect(shapes).toEqual(new Set(["a:1", "a:2"]));
    for (const m of marks) { expect(m.k).toBeGreaterThan(0); expect(m.k).toBeLessThan(1); expect(m.taken).toBe(false); }
    const aimed = portMarks(w, { x: 210, y: 5 }, 1, { shape: id("a:2"), side: "top" }, { shape: id("a:1"), side: "right" });
    expect(aimed.filter((m) => m.taken).map((m) => m.key).sort()).toEqual(["a:1:right", "a:2:top"]);
    expect(aimed.filter((m) => m.key.startsWith("a:2:")).every((m) => m.k === 1)).toBe(true);
    // Nothing near, nothing shown; and the far shape never shows.
    expect(portMarks(w, { x: 900, y: 900 }, 1, null)).toEqual([]);
    expect(portMarks(w, { x: 100 + PORT_NEAR * 4, y: 25 }, 1, null)).toEqual([]);
    expect(portMarks(w, { x: 150, y: 25 }, PORT_MIN_ZOOM / 2, null)).toEqual([]);
  });

  it("draws each dot at a steady size on screen, the taken one grown and filled", () => {
    const paint = (zoom: number) => {
      const r = recorder();
      const ports = [{ key: "a:1:top", at: { x: 50, y: 0 }, k: 1, taken: false, on: 0 }, { key: "a:1:left", at: { x: 0, y: 25 }, k: 1, taken: true, on: 1 }];
      draw(r.g, sceneOf(board(), { ports }), { x: 0, y: 0, zoom }, { w: 600, h: 400, dpr: 1 }, FIXED_PALETTE);
      return r.calls.filter((c) => c.op === "arc" && (c.args[0] === 50 || c.args[0] === 0)).map((c) => c.args[2] as number);
    };
    const one = paint(1), two = paint(2);
    expect(one).toContain(PORT_DOT);
    expect(one).toContain(PORT_DOT_ON);
    expect(two).toContain(PORT_DOT / 2);
    // The taken dot has a halo around it, wider than the dot.
    expect(Math.max(...one)).toBeGreaterThan(PORT_DOT_ON);
    // No side dots asked for, none drawn.
    const r = recorder();
    draw(r.g, sceneOf(board(), {}), { x: 0, y: 0, zoom: 1 }, { w: 600, h: 400, dpr: 1 }, FIXED_PALETTE);
    expect(r.calls.filter((c) => c.op === "arc" && c.args[2] === PORT_DOT)).toEqual([]);
  });
});
