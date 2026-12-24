// Repeating tasks through the actions: in words, finished by an agent, a widget or the command line, and tried again.
import type { Actor, WorkerCtx } from "@mini/sdk/worker";
import type { LauncherItem } from "@mini/types/launcher";
import { describe, expect, it } from "vitest";
import { dayString } from "../src/core";
import type { Board, Task } from "../src/core";
import { linkOf, stored } from "../src/linkedWork";
import { personalKey } from "../src/personal";
import type { PersonalState } from "../src/personal";
import { nextDate, readPattern, repeatOf } from "../src/repeat";
import type { Repeat } from "../src/repeat";
import worker from "../src/worker";
import { taskShare } from "../src/sendTo";
import { fakePortal } from "./fake-portal";

const today = dayString(new Date());
const away = (n: number) => { const d = new Date(); return dayString(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };
const pattern = (w: string): Repeat => must(readPattern(w, today));
type Out = { task: Record<string, unknown> & { id: string }; next?: Record<string, unknown>; note?: string };
const run = (id: string, input: unknown, ctx: WorkerCtx) => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id]?.(input, ctx) as Promise<Out>;
const create = (input: object, ctx: WorkerCtx) => run("teamboard.task.create.v1", input, ctx);
const update = (input: object, ctx: WorkerCtx) => run("teamboard.task.update.v1", input, ctx);
const list = async (ctx: WorkerCtx) => (await run("teamboard.tasks.list.v1", {}, ctx) as unknown as { tasks: Record<string, unknown>[] }).tasks;

function personal() {
  const kv = new Map<string, string>(), text = (v: unknown) => (v === undefined || v === null ? undefined : JSON.stringify(v));
  const ctx = (actor: Actor = { kind: "user" }) => ({
    actor, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(name: string, op: string, a: { key: string; value?: unknown; expected?: { value?: unknown }; replacement?: { value?: unknown } }) {
      if (name !== "storage.kv") return { actions: [] };
      if (op === "get") { const v = kv.get(a.key); return { value: v === undefined ? null : JSON.parse(v) }; }
      if (op === "set") { kv.set(a.key, JSON.stringify(a.value)); return {}; }
      if (op !== "compareExchange") return {};
      if (kv.get(a.key) !== text(a.expected?.value)) return { swapped: false };
      kv.set(a.key, JSON.stringify(a.replacement?.value));
      return { swapped: true };
    },
  }) as unknown as WorkerCtx;
  const tasks = (title: string): Task[] => (JSON.parse(must(kv.get(personalKey("local:ws_1")))) as PersonalState).tasks.filter((t) => t.title === title);
  return { ctx, tasks };
}
const AGENT: Actor = { kind: "agent" } as Actor;

describe("in words", () => {
  it("makes one that repeats, on the first day that fits, and answers it in words", async () => {
    const p = personal();
    const { task } = await create({ title: "Send the report", notes: "Numbers", repeat: "every weekday" }, p.ctx(AGENT));
    expect(task).toMatchObject({ repeat: "every weekday", notes: "Numbers" });
    const dow = new Date().getDay();
    expect(task.due).toBe(away(dow === 6 ? 2 : dow === 0 ? 1 : 0));
    expect(p.tasks("Send the report")[0]?.notes).toBe("Repeats every weekday\n\nNumbers");
    expect((await list(p.ctx())).find((t) => t.id === task.id)).toMatchObject({ repeat: "every weekday", notes: "Numbers" });
    expect((await create({ title: "Once" }, p.ctx())).task).not.toHaveProperty("repeat");
  });
  it("goes by the due date it is given, and turns down words that are no pattern", async () => {
    const p = personal();
    expect((await create({ title: "Rent", due: "2027-01-31", repeat: "every month" }, p.ctx())).task).toMatchObject({ repeat: "every month on the 31st", due: "2027-01-31" });
    await expect(create({ title: "x", repeat: "sometimes" }, p.ctx())).rejects.toThrow(/every weekday/);
    await expect(create({ title: "x", repeat: 3 }, p.ctx())).rejects.toThrow(/"repeat" must be/);
  });
  it("changes it, stops it, and keeps it when the notes are written anew", async () => {
    const p = personal(), { task } = await create({ title: "Rent", due: "2027-01-04", repeat: "every week" }, p.ctx());
    expect((await update({ id: task.id, notes: "New" }, p.ctx(AGENT))).task).toMatchObject({ repeat: "every week on Monday", notes: "New" });
    expect((await update({ id: task.id, repeat: "every 2 weeks on Monday and Friday" }, p.ctx())).task).toMatchObject({ repeat: "every 2 weeks on Monday and Friday", notes: "New" });
    expect((await update({ id: task.id, repeat: "every 2 weeks on Monday and Friday" }, p.ctx())).task).toMatchObject({ repeat: "every 2 weeks on Monday and Friday" });
    for (const stop of [null, "none"]) expect((await update({ id: task.id, repeat: stop }, p.ctx())).task).not.toHaveProperty("repeat");
    expect(p.tasks("Rent")[0]?.notes).toBe("New");
  });
});

describe("finished through an action", () => {
  it("makes one for an agent, once however often it is asked, and takes it back with the widget's undo", async () => {
    const p = personal(), { task } = await create({ title: "Water the plants", repeat: "every 3 days", due: away(-7) }, p.ctx());
    const both = await Promise.all([AGENT, { kind: "user" } as Actor, AGENT].map((a) => update({ id: task.id, column: "done" }, p.ctx(a))));
    expect(both.filter((r) => r.next)).toHaveLength(1);
    await update({ id: task.id, column: "Done" }, p.ctx(AGENT));
    const after = p.tasks("Water the plants");
    expect(after).toHaveLength(2);
    expect(after.filter((t) => repeatOf(t.notes))).toMatchObject([{ column: "todo", due: nextDate(pattern("every 3 days"), away(-7), today) }]);
    expect(await update({ id: task.id, column: "todo" }, p.ctx())).toMatchObject({ note: "The next one was taken away.", task: { repeat: "every 3 days" } });
    expect(p.tasks("Water the plants")).toHaveLength(1);
  });
  it("names what the next one needs when a bot had the task", async () => {
    const p = personal(), { task } = await create({ title: "Sort the mail", repeat: "every day", assignee: "agent:Scout" }, p.ctx());
    const r = await update({ id: task.id, column: "done" }, p.ctx());
    expect(r.note).toBe(`The next one is due ${away(1)}. It has nobody yet, because a bot would start on it now.`);
    expect(r.next).toMatchObject({ assignee: null, repeat: "every day" });
  });
  it("makes one on a team's board, and leaves it there on a portal that cannot take it away", async () => {
    const p = fakePortal(), { task } = await create({ title: "Report", repeat: "every day", due: today, labels: ["Docs"] }, p.ctxFor());
    const r = await update({ id: task.id, column: "Done" }, p.ctxFor());
    expect(r).toMatchObject({ next: { due: away(1), columnId: "todo", labels: ["Docs"], repeat: "every day" } });
    expect(await update({ id: task.id, column: "To do" }, p.ctxFor())).toMatchObject({ note: expect.stringContaining("This portal cannot take it away.") });
    expect(p.tasks.filter((t) => repeatOf(t.notes))).toHaveLength(1);
  });
  it.each(["prj_1", "prj_2"])("leaves the next one that a note was added to, on the board of %s", async (project) => {
    // The other project's links are kept with that project, not with the board that is open.
    const on = project === "prj_1" ? {} : { project };
    const p = fakePortal(), { task } = await create({ title: "Report", repeat: "every day", due: today, ...on }, p.ctxFor());
    const r = await update({ id: task.id, column: "Done", ...on }, p.ctxFor()), next = String(r.next?.id);
    const link = must(linkOf(next, { from: "notes", title: "Numbers", back: { noteId: "n1" } }, 1));
    p.rooms.set(`orgs/org_1/collab/project/${project}/dev.mini.teamboard/board.work`, { [link.key]: { value: stored(link), seq: 1, by: "u", at: 1 } });
    expect(await update({ id: task.id, column: "To do", ...on }, p.ctxFor())).toMatchObject({ note: expect.stringContaining("stays. It was already changed.") });
    expect(p.tasks.map((t) => t.id)).toContain(next);
  });
  it("does nothing for a task that does not repeat, or that only moved along", async () => {
    const p = personal(), once = await create({ title: "Once", due: today }, p.ctx()), many = await create({ title: "Many", repeat: "every day" }, p.ctx());
    expect(await update({ id: once.task.id, column: "done" }, p.ctx())).not.toHaveProperty("next");
    expect(await update({ id: many.task.id, column: "doing" }, p.ctx())).not.toHaveProperty("next");
    expect(p.tasks("Many")).toHaveLength(1);
  });
});

describe("a task that repeats, seen elsewhere", () => {
  it("says how it repeats in the launcher as a fact, not in the notes, and marking it done there makes the next one", async () => {
    const ctx = fakePortal().ctxFor();
    await worker["teamboard.task.create.v1"]({ title: "Send the weekly report", notes: "To the whole team", due: "2099-01-05", assignee: "me", repeat: "every week" }, ctx);
    const seen = async () => ((await worker["teamboard.launcher.tasks.v1"](undefined, ctx)) as { items: LauncherItem[] }).items;
    const [row] = await seen();
    expect(row?.detail).toMatchObject({ markdown: "To the whole team", facts: expect.arrayContaining([{ label: "Repeats", value: "Every week on Monday" }]) });
    const done = row?.actions?.find((a) => a.title === "Mark done");
    if (done?.do !== "run") throw new Error("Mark done must run an action");
    await worker["teamboard.task.update.v1"](done.input as { id: string }, ctx);
    const after = await seen();
    expect(after.map((i) => i.title)).toEqual(["Send the weekly report", "Send the weekly report"]);
    expect(after[0]?.detail?.facts).toContainEqual({ label: "Due", value: "2099-01-12" });
    expect(after[1]?.detail?.markdown).toBe("To the whole team");
  });

  it("leaves the line out of what is sent to another app", () => {
    const task = { id: "t1", title: "Pay the rent", notes: "Repeats every month on the 1st\n\nFrom the joint account", column: "todo", due: null } as unknown as Task;
    expect(taskShare(task, { columns: [] } as unknown as Board, "2026-12-24").text).toBe("From the joint account");
  });
});
