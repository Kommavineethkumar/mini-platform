// A board without a connection (edits.ts): what a person does there is a step like any other. It waits on the device, Undo takes it
// back, and once the connection is there the board is the same for everyone.
import { describe, expect, it, vi } from "vitest";
import { frameAroundOps } from "../src/framing";
import { removeOps, type BoxShape, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { boardNet, settle, type BoardPerson } from "./boardNet";
import { rect } from "./fixtures/boards";

const A = "me1:1" as ShapeId, B = "me1:2" as ShapeId, F = "me1:3" as ShapeId, C = "me1:4" as ShapeId;
const add = (id: ShapeId, o = {}): DocOp => ({ op: "create", id, shape: rect(o) });
const change = (id: ShapeId, patch: Partial<Shape>): DocOp => ({ op: "update", id, patch });
const remove = (p: BoardPerson, ...ids: ShapeId[]) => { const l = new Layout(p.doc()); return removeOps(l.doc, l.tree, ids); };

async function two() {
  const net = boardNet(), asha = await net.join("asha"), ben = await net.join("ben");
  const quiet = () => { for (const p of [asha, ben]) { expect(p.failed).not.toHaveBeenCalled(); expect(p.incomplete).not.toHaveBeenCalled(); } };
  return { net, asha, ben, quiet };
}

describe("edits made without a connection", () => {
  it("Undo and Redo take them back and make them again, and only what is left is sent", async () => {
    const { net, asha, ben, quiet } = await two();
    asha.edits.commit([add(A)]); await settle();
    await asha.offline();
    asha.edits.commit([change(A, { x: 40 })]); await settle();
    asha.edits.commit([change(A, { x: 90 })]); await settle();
    expect(asha.steps).toEqual({ undo: 3, redo: 0 });
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().get(A)).toMatchObject({ x: 40 });
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().get(A)).toMatchObject({ x: 0 });
    asha.edits.travel("redo"); await settle();
    await asha.back();
    expect(ben.doc().get(A)).toMatchObject({ x: 40 });
    expect(net.doc().get(A)).toMatchObject({ x: 40 });
    // The steps are still good once it was sent.
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().get(A)).toMatchObject({ x: 0 });
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().size).toBe(0);
    quiet();
  });

  it("something made there can be deleted there, and Undo brings it back", async () => {
    const { net, asha, ben, quiet } = await two();
    await asha.offline();
    asha.edits.commit([add(A, { text: "Venue" })]); await settle();
    expect(asha.edits.commit(remove(asha, A))).toBe(true); await settle();
    expect(asha.doc().size).toBe(0);
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().get(A)).toMatchObject({ text: "Venue" });
    await asha.back();
    expect(net.doc().get(A)).toMatchObject({ text: "Venue" });
    expect(ben.doc()).toEqual(asha.doc());
    quiet();
  });

  it("deleting a frame takes the frame too, and Undo brings it back with what it held", async () => {
    const { net, asha, ben, quiet } = await two();
    asha.edits.commit([add(A), add(B, { x: 300 })]); await settle();
    asha.edits.commit(frameAroundOps(new Layout(asha.doc()), [A, B], F) ?? []); await settle();
    const whole = asha.doc();
    await asha.offline();
    asha.edits.commit(remove(asha, F)); await settle();
    expect([...asha.doc().keys()]).toEqual([]);
    asha.edits.travel("undo"); await settle();
    expect(asha.doc()).toEqual(whole);
    asha.edits.travel("redo"); await settle();
    await asha.back();
    expect(net.doc().size).toBe(0);
    expect(ben.doc().size).toBe(0);
    quiet();
  });

  it("a shape and then its frame, deleted one after the other, come back one after the other", async () => {
    const { net, asha, ben, quiet } = await two();
    asha.edits.commit([add(A), add(B, { x: 300 })]); await settle();
    asha.edits.commit(frameAroundOps(new Layout(asha.doc()), [A, B], F) ?? []); await settle();
    const whole = asha.doc();
    await asha.offline();
    asha.edits.commit(remove(asha, A)); await settle();
    asha.edits.commit(remove(asha, F)); await settle();
    expect(asha.doc().size).toBe(0);
    asha.edits.travel("undo"); await settle();
    asha.edits.travel("undo"); await settle();
    quiet();
    expect(asha.doc()).toEqual(whole);
    await asha.back();
    expect(net.doc()).toEqual(whole);
    expect(ben.doc()).toEqual(whole);
  });

  it("a frame put round shapes there goes on whole", async () => {
    const { net, asha, ben, quiet } = await two();
    await asha.offline();
    asha.edits.commit([add(A), add(B, { x: 300 })]); await settle();
    asha.edits.commit(frameAroundOps(new Layout(asha.doc()), [A, B], F) ?? []); await settle();
    expect(asha.doc().get(A)?.parent.id).toBe(F);
    await asha.back();
    expect(net.doc()).toEqual(asha.doc());
    expect(ben.doc()).toEqual(asha.doc());
    quiet();
  });

  it("whoever waits for an answer hears that it is kept here, and that it is confirmed once there is a connection", async () => {
    const { net, asha } = await two(), receipt = vi.fn();
    expect(await asha.edits.commitConfirmed([add(A)])).toBe("confirmed");
    await asha.offline();
    expect(await asha.edits.commitConfirmed([change(A, { x: 40 })])).toBe("waiting");
    asha.edits.commit([add(B)], false, receipt); await settle();
    expect(receipt).toHaveBeenCalledWith({ confirmed: 0, waiting: 1, total: 1 });
    await asha.back();
    expect(net.doc().get(A)).toMatchObject({ x: 40 });
    expect(await asha.edits.commitConfirmed([change(A, { x: 60 })])).toBe("confirmed");
  });

  it("Undo leaves what a teammate changed since", async () => {
    const { asha, ben } = await two();
    asha.edits.commit([add(A)]); await settle();
    await asha.offline();
    asha.edits.commit([change(A, { x: 40 })]); await settle();
    ben.edits.commit([change(A, { x: 500 })]); await settle();
    await asha.back();
    expect(asha.doc().get(A)).toMatchObject({ x: 500 });
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().get(A)).toMatchObject({ x: 500 });
    expect(asha.failed).toHaveBeenCalledTimes(1);
  });

  it("Undo of something made there does not take it away once a teammate has worked on it", async () => {
    const { asha, ben } = await two();
    await asha.offline();
    asha.edits.commit([add(A)]); await settle();
    await asha.back();
    ben.edits.commit([change(A, { text: "Ben's words" })]); await settle();
    asha.edits.travel("undo"); await settle();
    expect(ben.doc().get(A)).toMatchObject({ text: "Ben's words" });
  });
});

describe("two quick changes to one shape without a connection", () => {
  it("are both kept, with no word of a change that was not confirmed, and Undo takes them back one by one", async () => {
    const { net, asha, ben, quiet } = await two();
    asha.edits.commit([add(A, { x: 900 })]); await settle();
    await asha.offline();
    // The second one comes before the first has been put away on the device, as with an arrow key held down.
    const said = await Promise.all([asha.edits.commitConfirmed([change(A, { x: 1000 })]), asha.edits.commitConfirmed([change(A, { y: 50 })])]);
    expect(said).toEqual(["waiting", "waiting"]);
    expect(asha.steps).toEqual({ undo: 3, redo: 0 });
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().get(A)).toMatchObject({ x: 1000, y: 0 });
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().get(A)).toMatchObject({ x: 900, y: 0 });
    asha.edits.travel("redo"); await settle();
    await asha.back(); await settle(30);
    expect(net.doc().get(A)).toMatchObject({ x: 1000, y: 0 });
    expect(ben.doc()).toEqual(net.doc());
    quiet();
  });
});

describe("a change made while a frame is still being saved", () => {
  const frame = async () => {
    const t = await two();
    t.asha.edits.commit([add(A), add(B, { x: 300 }), add(C, { x: 900 })]); await settle();
    t.asha.edits.commit(frameAroundOps(new Layout(t.asha.doc()), [A, B], F) ?? []); await settle();
    return t;
  };
  const moveC = (x: number): DocOp => ({ op: "update", id: C, patch: { x } as Partial<BoxShape> });

  it.each(["with", "without"])("is made right after it, %s a connection, and Undo takes both back one by one", async (how) => {
    const { net, asha, ben, quiet } = await frame();
    if (how === "without") await asha.offline();
    expect(asha.edits.commit(remove(asha, F))).toBe(true);
    // At once, as a person does who goes on working: none of these is turned away.
    expect(asha.edits.commit([moveC(1000)])).toBe(true);
    const said = asha.edits.commitConfirmed([{ op: "update", id: C, patch: { text: "Next" } as Partial<BoxShape> }]);
    expect(await said).toBe(how === "with" ? "confirmed" : "waiting");
    expect([...asha.doc()]).toMatchObject([[C, { x: 1000, text: "Next" }]]);
    for (const x of [1000, 900]) {
      asha.edits.travel("undo"); await settle();
      expect(asha.doc().get(C)).toMatchObject({ x });
      expect((asha.doc().get(C) as BoxShape).text).toBeUndefined();
    }
    asha.edits.travel("undo"); await settle();
    expect(asha.doc().size).toBe(4);
    if (how === "without") await asha.back();
    await settle(30);
    expect(ben.doc()).toEqual(net.doc()); expect(asha.doc()).toEqual(net.doc());
    quiet();
  });

  it("is taken back by an Undo that was pressed at once, and the frame stays deleted", async () => {
    const { net, asha, quiet } = await frame();
    asha.edits.commit(remove(asha, F)); asha.edits.commit([moveC(1000)]); asha.edits.travel("undo");
    await settle(40);
    expect([...net.doc()]).toMatchObject([[C, { x: 900 }]]);
    quiet();
  });
});
