// @vitest-environment happy-dom
// A task from a shape is made once, however many people press, and what the Board says of it is read as it is (boardTasks.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canBeTask, linkKey, linkProblem, linksOf, LIST_MAX, makeShapeTask, MAKING_MS, readBoard, standing, standingSentence, standingWords, taskWords,
  type BoardRead, type LinkEntry, type LinkRoom, type LinkValue, type MakeShapeTask,
} from "../src/boardTasks";
import type { Shape, ShapeId } from "../src/model";
import { createCollabRoom } from "../../../sdk/js/src/collab";
import { fakeCollabHost, fakePortal, teamScope as memberOf } from "../../../sdk/js/test/harness";

const S = "asha1:1" as ShapeId, KEY = linkKey(S);
const box = (o: Record<string, unknown>): Shape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o }) as unknown as Shape;
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const answer = (tasks: object[], board: object = {}) => ({ board: { columns, ...board }, tasks });
const board = (...tasks: { id: string; title: string; columnId?: string; assignee?: string }[]) => readBoard(answer(tasks.map((t) => ({ columnId: "todo", ...t })))) as BoardRead;

let entries: Map<string, LinkEntry>, seq = 0, now = 0;
const conflict = () => Object.assign(new Error("Changed"), { collabCode: "collab_conflict" });
const room = (by: string, over: Partial<LinkRoom> = {}): LinkRoom => ({
  status: "live", get: (id) => entries.get(id), entries: () => [...entries.values()],
  update: async (id, value, o) => {
    if (o?.ifSeq !== undefined && (entries.get(id)?.seq ?? 0) !== o.ifSeq) throw conflict();
    const e: LinkEntry = { id, value, seq: ++seq, by, at: now };
    entries.set(id, e);
    return e;
  },
  remove: async (id, o) => { if (o?.ifSeq !== undefined && entries.get(id)?.seq !== o.ifSeq) throw conflict(); entries.delete(id); }, ...over,
});
const create = vi.fn(async (): Promise<unknown> => ({ task: { id: "tsk_1" } })), read = vi.fn(async () => board());
const make = (over: Partial<MakeShapeTask> = {}) => makeShapeTask({ room: room("u1"), shape: S, name: "Asha", input: { title: "Fix login" }, read, create, current: () => true, now: () => now, ...over });
const kept = () => entries.get(KEY)?.value as (LinkValue & { task?: string }) | undefined;
const err = (code: string, message = code) => Object.assign(new Error(message), { code });
beforeEach(() => { entries = new Map(); seq = 0; now = 1_000_000; create.mockReset().mockResolvedValue({ task: { id: "tsk_1" } }); read.mockReset().mockResolvedValue(board()); });

describe("making a task once", () => {
  it("makes one when two people press at the same moment", async () => {
    expect(await Promise.all([make(), make({ room: room("u2"), name: "Ben" })])).toEqual([{ is: "made", task: "tsk_1", found: false }, { is: "taken" }]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual({ kind: "task", shape: S, title: "Fix login", name: "Asha", state: "made", task: "tsk_1" });
  });

  it("does not make a second one while the first is on the Board or the Board cannot be read, and does once it was deleted", async () => {
    await make();
    read.mockResolvedValue(board({ id: "tsk_1", title: "Fix login" }));
    expect(await make()).toEqual({ is: "taken" });
    read.mockRejectedValue(err("network_error"));
    expect(await make()).toEqual({ is: "taken" });
    // A list cut at its limit does not say that a task is gone.
    read.mockResolvedValue({ ...board(), whole: false });
    expect(await make()).toEqual({ is: "taken" });
    read.mockResolvedValue(board());
    create.mockResolvedValue({ task: { id: "tsk_2" } });
    expect(await make()).toEqual({ is: "made", task: "tsk_2", found: false });
  });

  it("takes over from someone who closed Mini in the middle, with the task that was made after all", async () => {
    await room("u2").update(KEY, { kind: "task", shape: S, title: "Fix the login", name: "Ben", state: "making" });
    now += MAKING_MS - 1;
    expect(await make()).toEqual({ is: "taken" });
    now += 1;
    read.mockResolvedValue(board({ id: "tsk_9", title: "fix the  login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_9", found: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("does not take a task of the same words for this shape’s own", async () => {
    read.mockResolvedValue(board({ id: "tsk_7", title: "Fix login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_1", found: false });
  });

  it("finds the task when only the answer was lost, and says it is not sure when it cannot", async () => {
    create.mockRejectedValue(err("timeout"));
    read.mockResolvedValueOnce(board({ id: "tsk_7", title: "Fix login" })).mockResolvedValueOnce(board({ id: "tsk_7", title: "Fix login" }, { id: "tsk_8", title: "Fix login" }));
    expect(await make()).toEqual({ is: "made", task: "tsk_8", found: false });
    entries.clear();
    expect(await make()).toEqual({ is: "refused", why: "Mini could not confirm the task. Look on the Board before you try again." });
    expect(kept()).toBeUndefined();
  });

  it("says why it was refused and gives the shape back", async () => {
    create.mockRejectedValue(err("forbidden", "Your role on this board is view only"));
    expect(await make()).toEqual({ is: "refused", why: "No task was made. Your role on this board is view only." });
    expect(entries.size).toBe(0);
  });

  it("makes nothing offline, also when the room only kept the place on this device", async () => {
    expect(await make({ room: room("u1", { status: "offline" }) })).toMatchObject({ is: "refused" });
    const r = room("u1");
    expect(await make({ room: { ...r, update: async (id, v, o) => { const e = { ...await r.update(id, v, o), seq: 0, pending: true as const }; entries.set(id, e); return e; } } })).toMatchObject({ is: "refused" });
    expect(create).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
  });

  it("makes nothing once the person has gone to another board", async () => {
    let here = true;
    const r = room("u1");
    expect(await make({ current: () => here, room: { ...r, update: async (...a) => { here = false; return r.update(...a); } } })).toEqual({ is: "gone" });
    expect(create).not.toHaveBeenCalled();
    expect(entries.size).toBe(0);
  });
});

describe("what a shape says", () => {
  it("makes the first line the task and the rest its notes", () => {
    expect(taskWords(box({ text: "\n Fix  login \nOnly on Safari\n\nSince Monday" }))).toEqual({ title: "Fix login", notes: "Only on Safari\n\nSince Monday" });
    expect(taskWords(box({ kind: "frame" }))).toEqual({ title: "", notes: "" });
    const long = "word ".repeat(60).trim(), w = taskWords(box({ text: long }));
    expect(w.title.length).toBeLessThanOrEqual(200);
    expect(w.notes).toBe(long);
  });
  it("offers a task for words and for frames, and not for an empty shape or a line", () => {
    expect(canBeTask(box({ text: "Fix" }))).toBe(true);
    expect(canBeTask(box({ kind: "frame" }))).toBe(true);
    expect(canBeTask(box({ text: "  " }))).toBe(false);
    expect(canBeTask({ kind: "connector", text: "yes" } as unknown as Shape)).toBe(false);
    expect(canBeTask(undefined)).toBe(false);
  });
});

describe("where a task stands", () => {
  const read = readBoard(answer([
    { id: "a", title: "A", columnId: "doing", assignee: "Ben" }, { id: "b", title: "B", column: "Done", assignee: "Ben" }, { id: "c", title: "C", columnId: "todo", assignee: null },
    { id: "d", title: "D", columnId: "doing", assignee: "bot:u1/b1" }, { id: "e", title: "E", columnId: "todo", assignee: "agent:Claude" },
  ]), ["a", "gone"]);
  const words = (id: string) => standingWords(standing(read, id));
  it("says who has it and the column, then Done, and never a bot’s address", () => {
    expect(["a", "b", "c", "d", "e"].map(words)).toEqual(["Ben · Doing", "Done", "To do", "A bot · Doing", "Claude · To do"]);
    expect(standingSentence(standing(read, "a"))).toBe("Ben has it, in Doing.");
  });
  it("goes by the board’s own done column when it names one", () => {
    const r = readBoard(answer([{ id: "a", title: "A", columnId: "doing" }, { id: "b", title: "B", columnId: "done" }], { doneColumn: "doing" }));
    expect(r?.tasks.get("a")?.done).toBe(true);
    expect(r?.tasks.get("b")?.done).toBe(false);
  });
  it("calls a task gone only when the whole Board was read after it was asked for", () => {
    expect(standing(read, "gone")).toEqual({ is: "gone" });
    expect(standing(read, "made since")).toEqual({ is: "unknown" });
    expect(standing(readBoard(answer(Array.from({ length: LIST_MAX }, (_, i) => ({ id: `t${i}`, title: "x" }))), ["gone"]), "gone")).toEqual({ is: "unknown" });
    expect(standing(null, "a")).toEqual({ is: "unknown" });
    expect(words("made since")).toBe("Task");
  });
  it("reads nothing from an answer of another form", () => {
    for (const bad of [null, "x", {}, { tasks: [] }, { board: {}, tasks: [] }]) expect(readBoard(bad)).toBeNull();
  });
});

describe("the links", () => {
  const value: LinkValue = { kind: "task", shape: S, title: "Fix login", name: "Asha", state: "made", task: "tsk_1" };
  it("keeps a link only under its own shape and with its task", () => {
    expect(linkProblem(KEY, value)).toBeNull();
    expect(linkProblem(linkKey("b:2"), value)).not.toBeNull();
    expect(linkProblem(KEY, { ...value, task: "" })).not.toBeNull();
    expect(linkProblem(KEY, { ...value, title: "x".repeat(201) })).not.toBeNull();
    expect(linkProblem(KEY, null)).not.toBeNull();
  });
  it("lets go of a place nobody finished", () => {
    const e: LinkEntry = { id: KEY, seq: 1, by: "u2", at: now, value: { kind: "task", shape: S, title: "Fix", name: "", state: "making" } };
    expect(linksOf([e], "u1", now).get(S)).toMatchObject({ state: "making", name: "Someone", mine: false });
    expect(linksOf([e], "u1", now + MAKING_MS).size).toBe(0);
  });
});

describe("when the connection goes just as it is pressed", () => {
  it("makes no task, and leaves the one a teammate made meanwhile on the shape", async () => {
    const portal = fakePortal(), h = fakeCollabHost(memberOf("member"), { request: portal.request });
    const open = () => createCollabRoom<LinkValue>(h.host, "canvas-tasks", { validate: linkProblem, presenceMs: 0 });
    const mine = await open(), theirs: LinkValue = { kind: "task", shape: S, title: "Fix login", name: "Ben", state: "made", task: "tsk_ben" };
    portal.up = false;
    expect(await make({ room: mine as unknown as LinkRoom })).toMatchObject({ is: "refused" });
    expect(create).not.toHaveBeenCalled();
    portal.up = true;
    portal.set(KEY, theirs);
    mine.close();
    // The next look at the room sends what still waited here.
    const again = await open();
    await new Promise((r) => setTimeout(r, 30));
    expect(portal.entries[KEY]).toMatchObject({ value: theirs, by: "usr_other" });
    again.close();
  });
});
