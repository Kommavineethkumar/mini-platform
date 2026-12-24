// Copy to another workspace (carry.ts): what leaves a board, the worker that keeps the copy in the other workspace, and the first opening.
import { describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { COPY_ACTION, COPY_MAX, utf8Size } from "@mini/types/boardCopy";
import manifest from "../manifest.json";
import { readShapes } from "../src/boardClipboard";
import { boardsKey, MAX_BOARDS, readBoards, type Boards } from "../src/boards";
import { carryLab, freeTitle, leaving, LINES_ALONE, NOTHING_TO_COPY, planCopy, TOO_LARGE, unpackBoard, UNREADABLE, waitingKey } from "../src/carry";
import { COORDS, type CanvasOp, type CanvasRoom } from "../src/collab";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import worker from "../src/worker";
import { connector } from "./fixtures/boards";

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 80, rot: 0, fill: "accent", stroke: "accent", ...o });
const doc = (o: Record<string, Shape>) => new Map(Object.entries(o)) as Map<ShapeId, Shape>;
const line = (a: string, b: string): Shape => connector({ from: { shape: a as ShapeId, side: "auto" }, to: { shape: b as ShapeId, side: "auto" } });
const NAMES = { board: null, place: "Design", frame: () => "Launch" };
const plan = (d: Map<ShapeId, Shape>, ids: string[] | null = null, names: Parameters<typeof planCopy>[2] = NAMES) => {
  const p = planCopy(d, ids as ShapeId[] | null, names);
  if ("why" in p) throw new Error(p.why);
  return { ...p.copy, doc: [...(readShapes(p.copy.shapes)?.doc.values() ?? [])] };
};

describe("what goes along", () => {
  const page = { kind: "page", url: "https://example.com/a?token=s3cret&q=1#here", title: "A page" };
  it("keeps shapes, words, colours, frames, lines and links to pages, and leaves every mark of this workspace behind", () => {
    const d = doc({
      "a:1": box({ kind: "frame", text: "Launch", clip: true, skip: true, notes: "say this first", madeIn: { app: "builder", name: "Shop", at: 1 }, sketched: [{ k: "button", t: "Buy" }], talk: { key: "k".repeat(16) }, review: { sketch: "s".repeat(16) } }),
      "a:2": box({ kind: "sticky", parent: { id: "a:1", pos: "V" }, text: "Hello", fill: "ok", notInApp: { at: 3 }, source: page }),
      "a:3": box({ kind: "text", text: "From a note", source: { kind: "note", id: "n_1" }, ...({ laterMark: { chat: "conv_1" } } as object) }),
      "a:4": { ...line("a:2", "a:3"), ...({ laterMark: 1 } as object) } as Shape,
    });
    const got = plan(d);
    expect(got).toMatchObject({ title: "Copy of Design", scope: "board", count: 3 });
    expect(JSON.stringify(got.doc)).not.toMatch(/madeIn|sketched|talk|review|notes|say this|notInApp|laterMark|conv_1|n_1|s3cret|"note"/);
    expect(got.doc.map((s) => s.kind).sort()).toEqual(["connector", "frame", "sticky", "text"]);
    expect(got.doc.find((s) => s.kind === "frame")).toMatchObject({ text: "Launch", clip: true, skip: true });
    expect(got.doc.find((s) => s.kind === "sticky")).toMatchObject({ text: "Hello", fill: "ok", source: { kind: "page", url: "https://example.com/a?q=1", title: "A page" } });
    expect(d.get("a:1" as ShapeId)).toHaveProperty("madeIn"); // the board itself is only read
  });
  it("takes a PDF's and a chat's link off too, and a card's own marks", () => {
    for (const source of [{ kind: "document", path: "a.pdf" }, { kind: "chat", id: "c_1" }, { kind: "page", url: "file:///etc/passwd" }, "x"]) expect(leaving(box({ source }))).not.toHaveProperty("source");
    const card = { as: "goal", id: "g", title: "Ship", note: "by Friday", run: "run_1", edited: { title: "Old" } };
    expect((leaving(box({ card })) as BoxShape).card).toEqual({ as: "goal", id: "g", title: "Ship", note: "by Friday" });
  });
  it("leaves out a kind this Canvas does not know, with the lines that end on it", () => {
    const d = doc({ "a:1": box(), "a:2": { kind: "hologram", parent: { id: "root", pos: "W" }, x: 0, y: 0, w: 1, h: 1, chat: "c_1" } as unknown as Shape, "a:3": line("a:1", "a:2") });
    expect(plan(d).doc.map((s) => s.kind)).toEqual(["rect"]);
  });
  it("names the copy by what was picked, and counts it as it was picked", () => {
    const d = doc({ "a:1": box({ kind: "frame", text: "Launch" }), "a:2": box({ parent: { id: "a:1", pos: "V" } }), "a:3": box(), "a:4": box(), "a:5": line("a:3", "a:4") });
    expect(plan(d, null, { ...NAMES, board: "Roadmap" })).toMatchObject({ title: "Roadmap", scope: "board", count: 4 });
    expect(plan(d, ["a:1"])).toMatchObject({ title: "Launch", scope: "frame", count: 2 });
    expect(plan(d, ["a:3", "a:4", "a:5"])).toMatchObject({ title: "From Design", scope: "selection", count: 2 });
    expect(plan(d, ["a:3", "a:4"]).doc).toHaveLength(3); // the line between them comes along
  });
  it("says in words why nothing can be copied: an empty board, a line alone, too much", () => {
    const why = (d: Map<ShapeId, Shape>, ids: string[] | null = null) => planCopy(d, ids as ShapeId[] | null, NAMES);
    expect(why(new Map())).toEqual({ why: NOTHING_TO_COPY });
    expect(why(doc({ "a:1": box(), "a:2": box(), "a:3": line("a:1", "a:2") }), ["a:3"])).toEqual({ why: LINES_ALONE });
    // Under the limit in characters, over it as stored: words in Tamil take three bytes a letter.
    const words = new Map(Array.from({ length: 100 }, (_, i) => [`a:${i}` as ShapeId, box({ text: "அ".repeat(3500) }) as Shape]));
    expect(why(words)).toEqual({ why: TOO_LARGE });
    expect(why(new Map([...words].slice(0, 60)))).toHaveProperty("copy");
  });
  it("is off until its switch is on", () => {
    expect([carryLab({}), carryLab(null), carryLab({ labsCarry: "yes" }), carryLab({ labsCarry: true })]).toEqual([false, false, false, true]);
    expect(manifest.settings.find((s) => s.key === "labsCarry")).toMatchObject({ type: "boolean", default: false, title: "Labs: Copy to another workspace" });
  });
  it("measures words as they are stored", () => {
    for (const s of ["plain", "é", "அ", "😀 ok", "\ud83d"]) expect(utf8Size(s)).toBe(new TextEncoder().encode(s).length);
  });
});

const WS = "local:ws_2", LIST = boardsKey(WS), BOARD = "canvas.copy.new-1";
const good = plan(doc({ "a:1": box({ text: "Hi" }), "a:2": box({ x: 300 }) })).shapes;
/** The other workspace's storage as the worker sees it; `between` runs before each write, as another pane might. */
function there(initial: Record<string, unknown> = {}, o: { actor?: unknown; task?: string; between?: (store: Map<string, unknown>) => void } = {}) {
  const store = new Map(Object.entries(initial)), writes: string[] = [];
  const ctx = {
    actor: "actor" in o ? o.actor : { kind: "user" }, task: o.task, context: { workspace: WS }, settings: {}, log: () => {}, invoke: async () => { throw new Error("no"); },
    async cap(c: string, op: string, a: { key: string; checks: Record<string, { present: boolean; value?: unknown }>; entries: Record<string, unknown> }) {
      if (op === "get") return { value: store.has(a.key) ? structuredClone(store.get(a.key)) : null };
      if (c !== "storage.kv" || op !== "compareExchangeMany") throw new Error(`the worker may not ${c}/${op}`);
      o.between?.(store);
      for (const [k, w] of Object.entries(a.checks)) if (w.present !== store.has(k) || JSON.stringify(w.value) !== JSON.stringify(store.get(k))) return { swapped: false };
      for (const [k, v] of Object.entries(a.entries)) { store.set(k, structuredClone(v)); writes.push(k); }
      return { swapped: true };
    },
  } as unknown as WorkerCtx;
  return { store, writes, ctx, titles: () => readBoards(store.get(LIST)).boards.map((b) => b.title) };
}
const receive = (ctx: WorkerCtx, input: unknown = {}) => Promise.resolve().then(() => worker["canvas.board.receive.v1"]({ board: BOARD, title: "Roadmap", shapes: good, ...(input as object) } as never, ctx));
const list = (n: number): Boards => ({ v: 1, gone: [], boards: Array.from({ length: n }, (_, i) => ({ id: `canvas.copy.b${i}`, title: `Board ${i}`, at: 1 })) });

describe("the worker in the other workspace", () => {
  it("is refused to everyone but the person: apps, agents, connected assistants, Mini itself, and any run", async () => {
    for (const actor of [{ kind: "app", appId: "dev.mini.canvas" }, { kind: "app", appId: "dev.other" }, { kind: "agent", appId: "dev.mini.agent", runId: "r" }, { kind: "external", agentId: "x" }, { kind: "system" }, null, undefined]) {
      const t = there({}, { actor });
      await expect(receive(t.ctx)).rejects.toMatchObject({ code: "forbidden" });
      expect(t.store.size).toBe(0);
    }
    await expect(receive(there({}, { task: "run_1" }).ctx)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("refuses what does not read, whole, and writes nothing", async () => {
    const bad = JSON.parse(good) as { shapes: [string, Record<string, unknown>][] };
    bad.shapes[1][1].w = -5;
    for (const input of [{ board: "canvas" }, { board: "canvas.session.abc" }, { board: undefined }, { title: "  " }, { title: 4 }, { shapes: JSON.stringify(bad) }, { shapes: "{}" }, { shapes: "not json" }, { shapes: undefined }, { shapes: "அ".repeat(COPY_MAX.bytes / 2) }]) {
      const t = there();
      await expect(receive(t.ctx, input), JSON.stringify(input).slice(0, 80)).rejects.toMatchObject({ code: "invalid_input" });
      expect(t.store.size).toBe(0);
    }
  });
  it("puts the board on the list and its shapes beside it in one write, under a free name", async () => {
    const t = there({ [LIST]: list(2) });
    expect(await receive(t.ctx)).toEqual({ title: "Roadmap" });
    expect(t.writes).toEqual([LIST, waitingKey(BOARD)]);
    expect(await receive(t.ctx, { board: "canvas.copy.new-2" })).toEqual({ title: "Roadmap 2" });
    expect(t.titles()).toEqual(["Board 0", "Board 1", "Roadmap", "Roadmap 2"]);
  });
  it("makes one board when the same press is repeated", async () => {
    const t = there();
    await receive(t.ctx);
    expect(await receive(t.ctx)).toEqual({ title: "Roadmap" });
    expect(t.titles()).toEqual(["Roadmap"]);
  });
  it("cleans the shapes again, whatever it was handed", async () => {
    const t = there(), dirty = JSON.stringify({ v: 1, top: ["a:1"], shapes: [["a:1", box({ source: { kind: "note", id: "n_9" }, ...({ mark: 1 } as object) })]] });
    await receive(t.ctx, { shapes: dirty });
    expect(JSON.stringify(t.store.get(waitingKey(BOARD)))).not.toMatch(/n_9|mark/);
  });
  it("refuses a full list, and one a newer Canvas keeps", async () => {
    const full = there({ [LIST]: list(MAX_BOARDS) });
    await expect(receive(full.ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("100 boards") });
    expect(full.store.size).toBe(1);
    await expect(receive(there({ [LIST]: { v: 2, shelves: [] } }).ctx)).rejects.toMatchObject({ code: "conflict" });
  });
  it("keeps a board another pane added meanwhile, and gives up when the list never rests", async () => {
    let once = true;
    const t = there({ [LIST]: list(1) }, { between: (s) => { if (once) { once = false; s.set(LIST, list(2)); } } });
    await receive(t.ctx);
    expect(t.titles()).toEqual(["Board 0", "Board 1", "Roadmap"]);
    let n = 2;
    const busy = there({ [LIST]: list(1) }, { between: (s) => { s.set(LIST, list(n++)); } });
    await expect(receive(busy.ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(busy.store.has(waitingKey(BOARD))).toBe(false);
  });
  it("is declared as a change on this device, with limits that match", () => {
    const def = manifest.actions.find((a) => a.id === COPY_ACTION);
    expect(def).toMatchObject({ sideEffect: "local", handler: "worker", input: { properties: { title: { maxLength: COPY_MAX.title }, shapes: { maxLength: COPY_MAX.bytes } } } });
  });
  it("cuts a long name to make room for its number", () => {
    const long = "x".repeat(80), b: Boards = { v: 1, gone: [], boards: [{ id: "canvas.copy.a", title: long, at: 1 }] };
    expect(freeTitle(b, long)).toBe(`${"x".repeat(78)} 2`);
  });
});

describe("the first opening", () => {
  function setup(waiting: unknown, start: [string, Shape][] = []) {
    const kv = new Map<string, unknown>(waiting === undefined ? [] : [[waitingKey(BOARD), waiting]]), entries = new Map<string, Shape>(start), arr: Record<string, unknown> = {};
    const batch = vi.fn(async (ops: CanvasOp[]) => { for (const op of ops) { if (op.op === "arr") arr[op.key] = op.value; else if (op.op === "set") entries.set(op.id, op.value); } });
    const room = { entries: () => [...entries].map(([id, value]) => ({ id, value })), arrangement: () => arr, batch, close: vi.fn() } as unknown as CanvasRoom;
    const open = vi.fn(async () => room);
    return { kv, entries, arr, batch, room, open, run: () => unpackBoard({ get: async (k) => kv.get(k), delete: async (k) => { kv.delete(k); } }, WS, BOARD, open) };
  }
  const payload = JSON.parse(good) as { shapes: [string, Shape][] };
  it("fills the room once, then lets the shapes go", async () => {
    const t = setup(payload);
    expect(await t.run()).toBeNull();
    expect(t.entries.size).toBe(2);
    expect(t.arr).toEqual({ [COORDS]: { relativeAfter: 0 } });
    expect(t.kv.size).toBe(0);
    expect(await t.run()).toBeNull();
    expect(t.open).toHaveBeenCalledTimes(1);
    expect(t.room.close).toHaveBeenCalledTimes(1);
  });
  it("finishes a fill that was cut short, and keeps the shapes when it fails", async () => {
    const [first] = payload.shapes, t = setup(payload, [[first[0], { ...first[1], text: "changed since" } as Shape]]);
    t.batch.mockRejectedValueOnce(new Error("disk full"));
    await expect(t.run()).rejects.toThrow("disk full");
    expect(t.kv.size).toBe(1);
    expect(t.room.close).toHaveBeenCalled();
    await t.run();
    expect([t.entries.size, (t.entries.get(first[0]) as BoxShape).text, t.kv.size]).toEqual([2, "changed since", 0]);
  });
  it("puts nothing on the board when one shape does not read, and says so once", async () => {
    const t = setup({ ...payload, shapes: [payload.shapes[0], ["a:9", { kind: "rect" }]] });
    expect(await t.run()).toBe(UNREADABLE);
    expect([t.open.mock.calls.length, t.kv.size]).toEqual([0, 0]);
    expect(await t.run()).toBeNull();
  });
  it("leaves a board alone that nothing waits for", async () => {
    const t = setup(undefined);
    expect(await t.run()).toBeNull();
    expect(t.open).not.toHaveBeenCalled();
  });
});
