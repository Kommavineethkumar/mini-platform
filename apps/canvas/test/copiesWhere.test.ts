// "On the board Launch plan" (src/copiesWhere.ts): the real worker over a stored book and stored boards. Who is answered and who is refused,
// what each row says and where it opens, and what is left out: gone frames, gone boards, other workspaces, other things.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { readOnBoards } from "@mini/sdk/onBoards";
import manifest from "../manifest.json";
import { COPIES_KEY, type BoardCopy } from "../src/copies";
import { linkOfParams, wholeBoardOf } from "../src/links";
import { ownBoardsKey } from "../src/widgets";
import worker from "../src/worker";

const WS = "local:ws_1", ON = { labsOutAndBack: true }, app = (appId: string) => ({ kind: "app", appId });
const NOTES = app("dev.mini.notes"), TABLES = app("dev.mini.tables"), FILES = app("dev.mini.files");
let n = 0;
const copy = (o: Partial<BoardCopy> = {}): BoardCopy => ({ id: `c${++n}`, board: `p:${WS}|`, workspace: WS, frame: "f:1", kind: "note", ref: "n_1", title: "Launch plan", at: n, stamp: "1", lines: [], ...o });
const frame = (text: string) => ({ value: { kind: "frame", text }, seq: 1, by: "me", at: 1 });
const boards = {
  "collab/v1/p/canvas/e/f:1": frame("Launch plan"), "collab/v1/p/canvas/e/f:2": { tomb: true, seq: 2, by: "me", at: 2 }, "collab/v1/p/canvas/e/s:1": { value: { kind: "sticky", text: "x" }, seq: 1, by: "me", at: 1 },
  "collab/v1/p/canvas.copy.b1/e/f:1": frame("Ideas\nof ours"),
  [ownBoardsKey(WS)]: { v: 1, boards: [{ id: "canvas.copy.b1", title: "Harbour plan", at: 50 }], gone: [{ id: "canvas.copy.old", title: "Deleted", at: 1 }] },
};
function ctxOf(copies: unknown[], o: Record<string, unknown> = {}, kv: Record<string, unknown> = boards): WorkerCtx & { reads: string[] } {
  const store = new Map(Object.entries({ ...kv, [COPIES_KEY]: { v: 1, copies } })), reads: string[] = [];
  return {
    actor: NOTES, context: { workspace: WS }, settings: ON, log() {}, reads,
    async invoke() { throw new Error("calls no other action"); },
    async cap(cap: string, op: string, args: { key?: string; prefix?: string }) {
      reads.push(`${op} ${args.key ?? args.prefix}`);
      if (cap !== "storage.kv") throw new Error(`capability ${cap}`);
      if (op === "get") return { value: structuredClone(store.get(args.key ?? "") ?? null) };
      if (op === "list") return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
      throw new Error(`may not ${op}`);
    },
    ...o,
  } as never;
}
const where = async (ctx: WorkerCtx, kind: "note" | "table" | "file" = "note", ref = "n_1") => {
  const raw = JSON.parse(JSON.stringify(await worker["canvas.copies.where.v1"]({ kind, ref }, ctx)));
  if (raw.on) expect(readOnBoards(raw), "the answer, whole, as the other apps read it").toEqual(raw.boards);
  return raw as { on: boolean; boards: { title: string; frame?: string; back: Record<string, string> }[] };
};

describe("what it answers", () => {
  it("each board with the frame it is in, the newest first, opening there; the person's own boards by the name they have now", async () => {
    const out = await where(ctxOf([copy({ boardTitle: "Personal board" }), copy({ board: `p:${WS}|canvas.copy.b1`, boardTitle: "Its old name" })]));
    expect(out).toEqual({ on: true, boards: [
      { title: "Harbour plan", frame: "Ideas of ours", back: { go: "f:1", board: "canvas.copy.b1", ws: WS } },
      { title: "Personal board", frame: "Launch plan", back: { go: "f:1", ws: WS } },
    ] });
    // Canvas itself follows both there.
    expect(out.boards.map((b) => linkOfParams(b.back)?.board)).toEqual(["canvas.copy.b1", null]);
  });

  it("a whole board opens as the board; a record from before it kept the board's name still says one", async () => {
    const out = await where(ctxOf([copy({ frame: null }), copy({ frame: null, board: `p:${WS}|canvas.copy.b1` })]));
    expect(out.boards).toEqual([{ title: "Harbour plan", back: { board: "canvas.copy.b1" } }, { title: "Personal canvas", back: {} }]);
    expect(out.boards.map((b) => wholeBoardOf(b.back))).toEqual(["canvas.copy.b1", null]);
  });

  it("a board once, at most eight, and nothing of any other note", async () => {
    expect((await where(ctxOf([copy({ frame: null, at: 1 }), copy({ at: 9 }), copy({ ref: "n_2", at: 10 })]))).boards).toEqual([expect.objectContaining({ frame: "Launch plan" })]);
    const own = Array.from({ length: 12 }, (_, i) => ({ id: `canvas.copy.x${i}`, title: `B${i}`, at: i }));
    const many = await where(ctxOf(own.map((b, i) => copy({ frame: null, board: `p:${WS}|${b.id}`, at: i })), {}, { [ownBoardsKey(WS)]: { v: 1, boards: own, gone: [] } }));
    expect(many.boards.map((b) => b.title)).toEqual(["B11", "B10", "B9", "B8", "B7", "B6", "B5", "B4"]);
  });

  it("leaves out a frame that is gone or is no frame, a deleted board, another workspace's record and a book that does not read", async () => {
    const out = await where(ctxOf([copy({ frame: "f:2" }), copy({ frame: "f:9", board: `p:${WS}|canvas.copy.b1` }), copy({ frame: null, board: `p:${WS}|canvas.copy.old` }), copy({ workspace: "local:ws_2" }), { id: 4 }]));
    expect(out).toEqual({ on: true, boards: [] });
    expect(await where(ctxOf([copy({ frame: "s:1" })]))).toEqual({ on: true, boards: [] });
  });

  it("a team's board by the name it had, and not once the person was taken off it or from another project", async () => {
    const context = { workspace: "ws_1", account: "acct", org: "org" }, room = "collab/v1/t/w:acct/org/ws_1/canvas", kv = { [`${room}/meta`]: { v: 1 }, [`${room}/e/f:1`]: frame("Launch") };
    const book = [copy({ board: "w:acct/org/ws_1|", workspace: "ws_1", boardTitle: "Hack week" }), copy({ board: "j:acct/org/ws_1/p1|", workspace: "ws_1", boardTitle: "Secret project" })];
    expect((await where(ctxOf(book, { context }, kv))).boards).toEqual([{ title: "Hack week", frame: "Launch", back: { go: "f:1", ws: "ws_1" } }]);
    expect((await where(ctxOf(book, { context }, { ...kv, [`${room}/access-removed`]: true }))).boards).toEqual([]);
  });

  it("a table by its path; a picture and slides only as a file", async () => {
    const book = [copy({ kind: "table", ref: "Plan.csv" }), copy({ kind: "picture", ref: "Pictures/a.png" })], ctx = ctxOf(book, { actor: TABLES });
    expect((await where(ctx, "table", "Plan.csv")).boards).toHaveLength(1);
    expect((await where(ctx, "file", "Plan.csv")).boards).toHaveLength(1);
    expect((await where(ctx, "table", "Pictures/a.png")).boards).toHaveLength(0);
    expect((await where(ctx, "file", "Pictures/a.png")).boards).toHaveLength(1);
    expect((await where(ctx, "table", "other.csv")).boards).toHaveLength(0);
  });

  it("with the Labs switch off it says so and reads nothing; a thing on no board costs one read", async () => {
    for (const settings of [{}, { labsOutAndBack: "true" }]) {
      const off = ctxOf([copy()], { settings });
      expect(await where(off)).toEqual({ on: false, boards: [] });
      expect(off.reads).toEqual([]);
    }
    const none = ctxOf([copy({ ref: "n_2" })]);
    expect(await where(none)).toEqual({ on: true, boards: [] });
    expect(none.reads).toEqual([`get ${COPIES_KEY}`]);
  });
});

describe("who may ask", () => {
  it.each([
    ["the person, of a note", { actor: { kind: "user" } }, "note"], ["the person, of a file", { actor: { kind: "user" } }, "file"], ["Files, of a table", { actor: FILES }, "table"], ["Tables, of a file", { actor: TABLES }, "file"],
  ] as const)("%s", async (_, o, kind) => { expect(await where(ctxOf([], o), kind)).toEqual({ on: true, boards: [] }); });

  it.each([
    ["an agent's run in Notes", { task: "run_1" }, "note"], ["the person's own agent run", { actor: { kind: "user" }, task: "run_1" }, "note"], ["an agent", { actor: { kind: "agent", runId: "r", appId: "dev.mini.notes" } }, "note"],
    ["a guest agent", { actor: { kind: "external", agentId: "a", name: "Notes" } }, "note"], ["Mini's own background", { actor: { kind: "system" } }, "note"], ["nobody", { actor: undefined }, "note"], ["an app without a name", { actor: { kind: "app" } }, "note"],
    ["another app", { actor: app("dev.mini.agent") }, "note"], ["Tables, of a note", { actor: TABLES }, "note"], ["Files, of a note", { actor: FILES }, "note"], ["Notes, of a table", { actor: NOTES }, "table"], ["Notes, of a file", { actor: NOTES }, "file"],
  ] as const)("not %s, and nothing is read", async (_, o, kind) => {
    const ctx = ctxOf([copy(), copy({ kind: "table" })], o as never);
    await expect(worker["canvas.copies.where.v1"]({ kind, ref: "n_1" }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(ctx.reads).toEqual([]);
  });

  it("refuses what is not a question", async () => {
    for (const input of [undefined, {}, { kind: "board", ref: "x" }, { kind: "note" }, { kind: "note", ref: "" }, { kind: "note", ref: "x".repeat(1025) }, { kind: "note", ref: 4 }]) {
      await expect(worker["canvas.copies.where.v1"](input as never, ctxOf([]))).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  it("is declared as a read that runs without a window, and Canvas takes the intent it is opened with", () => {
    expect(manifest.actions.find((a) => a.id === "canvas.copies.where.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.intents).toContainEqual({ intent: "canvas.open", title: "Open on the board", view: "main" });
  });
});
