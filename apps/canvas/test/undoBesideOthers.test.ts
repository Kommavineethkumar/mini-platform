// A person's Undo on a board others are changing too (edits.ts): what nobody else touched goes back, what someone else changed since
// stays as they left it, and one shape of theirs does not hold back the rest of the step.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { personalCollabScope } from "@mini/types";
import { readRoom, type CanvasRoom } from "../src/collab";
import { copyOps } from "../src/duplicate";
import { boardEdits } from "../src/edits";
import { moveOps, removeOps, validShape, type Doc, type DocOp, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { connector, rect } from "./fixtures/boards";

const id = (n: number) => `me1:${n}` as ShapeId;
const A = id(1), B = id(2), C = id(3), F = id(4), L = id(5);
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const at = (pos: string, parent: ShapeId | "root" = "root") => ({ parent: { id: parent, pos } });
const rooms: CanvasRoom[] = [];
afterEach(() => { for (const r of rooms.splice(0)) r.close(); });

async function open(start: Iterable<[ShapeId, Shape]>) {
  const store = new Map<string, unknown>();
  const kv = {
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
  const scope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const room = (await createCollabRoom<Shape, never>(host, "canvas", { validate: validShape, scope: "personal" })) as unknown as CanvasRoom;
  rooms.push(room);
  await room.batch(copyOps(new Map(start)));
  const doc = (): Doc => readRoom(room).doc, failed = vi.fn(), kept = vi.fn(), steps = { undo: 0, redo: 0 };
  const edits = boardEdits(room, { doc, roomFor: () => true, current: () => true, changed: (undo, redo) => { steps.undo = undo; steps.redo = redo; }, failed, incomplete: failed, kept });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const did = async (ops: DocOp[]) => { expect(edits.commit(ops)).toBe(true); await settle(); };
  const travel = async (dir: "undo" | "redo") => { edits.travel(dir); await settle(); };
  /** Someone else's change, which this person's history knows nothing of. */
  const other = async (shape: ShapeId, patch: Record<string, unknown> | null) => {
    if (patch) await room.update(shape, { ...(doc().get(shape) as Shape), ...patch } as Shape); else await room.batch([{ op: "del", id: shape }]);
  };
  return { doc, failed, kept, steps, did, travel, other, layout: () => new Layout(doc()) };
}
const three = (): [ShapeId, Shape][] => [[A, rect(at("V"))], [B, rect({ ...at("W"), x: 200 })], [C, rect({ ...at("X"), x: 400 })]];
const xs = (doc: Doc) => [A, B, C].map((i) => (doc.get(i) as { x: number } | undefined)?.x);

describe("Undo beside other people's changes", () => {
  it("takes back a move of several shapes, but for the one someone moved on since", async () => {
    const b = await open(three());
    await b.did(moveOps(b.layout(), [A, B, C], 0, 50, false).concat([{ op: "update", id: A, patch: { x: 10 } }]));
    await b.other(B, { x: 900, y: 900 });
    await b.travel("undo");
    expect(b.doc().get(A)).toMatchObject({ x: 0, y: 0 });
    expect(b.doc().get(B)).toMatchObject({ x: 900, y: 900 });
    expect(b.doc().get(C)).toMatchObject({ x: 400, y: 0 });
    expect(b.kept).toHaveBeenCalledWith("undo", 1);
    expect(b.failed).not.toHaveBeenCalled();
    // The step is over: Redo has the two that went back, and the next Undo is the step before this one.
    expect(b.steps).toEqual({ undo: 0, redo: 1 });
    await b.travel("redo");
    expect(b.doc().get(A)).toMatchObject({ x: 10, y: 50 });
    expect(b.doc().get(B)).toMatchObject({ x: 900, y: 900 });
    expect(b.doc().get(C)).toMatchObject({ x: 400, y: 50 });
  });

  it("brings back what was deleted, but for the one someone brought back already", async () => {
    const b = await open(three());
    await b.did(removeOps(b.doc(), b.layout().tree, [A, B, C]));
    expect(b.doc().size).toBe(0);
    await b.other(B, rect({ ...at("W"), x: 777 }) as unknown as Record<string, unknown>);
    await b.travel("undo");
    expect(xs(b.doc())).toEqual([0, 777, 400]);
  });

  it("takes away what was pasted, but for the note someone wrote on, and the frame that holds it", async () => {
    const b = await open([]);
    await b.did([
      { op: "create", id: F, shape: rect({ kind: "frame", w: 500, h: 500, ...at("V") }) },
      { op: "create", id: A, shape: rect(at("V", F)) }, { op: "create", id: B, shape: rect({ ...at("W", F), x: 200 }) }, { op: "create", id: C, shape: rect({ ...at("W"), x: 900 }) },
    ]);
    await b.other(B, { text: "Asha's words" });
    await b.travel("undo");
    expect([...b.doc().keys()].sort()).toEqual([B, F]);
    expect(b.doc().get(B)).toMatchObject({ parent: { id: F }, text: "Asha's words", x: 200 });
  });

  it("keeps a frame someone put a note in, and Undo goes on to the step before it", async () => {
    const b = await open(three());
    await b.did([{ op: "update", id: A, patch: { x: 50 } }]);
    await b.did([{ op: "create", id: F, shape: rect({ kind: "frame", x: 1000, w: 500, h: 500, ...at("a") }) }]);
    await b.other(C, { ...at("V", F), x: 20 });
    await b.travel("undo");
    expect(b.doc().get(F)).toBeDefined();
    expect(b.doc().get(C)).toMatchObject({ parent: { id: F }, x: 20 });
    expect(b.failed).toHaveBeenCalledTimes(1);
    await b.travel("undo");
    expect(b.doc().get(A)).toMatchObject({ x: 0 });
  });

  it("does not put a shape back into a frame that is gone, where it would land in another place", async () => {
    const b = await open([[F, rect({ kind: "frame", x: 1000, y: 1000, w: 500, h: 500, ...at("V") })], [A, rect({ ...at("V", F), x: 20, y: 20 })], [B, rect(at("W"))]]);
    // Both are dragged at once, A out of the frame onto the board.
    await b.did([{ op: "update", id: A, patch: { parent: { id: "root", pos: "a" }, x: 600, y: 600 } }, { op: "update", id: B, patch: { x: 90 } }]);
    await b.other(F, null);
    await b.travel("undo");
    expect(b.doc().get(A)).toMatchObject({ parent: { id: "root" }, x: 600, y: 600 });
    expect(b.doc().get(B)).toMatchObject({ x: 0 });
  });

  it("goes on to the steps before one whose frame somebody removed, and takes that one once the frame is back", async () => {
    const frame = rect({ kind: "frame", x: 1000, w: 500, h: 500, ...at("V") });
    const b = await open([[F, frame], [A, rect(at("V", F))], [B, rect(at("W"))], [C, rect(at("X"))]]);
    await b.did([{ op: "update", id: B, patch: { x: 90 } }]);
    await b.did([{ op: "update", id: C, patch: { x: 70 } }]);
    await b.did([{ op: "update", id: A, patch: { text: "Mine" } }]);
    await b.did(removeOps(b.doc(), b.layout().tree, [A]));
    await b.other(F, null);
    await b.travel("undo");
    expect(b.failed).toHaveBeenCalledTimes(1);
    expect(String(b.failed.mock.calls[0]?.[0])).toContain("The original frame is missing");
    expect(b.doc().get(C)).toMatchObject({ x: 70 });
    // Said once: the next presses take back what was done before it.
    await b.travel("undo");
    expect(b.doc().get(C)).toMatchObject({ x: 0 });
    await b.travel("undo");
    expect(b.doc().get(B)).toMatchObject({ x: 0 });
    expect(b.failed).toHaveBeenCalledTimes(1);
    // Nothing else is left: the reason is said again, and nothing is lost.
    await b.travel("undo");
    expect(b.failed).toHaveBeenCalledTimes(2);
    expect(b.steps).toEqual({ undo: 2, redo: 2 });
    await b.other(F, frame as unknown as Record<string, unknown>);
    await b.travel("undo");
    expect(b.doc().get(A)).toMatchObject({ parent: { id: F }, text: "Mine" });
    await b.travel("undo");
    expect((b.doc().get(A) as { text?: string }).text ?? "").toBe("");
    expect(b.steps).toEqual({ undo: 0, redo: 4 });
  });

  it("does not bring back a line to a shape that is gone: nobody could see it, and it would count as a shape of the board", async () => {
    const b = await open([...three(), [L, connector({ ...at("c"), from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } })]]);
    await b.did(removeOps(b.doc(), b.layout().tree, [A]));
    expect(b.doc().has(L)).toBe(false);
    await b.other(B, null);
    await b.travel("undo");
    expect([...b.doc().keys()].sort()).toEqual([A, C]);
  });

  it("does not tie a line to a shape that is gone", async () => {
    const b = await open([...three(), [L, connector({ ...at("c"), from: { shape: A, side: "auto" }, to: { shape: B, side: "auto" } })]]);
    await b.did([{ op: "update", id: L, patch: { to: { shape: C, side: "auto" } } }, { op: "update", id: A, patch: { y: 40 } }]);
    await b.other(B, null);
    await b.travel("undo");
    expect(b.doc().get(L)).toMatchObject({ to: { shape: C } });
    expect(b.layout().path(L)).toBeDefined();
    expect(b.doc().get(A)).toMatchObject({ y: 0 });
  });
});
