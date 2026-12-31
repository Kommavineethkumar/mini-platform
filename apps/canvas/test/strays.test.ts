// What is put into a frame that somebody deletes at that moment, or while its writer has no connection, stays where it was seen
// (strays.ts); and Undo of a frame a teammate has put something in keeps the frame, and does not stand in the way of earlier steps.
import { describe, expect, it, vi } from "vitest";
import { moveOps, removeOps, type BoxShape, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { boardNet, settle, type BoardPerson } from "./boardNet";
import { connector, rect } from "./fixtures/boards";

const F = "seed1:1" as ShapeId, S = "seed1:2" as ShapeId, T = "seed1:3" as ShapeId, L = "seed1:4" as ShapeId;
const FRAME = rect({ kind: "frame", x: 1000, y: 500, w: 400, h: 400 });
const create = (id: ShapeId, shape: Shape = rect()): DocOp => ({ op: "create", id, shape });
const take = (p: BoardPerson, id: ShapeId) => { const l = new Layout(p.doc()); p.edits.commit(removeOps(l.doc, l.tree, [id])); };
const into = (x: number, y: number): DocOp => ({ op: "update", id: S, patch: { parent: { id: F, pos: "V" }, x, y } as Partial<BoxShape> });

async function two() {
  const net = boardNet(), asha = await net.join("asha"), ben = await net.join("ben");
  asha.edits.commit([create(F, FRAME), create(S, rect({ x: 1200, y: 100 }))]); await settle();
  return { net, asha, ben };
}

describe("a shape in a frame that has gone", () => {
  it("dropped there as a teammate deletes the frame, stays where it was dropped", async () => {
    const { net, asha, ben } = await two();
    ben.hold(); asha.hold();
    take(asha, F); await settle();
    ben.edits.commit([into(20, 30)]); await settle();
    ben.release(); asha.release();
    await vi.waitFor(() => expect(net.doc().get(S)).toMatchObject({ parent: { id: "root" }, x: 1020, y: 530 }));
    await settle(30);
    expect(ben.doc()).toEqual(net.doc()); expect(asha.doc()).toEqual(net.doc());
    // It is no step of anyone's Undo: Asha's brings the frame back.
    asha.edits.travel("undo"); await settle();
    expect(net.doc().get(F)).toMatchObject({ x: 1000, y: 500 });
  });

  it("made there without a connection, stays where it was made, a line's free ends too", async () => {
    const { net, asha, ben } = await two();
    await ben.offline();
    ben.edits.commit([create(T, rect({ parent: { id: F, pos: "V" }, x: 5, y: 6, rot: 0.5 }))]); await settle();
    ben.edits.commit([create(L, connector({ parent: { id: F, pos: "W" }, from: { x: 1, y: 2 }, to: { shape: T, side: "auto" } }))]); await settle();
    take(asha, F); await settle();
    await ben.back();
    await vi.waitFor(() => expect(net.doc().get(T)).toMatchObject({ parent: { id: "root" }, x: 1005, y: 506, rot: 0.5 }));
    expect(net.doc().get(L)).toMatchObject({ parent: { id: "root" }, from: { x: 1001, y: 502 }, to: { shape: T } });
  });
});

describe("two frames put into each other at the same moment", () => {
  const G = "seed1:5" as ShapeId;
  const put = (p: BoardPerson, id: ShapeId, dx: number) => p.edits.commit(moveOps(new Layout(p.doc()), [id], dx, 20, true));
  const at = (p: BoardPerson, id: ShapeId) => { const m = new Layout(p.doc()).transform(id); return m && [m[4], m[5]]; };
  /** F at 1000, 500 with a shape in it, and G as large at 2000, 500. */
  const frames = async () => {
    const t = await two();
    t.asha.edits.commit([create(G, { ...FRAME, x: 2000 }), create(T, rect({ parent: { id: F, pos: "V" }, x: 5, y: 6 }))]); await settle();
    return t;
  };

  it("stay on the board: the one put away last is where it was dropped, with the other in it", async () => {
    const { net, asha, ben } = await frames();
    asha.hold(); ben.hold();
    put(asha, F, 1050); await settle();
    put(ben, G, -950); await settle();
    asha.release(); ben.release();
    await vi.waitFor(() => expect(net.doc().get(G)).toMatchObject({ parent: { id: "root" }, x: 1050, y: 520 }));
    await settle(30);
    expect(net.doc().get(F)).toMatchObject({ parent: { id: G }, x: 50, y: 20 });
    for (const p of [asha, ben]) { expect(p.doc()).toEqual(net.doc()); expect(at(p, T)).toEqual([1105, 546]); }
    // Ben's Undo still takes back what he did.
    ben.edits.travel("undo"); await settle();
    expect(net.doc().get(G)).toMatchObject({ parent: { id: "root" }, x: 2000, y: 500 });
  });

  it("also when one was put there without a connection", async () => {
    const { net, asha, ben } = await frames();
    await ben.offline();
    put(ben, G, -950); await settle();
    put(asha, F, 1050); await settle();
    await ben.back();
    await vi.waitFor(() => expect(net.doc().get(G)).toMatchObject({ parent: { id: "root" }, x: 1050, y: 520 }));
    await settle(30);
    expect(asha.doc()).toEqual(net.doc()); expect(ben.doc()).toEqual(net.doc());
  });
});

describe("a line whose shape has gone", () => {
  const line = (): DocOp => create(L, connector({ from: { shape: S, side: "auto" }, to: { shape: T, side: "auto" } }));

  it("goes when the shape's maker takes the shape back with Undo, and Redo brings both", async () => {
    const { net, asha, ben } = await two();
    asha.edits.commit([create(T)]); await settle();
    ben.edits.commit([line()]); await settle();
    asha.edits.travel("undo");
    await vi.waitFor(() => expect([...net.doc().keys()].sort()).toEqual([F, S]));
    await settle();
    asha.edits.travel("redo"); await settle();
    expect(net.doc().get(L)).toMatchObject({ from: { shape: S }, to: { shape: T } });
    expect(ben.doc()).toEqual(net.doc());
    expect(asha.failed).not.toHaveBeenCalled();
  });

  it("joined as a teammate deletes the shape, goes with it, and comes back with it on Undo", async () => {
    const { net, asha, ben } = await two();
    asha.edits.commit([create(T)]); await settle();
    // Those who are here answer somebody new up to a second later.
    await vi.waitFor(() => expect(ben.room.presence().map((p) => p.name)).toEqual(["asha"]), { timeout: 4000 });
    asha.hold(); ben.hold();
    take(asha, S); await settle();
    ben.edits.commit([line()]); await settle();
    asha.release(); ben.release();
    await vi.waitFor(() => expect(net.doc().has(L)).toBe(false));
    await settle(30);
    expect([...ben.doc().keys()].sort()).toEqual([F, T]);
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().get(L)).toMatchObject({ from: { shape: S }, to: { shape: T } });
    expect(ben.doc()).toEqual(net.doc());
  });

  it("joined without a connection, goes once its writer is back, also when whoever deleted the shape has left", async () => {
    const { net, asha, ben } = await two();
    asha.edits.commit([create(T)]); await settle();
    await ben.offline();
    ben.edits.commit([line()]); await settle();
    take(asha, S); await settle();
    asha.room.close();
    await ben.back();
    await vi.waitFor(() => expect(net.doc().has(L)).toBe(false));
    await settle(30);
    expect(ben.doc()).toEqual(net.doc());
  });
});

describe("Undo of a frame that is in use", () => {
  it("keeps the frame once a teammate has put something in it, and the steps before it can still be undone", async () => {
    const net = boardNet(), asha = await net.join("asha"), ben = await net.join("ben");
    asha.edits.commit([create(S)]); await settle();
    asha.edits.commit([{ op: "update", id: S, patch: { text: "Venue" } }]); await settle();
    asha.edits.commit([create(F, FRAME)]); await settle();
    ben.edits.commit([create(T, rect({ parent: { id: F, pos: "V" }, x: 5, y: 6 }))]); await settle();
    asha.edits.travel("undo"); await settle();
    expect(asha.failed.mock.calls.map(([e]) => (e as Error).message)).toEqual(["Something was put in this frame since. The frame was kept."]);
    expect(ben.doc().has(F)).toBe(true);
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().get(S)?.text).toBeUndefined();
    expect(asha.failed).toHaveBeenCalledTimes(1);
  });
});

describe("somebody who closed Canvas without a connection", () => {
  it("finds what they put into a frame where they put it, though the frame was deleted and nobody else is there", async () => {
    const { net, asha, ben } = await two();
    await ben.offline();
    ben.edits.commit([create(T, rect({ parent: { id: F, pos: "V" }, x: 5, y: 6 }))]); await settle();
    ben.edits.commit([create(L, connector({ from: { shape: S, side: "auto" }, to: { x: 50, y: 60 } }))]); await settle();
    ben.close();
    take(asha, F); take(asha, S); await settle();
    asha.close();
    const again = await net.join("ben", ben.kv);
    await vi.waitFor(() => expect(net.doc().get(T)).toMatchObject({ parent: { id: "root" }, x: 1005, y: 506 }), { timeout: 5000 });
    // The line has nothing to join any more, and would be there and never be seen.
    await vi.waitFor(() => expect([...net.doc().keys()]).toEqual([T]), { timeout: 5000 });
    await vi.waitFor(async () => expect(await ben.kv.get("held")).toBeUndefined(), { timeout: 5000 });
    expect(again.doc()).toEqual(net.doc());
  });

  it("keeps nothing of it on the computer when their changes lean on nothing", async () => {
    const { ben } = await two();
    await ben.offline();
    ben.edits.commit([create(T)]); await settle();
    expect(await ben.kv.get("held")).toBeUndefined();
  });
});
