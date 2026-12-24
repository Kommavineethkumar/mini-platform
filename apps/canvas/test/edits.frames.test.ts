// A frame put round shapes and taken off again, through the board's own history and a real room (edits.ts, framing.ts):
// each is one step, and Undo and Redo go all the way both times. The room refuses to delete a frame that still holds
// something, so what leaves it is written first.
import { describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { personalCollabScope } from "@mini/types";
import { readRoom, type CanvasRoom } from "../src/collab";
import { copyOps } from "../src/duplicate";
import { boardEdits } from "../src/edits";
import { frameAroundOps, unframeOps } from "../src/framing";
import { validShape, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { rect } from "./fixtures/boards";

const A = "me1:1" as ShapeId, B = "me1:2" as ShapeId, F = "me1:3" as ShapeId;
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

async function open() {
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
  // As a board is once it has been opened: the marker that says every place is relative to its frame, then the shapes.
  await room.batch(copyOps(new Map<ShapeId, Shape>([[A, rect()], [B, rect({ x: 300, parent: { id: "root", pos: "W" } })]])));
  const failed = vi.fn(), doc = () => readRoom(room).doc;
  const edits = boardEdits(room, { doc, roomFor: () => true, current: () => true, changed: () => {}, failed, incomplete: failed });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const kinds = () => [...doc()].map(([id, s]) => `${id} in ${s.parent.id}`).sort();
  return { room, edits, doc, failed, settle, kinds };
}
const FREE = [`${A} in root`, `${B} in root`], HELD = [`${A} in ${F}`, `${B} in ${F}`, `${F} in root`];

describe("a frame round shapes, through the board's history", () => {
  it("goes on, comes off with Undo, and goes on again with Redo", async () => {
    const b = await open();
    expect(b.edits.commit(frameAroundOps(new Layout(b.doc()), [A, B], F) ?? [])).toBe(true);
    await b.settle();
    expect(b.kinds()).toEqual(HELD);
    b.edits.travel("undo");
    await b.settle();
    expect(b.kinds()).toEqual(FREE);
    b.edits.travel("redo");
    await b.settle();
    expect(b.kinds()).toEqual(HELD);
    expect(b.failed).not.toHaveBeenCalled();
    b.room.close();
  });

  it("is taken off in one step, which Undo takes back", async () => {
    const b = await open();
    b.edits.commit(frameAroundOps(new Layout(b.doc()), [A, B], F) ?? []);
    await b.settle();
    expect(b.edits.commit(unframeOps(new Layout(b.doc()), F).ops)).toBe(true);
    await b.settle();
    expect(b.kinds()).toEqual(FREE);
    b.edits.travel("undo");
    await b.settle();
    expect(b.kinds()).toEqual(HELD);
    expect(b.failed).not.toHaveBeenCalled();
    b.room.close();
  });
});
