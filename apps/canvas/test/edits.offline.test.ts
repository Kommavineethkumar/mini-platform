// A board without a connection (edits.ts): what a person does there is a step like any other. It waits on the device, Undo takes it
// back, and once the connection is there the board is the same for everyone.
import { describe, expect, it, vi } from "vitest";
import { frameAroundOps } from "../src/framing";
import { removeOps, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { boardNet, settle, type BoardPerson } from "./boardNet";
import { rect } from "./fixtures/boards";

const A = "me1:1" as ShapeId, B = "me1:2" as ShapeId, F = "me1:3" as ShapeId;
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
