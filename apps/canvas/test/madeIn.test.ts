// Everyone sees the made mark (Trail, Labs; src/madeIn.ts): the frame a Builder app was made from says so on the board itself,
// `madeIn: { app: "builder", name, at }`, checked strictly (frames only, no other key: no project, no person). A copy of the frame
// never carries it. When the board is not open here, Canvas writes the one field through its room opened once with presence off.
import { describe, expect, it, vi } from "vitest";
import { createCollabRoom, type CollabHost, type MiniCollab } from "@mini/sdk";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { duplicateOps } from "../src/connectorOps";
import { makeCanvasDuplicate, COPY_PREFIX } from "../src/duplicate";
import { copyOps as historyCopyOps } from "../src/history";
import { madeInName, madeInOf, madeInOps, markMadeOnce, withoutMadeIn } from "../src/madeIn";
import { transact, validMadeIn, validShape, type BoxShape as Shape, type Doc, type ShapeId } from "../src/model";
import { pieceOf } from "../src/pourBoard";
import { keepMade } from "../src/sketchMade";
import { Layout } from "../src/spatial";
import { INSTEP_KEY } from "../src/boardInStep";
import { TRAIL_BOOK_KEY } from "../src/trail";
import type { CanvasRoom, Coords } from "../src/collab";

const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const MADE = { app: "builder", name: "Tally", at: 5000 } as const;
const frame = (o: Partial<Shape> = {}): Shape => shape({ kind: "frame", w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally", ...o });
/** A frame made into Tally, a button in it, and a sticky beside it. */
const board = (): Map<ShapeId, Shape> => new Map<ShapeId, Shape>([
  ["f:1" as ShapeId, frame({ madeIn: { ...MADE } })],
  ["b:1" as ShapeId, shape({ parent: { id: "f:1" as ShapeId, pos: "V" }, x: 20, y: 20, text: "Add" })],
  ["s:1" as ShapeId, shape({ kind: "sticky", x: 500, w: 160, h: 160, fill: "progress", stroke: "none", text: "An idea" })],
]);

describe("the made mark in the board's doc", () => {
  it("is exactly {app, name, at}, on a frame only", () => {
    expect(validShape("f:1", frame({ madeIn: { ...MADE } }))).toBeNull();
    expect(validShape("f:1", frame({ madeIn: { ...MADE, name: "x".repeat(120) } }))).toBeNull();
    expect(validMadeIn(MADE)).toBe(true);
    // Not a frame: refused, as a connector carrying it is.
    expect(validShape("s:1", shape({ kind: "sticky", madeIn: { ...MADE } }))).toMatch(/made mark/);
    expect(validShape("r:1", shape({ madeIn: { ...MADE } }))).toMatch(/made mark/);
    const line = { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 9, y: 9 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", madeIn: { ...MADE } };
    expect(validShape("c:1", line)).toMatch(/connector has no madeIn/);
    // Anything else on it, or anything off about it, is refused: a project id or a person never rides along.
    for (const bad of [
      { ...MADE, project: "p1" }, { ...MADE, by: "Asha" }, { app: "builder", name: "Tally" }, { ...MADE, app: "creative" },
      { ...MADE, name: "" }, { ...MADE, name: " Tally" }, { ...MADE, name: "Tal\nly" }, { ...MADE, name: "Tal\u2028ly" },
      { ...MADE, name: "x".repeat(121) }, { ...MADE, name: 7 }, { ...MADE, at: -1 }, { ...MADE, at: Number.NaN }, { ...MADE, at: "5000" },
      [], null, "Tally",
    ]) {
      expect(validMadeIn(bad)).toBe(false);
      expect(validShape("f:1", frame({ madeIn: bad as never }))).toMatch(/made mark/);
    }
  });

  it("is written as one update on the frame; again only when the name changed; never on anything but a frame", () => {
    const plain = new Map(board());
    plain.set("f:1" as ShapeId, frame());
    const ops = madeInOps(plain, "f:1" as ShapeId, "  Tally\n", 5000.4);
    expect(ops).toEqual([{ op: "update", id: "f:1", patch: { madeIn: { app: "builder", name: "Tally", at: 5000 } } }]);
    const marked = transact(plain, ops).doc;
    expect(validShape("f:1", marked.get("f:1" as ShapeId))).toBeNull();
    expect(madeInOf(marked.get("f:1" as ShapeId))).toEqual(MADE);
    expect(madeInOps(marked, "f:1" as ShapeId, "Tally", 9000)).toEqual([]);
    expect(madeInOps(marked, "f:1" as ShapeId, "Tally 2", 9000)).toEqual([{ op: "update", id: "f:1", patch: { madeIn: { app: "builder", name: "Tally 2", at: 9000 } } }]);
    expect(madeInOps(marked, "s:1" as ShapeId, "Tally", 9000)).toEqual([]);
    expect(madeInOps(marked, "f:9" as ShapeId, "Tally", 9000)).toEqual([]);
    expect(madeInOps(plain, "f:1" as ShapeId, " \n ", 9000)).toEqual([]);
    // A long name is cut to one valid line.
    const long = madeInName(`${"word ".repeat(40)}`);
    expect(long.length).toBe(120);
    expect(long.endsWith("…")).toBe(true);
    expect(validMadeIn({ app: "builder", name: long, at: 1 })).toBe(true);
  });
});

describe("a copy of the frame does not carry the mark", () => {
  const w = (doc: Doc) => new Layout(doc);
  it("Duplicate and Pour leave it off the copy, and keep it on the frame", () => {
    const doc = board();
    let n = 0;
    const { ops } = duplicateOps(w(doc), ["f:1" as ShapeId], () => `n:${++n}` as ShapeId);
    const copyFrame = ops.find((op) => op.op === "create" && op.shape.kind === "frame");
    expect(copyFrame?.op === "create" && "madeIn" in copyFrame.shape).toBe(false);
    expect(ops).toHaveLength(2);
    const after = transact(doc, ops).doc;
    expect(madeInOf(after.get("f:1" as ShapeId))).toEqual(MADE);
    expect([...after.values()].filter((s) => madeInOf(s))).toHaveLength(1);
    const piece = pieceOf(w(doc), ["f:1" as ShapeId]);
    expect(piece?.shapes.some((s) => "madeIn" in s.shape)).toBe(false);
    expect(withoutMadeIn(frame())).toEqual(frame());
  });

  it("bringing the frame back from the board's history as a copy leaves it off", () => {
    const past = board();
    const live: Doc = new Map([...past].filter(([id]) => id === "s:1"));
    let n = 0;
    const { ops } = historyCopyOps(live, past, ["f:1" as ShapeId], () => `n:${++n}` as ShapeId);
    expect(ops.length).toBeGreaterThan(0);
    expect(ops.some((op) => op.op === "create" && "madeIn" in op.shape)).toBe(false);
  });

  it("a copy of the whole board holds the frame without it", async () => {
    const batches: unknown[] = [];
    const room = { entries: () => [], arrangement: () => ({}), batch: async (ops: unknown[]) => { batches.push(...ops); }, close: () => {} } as unknown as CanvasRoom;
    const dup = makeCanvasDuplicate(() => ({ refusal: () => null, source: () => ({ doc: board(), label: "Design" }), open: async () => room }), () => `${COPY_PREFIX}t1`);
    expect(await dup.duplicate({} as never)).toMatchObject({ params: { board: `${COPY_PREFIX}t1` } });
    const sets = batches.filter((op): op is { op: "set"; id: string; value: Shape } => (op as { op: string }).op === "set");
    expect(sets.map((op) => op.id).sort()).toEqual(["b:1", "f:1", "s:1"]);
    expect(sets.some((op) => "madeIn" in op.value)).toBe(false);
  });
});

// ------------------------------------------------------------------ when the board is not open here

function fakeKv() {
  const store = new Map<string, unknown>();
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
function fakeCollab() {
  const kv = fakeKv();
  const scope: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => host.scope(), onScope: host.onScope, setMode: vi.fn(), room: ((name: string, opts = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"] };
  return { collab, scope };
}
async function seed(collab: MiniCollab, doc: Doc) {
  const r = await collab.room<Shape, Coords>("canvas", { validate: validShape });
  await r.batch([...doc].map(([id, value]) => ({ op: "set" as const, id, value: value as Shape, ifSeq: 0 })));
  r.close();
}
async function read(collab: MiniCollab): Promise<Map<ShapeId, Shape>> {
  const r = await collab.room<Shape, Coords>("canvas", { validate: validShape });
  try { return new Map(r.entries().map((e) => [e.id as ShapeId, e.value])); } finally { r.close(); }
}

describe("adopting a frame while its board is not open here", () => {
  it("keeps the device's records and writes the mark on the shared board, through its room opened once", async () => {
    const { collab, scope } = fakeCollab();
    const unmarked = new Map(board());
    unmarked.set("f:1" as ShapeId, frame());
    await seed(collab, unmarked);
    const kv = fakeKv();
    const ok = await keepMade({ frame: "f:1", project: "p1", name: "Tally" }, { collab, kv: kv as never, doc: null }, Number.MAX_SAFE_INTEGER, () => 5000);
    expect(ok).toBe(true);
    expect(kv.store.get(TRAIL_BOOK_KEY)).toBeDefined();
    expect(kv.store.get(INSTEP_KEY)).toBeDefined();
    const after = await read(collab);
    expect(after.get("f:1" as ShapeId)?.madeIn).toEqual({ app: "builder", name: "Tally", at: 5000 });
    // Nothing else on the board changed, and no project id is anywhere on it.
    expect(new Map([...after, ["f:1" as ShapeId, frame()]])).toEqual(unmarked);
    expect(JSON.stringify([...after.values()])).not.toContain("p1");
    expect(scope.key).toBe("p:local:ws_1");
    // Told again with the app's new name, the mark follows it.
    expect(await markMadeOnce(collab, scope.key, "f:1" as ShapeId, "Tally 2", 6000)).toBe(true);
    expect((await read(collab)).get("f:1" as ShapeId)?.madeIn).toEqual({ app: "builder", name: "Tally 2", at: 6000 });
    // With the first mark the frame kept its parts as drawn (The board remembers the sketch); a new name does not rewrite them.
    expect((await read(collab)).get("f:1" as ShapeId)?.sketched).toEqual([{ k: "button", t: "Add" }]);
  });

  it("writes nothing for a shape that is not a frame, or one that is not there", async () => {
    const { collab, scope } = fakeCollab();
    await seed(collab, board());
    expect(await markMadeOnce(collab, scope.key, "s:1" as ShapeId, "Tally", 6000)).toBe(false);
    expect(await markMadeOnce(collab, scope.key, "f:9" as ShapeId, "Tally", 6000)).toBe(false);
    expect(await markMadeOnce(collab, "p:local:other", "f:1" as ShapeId, "Tally 2", 6000)).toBe(false);
    expect(await read(collab)).toEqual(board());
  });
});
