// "Used in" (src/usedIn.ts): which boards hold something from a page or a PDF, for Notes' panel. The real worker over stored
// boards: what is found and where a row opens, and who and what is refused.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { parseKeptAbout, parseKeptList } from "@mini/sdk/kept";
import manifest from "../manifest.json";
import { chatBoard } from "../src/chatBoard";
import { goneKey } from "../src/chatGone";
import { linkOfParams } from "../src/links";
import { HELD_SOURCES_KEY } from "../src/shapeSource";
import { LOOK_MS, usedInBoards } from "../src/usedIn";
import { ownBoardsKey } from "../src/widgets";
import worker from "../src/worker";

const NOTES = { kind: "app", appId: "dev.mini.notes" };
const PAGE = "https://www.example.com/quay?id=2";
const PAGE_KEY = "page:example.com/quay?id=2", PDF_KEY = "document:papers/tides.pdf";
const page = (quote?: string, url = PAGE) => ({ kind: "page", url, title: "Quay walls", ...(quote ? { quote } : {}) });
const pdf = { kind: "document", path: "papers/tides.pdf", page: 3, quote: "The spring tide was the highest" };
const shape = (source: unknown, at: number, text = "Quay walls\nexample.com") => ({ value: { kind: "sticky", text, ...(source ? { source } : {}) }, seq: 1, by: "me", at });

function ctxOf(kv: Record<string, unknown>, o: Record<string, unknown> = {}): WorkerCtx & { reads: string[] } {
  const store = new Map(Object.entries(kv)), reads: string[] = [];
  return {
    actor: NOTES, context: { workspace: "local:ws_1" }, settings: {}, log() {}, reads,
    async invoke() { throw new Error("calls no other action"); },
    async cap(cap: string, op: string, args: { key?: string; prefix?: string; limit?: number }) {
      reads.push(`${op} ${args.key ?? args.prefix}`);
      if (cap !== "storage.kv") throw new Error(`capability ${cap}`);
      const under = [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort();
      if (op === "get") return { value: structuredClone(store.get(args.key ?? "") ?? null) };
      if (op === "list") return { keys: under };
      if (op === "getPrefix") return { entries: under.slice(0, args.limit).map((key) => ({ key, value: structuredClone(store.get(key)) })) };
      throw new Error(`may not ${op}`);
    },
    ...o,
  } as never;
}
const about = async (source: string, ctx: WorkerCtx, limit = 5) => {
  const raw = await worker["canvas.kept.about.v1"]({ subject: { kind: "page", url: PAGE }, source, limit }, ctx);
  expect(parseKeptAbout(JSON.parse(JSON.stringify(raw)), limit), "the answer, whole, through Notes' boundary").toEqual(raw);
  return raw;
};
const rows = async (source: string, ctx: WorkerCtx) => (await about(source, ctx)).sections[0]?.items ?? [];

const OWN = { v: 1, boards: [{ id: "canvas.copy.b1", title: "Harbour plan", at: 50 }, { id: "canvas.copy.b2", title: "Empty of it", at: 60 }], gone: [{ id: "canvas.copy.old", title: "Deleted", at: 1 }] };
const mine = {
  "collab/v1/p/canvas/e/a:1": shape(page("A quay wall holds back the ground"), 100),
  "collab/v1/p/canvas/e/a:2": shape(page(), 300),
  "collab/v1/p/canvas/e/a:3": { tomb: true, seq: 3, by: "me", at: 900 },
  "collab/v1/p/canvas/e/a:4": shape(page(undefined, "https://example.com/quay?id=3"), 800),
  [ownBoardsKey("local:ws_1")]: OWN,
  "collab/v1/p/canvas.copy.b1/e/c:1": shape(pdf, 400),
  "collab/v1/p/canvas.copy.b1/e/c:2": shape(page(), 50),
  "collab/v1/p/canvas.copy.b2/e/d:1": shape(null, 500),
  "collab/v1/p/canvas.copy.old/e/o:1": shape(page(), 999),
};

describe("the person's own boards", () => {
  it("lists each board with something from the page once, newest first, with its words, opening at those shapes", async () => {
    const out = await about(PAGE_KEY, ctxOf(mine));
    expect(out.sections).toHaveLength(1);
    expect(out.sections[0]).toMatchObject({ id: "boards", label: "Boards", total: 2, uses: true });
    expect(out).not.toHaveProperty("partial");
    const [shared, own] = out.sections[0]?.items ?? [];
    expect(shared).toEqual({ id: "shared", source: "boards", title: "Personal canvas", snippet: "Quay walls · example.com", badge: "2 shapes", updatedAt: 300, open: { view: "main", params: { go: "a:2,a:1", ws: "local:ws_1" } } });
    expect(own).toMatchObject({ id: "canvas.copy.b1", title: "Harbour plan", open: { params: { go: "c:2", board: "canvas.copy.b1" } } });
    // The app itself follows the row there.
    expect(linkOfParams(own?.open.params)).toMatchObject({ ids: ["c:2"], board: "canvas.copy.b1" });
  });

  it("finds a PDF by its path, says the words that were quoted, and never lists a deleted board", async () => {
    expect(await rows(PDF_KEY, ctxOf(mine))).toEqual([expect.objectContaining({ title: "Harbour plan", snippet: "The spring tide was the highest" })]);
    expect((await rows(PAGE_KEY, ctxOf(mine))).map((r) => r.title)).not.toContain("Deleted");
  });

  it("finds a chat's own board, and not one whose chat was deleted", async () => {
    const board = chatBoard("conv_abcdef12") ?? "", gone = chatBoard("conv_gone5678") ?? "";
    const kv = { [`collab/v1/p/${board}/e/s:1`]: shape(page(), 10), [`collab/v1/p/${gone}/e/s:1`]: shape(page(), 20), [goneKey(gone)]: 1 };
    expect(await rows(PAGE_KEY, ctxOf(kv))).toEqual([expect.objectContaining({ title: "A chat's board", open: { view: "main", params: { go: "s:1", board, ws: "local:ws_1" } } })]);
  });
});

describe("a team's board", () => {
  const context = { workspace: "ws_1", account: "acct", org: "org" }, room = "collab/v1/t/w:acct/org/ws_1/canvas";
  const team = {
    [`${room}/meta`]: { v: 1, head: 3 },
    [`${room}/e/a:1`]: shape(page("From the page"), 10),
    [`${room}/e/a:2`]: shape(null, 20, "A teammate's thought"),
    // Written there by another build: a path is about a computer, so it is not offered back.
    [`${room}/e/a:3`]: shape(pdf, 30),
    "collab/v1/t/w:acct/org/ws_2/canvas/meta": { v: 1 }, "collab/v1/t/w:acct/org/ws_2/canvas/e/z:1": shape(page(), 99),
    "collab/v1/t/j:acct/org/ws_1/p1/canvas/meta": { v: 1 }, "collab/v1/t/j:acct/org/ws_1/p1/canvas/e/p:1": shape(page(), 98),
    "collab/v1/p/canvas/e/x:1": shape(page(), 97),
  };
  const held = { v: 1, rows: [{ board: "w:acct/org/ws_1|", shape: "a:2", source: pdf, at: 1 }, { board: "w:acct/org/ws_2|", shape: "a:1", source: pdf, at: 1 }] };

  it("answers for this workspace's board alone, never another workspace's or a project's", async () => {
    expect(await rows(PAGE_KEY, ctxOf(team, { context }))).toEqual([expect.objectContaining({ title: "Team canvas", badge: "Shared board", snippet: "From the page", open: { view: "main", params: { go: "a:1", ws: "ws_1" } } })]);
    expect(await rows(PAGE_KEY, ctxOf(team, { context: { ...context, project: "p1" } }))).toEqual([expect.objectContaining({ title: "Project canvas", open: { view: "main", params: { go: "p:1", ws: "ws_1", prj: "p1" } } })]);
  });

  it("knows a PDF only by what this device kept beside the board, while the shape is still there", async () => {
    expect(await rows(PDF_KEY, ctxOf(team, { context }))).toEqual([]);
    expect(await rows(PDF_KEY, ctxOf({ ...team, [HELD_SOURCES_KEY]: held }, { context }))).toEqual([expect.objectContaining({ open: { view: "main", params: { go: "a:2", ws: "ws_1" } } })]);
    expect(await rows(PDF_KEY, ctxOf({ ...team, [HELD_SOURCES_KEY]: held, [`${room}/e/a:2`]: { tomb: true, at: 40 } }, { context }))).toEqual([]);
  });

  it("does not read the copy of a board the person was taken off, or one that was never opened", async () => {
    const off = ctxOf({ ...team, [`${room}/access-removed`]: true }, { context });
    expect(await rows(PAGE_KEY, off)).toEqual([]);
    expect(off.reads.some((r) => r.startsWith("getPrefix"))).toBe(false);
    const { [`${room}/meta`]: _, ...unopened } = team;
    expect(await rows(PAGE_KEY, ctxOf(unopened, { context }))).toEqual([]);
  });
});

describe("who and what is refused", () => {
  it.each([
    ["an agent's run in Notes", { task: "run_1" }], ["an agent", { actor: { kind: "agent", appId: "dev.mini.agent" } }],
    ["another app", { actor: { kind: "app", appId: "x.app" } }], ["the command line", { actor: { kind: "user" } }],
  ])("%s learns nothing, and no board is read for it", async (_n, o) => {
    const ctx = ctxOf(mine, o);
    expect(await about(PAGE_KEY, ctx)).toEqual({ sections: [] });
    expect(await worker["canvas.kept.list.v1"]({}, ctx)).toEqual({ sources: [], items: [] });
    expect(ctx.reads).toEqual([]);
  });

  it("a call that names no page or PDF gets nothing, and a limit out of range is an error", async () => {
    for (const source of ["", "note:n_1", "page:"]) expect(await about(source, ctxOf(mine))).toEqual({ sections: [] });
    expect(await worker["canvas.kept.about.v1"]({ subject: { kind: "page", url: PAGE } }, ctxOf(mine))).toEqual({ sections: [] });
    await expect(worker["canvas.kept.about.v1"]({ subject: { kind: "page", url: PAGE }, source: PAGE_KEY, limit: 0 }, ctxOf(mine))).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("stops when its time is up, gives what it has and says there may be more", async () => {
    let t = 0;
    const ctx = ctxOf(mine), cap = ctx.cap.bind(ctx);
    ctx.cap = (async (c: string, op: string, a: unknown) => { if (op === "getPrefix") t += LOOK_MS + 1; return cap(c, op, a); }) as never;
    const out = await usedInBoards({ subject: { kind: "page", url: PAGE }, source: PAGE_KEY }, ctx, () => t);
    expect(out.partial).toBe(true);
    expect(out.sections[0]?.items.map((i) => i.title)).toEqual(["Personal canvas"]);
  });

  it("a malformed list of boards, book of sources or shape is passed over", async () => {
    const kv = { [ownBoardsKey("local:ws_1")]: { v: 1, boards: [null, { id: "../x", title: "x", at: 1 }, 7] }, [HELD_SOURCES_KEY]: "junk", "collab/v1/p/canvas/e/a:1": 5, "collab/v1/p/canvas/e/a:2": { value: { source: "x" } }, "collab/v1/p/canvas/e/not a shape": shape(page(), 1) };
    expect(await about(PAGE_KEY, ctxOf(kv))).toEqual({ sections: [] });
  });
});

describe("the list of boards", () => {
  it("names the boards that hold something, and finds one by its words", async () => {
    const all = await worker["canvas.kept.list.v1"]({}, ctxOf(mine));
    expect(parseKeptList(JSON.parse(JSON.stringify(all)))).toEqual(all);
    expect(all.sources).toEqual([{ id: "boards", label: "Boards", icon: "lay1", count: 3 }]);
    expect(all.items.map((i) => i.title)).toEqual(["Personal canvas", "Empty of it", "Harbour plan"]);
    const one = await worker["canvas.kept.list.v1"]({ query: "harbour", limit: 5 }, ctxOf(mine));
    expect([one.total, one.items[0]?.open]).toEqual([1, { view: "main", params: { board: "canvas.copy.b1" } }]);
  });

  it("is declared read-only and answered by the worker", () => {
    for (const id of ["canvas.kept.list.v1", "canvas.kept.about.v1"]) expect(manifest.actions.find((a) => a.id === id)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.provides.find((p) => p.id === "kept.items")).toMatchObject({ features: ["list", "about"] });
  });
});
