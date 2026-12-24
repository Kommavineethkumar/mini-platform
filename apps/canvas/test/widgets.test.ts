import { launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import { chatBoard, chatPast } from "../src/chatBoard";
import { goneKey } from "../src/chatGone";
import { historyRoomName } from "../src/useBoardHistory";
import worker from "../src/worker";
import { boardsKey, readBoards } from "../src/boards";
import { linkOfParams } from "../src/links";
import { MAX_ROWS, READ_CAP, boardPrefixes, boardsWidget, describeBoard, ownBoards, ownBoardsKey, summarizeBoard } from "../src/widgets";

const entry = (kind: string, at: number) => ({ value: { kind, x: 0, y: 0, w: 1, h: 1, rot: 0, fill: "neutral", stroke: "none", parent: { id: "root", pos: "a" }, text: "secret plan" }, seq: 1, by: "me", at });
const tomb = (at: number) => ({ tomb: true, seq: 2, by: "me", at });

function fakeKv(initial: Record<string, unknown>) {
  const store = new Map(Object.entries(initial));
  const calls: string[] = [];
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("no"); },
    async cap(capability: string, op: string, args: any) {
      calls.push(`${capability}.${op}`);
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if (op === "get") return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null };
      if (op === "list") return { keys: [...store.keys()].filter((k) => k.startsWith(args.prefix ?? "")).sort() };
      throw new Error(`the widget may not ${op}`);
    },
  } as unknown as WorkerCtx;
  return { ctx, calls };
}

describe("Canvas widget manifest", () => {
  it("is valid, none-effect, a subset of the app's capabilities, and its preview draws", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const caps = new Set(manifest.capabilities.map((c) => c.id));
    const actions = new Map(manifest.actions.map((a) => [a.id, a]));
    expect(manifest.entry.worker).toBe("worker.js");
    for (const w of manifest.widgets) {
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(actions.get(w.action)!.sideEffect).toBe("none");
      for (const n of w.needs) expect(caps.has(n)).toBe(true);
      expect(checkWidgetData(w.preview)).toBeNull();
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(w.privacy).toBe("private");
    }
  });
});

describe("Canvas widget shaping", () => {
  it("finds personal and team boards from storage keys, ignoring other keys", () => {
    const keys = ["collab/v1/p/canvas/meta", "collab/v1/p/canvas/e/a:1", "collab/v1/t/w:acct/org/ws_1/canvas/e/b:2", "collab/v1/t/j:acct/org/ws_1/p1/canvas/a/coords", "collab/v1/t/w:acct/org/ws_1/canvas/q", "collab/v1/p/notes/e/x", "other"];
    expect(boardPrefixes(keys)).toEqual([
      { prefix: "collab/v1/p", kind: "personal" },
      { prefix: "collab/v1/t/j:acct/org/ws_1/p1", kind: "project" },
      { prefix: "collab/v1/t/w:acct/org/ws_1", kind: "workspace" },
    ]);
  });
  it("counts shapes, ignores tombstones and junk, and uses the latest time", () => {
    const b = summarizeBoard("personal", [entry("rect", 100), entry("frame", 300), entry("text", 200), tomb(400), null, "x", { value: 3 }], 7);
    expect(b).toMatchObject({ shapes: 3, frames: 1, texts: 1, editedAt: 400, capped: false });
    expect(summarizeBoard("personal", [], 0)).toMatchObject({ shapes: 0, editedAt: null });
    expect(summarizeBoard("personal", [entry("rect", 1)], 500).capped).toBe(true);
  });
  it("is an empty widget with a helpful sentence when nothing is drawn", () => {
    for (const w of [boardsWidget([]), boardsWidget([{ kind: "personal", shapes: 0, frames: 0, texts: 0, capped: false, editedAt: null }])]) {
      expect(w.kind).toBe("empty");
      expect(w.empty!.text).toMatch(/Draw a shape/);
      expect(checkWidgetData(w)).toBeNull();
    }
  });
  it("one board: counts only, never a shape's text; several: newest first, truncated", () => {
    const one = boardsWidget([summarizeBoard("personal", [entry("rect", 5)], 1)], 10);
    expect(one.title).toBe("Canvas");
    expect(one.items![0]!.subtitle).toBe("1 shape");
    expect(one.glance.text).toBe("1 shape");
    expect(JSON.stringify(one)).not.toContain("secret plan");
    const boards = Array.from({ length: 9 }, (_, i) => ({ kind: "workspace" as const, shapes: i + 1, frames: i === 2 ? 2 : 0, texts: 0, capped: false, editedAt: i * 10 }));
    const many = boardsWidget(boards, 10);
    expect(many.title).toBe("Recent boards");
    expect(many.items).toHaveLength(MAX_ROWS);
    expect(many.items![0]!.time).toBe(80);
    expect(many.footer!.text).toBe("3 more");
    expect(checkWidgetData(many)).toBeNull();
    expect(describeBoard({ kind: "personal", shapes: 5, frames: 1, texts: 0, capped: true, editedAt: 1 })).toBe("5+ shapes · 1 frame");
    expect(many.glance.text.length).toBeLessThanOrEqual(24);
  });
});

describe("Canvas widget worker", () => {
  it("reads the personal room from storage and answers valid WidgetData", async () => {
    const { ctx, calls } = fakeKv({
      "collab/v1/p/canvas/meta": { v: 1, head: 3 }, "collab/v1/p/canvas/e/me:1": entry("frame", 1000), "collab/v1/p/canvas/e/me:2": entry("rect", 2000), "collab/v1/p/canvas/e/me:3": tomb(3000),
      "collab/v1/t/w:a/o/ws/canvas/e/x:1": entry("rect", 500),
    });
    const w = await worker["canvas.widget.boards.v1"](undefined, ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.kind).toBe("list");
    expect(w.items!.map((i) => [i.title, i.subtitle, i.time])).toEqual([["Personal canvas", "2 shapes · 1 frame", 3000], ["Team canvas", "1 shape", 500]]);
    expect(calls.every((c) => c.startsWith("storage.kv.") && !c.endsWith("set"))).toBe(true);
  });
  it("does not announce an empty team board when a capped sample contains only deletions", async () => {
    const board = "collab/v1/t/w:a/o/ws/canvas/e/";
    const cached: Record<string, unknown> = {};
    for (let i = 0; i < READ_CAP; i++) cached[`${board}gone:${i}`] = tomb(1 + i);
    cached[`${board}live:1`] = entry("rect", 800);
    const { ctx, calls } = fakeKv(cached);
    const widget = await worker["canvas.widget.boards.v1"](undefined, ctx);

    expect(widget.kind).toBe("list");
    expect(widget.items?.map(item => [item.title, item.subtitle])).toEqual([["Team canvas", "Shape count unavailable"]]);
    expect(widget.glance.text).toBe("Count unavailable");
    expect(calls.filter(c => c === "storage.kv.get")).toHaveLength(READ_CAP + 1); // and the names of the person's own boards
    expect(checkWidgetData(widget)).toBeNull();
  });

  it("is empty on a fresh install and caps what it reads on a big board", async () => {
    expect((await worker["canvas.widget.boards.v1"](undefined, fakeKv({}).ctx)).kind).toBe("empty");
    const big: Record<string, unknown> = {};
    for (let i = 0; i < READ_CAP + 50; i++) big[`collab/v1/p/canvas/e/me:${i}`] = entry("rect", i);
    const { ctx, calls } = fakeKv(big);
    const w = await worker["canvas.widget.boards.v1"](undefined, ctx);
    expect(calls.filter((c) => c === "storage.kv.get")).toHaveLength(READ_CAP + 1);
    expect(w.items![0]!.subtitle).toBe(`${READ_CAP}+ shapes`);
  });
});

describe("the team's other boards in the widget", () => {
  const at = "collab/v1/t/w:a/o/ws", id = "canvas.team.abc123";
  const listed = (title: string, gone?: object) => ({ value: { title, by: { id: "u", name: "Asha" }, at: 5, ...(gone ? { gone } : {}) }, seq: 1, by: "u", at: 5 });
  const stored = {
    [`${at}/canvas/e/x:1`]: entry("rect", 500),
    [`${at}/canvas.boards/e/${id}`]: listed("Launch"), [`${at}/${id}/e/x:2`]: entry("rect", 900),
    [`${at}/canvas.boards/e/canvas.team.gone12`]: listed("Old plan", { id: "u", name: "Asha", at: 9 }), [`${at}/canvas.team.gone12/e/x:3`]: entry("rect", 950),
    [`${at}/canvas.boards/e/canvas.team.never1`]: listed("Never opened here"),
  };
  it("shows one by its name and opens it there; a removed one, or one this device never opened, is not shown", async () => {
    const w = await worker["canvas.widget.boards.v1"](undefined, fakeKv(stored).ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => i.title)).toEqual(["Launch", "Team canvas"]);
    expect(linkOfParams(w.items?.[0]?.open.params)).toMatchObject({ board: id });
  });
  it("only opens Canvas when two teams are kept on this device, for it may be the other one's", async () => {
    const w = await worker["canvas.widget.boards.v1"](undefined, fakeKv({ ...stored, "collab/v1/t/j:a/o/ws/p1/canvas/e/x:1": entry("rect", 100) }).ctx);
    expect(w.items?.find((i) => i.title === "Launch")?.open).toEqual({ app: "dev.mini.canvas", view: "main" });
  });
});

describe("the person's own boards in the widget", () => {
  const list = { v: 1, boards: [{ id: "canvas.copy.a1", title: "Kitchen plan", at: 50 }, { id: "canvas.copy.b2", title: "Empty one", at: 90 }, { id: "notes", title: "x", at: 1 }], gone: [{ id: "canvas.copy.c3", title: "Deleted", at: 95 }] };
  const stored = {
    [ownBoardsKey("local:ws_1")]: list,
    "collab/v1/p/canvas/e/me:1": entry("frame", 1000), "collab/v1/p/canvas/e/me:2": entry("rect", 2000), "collab/v1/p/canvas/e/me:3": tomb(3000),
    "collab/v1/p/canvas.copy.a1/e/me:7": entry("rect", 5000), "collab/v1/p/canvas.copy.a1/e/me:8": entry("rect", 4000),
    "collab/v1/p/canvas.copy.c3/e/me:9": entry("rect", 9000),
  };
  it("lists them by name with the shared one, each opening at the shape changed last there", async () => {
    const w = await worker["canvas.widget.boards.v1"](undefined, fakeKv(stored).ctx);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle, i.time, i.open.params])).toEqual([
      ["Kitchen plan", "2 shapes", 5000, { go: "me:7", board: "canvas.copy.a1" }],
      ["Personal canvas", "2 shapes · 1 frame", 3000, { go: "me:2" }],
    ]);
    expect([w.value, w.subtitle, w.glance.text]).toEqual([2, "boards", "4 shapes"]);
    expect(w.items?.every((i) => i.private)).toBe(true);
    // The Canvas reads these params as a link of its own.
    for (const i of w.items ?? []) expect(linkOfParams(i.open.params)?.ids).toHaveLength(1);
  });
  it("reads the list as the Canvas keeps it, and shows the shared board when the list cannot be read", async () => {
    expect(ownBoardsKey("a/b c")).toBe(boardsKey("a/b c"));
    expect(ownBoards(list).map((b) => b.id).sort()).toEqual(readBoards(list).boards.map((b) => b.id).sort());
    for (const v of [null, 3, {}, { v: 2, boards: [] }, { v: 1, boards: "x" }]) expect(ownBoards(v)).toEqual([]);
    const { ctx } = fakeKv(stored);
    const cap = ctx.cap.bind(ctx);
    (ctx as { cap: unknown }).cap = async (c: string, op: string, a: { key?: string }) => { if (a.key?.startsWith("mini.canvas")) throw new Error("no"); return cap(c, op, a); };
    expect((await worker["canvas.widget.boards.v1"](undefined, ctx)).items?.map((i) => i.title)).toEqual(["Personal canvas"]);
  });
  it("does not guess the place when two shared boards are listed", () => {
    const w = boardsWidget([{ ...summarizeBoard("workspace", [entry("rect", 5)], 1, ["me:1"]) }, { ...summarizeBoard("project", [entry("rect", 6)], 1, ["me:2"]) }]);
    expect(w.items?.map((i) => i.open.params)).toEqual([undefined, undefined]);
    expect(boardsWidget([]).footer?.open).toEqual({ app: "dev.mini.canvas", view: "main" });
  });
});

it("answers the launcher's search with the names of every board on the list of the workspace in front, and never a deleted one", async () => {
  const boards = Array.from({ length: 6 }, (_, i) => ({ id: `canvas.copy.b${i}`, title: `Plan ${i}`, at: i }));
  const store: Record<string, unknown> = { [boardsKey("local:ws_1")]: { v: 1, boards, gone: [{ id: "canvas.copy.x", title: "Plan gone", at: 9 }] }, [boardsKey("local:ws_2")]: { v: 1, boards: [{ id: "canvas.copy.e", title: "Plan elsewhere", at: 1 }], gone: [] } };
  const ctx = { context: { workspace: "local:ws_1" }, cap: async (_c: string, _op: string, a: { key: string }) => ({ value: store[a.key] }) } as unknown as WorkerCtx;
  const out = await worker["canvas.launcher.boards.v1"]({ query: "plan" }, ctx) as { items: LauncherItem[] };
  expect([launcherSearchOf(manifest)?.action, checkLauncherScreen(out)]).toEqual(["canvas.launcher.boards.v1", null]);
  expect(out.items.map((i) => i.title)).toEqual(["Plan 5", "Plan 4", "Plan 3", "Plan 2", "Plan 1", "Plan 0"]);
  expect(out.items[0]?.actions).toMatchObject([{ do: "open", view: "main", params: { board: "canvas.copy.b5", listed: true } }]);
});

describe("forgetting a deleted chat's board", () => {
  const agent = { kind: "app", appId: "dev.mini.agent" };
  function device(initial: string[], actor: unknown = agent) {
    const keys = new Set(initial);
    const ctx = { ...fakeKv({}).ctx, actor, async cap(_c: string, op: string, args: { prefix?: string; keys?: string[]; key?: string }) {
      if (op === "set") { keys.add(args.key!); return {}; }
      if (op === "list") return { keys: [...keys].filter((k) => k.startsWith(args.prefix ?? "")) };
      if (op !== "deleteMany" || args.keys!.length > 500) throw new Error(`unexpected ${op}`);
      for (const k of args.keys!) keys.delete(k);
      return { deleted: args.keys!.length };
    } } as unknown as WorkerCtx;
    return { keys, ctx };
  }
  const forget = (ctx: WorkerCtx, session: unknown) => Promise.resolve().then(() => worker["canvas.board.forget.v1"]({ session } as { session: string }, ctx));

  it("removes the chat's board, its books and its moments, and no other room", async () => {
    const mine = ["collab/v1/p/canvas.session.abc-123/meta", ...Array.from({ length: 1200 }, (_, i) => `collab/v1/p/canvas.session.abc-123/e/s:${i}`), "collab/v1/p/canvas-liveboard.abc-123/e/run", "collab/v1/p/canvas.past.chat.abc-123/e/m1"];
    const others = ["collab/v1/p/canvas/e/s:1", "collab/v1/p/canvas-liveboard/e/run", "collab/v1/p/canvas.session.abc-1234/e/s:1", "collab/v1/p/canvas.session.bot.abc-123/e/s:1", "collab/v1/p/canvas.past.abc-123/e/m1", "collab/v1/t/w:a/o/ws/canvas/e/x"];
    const { keys, ctx } = device([...mine, ...others]);
    expect(await forget(ctx, "conv_abc-123")).toEqual({ forgotten: true });
    expect([...keys]).toEqual([...others, goneKey("canvas.session.abc-123")]);
    expect(await forget(ctx, "conv_abc-123")).toEqual({ forgotten: false });
  });
  it("is refused to everyone but the Agent app, an agent's run included", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.other" }, { kind: "agent", appId: "dev.mini.agent", runId: "r" }, { kind: "external" }, null]) {
      const { keys, ctx } = device(["collab/v1/p/canvas.session.abc-123/meta"], actor);
      await expect(forget(ctx, "conv_abc-123")).rejects.toMatchObject({ code: "forbidden" });
      expect(keys.size).toBe(1);
    }
    await expect(forget(device([]).ctx, "")).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("names the same rooms the pane opens", () => {
    const board = chatBoard("conv_abc-123")!;
    expect(historyRoomName(board)).toBe(chatPast(board));
  });
});
