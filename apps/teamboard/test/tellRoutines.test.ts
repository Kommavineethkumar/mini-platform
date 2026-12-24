import { expect, it, vi } from "vitest";
import type { BoardApi } from "../src/portal";
import type { BoardData, Task } from "../src/core";
import { eventsOf, telling } from "../src/tellRoutines";
import worker from "../src/worker";
import { ME, fakePortal } from "./fake-portal";

const board = { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] } as BoardData["board"];
const task = (o: Partial<Task> = {}): Task => ({ id: "t1", title: "Ship it", notes: "secret plans", column: "todo", assignee: null, assigneeLabel: null, ...o }) as Task;

it("tells what a change was, by id, title and column, and never the notes", () => {
  expect(eventsOf(task(), task({ column: "done" }), board)).toEqual([
    ["teamboard.task.moved", { taskId: "t1", title: "Ship it", column: "Done" }], ["teamboard.task.done", { taskId: "t1", title: "Ship it" }]]);
  expect(eventsOf(task({ column: "done" }), task({ column: "todo" }), board).map((e) => e[0])).toEqual(["teamboard.task.moved"]);
  expect(eventsOf(null, task({ assignee: "bot:u1/scout" }), board)).toEqual([["teamboard.task.assigned", { taskId: "t1", title: "Ship it", assignee: "bot:u1/scout" }]]);
  expect(eventsOf(task({ assignee: "bot:u1/scout" }), task({ assignee: "bot:u1/scout", title: "New name" }), board)).toEqual([]);
  expect(eventsOf(null, task(), board)).toEqual([]);
});

it("tells from the board after a change is saved, and not when it was not", async () => {
  const tell = vi.fn();
  const saved = task();
  const api = telling({
    board: async () => ({ board, tasks: [saved] }), createTask: async () => task({ id: "t2" }),
    updateTask: async () => { throw new Error("conflict"); }, moveTask: async (_id: string, to: { column: string }) => task({ column: to.column }),
  } as unknown as BoardApi, tell);
  await api.moveTask("t1", { column: "done" }); // not listed yet: what it was is not known
  expect(tell).not.toHaveBeenCalled();
  await api.board();
  await api.moveTask("t1", { column: "done" });
  expect(tell.mock.calls.map((c) => c[0])).toEqual(["teamboard.task.moved", "teamboard.task.done"]);
  tell.mockClear();
  await expect(api.updateTask("t1", { column: "todo" })).rejects.toThrow("conflict");
  await api.createTask({ title: "x" });
  expect(tell).not.toHaveBeenCalled();
  tell.mockImplementation(() => { throw new Error("no"); });
  expect((await api.moveTask("t1", { column: "todo" })).column).toBe("todo");
});

it("tells from the worker for the person, and not for a recipe or an agent", async () => {
  const run = async (actor: object) => {
    const p = fakePortal();
    const ctx = p.ctxFor(actor as never);
    const sent: { event: string; payload: object }[] = [];
    const cap = ctx.cap.bind(ctx);
    ctx.cap = (async (c: string, op: string, a: unknown) => (c === "actions.invoke" ? { actions: [{ id: "recipes.trigger.event.v1" }] } : cap(c, op, a))) as typeof ctx.cap;
    ctx.invoke = (async (_a: string, input: never) => { sent.push(input); return {}; }) as typeof ctx.invoke;
    const { task: made } = await worker["teamboard.task.create.v1"]({ title: "Ship it", assignee: `bot:${ME.id}/scout` }, ctx);
    await worker["teamboard.task.update.v1"]({ id: made.id, column: "Done" }, ctx);
    return sent.map((s) => s.event);
  };
  expect(await run({ kind: "user" })).toEqual(["teamboard.task.assigned", "teamboard.task.moved", "teamboard.task.done"]);
  expect(await run({ kind: "app", appId: "dev.mini.recipes" })).toEqual([]);
  expect(await run({ kind: "agent", runId: "r", appId: "dev.mini.agent" })).toEqual([]);
});
