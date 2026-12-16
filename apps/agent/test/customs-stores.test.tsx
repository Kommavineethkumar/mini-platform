// @vitest-environment happy-dom
// Customs, round fifty-three (moonshots.html#customs; LABS-BUILT.md "Customs"): walls on other apps' shared stores. A run in
// Client Atlas that wrote Atlas's price into a Board task (or a Capital backlog item, a recipe, a check-in) left it where a
// later run in Client Birch could list that app and read it. Now the item is recorded as written in Atlas (the Agent's
// `customs:stores` record), and a run in any other Room, or the hallway, never gets it back and cannot act on it by its id.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { carryingLines, keptOut } from "../src/core/customs-carried";
import {
  STORES_ROOMS_KEY, UNKNOWN_STORES_ROOM, isStoreAction, isStoreWrite, readStoreRooms, readStoresRooms, recordStoreWrite,
  storesCallStop, storesCustomsNote, wallStoresOutput, writtenItems,
} from "../src/core/customs-stores";
import { runTurn } from "../src/core/loop";
import { HALLWAY, HALLWAY_ROOM, cleanStop, customsChipText, stopKey } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { StepRow } from "../src/ui/parts";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const ATLAS = { id: "rm_atlas001", name: "Client Atlas" };
const BIRCH = { id: "rm_birch001", name: "Client Birch" };
const inAtlas = { context: { room: ATLAS.id, roomName: ATLAS.name } };
const inBirch = { context: { room: BIRCH.id, roomName: BIRCH.name } };
const inHallway = { context: { room: HALLWAY } };
const ATLAS_PRICE = "Atlas renewal: 400 seats at 12% off, renews 1 June";
const sent = (p: FakePlatform, from = 0) => JSON.stringify(p.requests.slice(from).map((r) => [r.system, r.messages]));

const board = { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", appName: "Board", sideEffect: "external" as const };
const list = { id: "teamboard.tasks.list.v1", appId: "dev.mini.teamboard", appName: "Board", sideEffect: "none" as const };

/** A small Board app (create, list, update, comment, a widget) and a Capital that makes Board tasks, on one list. */
function boardPlatform() {
  const tasks: { id: string; title: string; notes?: string }[] = [{ id: "task_shared01", title: "Birch brief: last quote 9% off" }];
  let seq = 0;
  const p = new FakePlatform({
    actions: [
      action("teamboard.task.create.v1", "external"), action("teamboard.tasks.list.v1"), action("teamboard.task.update.v1", "external"),
      action("teamboard.task.comment.v1", "external"), action("teamboard.widget.due.v1"),
    ].map((a) => ({ ...a, appName: "Board" })).concat(action("capital.promote.teamboard.v1", "local")),
    invoke: async (a, input) => {
      const i = (input ?? {}) as { id?: string; title?: string; notes?: string; body?: string };
      if (a === "teamboard.task.create.v1" || a === "capital.promote.teamboard.v1") {
        const t = { id: `task_new${String(++seq).padStart(4, "0")}`, title: i.title ?? "", ...(i.notes ? { notes: i.notes } : {}) };
        tasks.push(t);
        return { status: "ok", output: { task: { ...t } } };
      }
      if (a === "teamboard.tasks.list.v1") return { status: "ok", output: { board: { workspace: "w", columns: [{ id: "col_todo01", name: "To do" }] }, tasks: tasks.map((t) => ({ ...t })) } };
      if (a === "teamboard.widget.due.v1") return { status: "ok", output: { kind: "list", title: "Due soon", items: tasks.map((t) => ({ id: t.id, title: t.title })) } };
      if (a === "teamboard.task.update.v1") {
        const t = tasks.find((x) => x.id === i.id);
        if (t && typeof i.notes === "string") t.notes = i.notes;
        return { status: "ok", output: { task: t ? { ...t } : null } };
      }
      if (a === "teamboard.task.comment.v1") return { status: "ok", output: { comment: { id: "cmt_000001", taskId: i.id, body: i.body } } };
      return { status: "ok", output: {} };
    },
  });
  return { p, tasks };
}

/** A run in Atlas writes Atlas's price into a new Board task. */
async function writeInAtlas(p: FakePlatform) {
  p.script.push([tool("t1", "teamboard__task__create__v1", { title: "Renew Atlas", notes: ATLAS_PRICE }), done("tool_use")], [text("Added it."), done()]);
  return await runTurn(p, { text: "Add a task to renew Atlas with the pricing", options: opts(inAtlas) });
}

describe("walls on other apps' stores (pure)", () => {
  const rooms = new Map(readStoreRooms([{ id: "task_atlas01", app: "dev.mini.teamboard", appName: "Board", room: ATLAS.id, roomName: ATLAS.name, at: 1 }]).map((r) => [r.id, r]));

  it("covers other apps, not the Agent, Notes, Files, the Editor, the Terminal, the Browser or the Reader", () => {
    expect(isStoreAction(board)).toBe(true);
    expect(isStoreAction({ id: "capital.backlog.add.v1", appId: "dev.mini.capital" })).toBe(true);
    for (const appId of ["dev.mini.agent", "dev.mini.notes", "dev.mini.files", "dev.mini.editor", "dev.mini.terminal", "dev.mini.browser", "dev.mini.reader"]) {
      expect(isStoreAction({ id: "x.list.v1", appId })).toBe(false);
    }
    expect(isStoreAction({ id: "x.list.v1" })).toBe(false);
  });

  it("walls the retired Chromium spike's id and the Chromium engine pack like any other app: neither has a wall of its own", () => {
    expect(isStoreAction({ id: "x.list.v1", appId: "dev.mini.browser-chromium" })).toBe(true);
    expect(isStoreAction({ id: "x.list.v1", appId: "dev.mini.engine.chromium" })).toBe(true);
  });

  it("counts a call as a write only with a side effect and a writing word", () => {
    expect(isStoreWrite(board)).toBe(true);
    expect(isStoreWrite({ id: "capital.hour.close.v1", sideEffect: "local" })).toBe(true);
    expect(isStoreWrite(list)).toBe(false);
    expect(isStoreWrite({ id: "capital.backlog.complete.v1", sideEffect: "local" })).toBe(false);
    expect(isStoreWrite({ id: "recipes.run.v1", sideEffect: "local" })).toBe(false);
  });

  it("finds the item a write names or returns, never one it only refers to", () => {
    expect(writtenItems(board, { title: "x" }, { task: { id: "task_new0001" } })).toEqual(["task_new0001"]);
    expect(writtenItems({ id: "teamboard.task.comment.v1" }, { id: "task_atlas01", body: "x" }, { comment: { id: "cmt_000001" } }).sort()).toEqual(["cmt_000001", "task_atlas01"]);
    expect(writtenItems({ id: "recipes.save.v1" }, { recipe: {} }, { recipe: { id: "rcp_000001" } })).toEqual(["rcp_000001"]);
    expect(writtenItems({ id: "builder.draft.create.v1" }, {}, { draftId: "drf_000001" })).toEqual(["drf_000001"]);
    // A routine made for a recipe walls the routine, not the recipe.
    expect(writtenItems({ id: "recipes.routine.create.v1" }, { recipeId: "rcp_shared1" }, { routine: { id: "rtn_000001" }, timeZone: "UTC" })).toEqual(["rtn_000001"]);
    // Two objects back and neither under its noun: neither is taken (a board is not the item written).
    expect(writtenItems({ id: "x.thing.save.v1" }, {}, { board: { id: "brd_000001" }, column: { id: "col_000001" } })).toEqual([]);
    // Too short to name one item.
    expect(writtenItems(board, { id: "7" }, { id: "abc" })).toEqual([]);
  });

  it("stops a call that names an item written in another Room, and nothing else", () => {
    const update = { id: "teamboard.task.update.v1", appId: "dev.mini.teamboard", appName: "Board" };
    expect(storesCallStop(rooms, update, { id: "task_atlas01", notes: "x" }, BIRCH)).toEqual({ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 });
    expect(storesCallStop(rooms, { id: "focus.session.start.v1", appId: "dev.mini.focus" }, { linkedTaskId: "task_atlas01" }, HALLWAY_ROOM)).toMatchObject({ room: ATLAS.id, kind: "stores" });
    expect(storesCallStop(rooms, update, { id: "task_atlas01" }, ATLAS)).toBeUndefined();
    expect(storesCallStop(rooms, update, { id: "task_other01" }, BIRCH)).toBeUndefined();
    expect(storesCallStop(rooms, update, { title: "task_atlas01" }, BIRCH)).toBeUndefined();
    expect(storesCallStop(rooms, update, { id: "task_atlas01" }, undefined)).toBeUndefined();
    expect(storesCallStop(rooms, { id: "notes.update.v1", appId: "dev.mini.notes" }, { id: "task_atlas01" }, BIRCH)).toBeUndefined();
    // A record that cannot be read stops every call that names an id, naming no Room.
    expect(storesCallStop(undefined, update, { id: "task_x00001" }, BIRCH)).toMatchObject({ room: UNKNOWN_STORES_ROOM });
    expect(storesCallStop(undefined, update, { title: "x" }, BIRCH)).toBeUndefined();
  });

  it("takes items from another Room out of lists, widget items and fields, counting them per Room and app", () => {
    const out = { board: { columns: [] }, tasks: [{ id: "task_atlas01", title: "Renew", notes: ATLAS_PRICE }, { id: "task_shared01", title: "Shared" }] };
    const w = wallStoresOutput(rooms, list, out, BIRCH);
    expect(JSON.stringify(w.output)).not.toContain("12%");
    expect(JSON.stringify(w.output)).toContain("Shared");
    expect(w.stops).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 }]);
    const widget = { kind: "list", items: [{ id: "task_atlas01", title: "Renew Atlas" }] };
    expect(JSON.stringify(wallStoresOutput(rooms, { id: "teamboard.widget.due.v1", appId: "dev.mini.teamboard" }, widget, HALLWAY_ROOM).output)).not.toContain("Atlas");
    expect(wallStoresOutput(rooms, list, { task: { id: "task_atlas01", notes: ATLAS_PRICE } }, BIRCH).output).toEqual({});
    expect(wallStoresOutput(rooms, list, { id: "task_atlas01", notes: ATLAS_PRICE }, BIRCH).output).toEqual({ customs: "This item is kept in another room." });
    expect(wallStoresOutput(rooms, list, out, ATLAS)).toEqual({ output: out, stops: [] });
    expect(wallStoresOutput(rooms, list, out, undefined)).toEqual({ output: out, stops: [] });
    // A record that cannot be read holds back what looks like an item with words.
    const unread = wallStoresOutput(undefined, list, out, BIRCH);
    expect(JSON.stringify(unread.output)).not.toContain("Shared");
    expect(unread.stops).toEqual([expect.objectContaining({ room: UNKNOWN_STORES_ROOM, kind: "stores", count: 2 })]);
  });

  it("records a write in a Room, never in the hallway, with no Room, or for a read", async () => {
    const kv = new MemoryKv();
    expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0001" } }, ATLAS, 5)).toEqual(["task_new0001"]);
    expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0002" } }, HALLWAY_ROOM, 6)).toEqual([]);
    expect(await recordStoreWrite(kv, board, { title: "x" }, { task: { id: "task_new0003" } }, undefined, 7)).toEqual([]);
    expect(await recordStoreWrite(kv, list, {}, { task: { id: "task_new0004" } }, ATLAS, 8)).toEqual([]);
    // The newest write decides the Room.
    expect(await recordStoreWrite(kv, { ...board, id: "teamboard.task.update.v1" }, { id: "task_new0001" }, {}, BIRCH, 9)).toEqual(["task_new0001"]);
    const map = await readStoresRooms(kv);
    expect([...(map?.keys() ?? [])]).toEqual(["task_new0001"]);
    expect(map?.get("task_new0001")).toMatchObject({ room: BIRCH.id, app: "dev.mini.teamboard", appName: "Board" });
    expect(await readStoresRooms({ get: async () => { throw new Error("down"); } })).toBeUndefined();
    expect(readStoreRooms([{ id: "task_x00001", app: "dev.mini.teamboard", room: HALLWAY, at: 1 }, "junk", { id: "x", app: "a", room: ATLAS.id }])).toEqual([]);
  });

  it("is a stop of its own kind: one chip per Room and app, read back from storage, counted at the border", () => {
    const stop = { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores" as const, appName: "Board", count: 2 };
    expect(stopKey(stop)).toBe(`stores:${ATLAS.id}:teamboard`);
    expect(cleanStop(JSON.parse(JSON.stringify(stop)))).toEqual(stop);
    expect(cleanStop({ ...stop, appName: "B\u0000oard" })).toMatchObject({ appName: "B oard" });
    expect(customsChipText(stop)).toBe("2 items in Board written in Client Atlas stay there. The agent did not see them.");
    expect(customsChipText({ ...stop, count: 1, appName: undefined })).toBe("1 item in another app written in Client Atlas stays there. The agent did not see it.");
    expect(keptOut([stop])).toEqual([expect.objectContaining({ room: ATLAS.id, items: 2 })]);
    const lines = carryingLines({ room: BIRCH.id, roomName: BIRCH.name, here: { notes: 0, results: 0, replies: 0, messages: 0 }, shared: { notes: 0, results: 0, replies: 0, messages: 0 }, brought: [] }, [stop]);
    expect(lines.lines.map((l) => l.text)).toContain("Stayed in Client Atlas: 2 items in other apps. The agent did not see them.");
    expect(storesCustomsNote(stop)).toContain("2 items in Board written in another room (Client Atlas) were left out");
    expect(storesCustomsNote(stop, { refused: true })).toContain("so the call was not made");
  });
});

describe("walls on other apps' stores in a run", () => {
  it("records a Board task a run writes in Atlas, and keeps it from a run in Birch", async () => {
    const { p, tasks } = boardPlatform();
    await writeInAtlas(p);
    expect(tasks.at(-1)?.notes).toBe(ATLAS_PRICE);
    expect(readStoreRooms(await p.store.get(STORES_ROOMS_KEY))).toEqual([expect.objectContaining({ id: "task_new0001", room: ATLAS.id, appName: "Board" })]);

    const from = p.requests.length;
    p.script.push([tool("t2", "teamboard__tasks__list__v1", {}), tool("t2b", "teamboard__widget__due__v1", {}), done("tool_use")], [text("Found the Birch brief."), done()]);
    const r = await runTurn(p, { text: "What is on the board?", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).not.toContain("task_new0001");
    expect(out).toContain("9% off");
    expect(out).toContain("1 item in Board written in another room (Client Atlas) was left out of this result.");
    expect(r.run.steps.filter((s) => s.customs)).toEqual([expect.objectContaining({ action: "teamboard.tasks.list.v1", customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 } })]);
    expect(JSON.stringify(r.run.steps.map((s) => s.output))).not.toContain("12%");
  });

  it("never sends an update or comment by id on Atlas's task from Birch or the hallway", async () => {
    const { p, tasks } = boardPlatform();
    await writeInAtlas(p);
    const before = p.invocations.length;
    p.script.push(
      [tool("t3", "teamboard__task__update__v1", { id: "task_new0001", notes: "Birch: 9% off" }), tool("t4", "teamboard__task__comment__v1", { id: "task_new0001", body: "?" }), done("tool_use")],
      [text("Could not."), done()],
    );
    const r = await runTurn(p, { text: "Change the renewal task", options: opts(inBirch) });
    expect(p.invocations.slice(before).map((x) => x.action)).toEqual([]);
    expect(tasks.find((t) => t.id === "task_new0001")?.notes).toBe(ATLAS_PRICE);
    // One chip per Room and app in a run (the Agent's own memory may stop a note too; that is another wall).
    expect(r.run.steps.filter((s) => s.customs?.kind === "stores")).toHaveLength(1);
    expect(r.run.steps.filter((s) => s.summary === "Kept at the border")).toHaveLength(2);
    expect(JSON.stringify(p.requests.at(-1)?.messages)).toContain("This item was written in another room (Client Atlas) and stays there, so the call was not made.");

    p.script.push([tool("t5", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
    const from = p.requests.length;
    await runTurn(p, { text: "List the board", options: opts(inHallway) });
    expect(sent(p, from)).not.toContain("12%");
  });

  it("walls a Board task another app made in Atlas, and a shared task Atlas wrote into", async () => {
    const { p } = boardPlatform();
    p.script.push(
      [tool("t6", "capital__promote__teamboard__v1", { title: "Atlas follow-up", notes: ATLAS_PRICE }), tool("t7", "teamboard__task__update__v1", { id: "task_shared01", notes: "Atlas seats: 400" }), done("tool_use")],
      [text("Done."), done()],
    );
    await runTurn(p, { text: "Promote it and note the seats", options: opts(inAtlas) });
    p.script.push([tool("t8", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Listed."), done()]);
    const from = p.requests.length;
    const r = await runTurn(p, { text: "List the board", options: opts(inBirch) });
    const out = sent(p, from);
    expect(out).not.toContain("12%");
    expect(out).not.toContain("400");
    // Named by the app it showed up in: a Board task Capital made is one of Board's items here.
    expect(r.run.steps.filter((s) => s.customs).map((s) => s.customs)).toEqual([{ room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 2 }]);
  });

  it("lets Atlas read its own task, changes nothing with no Room, and keeps hallway writes shared", async () => {
    const { p } = boardPlatform();
    await writeInAtlas(p);
    p.script.push([tool("t9", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Here."), done()]);
    let from = p.requests.length;
    const own = await runTurn(p, { text: "List the board", options: opts(inAtlas) });
    expect(sent(p, from)).toContain("12%");
    expect(own.run.steps.some((s) => s.customs)).toBe(false);

    p.script.push([tool("t10", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("Here."), done()]);
    from = p.requests.length;
    const off = await runTurn(p, { text: "List the board", options: opts() });
    expect(sent(p, from)).toContain("12%");
    expect(off.run.steps.some((s) => s.customs)).toBe(false);

    const { p: q } = boardPlatform();
    q.script.push([tool("t11", "teamboard__task__create__v1", { title: "A shared reminder" }), done("tool_use")], [text("Added."), done()]);
    await runTurn(q, { text: "Add a reminder", options: opts(inHallway) });
    expect(await q.store.get(STORES_ROOMS_KEY)).toBeUndefined();
  });
});

describe("the chip for items in another app", () => {
  function makeController() {
    const kv = new Map<string, unknown>();
    const askInRoom = vi.fn(async () => ({ ok: true }));
    const mini = {
      context: { workspace: "w" }, settings: {}, room: BIRCH,
      on: () => () => {},
      kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
      model: { models: async () => [] }, cap: async () => ({}), capStream: async function* () {},
      actions: { list: async () => [] },
      ui: { setTitle() {}, island() {}, openView: vi.fn(), askInRoom },
      invoke: vi.fn(async () => ({ status: "ok", output: {} })),
    };
    const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "w" }, theme: "light" } as never);
    return { c, askInRoom };
  }
  const stop: Step = { id: "step_1", kind: "tool", action: "teamboard.tasks.list.v1", title: "List team board tasks", status: "ok", startedAt: 1, customs: { room: ATLAS.id, roomName: ATLAS.name, itemId: "teamboard", kind: "stores", appName: "Board", count: 1 } } as Step;
  const run = { id: "run_1", conversationId: "c1", title: "t", prompt: "What is on the board?", origin: "ui", status: "done", startedAt: 1, mode: "act", research: false, maxSteps: 10, steps: [stop], segments: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], context: { workspace: "w", room: BIRCH.id, roomName: BIRCH.name } } as unknown as Run;

  it("says what stayed in the app, offers only asking in that Room, and refuses a bring", async () => {
    const { c, askInRoom } = makeController();
    c.set({ runs: { run_1: run } });
    const root = document.createElement("div");
    document.body.appendChild(root);
    await act(async () => { render(<StepRow step={stop} c={c} />, root); });
    expect(root.textContent).toContain("1 item in Board written in Client Atlas stays there. The agent did not see it.");
    expect(root.querySelector('[aria-label="Customs: items in Board kept in another room"]')).not.toBeNull();
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Ask in Client Atlas instead");
    expect(labels.some((l) => l?.startsWith("Bring"))).toBe(false);
    expect(await c.openBring("run_1", "step_1")).toBe(false);
    expect(await c.bringAcross("run_1", "step_1")).toMatchObject({ status: "refused" });
    // Asking there is still only the person's press, and the shell's own card.
    expect(await c.openCrossing("run_1", "step_1")).toBe(true);
    expect(askInRoom).not.toHaveBeenCalled();
    expect(await c.crossOver()).toBe(true);
    expect(askInRoom).toHaveBeenCalledWith(ATLAS.id, expect.any(String));
    render(null, root);
    root.remove();
  });
});
