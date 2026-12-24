// The way back from linked work (`teamboard.work.tasks.v1`): a note, a canvas or a session asks which tasks it is on, and hears
// only of tasks on the board the person asking can open.
import { afterEach, describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { linkOf, stored, type Work } from "../src/linkedWork";
import { personalApi, personalKey } from "../src/personal";
import type { BoardData } from "../src/core";
import { sentBy } from "../src/origins";
import { WORK_TASKS_MAX, madeAsked, tasksOfWork } from "../src/workTasks";
import worker, { workerStore } from "../src/worker";
import { PRIYA, fakePortal } from "./fake-portal";
import { device, mineScope, teamNet } from "./team";

const ask = worker["teamboard.work.tasks.v1"], create = worker["teamboard.task.create.v1"];
const NOTE: Work = { from: "notes", title: "Launch notes", back: { noteId: "n1" } };
const RETRO: Work = { from: "creative", title: "Retro", back: { session: "s1", title: "Retro", kind: "review" } };
const about = ({ from, back }: Work) => ({ from, back: back as Record<string, unknown> });
const ROOM = "orgs/org_1/collab/project/prj_1/dev.mini.teamboard/board.work";
const WORKSPACE = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } as WorkerCtx["context"];

/** Rows of the room as the portal keeps them. */
function rows(...links: [task: string, work: Work, at: number][]): Record<string, unknown> {
  return Object.fromEntries(links.map(([task, work, at]) => {
    const link = linkOf(task, work, at);
    if (!link) throw new Error("no link");
    return [link.key, { value: stored(link), seq: at, by: "u", at }];
  }));
}
const closing: { close(): void }[] = [];
afterEach(() => { for (const r of closing.splice(0)) r.close(); });

it("answers the tasks a note is on: open first, then as they were linked, with the column's name and who has it", async () => {
  const p = fakePortal();
  for (const o of [{ title: "Ship it", column: "done" }, { title: "Fix login", column: "doing", assignee: "Priya" }, { title: "Tell support" }, { title: "Not linked" }]) await create(o, p.ctxFor());
  const [ship, login, support] = p.tasks.map((t) => t.id) as [string, string, string];
  p.rooms.set(ROOM, rows([support, NOTE, 3], [ship, NOTE, 1], [login, NOTE, 2], [login, RETRO, 2]));
  expect(await ask(about(NOTE), p.ctxFor())).toEqual({ total: 3, done: 1, tasks: [
    { id: login, title: "Fix login", column: "Doing", done: false, assignee: PRIYA.name },
    { id: support, title: "Tell support", column: "To do", done: false },
    { id: ship, title: "Ship it", column: "Done", done: true },
  ] });
  // A session is the same session under the name it has now.
  expect((await ask({ from: "creative", back: { session: "s1", title: "Retro, May", kind: "review" } }, p.ctxFor())).tasks.map((t) => t.id)).toEqual([login]);
});

it("answers a viewer too, and only reads", async () => {
  const p = fakePortal({ canWrite: false });
  p.tasks.push({ ...(await made()), id: "tsk_1" });
  p.rooms.set(ROOM, rows(["tsk_1", NOTE, 1]));
  expect((await ask(about(NOTE), p.ctxFor())).tasks).toMatchObject([{ id: "tsk_1", title: "Fix login" }]);
  expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${ROOM}`, "GET projects/prj_1/board"]);
});
async function made() { const p = fakePortal(); await create({ title: "Fix login" }, p.ctxFor()); const t = p.tasks[0]; if (!t) throw new Error("no task"); return t; }

it("answers for the place it is asked in: the workspace's own room, never a project's", async () => {
  const p = fakePortal();
  await create({ title: "Fix login" }, p.ctxFor());
  p.rooms.set(ROOM, rows(["tsk_1", NOTE, 1]));
  p.calls.length = 0;
  expect(await ask(about(NOTE), p.ctxFor({ kind: "user" }, WORKSPACE))).toEqual({ tasks: [], total: 0, done: 0 });
  expect(p.calls.map((c) => c.path)).toEqual(["orgs/org_1/collab/workspace/ws_1/dev.mini.teamboard/board.work"]);
});

it("passes the portal's refusal on when the person may not see the board", async () => {
  const p = fakePortal(), ctx = p.ctxFor();
  const refused: WorkerCtx = { ...ctx, cap: async <T,>() => ({ status: 404, body: { error: { code: "not_found", message: "Project not found." } } }) as T };
  await expect(ask(about(NOTE), refused)).rejects.toMatchObject({ code: "not_found" });
});

it("says nothing of an item no task has, a link that was taken off, a deleted task, or a row that is not what its key says", async () => {
  const p = fakePortal();
  await create({ title: "Fix login" }, p.ctxFor());
  const link = Object.entries(rows(["tsk_1", NOTE, 1]))[0];
  if (!link) throw new Error("no link");
  p.calls.length = 0;
  for (const room of [
    {}, rows(["tsk_1", RETRO, 1]), rows(["tsk_1", { ...NOTE, back: { noteId: "n2" } }, 1]),
    { [link[0]]: { tomb: true, seq: 2, by: "u", at: 2 } }, { "w:tsk_1:0000000000000000": link[1] }, { [link[0]]: null },
  ]) { p.rooms.set(ROOM, room); expect(await ask(about(NOTE), p.ctxFor())).toEqual({ tasks: [], total: 0, done: 0 }); }
  // Without a link the board itself is not read.
  expect(p.calls.every((c) => c.path === ROOM)).toBe(true);
  p.rooms.set(ROOM, rows(["tsk_gone", NOTE, 1], ["tsk_1", NOTE, 2]));
  expect(await ask(about(NOTE), p.ctxFor())).toMatchObject({ total: 1, tasks: [{ id: "tsk_1" }] });
});

it("lists twenty at most and says how many there are", async () => {
  const p = fakePortal(), all = WORK_TASKS_MAX + 5;
  for (let i = 1; i <= all; i++) await create({ title: `Task ${i}` }, p.ctxFor());
  p.rooms.set(ROOM, rows(...p.tasks.map((t, i): [string, Work, number] => [t.id, NOTE, i])));
  const r = await ask(about(NOTE), p.ctxFor());
  expect([r.total, r.tasks.length, r.tasks[0]?.title]).toEqual([all, WORK_TASKS_MAX, "Task 1"]);
});

it("refuses a question it cannot read, before anything is read", async () => {
  const p = fakePortal();
  for (const bad of [undefined, {}, { from: "mail", back: {} }, { from: "toString", back: {} }, { from: "notes" }, { from: "notes", back: { noteId: "../n" } }, { from: "notes", back: { noteId: "n1", x: 1 } }])
    await expect(ask(bad as Parameters<typeof ask>[0], p.ctxFor())).rejects.toMatchObject({ code: "invalid_input" });
  expect(p.calls).toEqual([]);
});

it("reads a personal board's links as the board on this device wrote them, and makes no board to do it", async () => {
  const kv = new Map<string, unknown>();
  const ctx = { actor: { kind: "user" }, context: { workspace: "local" }, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; value: unknown; prefix: string }) {
    if (op === "get") return { value: kv.get(a.key) ?? null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
    throw Object.assign(new Error(op), { code: "unsupported" });
  } } as unknown as WorkerCtx;
  const room = await device(teamNet(), mineScope(), kv).room("board.work");
  closing.push(room);
  const keep = async (task: string, at: number) => { const l = linkOf(task, NOTE, at); if (l) await room.update(l.key, stored(l)); return l?.key ?? ""; };
  await keep("tsk_gone", 1);
  expect(await ask(about(NOTE), ctx)).toEqual({ tasks: [], total: 0, done: 0 });
  expect(kv.has(personalKey("local"))).toBe(false);
  const task = await personalApi(workerStore(ctx), { workspace: "local" }).createTask({ title: "Fix login" });
  const key = await keep(task.id, 2);
  expect(await ask(about(NOTE), ctx)).toEqual({ total: 1, done: 0, tasks: [{ id: task.id, title: "Fix login", column: "To do", done: false }] });
  await room.remove(key);
  expect(await ask(about(NOTE), ctx)).toEqual({ tasks: [], total: 0, done: 0 });
});

describe("the tasks made of a note through Send to…, and the ones Notes made itself", () => {
  const work = { from: "notes" as const, back: { noteId: "n_1" } };
  it("are the ones this device keeps for that very note", () => {
    const from = (app: string, noteId: unknown, view = "main") => ({ app, title: "Offsite", back: { view, params: { noteId } } });
    const raw = [["t1", from("dev.mini.notes", "n_1")], ["t2", from("dev.mini.notes", "n_2")], ["t3", from("dev.mini.agent", "n_1")], ["t4", from("dev.mini.notes", "n_1", "capture")], ["t5", { app: "dev.mini.notes" }], "x", [6, from("dev.mini.notes", "n_1")]];
    expect(sentBy(raw, work)).toEqual(["t1"]);
    expect(sentBy(null, work)).toEqual([]);
  });
  it("are answered with the linked ones, each once, as long as they are there", async () => {
    const data = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "a", title: "A", column: "done" }, { id: "b", title: "B", column: "todo" }] } as unknown as BoardData;
    expect(await tasksOfWork(work, [], async () => data, ["a", "gone", "b", "a"])).toEqual({ tasks: [{ id: "b", title: "B", column: "To do", done: false }, { id: "a", title: "A", column: "Done", done: true }], total: 2, done: 1 });
    expect(madeAsked({ tasks: ["a", 4, "x".repeat(300)] })).toEqual(["a"]);
    expect(madeAsked({})).toEqual([]);
  });
});
