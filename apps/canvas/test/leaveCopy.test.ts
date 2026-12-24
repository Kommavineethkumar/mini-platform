// Alt held while dragging leaves a copy (leaveCopy.ts, tools.ts): what the drag writes and when, where the copy lands, and
// what is drawn meanwhile.
import { describe, expect, it } from "vitest";
import { copyInHand, leaveCopyOps } from "../src/leaveCopy";
import { transact, type Doc, type Shape, type ShapeId } from "../src/model";
import { createSnapper } from "../src/snap";
import { Layout } from "../src/spatial";
import { step, WRITE_EVERY_MS, type Ctx, type Effect, type Input, type Mode } from "../src/tools";
import { connector, rect } from "./fixtures/boards";

const [A, B, L, F] = ["a:1", "a:2", "a:3", "a:4"] as [ShapeId, ShapeId, ShapeId, ShapeId];
const ids = () => { let n = 0; return () => `n:${++n}` as ShapeId; };
const move = (x: number, y: number, alt?: boolean): Input => ({ type: "move", at: { x, y }, screen: { x, y }, ...(alt === undefined ? {} : { alt }) });
const down: Input = { type: "down", at: { x: 0, y: 0 }, screen: { x: 0, y: 0 }, hit: A, handle: null, shift: false, pan: false };
/** Runs a gesture, each input `ms` after the one before, and gives every effect in order. */
function run(inputs: Input[], ms = 1): { mode: Mode; effects: Effect[] } {
  let mode: Mode = { kind: "idle" }, now = 0;
  const effects: Effect[] = [];
  for (const e of inputs) {
    now += ms;
    const ctx: Ctx = { tool: "select", selection: [A], viewport: { x: 0, y: 0, zoom: 1 }, now, readOnly: false, rectOf: () => undefined, within: () => [] };
    const r = step(mode, e, ctx);
    mode = r.mode; effects.push(...r.effects);
  }
  return { mode, effects };
}
const written = (effects: Effect[]) => effects.filter((e) => e.type === "move" || e.type === "copy");

describe("the drag", () => {
  it("writes nothing while Alt is held, however long it takes, and one copy when let go", () => {
    expect(written(run([down, move(40, 0, true), move(80, 10, true), { type: "up" }], WRITE_EVERY_MS).effects)).toEqual([{ type: "copy", ids: [A], dx: 80, dy: 10 }]);
  });

  it("goes by whether Alt is held at the end, and puts back what it had already moved", () => {
    const late = run([down, move(40, 0), move(60, 0), move(90, 0, true), { type: "up" }], WRITE_EVERY_MS).effects;
    const moves = late.filter((e) => e.type === "move");
    expect(moves.reduce((n, e) => n + (e.type === "move" ? e.dx : 0), 0)).toBe(0);
    expect(moves.every((e) => e.type === "move" && !e.final)).toBe(true);
    expect(late.at(-1)).toEqual({ type: "copy", ids: [A], dx: 90, dy: 0 });
    // Everyone else sees the shapes back in place, not half way.
    expect(late.filter((e) => e.type === "live").at(-1)).toEqual({ type: "live", live: null });
    const gone = run([down, move(40, 0, true), move(50, 0, false), { type: "up" }]).effects;
    expect(written(gone)).toEqual([{ type: "move", ids: [A], dx: 50, dy: 0, final: true }]);
  });

  it("leaves nothing on Escape, or on a press that did not move", () => {
    expect(written(run([down, move(40, 0, true), { type: "cancel" }]).effects)).toEqual([{ type: "copy", ids: [A], dx: 0, dy: 0 }]);
    expect(written(run([down, move(1, 0, true), { type: "up" }]).effects)).toEqual([]);
  });

  it("lines the copy up with the shape it came from", () => {
    const layout = new Layout(new Map<ShapeId, Shape>([[A, rect({ x: 3, y: 3 })]])), snap = createSnapper().bind(layout, 1, "all");
    expect(snap.move([A], 200, 4, true).dy).toBe(0);
  });
});

describe("the copy", () => {
  const doc = (): Doc => new Map<ShapeId, Shape>([
    [A, rect({ parent: { id: "root", pos: "A" }, text: "A" })],
    [B, rect({ parent: { id: "root", pos: "B" }, x: 200, text: "B" })],
    [L, connector({ parent: { id: "root", pos: "C" }, from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } })],
    [F, rect({ kind: "frame", parent: { id: "root", pos: "D" }, x: 1000, w: 400, h: 400 })],
  ]);

  it("goes where the drag ended, in the frame there, and the shapes stay", () => {
    const was = doc(), { ops, ids: made } = leaveCopyOps(new Layout(was), [A], ids(), 1100, 100), now = new Layout(transact(was, ops).doc);
    expect(ops).toHaveLength(1);
    expect(now.doc.get(A)).toEqual(was.get(A));
    expect(now.doc.get(made[0] as ShapeId)).toMatchObject({ text: "A", parent: { id: F }, x: 100, y: 100 });
    expect(now.bounds(made[0] as ShapeId)).toMatchObject({ x: 1100, y: 100 });
  });

  it("takes the line between two shapes along, and leaves a line to one that stays", () => {
    const layout = new Layout(doc());
    expect(leaveCopyOps(layout, [A, B], ids(), 0, 300).ops).toHaveLength(3);
    expect(leaveCopyOps(layout, [A], ids(), 0, 300).ops).toHaveLength(1);
  });

  it("of a frame goes beside it, not into it, with what it holds", () => {
    const was = new Map(doc()).set(A, rect({ parent: { id: F, pos: "A" }, x: 20, y: 20 }));
    const { ops, ids: made } = leaveCopyOps(new Layout(was), [F], ids(), 60, 60), now = transact(was, ops).doc;
    expect(now.get(made[0] as ShapeId)?.parent.id).toBe("root");
    expect([...now.values()].filter((s) => s.parent.id === made[0])).toHaveLength(1);
  });

  it("out of a frame leaves the frame", () => {
    const was = new Map(doc()).set(A, rect({ parent: { id: F, pos: "A" }, x: 20, y: 20 }));
    const { ops, ids: made } = leaveCopyOps(new Layout(was), [A], ids(), 0, 900);
    expect(transact(was, ops).doc.get(made[0] as ShapeId)).toMatchObject({ parent: { id: "root" }, x: 1020, y: 920 });
  });

  it("is drawn where the hand has it, with only the lines that come along", () => {
    const layout = new Layout(doc()), one = copyInHand(layout, [A], 50, 60), two = copyInHand(layout, [A, B], 50, 60);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ m: [1, 0, 0, 1, 50, 60] });
    expect(two.map((g) => "line" in g)).toEqual([false, false, true]);
  });
});
