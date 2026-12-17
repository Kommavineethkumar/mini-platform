// Turn (Labs): the turning zone sits just outside each corner of a shape, a drag about the centre turns it, Shift steps
// by 15 degrees, a near quarter turn settles, and the readout reads the short way round.
import { describe, expect, it } from "vitest";
import type { ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { WRITE_EVERY_MS, step, type Ctx, type Input, type Mode } from "../src/tools";
import { localMatrix } from "../src/transform";
import { TURN_REACH, cornerPoint, turnCornerAt, turnLab, turnLabel, turnTo, wrap } from "../src/turn";

import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const deg = (d: number) => (d * Math.PI) / 180;
const close = (a: number, b: number) => expect(Math.abs(wrap(a - b))).toBeLessThan(1e-9);

describe("turn", () => {
  it("is on only for an explicit true", () => {
    expect(turnLab({ labsTurn: true })).toBe(true);
    expect(turnLab({ labsTurn: "yes" })).toBe(false);
    expect(turnLab(null)).toBe(false);
  });

  it("finds the turning zone just outside a corner, never inside the shape or far away", () => {
    const m = localMatrix({ x: 100, y: 100, w: 200, h: 100, rot: 0 });
    expect(turnCornerAt(200, 100, m, { x: 92, y: 92 }, 1)).toBe("nw");
    expect(turnCornerAt(200, 100, m, { x: 310, y: 208 }, 1)).toBe("se");
    expect(turnCornerAt(200, 100, m, { x: 104, y: 104 }, 1)).toBeNull();
    expect(turnCornerAt(200, 100, m, { x: 200, y: 80 }, 1)).toBeNull();
    expect(turnCornerAt(200, 100, m, { x: 100 - TURN_REACH - 2, y: 100 }, 1)).toBeNull();
    // Zoomed in, the zone is the same size on screen, so smaller on the canvas.
    expect(turnCornerAt(200, 100, m, { x: 90, y: 100 }, 4)).toBeNull();
  });

  it("follows a turned shape's own corners", () => {
    const s = { x: 0, y: 0, w: 100, h: 100, rot: deg(45) }, m = localMatrix(s);
    const top = cornerPoint(100, 100, m, "nw");
    expect(turnCornerAt(100, 100, m, { x: top.x, y: top.y - 8 }, 1)).toBe("nw");
  });

  it("turns by the angle the pointer sweeps about the centre", () => {
    const c = { x: 0, y: 0 };
    const r = turnTo(c, { x: 100, y: 0 }, { x: Math.cos(deg(30)) * 100, y: Math.sin(deg(30)) * 100 }, deg(10), false);
    close(r.rot, deg(40));
    expect(r.settled).toBe(false);
  });

  it("settles on a quarter turn when within a few degrees, and steps by 15 degrees with Shift", () => {
    const c = { x: 0, y: 0 }, from = { x: 100, y: 0 };
    const near = turnTo(c, from, { x: Math.cos(deg(88)) * 100, y: Math.sin(deg(88)) * 100 }, 0, false);
    close(near.rot, deg(90));
    expect(near.settled).toBe(true);
    const step = turnTo(c, from, { x: Math.cos(deg(37)) * 100, y: Math.sin(deg(37)) * 100 }, 0, true);
    close(step.rot, deg(30));
  });

  it("reads the angle in whole degrees, the short way round", () => {
    expect(turnLabel(deg(30.4))).toBe("30°");
    expect(turnLabel(deg(270))).toBe("-90°");
    expect(turnLabel(-0)).toBe("0°");
    expect(turnLabel(Math.PI)).toBe("180°");
  });

  describe("the drag", () => {
    const id = "a:1" as ShapeId;
    const ctx = (o: Partial<Ctx> = {}): Ctx => ({
      tool: "select", selection: [id], viewport: { x: 0, y: 0, zoom: 1 }, now: 0, readOnly: false,
      rectOf: () => ({ x: 0, y: 0, w: 100, h: 100, rot: 0 }), within: () => [], ...o,
    });
    const press = (turn: boolean): Input => ({ type: "down", at: { x: 105, y: 50 }, screen: { x: 105, y: 50 }, hit: null, handle: null, shift: false, pan: false, ...(turn ? { turn } : {}) });
    const to = (x: number, y: number, shift?: boolean): Input => ({ type: "move", at: { x, y }, screen: { x, y }, ...(shift === undefined ? {} : { shift }) });

    it("starts only when the press is in a turning zone, and never on a board you can only read", () => {
      expect(step({ kind: "idle" }, press(true), ctx()).mode.kind).toBe("turning");
      expect(step({ kind: "idle" }, press(false), ctx()).mode.kind).not.toBe("turning");
      expect(step({ kind: "idle" }, press(true), ctx({ readOnly: true })).mode.kind).not.toBe("turning");
    });

    it("writes the angle as it goes, closes with one final write, and Escape puts it back", () => {
      let m: Mode = step({ kind: "idle" }, press(true), ctx()).mode;
      const r1 = step(m, to(50, 105), ctx({ now: WRITE_EVERY_MS }));
      m = r1.mode;
      expect(r1.effects).toHaveLength(1);
      const first = r1.effects[0];
      if (first?.type !== "turn") throw new Error("expected a turn");
      close(first.rot, deg(90));
      expect(first.final).toBe(false);
      const up = step(m, { type: "up" }, ctx());
      expect(up.mode.kind).toBe("idle");
      expect(up.effects).toEqual([{ type: "turn", id, rot: first.rot, final: true }]);
      const cancel = step(m, { type: "cancel" }, ctx());
      expect(cancel.effects).toEqual([{ type: "turn", id, rot: 0, final: true }]);
    });

    it("writes nothing for a press that does not turn, and Shift steps by 15 degrees", () => {
      const m = step({ kind: "idle" }, press(true), ctx()).mode;
      expect(step(m, { type: "up" }, ctx()).effects).toEqual([]);
      const stepped = step(m, to(50 + Math.cos(deg(37)) * 55, 50 + Math.sin(deg(37)) * 55, true), ctx()).mode;
      if (stepped.kind !== "turning") throw new Error("expected turning");
      close(stepped.rot, deg(30));
      expect(stepped.settled).toBe(true);
    });
  });

  it("draws a curved arrow at the corner whose zone the pointer is in", () => {
    const layout = new Layout(new Map([["a:1" as ShapeId, rect()]]));
    const r = recorder();
    draw(r.g, sceneOf(layout, { selection: ["a:1" as ShapeId], turnHint: { at: { x: 100, y: 100 }, out: { x: Math.SQRT1_2, y: Math.SQRT1_2 } } }), { x: -50, y: -50, zoom: 1 }, { w: 400, h: 400, dpr: 1 }, FIXED_PALETTE);
    const arcs = r.calls.filter((c) => c.op === "arc" && c.args[2] === 7);
    expect(arcs).toHaveLength(1);
    const plain = recorder();
    draw(plain.g, sceneOf(layout, { selection: ["a:1" as ShapeId] }), { x: -50, y: -50, zoom: 1 }, { w: 400, h: 400, dpr: 1 }, FIXED_PALETTE);
    expect(plain.calls.filter((c) => c.op === "arc" && c.args[2] === 7)).toHaveLength(0);
  });
});
