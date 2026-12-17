// Frame tallies (Labs): how many things each frame holds and in which colours, the pulse when a count changes, and that
// the painter writes the count after the frame's name (with a colour bar only when there is more than one colour).
import { describe, expect, it } from "vitest";
import type { Doc, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { TALLY_PULSE_MS, talliesLab, talliesOf, tallyPulse, type ShownTally } from "../src/tallies";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const inside = (parent: string) => ({ parent: { id: id(parent), pos: "V" } });
const frame = (o: Record<string, unknown> = {}) => rect({ kind: "frame", w: 600, h: 400, fill: "neutral", stroke: "neutral", ...o });

describe("frame tallies", () => {
  it("is on only for an explicit true", () => {
    expect(talliesLab({ labsTallies: true })).toBe(true);
    expect(talliesLab({ labsTallies: 1 })).toBe(false);
    expect(talliesLab(undefined)).toBe(false);
  });

  it("counts the things in a frame and in the frames inside it, not frames or text labels", () => {
    const doc = docOf([
      ["f:1", frame({ text: "Doing" })], ["f:2", frame(inside("f:1"))],
      ["a:1", rect({ ...inside("f:1"), fill: "ok" })], ["a:2", rect({ ...inside("f:1"), fill: "progress" })],
      ["a:3", rect({ ...inside("f:2"), fill: "ok" })], ["t:1", rect({ ...inside("f:1"), kind: "text", fill: "none" })],
      ["a:4", rect()],
    ]);
    const t = talliesOf(doc);
    expect(t.get(id("f:1"))).toEqual({ total: 3, parts: [{ fill: "ok", n: 2 }, { fill: "progress", n: 1 }] });
    expect(t.get(id("f:2"))).toEqual({ total: 1, parts: [{ fill: "ok", n: 1 }] });
  });

  it("leaves out empty frames and survives a parent chain that runs in a circle", () => {
    expect(talliesOf(docOf([["f:1", frame()]])).size).toBe(0);
    const ring = docOf([["f:1", frame(inside("f:2"))], ["f:2", frame(inside("f:1"))], ["a:1", rect(inside("f:1"))]]);
    expect(talliesOf(ring).get(id("f:1"))?.total).toBe(1);
  });

  it("pulses up and back down, then rests", () => {
    expect(tallyPulse(0)).toBe(0);
    expect(tallyPulse(TALLY_PULSE_MS * 0.25)).toBeCloseTo(1);
    expect(tallyPulse(TALLY_PULSE_MS * 0.6)).toBeGreaterThan(0);
    expect(tallyPulse(TALLY_PULSE_MS)).toBe(0);
    expect(tallyPulse(-5)).toBe(0);
  });

  it("writes the count after the frame's name, with a colour bar only for more than one colour", () => {
    const doc = docOf([["f:1", frame({ text: "Doing" })], ["a:1", rect(inside("f:1"))]]), layout = new Layout(doc);
    const paint = (tally?: ShownTally) => {
      const r = recorder();
      draw(r.g, sceneOf(layout, tally ? { tallies: new Map([[id("f:1"), tally]]) } : {}), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
      return r.calls;
    };
    const texts = (calls: { op: string; args: unknown[] }[]) => calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(texts(paint())).not.toContain("7");
    const one = paint({ total: 7, parts: [{ fill: "ok", n: 7 }], pulse: 0 });
    expect(texts(one)).toContain("7");
    expect(one.some((c) => c.op === "fillRect" && c.args[3] === 4)).toBe(false);
    const two = paint({ total: 7, parts: [{ fill: "ok", n: 4 }, { fill: "progress", n: 3 }], pulse: 0 });
    expect(two.filter((c) => c.op === "fillRect" && c.args[3] === 4).length).toBe(2);
    const pulsing = paint({ total: 7, parts: [{ fill: "ok", n: 7 }], pulse: 1 });
    expect(pulsing.some((c) => c.op === "=fillStyle" && c.args[0] === FIXED_PALETTE.accent)).toBe(true);
  });
});
