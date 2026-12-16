// Passing paper's Copy in Canvas (src/duplicate.ts): a duplicate is a new board on this device with every shape of the open one,
// in frame-relative coordinates; only a copy this view made, still unchanged, is ever emptied on the shell's discard. The rooms are
// the SDK's real personal rooms over a fake `mini.kv`.
import { describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { personalCollabScope } from "@mini/types";
import { boardOf, copyOps, copyTitle, fingerprint, makeCanvasDuplicate, newBoardName, COPY_PREFIX, type DuplicateDeps } from "../src/duplicate";
import { readRoom, type CanvasRoom, type Coords } from "../src/collab";
import { validShape, type BoxShape as Shape, type ShapeId } from "../src/model";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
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
}
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

function setup(over: Partial<DuplicateDeps> = {}) {
  const kv = fakeKv();
  const scope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const open = vi.fn((name: string) => createCollabRoom<Shape, Coords>(host, name, { validate: validShape, scope: "personal" }) as Promise<CanvasRoom>);
  const doc = new Map<ShapeId, Shape>([
    ["me1:1" as ShapeId, { kind: "frame", parent: { id: "root", pos: "V" }, x: 10, y: 10, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral" } as Shape],
    ["me1:2" as ShapeId, rect({ parent: { id: "me1:1" as ShapeId, pos: "V" }, x: 20, y: 30 })],
  ]);
  let n = 0;
  const deps: DuplicateDeps = { refusal: () => null, source: () => ({ doc, label: "Design" }), open, ...over };
  return { kv, open, doc, deps, dup: makeCanvasDuplicate(() => deps, () => `${COPY_PREFIX}t${++n}`) };
}

describe("copy boards", () => {
  it("opens only a well-formed copy board from view params", () => {
    expect(boardOf({ board: "canvas.copy.abc" })).toBe("canvas.copy.abc");
    expect(boardOf({ board: "canvas" })).toBeNull();
    expect(boardOf({ board: "canvas.copy." })).toBeNull();
    expect(boardOf({ board: "canvas.copy.ABC" })).toBeNull();
    expect(boardOf({ board: `canvas.copy.${"a".repeat(60)}` })).toBeNull();
    expect(boardOf({ chat: true })).toBeNull();
    expect(boardOf(null)).toBeNull();
  });

  it("names a copy inside the room name rule and the title limit", () => {
    expect(boardOf({ board: newBoardName(() => "3F2A-B9c1-uuid") })).toBe("canvas.copy.3f2a-b9c1-uuid");
    expect(boardOf({ board: newBoardName() })).not.toBeNull();
    expect(copyTitle("Design")).toBe("Copy of Design");
    expect(copyTitle(undefined)).toBe("Copy of the board");
    expect(copyTitle("x".repeat(300)).length).toBeLessThanOrEqual(120);
    // The cut lands inside the emoji's surrogate pair: no half character is left in the title.
    const cut = copyTitle(`${"x".repeat(110)}\u{1F600}${"y".repeat(20)}`);
    expect(cut).toBe(`Copy of ${"x".repeat(110)}…`);
  });

  it("writes the marker first and reads the same whatever the field order", () => {
    const a = new Map<ShapeId, Shape>([["me1:2" as ShapeId, rect()]]);
    expect(copyOps(a)[0]).toEqual({ op: "arr", key: "coords", value: { relativeAfter: 0 } });
    const r = rect(), back = Object.fromEntries(Object.entries(r).reverse()) as unknown as Shape;
    const reordered = new Map<ShapeId, Shape>([["me1:2" as ShapeId, { ...back, parent: { pos: "V", id: "root" } } as Shape]]);
    expect(fingerprint(reordered)).toBe(fingerprint(a));
  });
});

describe("a duplicate for Passing paper", () => {
  it("makes a new board on this device with every shape and answers the params that open it", async () => {
    const { dup, open, doc } = setup();
    expect(await dup.duplicate({ params: {} })).toEqual({ params: { board: "canvas.copy.t1" }, title: "Copy of Design" });
    const room = await open("canvas.copy.t1");
    expect(room.scope.kind).toBe("personal");
    expect(readRoom(room).doc).toEqual(doc);
    room.close();
  });

  it("makes nothing for an empty board, a board still opening, or no board", async () => {
    const empty = setup({ source: () => ({ doc: new Map(), label: "Design" }) });
    expect(await empty.dup.duplicate({ params: null })).toBeNull();
    const opening = setup({ refusal: () => "The board is still opening." });
    expect(await opening.dup.duplicate({ params: null })).toBeNull();
    const none = setup({ source: () => null });
    expect(await none.dup.duplicate({ params: null })).toBeNull();
    expect(empty.open).not.toHaveBeenCalled();
    expect(opening.open).not.toHaveBeenCalled();
  });

  it("empties the copy on discard only while it is unchanged", async () => {
    const { dup, open } = setup();
    const a = await dup.duplicate({ params: null });
    const room = await open("canvas.copy.t1");
    const before = room.get("me1:2")?.value as Shape;
    await room.update("me1:2", { ...before, x: 99 });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It was changed after it was made, so it stays." });
    await room.update("me1:2", before);
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    room.close();
    const after = await open("canvas.copy.t1");
    expect(after.entries()).toHaveLength(0);
    after.close();
  });

  it("does not treat an edit arriving before the copy reply as original copy content", async () => {
    const { dup, deps, open } = setup();
    const edit = rect({ x: 999 });
    deps.open = async name => {
      const room = await open(name);
      const batch = room.batch.bind(room);
      if (open.mock.calls.length === 1) vi.spyOn(room, "batch").mockImplementationOnce(async ops => {
        await batch(ops);
        await room.update("editor:1", edit);
      });
      return room;
    };

    const copy = await dup.duplicate({ params: null });
    expect(copy?.params).toEqual({ board: "canvas.copy.t1" });
    expect(await dup.discard({ params: copy?.params ?? null })).toEqual({
      deleted: false, reason: "It was changed after it was made, so it stays.",
    });
    const after = await open("canvas.copy.t1");
    try {
      expect(after.get("editor:1")?.value).toEqual(edit);
      expect(after.entries()).toHaveLength(3);
    } finally { after.close(); }
  });

  it("never empties a board it did not make, the shared board, or the same copy twice", async () => {
    const { dup } = setup();
    expect(await dup.discard({ params: { board: "canvas.copy.other" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: { board: "canvas" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: null })).toMatchObject({ deleted: false });
    const a = await dup.duplicate({ params: null });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
  });
});
