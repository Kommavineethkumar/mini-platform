// The way back from linked work (`teamboard.work.tasks.v1`): a note, a canvas or a session asks which tasks it is on, and hears
// only of tasks on the board the person asking can open.
import { afterEach, describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { NO_LINKS, linkOf, stored, type Work } from "../src/linkedWork";
import type { BoardData, Ctx } from "../src/core";
import { personalApi, personalKey } from "../src/personal";
import { sentBy } from "../src/origins";
import { privateKey, readPrivate, type PrivateWork } from "../src/privateWork";
import { LINKED_MAX, WORK_TASKS_MAX, linkedWork, madeAsked, tasksOfWork } from "../src/workTasks";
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

it("knows an event by its id, whichever of its dates it is asked from", async () => {
  const p = fakePortal(), day = (d: string): Work => ({ from: "schedule", title: "Standup", back: { eventId: "e1", day: d } });
  await create({ title: "Fix login" }, p.ctxFor());
  p.rooms.set(ROOM, rows(["tsk_1", day("2027-01-15"), 1]));
  expect((await ask(about(day("2027-02-19")), p.ctxFor())).tasks.map((t) => t.id)).toEqual(["tsk_1"]);
  expect((await ask({ from: "schedule", back: { eventId: "e2", day: "2027-01-15" } }, p.ctxFor())).total).toBe(0);
});

it("tells which tasks an event is on to Schedule and to the person alone, and refuses anyone else before anything is read", async () => {
  const p = fakePortal(), day = "2027-01-15", kv = new Map<string, unknown>();
  await create({ title: "Fix login" }, p.ctxFor());
  p.rooms.set(ROOM, rows(["tsk_1", { from: "schedule", title: "Standup", back: { eventId: "e1", day } }, 1]));
  const question = { from: "schedule", back: { eventId: "e1", day } } as const;
  for (const actor of [{ kind: "user" } as WorkerCtx["actor"], app("dev.mini.schedule")]) expect((await ask(question, withKv(p, actor, kv))).total).toBe(1);
  p.calls.length = 0;
  for (const [actor, more] of [[{ kind: "agent" }, {}], [{ kind: "external", name: "x" }, {}], [app("dev.mini.notes"), {}], [app("dev.mini.schedule"), { task: "run_1" }], [{ kind: "user" }, { task: "run_1" }]] as const)
    await expect(ask(question, withKv(p, actor as WorkerCtx["actor"], kv, more as Partial<WorkerCtx>)), JSON.stringify([actor, more])).rejects.toMatchObject({ code: "forbidden" });
  expect(p.calls).toEqual([]);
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
  // An app that names the ones it made is told of each, and when each is due.
  const p2 = fakePortal();
  for (let i = 1; i <= all; i++) await create({ title: `Task ${i}`, due: "2027-01-05" }, p2.ctxFor());
  const named = await ask({ ...about(NOTE), tasks: p2.tasks.map((t) => t.id) }, p2.ctxFor());
  expect([named.total, named.tasks.length, named.tasks[0]?.due]).toEqual([all, all, "2027-01-05"]);
});

it("refuses a question it cannot read, before anything is read", async () => {
  const p = fakePortal();
  for (const bad of [undefined, {}, { from: "mail", back: {} }, { from: "toString", back: {} }, { from: "notes" }, { from: "notes", back: { noteId: "../n" } }, { from: "notes", back: { noteId: "n1", x: 1 } }, { from: "schedule", back: { eventId: "e1", day: "2027-02-30" } }])
    await expect(ask(bad as Parameters<typeof ask>[0], p.ctxFor())).rejects.toMatchObject({ code: "invalid_input" });
  expect(p.calls).toEqual([]);
});

const personalCtx = (kv: Map<string, unknown>) => ({ actor: { kind: "user" }, context: { workspace: "local" }, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; value: unknown; prefix: string }) {
    if (op === "get") return { value: kv.get(a.key) ?? null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
    throw Object.assign(new Error(op), { code: "unsupported" });
  } }) as unknown as WorkerCtx;

it("reads a personal board's links as the board on this device wrote them, and makes no board to do it", async () => {
  const kv = new Map<string, unknown>(), ctx = personalCtx(kv);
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
    // Another app's own thing, by the same way back and only from that app.
    const file = { app: "dev.mini.files", back: FILE };
    expect(sentBy([["t6", { ...file, title: "plan.md" }], ["t7", { app: "com.acme.tables", title: "plan.md", back: FILE }]], file)).toEqual(["t6"]);
  });
  it("are answered with the linked ones, each once, as long as they are there", async () => {
    const data = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "a", title: "A", column: "done" }, { id: "b", title: "B", column: "todo" }] } as unknown as BoardData;
    expect(await tasksOfWork(work, NO_LINKS, async () => data, ["a", "gone", "b", "a"])).toEqual({ tasks: [{ id: "b", title: "B", column: "To do", done: false }, { id: "a", title: "A", column: "Done", done: true }], total: 2, done: 1 });
    expect(madeAsked({ tasks: ["a", 4, "x".repeat(300)] })).toEqual(["a"]);
    expect(madeAsked({})).toEqual([]);
  });
});

/** A host with `storage.kv` beside the fake portal. */
function withKv(p: ReturnType<typeof fakePortal>, actor: WorkerCtx["actor"], kv: Map<string, unknown>, more: Partial<WorkerCtx> = {}): WorkerCtx {
  const ctx = p.ctxFor(actor);
  return { ...ctx, ...more, cap: (async (cap: string, op: string, a: { key: string }) => (cap === "storage.kv" && op === "get" ? { value: kv.get(a.key) ?? null } : ctx.cap(cap, op, a as never))) as WorkerCtx["cap"] };
}
const app = (appId: string) => ({ kind: "app", appId }) as WorkerCtx["actor"];
const FILE = { view: "main", params: { path: "docs/plan.md" } };

it("tells an app which tasks its own thing is on, from what this person linked, and nobody else", async () => {
  const p = fakePortal();
  for (const title of ["Fix login", "Tell support"]) await create({ title }, p.ctxFor());
  const [login, support] = p.tasks.map((t) => t.id) as [string, string];
  const key = privateKey(p.ctxFor().context as Ctx);
  const mine = (task: string, w: PrivateWork, at: number) => ({ task, at, ...w });
  const kv = new Map<string, unknown>([[key, { v: 1, links: [
    mine(support, { app: "dev.mini.files", title: "plan.md", back: FILE }, 2), mine(login, { app: "dev.mini.files", title: "plan.md", back: FILE }, 1),
    mine(login, { app: "com.acme.tables", title: "Row 4", back: { view: "row", params: { row: 4 } } }, 3),
  ] }]]);
  p.calls.length = 0;
  expect((await ask({ back: FILE }, withKv(p, app("dev.mini.files"), kv))).tasks.map((t) => t.id)).toEqual([login, support]);
  expect((await ask({ back: { view: "row", params: { row: 4 } } }, withKv(p, app("com.acme.tables"), kv))).tasks.map((t) => t.id)).toEqual([login]);
  // The same words from another app are another thing.
  expect(await ask({ back: FILE }, withKv(p, app("com.acme.tables"), kv))).toEqual({ tasks: [], total: 0, done: 0 });
  expect(await ask({ back: FILE }, withKv(p, app("dev.mini.editor"), kv))).toEqual({ tasks: [], total: 0, done: 0 });
  // The room is not read for it, and nothing of the link goes to the portal.
  expect(JSON.stringify(p.calls)).not.toMatch(/board\.work|plan\.md|dev\.mini\.files/);
  for (const [actor, more] of [[{ kind: "user" }, {}], [{ kind: "agent" }, {}], [{ kind: "external", name: "x" }, {}], [app("dev.mini.files"), { task: "run_1" }]] as const)
    await expect(ask({ back: FILE }, withKv(p, actor as WorkerCtx["actor"], kv, more as Partial<WorkerCtx>))).rejects.toMatchObject({ code: "forbidden" });
  for (const back of [{ view: "main", params: { path: "../x" } }, { path: "docs/plan.md" }, "x"]) await expect(ask({ back } as never, withKv(p, app("dev.mini.files"), kv))).rejects.toMatchObject({ code: "invalid_input" });
});

it("answers the Browser for a page the board shares, whatever words were picked on it", async () => {
  const p = fakePortal();
  await create({ title: "Fix login" }, p.ctxFor());
  p.rooms.set(ROOM, rows(["tsk_1", { from: "browser", title: "Docs", back: { url: "https://example.com/docs" } }, 1]));
  const page = { back: { view: "main", params: { url: "https://example.com/docs?utm_source=x", quote: "words" } } };
  expect(await ask(page, p.ctxFor(app("dev.mini.browser")))).toMatchObject({ total: 1, tasks: [{ id: "tsk_1" }] });
  await expect(ask({ from: "browser", back: { url: "https://example.com/docs" } }, p.ctxFor())).rejects.toMatchObject({ code: "invalid_input" });
});

it("takes this person's own links away with a task deleted on the personal board", async () => {
  const kv = new Map<string, unknown>(), context = { workspace: "local" };
  const ctx = { actor: { kind: "user" }, context, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; value: unknown }) {
    if (op === "get") return { value: kv.get(a.key) ?? null };
    if (op === "set") { kv.set(a.key, structuredClone(a.value)); return {}; }
    throw Object.assign(new Error(op), { code: "unsupported" });
  } } as unknown as WorkerCtx;
  const board = personalApi(workerStore(ctx), { workspace: "local" });
  const a = await board.createTask({ title: "A" }), b = await board.createTask({ title: "B" });
  const key = privateKey(context as Ctx);
  kv.set(key, { v: 1, links: [a, b].map((t) => ({ task: t.id, at: 1, app: "dev.mini.files", title: "plan.md", back: FILE })) });
  await worker["teamboard.task.delete.v1"]({ id: a.id }, ctx);
  expect(readPrivate(kv.get(key)).map((l) => l.task)).toEqual([b.id]);
});

const CARD: Work = { from: "creative", title: "Book the room", back: { session: "s1", title: "Retro", kind: "review", card: "c1" } };
const makeFrom = async (p: ReturnType<typeof fakePortal>, input: Record<string, unknown>, ...ctx: Parameters<ReturnType<typeof fakePortal>["ctxFor"]>) => create({ title: "Book the room", ...input } as Parameters<typeof create>[0], p.ctxFor(...ctx));

it("keeps the way back to the card a task is made from, in the same step, and tells it from its session", async () => {
  const p = fakePortal();
  const { task, linked } = await makeFrom(p, { work: CARD });
  expect(linked).toBe(true);
  expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST projects/prj_1/tasks", `GET ${ROOM}`, `POST ${ROOM}/ops`, "GET projects/prj_1/board"]);
  const link = Object.entries(p.rooms.get(ROOM) ?? {})[0];
  expect(link).toEqual([linkOf(task.id, CARD, 0)?.key, expect.objectContaining({ value: { t: "work", v: 1, task: task.id, at: expect.any(Number), ...CARD } })]);
  expect((await ask(about(CARD), p.ctxFor())).tasks.map((t) => t.id)).toEqual([task.id]);
  // The session itself is on no task, and neither is another card.
  expect(await ask(about(RETRO), p.ctxFor())).toEqual({ tasks: [], total: 0, done: 0 });
  expect(await ask(about({ ...CARD, back: { ...CARD.back, card: "c2" } as Work["back"] }), p.ctxFor())).toEqual({ tasks: [], total: 0, done: 0 });
  // Without an item, nothing is said of a link.
  expect(await makeFrom(p, {})).toEqual({ task: expect.objectContaining({ title: "Book the room" }) });
});

it("puts the link in the room of the project the task goes to, or of the workspace", async () => {
  const p = fakePortal();
  expect((await makeFrom(p, { work: CARD, project: "prj_2" })).linked).toBe(true);
  expect((await makeFrom(p, { work: NOTE }, { kind: "user" }, WORKSPACE)).linked).toBe(true);
  expect([...p.rooms].map(([room, rows]) => [room, Object.keys(rows).length])).toEqual([
    ["orgs/org_1/collab/project/prj_2/dev.mini.teamboard/board.work", 1], ["orgs/org_1/collab/workspace/ws_1/dev.mini.teamboard/board.work", 1],
  ]);
});

it("makes the task when only the link cannot be kept, and says so", async () => {
  const p = fakePortal(), ctx = p.ctxFor();
  const refuses = (at: RegExp, status: number): WorkerCtx => ({ ...ctx, cap: async <T,>(c: string, op: string, a: { path?: string }) => (at.test(a.path ?? "") ? { status, body: {} } as T : ctx.cap<T>(c, op, a)) });
  for (const c of [refuses(/\/ops$/, 413), refuses(/board\.work$/, 502)]) expect((await create({ title: "Book the room", work: CARD as never }, c)).linked).toBe(false);
  // A room that holds as many links as it can takes no more, and is not asked to.
  p.rooms.set(ROOM, Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`w:t:${i}`, { value: {}, seq: i + 1, by: "u", at: 1 }])));
  p.calls.length = 0;
  expect((await create({ title: "Book the room", work: CARD as never }, ctx)).linked).toBe(false);
  expect(p.calls.some((c) => c.path.endsWith("/ops"))).toBe(false);
  expect(p.tasks).toHaveLength(3);
});

it("refuses an item it cannot read, or one of another app, before a task is made", async () => {
  const p = fakePortal();
  for (const work of [null, "x", [], {}, { from: "creative", title: "x" }, { ...CARD, at: 1 }, { ...CARD, title: "two\nlines" }, { ...CARD, back: { ...CARD.back, card: "v:c1:me" } }, { ...NOTE, from: "mail" }, { from: "schedule", title: "Standup", back: { eventId: "e1", day: "2027-01-15" } }])
    await expect(makeFrom(p, { work }), JSON.stringify(work)).rejects.toMatchObject({ code: "invalid_input" });
  // Not from Schedule itself either: only its own "Add to a task…" knows that everyone on this board sees the event.
  await expect(makeFrom(p, { work: { from: "schedule", title: "Dentist", back: { eventId: "e1", day: "2027-01-15" } } }, { kind: "app", appId: "dev.mini.schedule" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(makeFrom(p, { work: NOTE }, { kind: "app", appId: "dev.mini.creative" })).rejects.toMatchObject({ code: "forbidden" });
  expect([p.tasks, p.calls]).toEqual([[], []]);
  expect((await makeFrom(p, { work: CARD }, { kind: "app", appId: "dev.mini.creative" })).linked).toBe(true);
});

it("keeps the link of a personal board where the board on this device reads it, after what is there already", async () => {
  const kv = new Map<string, unknown>(), ctx = personalCtx(kv);
  const before = await device(teamNet(), mineScope(), kv).room("board.work");
  closing.push(before);
  const old = linkOf("tsk_old", NOTE, 1);
  if (!old) throw new Error("no link");
  await before.update(old.key, stored(old));
  await before.remove(old.key);
  const { task, linked } = await create({ title: "Book the room", work: CARD as never }, ctx);
  expect(linked).toBe(true);
  const room = await device(teamNet(), mineScope(), kv).room("board.work");
  closing.push(room);
  expect(room.entries()).toMatchObject([{ value: { task: task.id, from: "creative", back: CARD.back }, seq: 3 }]);
  // The room goes on from there: a link put on afterwards is numbered after it.
  await room.update(old.key, stored(old));
  expect(room.get(old.key)?.seq).toBe(4);
  expect((await ask(about(CARD), ctx)).tasks.map((t) => t.id)).toEqual([task.id]);
});

describe("everything of one canvas board that is on a task", () => {
  const linked = worker["teamboard.work.linked.v1"], TEAM = "canvas.team.abcdef";
  const shapes = (go: string | undefined, board?: string): Work => ({ from: "canvas", title: "Login flow", back: { ...(go ? { go } : {}), ...(board ? { board } : {}) } });
  it("is answered in one read, with each task as it stands: open first, then as they were linked, and one board at a time", async () => {
    const p = fakePortal({ canWrite: false }), q = fakePortal();
    for (const o of [{ title: "Ship it", column: "done" }, { title: "Fix login", column: "doing", assignee: "Priya" }, { title: "Tell support" }]) await create(o, q.ctxFor());
    p.tasks.push(...q.tasks);
    const [ship, login, support] = p.tasks.map((t) => t.id) as [string, string, string];
    p.rooms.set(ROOM, rows([ship, shapes("s:1"), 1], [support, shapes("s:1"), 3], [login, shapes("s:2,s:3"), 2], [login, shapes(undefined), 4], [login, shapes("s:9", TEAM), 5], [login, NOTE, 6], ["tsk_gone", shapes("s:4"), 7]));
    // Someone who may only view the Board hears the same, and nothing is written.
    expect(await linked({ from: "canvas" }, p.ctxFor())).toEqual({ total: 4, links: [
      { back: { go: "s:2,s:3" }, task: { id: login, title: "Fix login", column: "Doing", done: false, assignee: PRIYA.name } },
      { back: { go: "s:1" }, task: { id: support, title: "Tell support", column: "To do", done: false } },
      { back: {}, task: expect.objectContaining({ id: login }) },
      { back: { go: "s:1" }, task: { id: ship, title: "Ship it", column: "Done", done: true } },
    ] });
    expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual([`GET ${ROOM}`, "GET projects/prj_1/board"]);
    expect(await linked({ from: "canvas", board: TEAM }, p.ctxFor())).toMatchObject({ total: 1, links: [{ back: { go: "s:9", board: TEAM } }] });
  });
  it("leaves out what one person linked for themselves alone", async () => {
    const p = fakePortal();
    await create({ title: "Fix login" }, p.ctxFor());
    const kv = new Map<string, unknown>([[privateKey(p.ctxFor().context as Ctx), { v: 1, links: [{ task: "tsk_1", at: 1, app: "dev.mini.canvas", title: "Login flow", back: { view: "main", params: { go: "s:1" } } }] }]]);
    expect(await linked({ from: "canvas" }, withKv(p, app("dev.mini.canvas"), kv))).toEqual({ links: [], total: 0 });
  });
  it("lists five hundred at most, and says how many there are", async () => {
    const links = new Map([["a", Array.from({ length: LINKED_MAX + 3 }, (_, i) => linkOf("a", shapes(`s:${i + 1}`), i) as NonNullable<ReturnType<typeof linkOf>>)]]);
    const data = { board: { columns: [{ id: "todo", name: "To do" }] }, tasks: [{ id: "a", title: "A", column: "todo" }] } as unknown as BoardData;
    const r = await linkedWork(null, links, async () => data);
    expect([r.links.length, r.total, r.links[0]?.back]).toEqual([LINKED_MAX, LINKED_MAX + 3, { go: "s:1" }]);
  });
  it("passes a refusal on, and refuses what it cannot read before anything is read", async () => {
    const p = fakePortal(), ctx = p.ctxFor();
    for (const bad of [undefined, {}, { from: "schedule" }, { from: "notes" }, { from: "canvas", board: "../x" }, { from: "canvas", board: 4 }]) await expect(linked(bad as never, ctx), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    expect(p.calls).toEqual([]);
    const refused: WorkerCtx = { ...ctx, cap: async <T,>() => ({ status: 403, body: { error: { code: "forbidden", message: "No." } } }) as T };
    await expect(linked({ from: "canvas" }, refused)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("a shared record of a made app", () => {
  const LEAD: Work = { from: "made", title: "Acme", back: { app: "local.leads", key: "record:leads:r1" } };
  it("is asked about by name, or by its own app as it opens it, and a task is made from it with its link", async () => {
    const p = fakePortal();
    const { task, linked } = await create({ title: "Call Acme", work: { ...about(LEAD), title: "Acme" } }, p.ctxFor({ kind: "agent" } as WorkerCtx["actor"]));
    expect(linked).toBe(true);
    expect((await ask(about(LEAD), p.ctxFor())).tasks.map((t) => t.id)).toEqual([task.id]);
    expect((await ask({ back: { view: "main", params: { sharedItem: "record:leads:r1" } } }, p.ctxFor(app("local.leads")))).tasks.map((t) => t.id)).toEqual([task.id]);
    expect((await ask({ from: "made", back: { app: "local.leads", key: "record:leads:r2" } }, p.ctxFor())).total).toBe(0);
  });
  it("is named by its own app alone, and refused before a task is made when it cannot be read", async () => {
    const p = fakePortal(), work = { ...about(LEAD), title: "Acme" };
    await expect(create({ title: "Call Acme", work }, p.ctxFor(app("local.other")))).rejects.toMatchObject({ code: "forbidden" });
    for (const back of [{ app: "dev.mini.notes", key: "record:leads:r1" }, { app: "local.leads", key: "mine:1" }, { app: "local.leads" }]) await expect(create({ title: "Call Acme", work: { ...work, back } }, p.ctxFor())).rejects.toMatchObject({ code: "invalid_input" });
    expect(p.tasks).toEqual([]);
    expect((await create({ title: "Call Acme", work }, p.ctxFor(app("local.leads")))).linked).toBe(true);
  });
});
