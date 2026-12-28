// One task in full (teamboard.task.get.v1), and what "Run a recipe on this…" hands over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import type { BoardData, Task } from "../src/core";
import { NO_TASK, aboutOf, oneTask, weekLater } from "../src/oneTask";
import { personalKey, seedState } from "../src/personal";
import { forTask, onThisBoard, recipesForTasks } from "../src/recipeThis";
import worker from "../src/worker";
import { columns, fakePortal } from "./fake-portal";

const NOTES = "Tell customers what is new.\n\n- [x] Draft\n  - [ ] Title\n- [ ] Ask Sam\n\nBefore Friday.";
const task = (o: Partial<Task>): Task => ({ id: "tsk_1", boardId: "b", workspaceId: "w", projectId: null, title: "Launch letter", notes: NOTES, column: "todo", order: 1, assignee: null, assigneeLabel: null, due: null, labels: ["Launch"], fields: {}, commentCount: 0, createdBy: { id: "me", name: "Me" }, updatedAt: 1, ...o }) as unknown as Task;
const data = (...tasks: Task[]) => ({ board: { columns, workspace: null, project: null, fields: [] }, people: [], tasks }) as unknown as BoardData;
const read = (o: Partial<Task>) => oneTask("tsk_1", data(task(o)), "2026-12-24", "done");

describe("one task in full", () => {
  it("gives its notes whole, its steps as a checklist, and both apart", () => {
    const t = read({ due: "2026-12-23" });
    expect(t).toMatchObject({ id: "tsk_1", title: "Launch letter", notes: NOTES, labels: ["Launch"], due: "2026-12-23", done: false, person: "", count: 1 });
    expect(t.checklist).toBe("- [x] Draft\n  - [ ] Title\n- [ ] Ask Sam");
    expect(t.about).toBe("Tell customers what is new.\n\nBefore Friday.");
    expect(t.notesAgain).toBe(NOTES.replace("[x]", "[ ]"));
    expect(t.text).toMatch(/^In [^,]+, due 2026-12-23\.\n\nTell customers/);
    expect(read({ notes: "x".repeat(5000) }).notes).toHaveLength(5000);
  });
  it("for a task to make again it leaves out that this one was asked for with a form", () => {
    const notes = `${NOTES}\n\nAsked with the form “Letter”.`;
    expect(read({ notes })).toMatchObject({ notes, notesAgain: NOTES.replace("[x]", "[ ]") });
  });
  it("a task without steps is the one line of its checklist; without notes there is nothing to say of it", () => {
    expect(read({ notes: "" })).toMatchObject({ checklist: "- [ ] Launch letter", about: "", notes: "", notesAgain: "" });
    expect(aboutOf("Only words")).toBe("Only words");
  });
  it("next week is a week after its date, and never a day that is over", () => {
    expect(weekLater("2026-12-28", "2026-12-24")).toBe("2027-01-04");
    expect(weekLater("2026-12-01", "2026-12-24")).toBe("2026-12-29");
    expect(weekLater("2026-12-17", "2026-12-24")).toBe("2026-12-31");
    expect(weekLater(null, "2026-12-24")).toBe("2026-12-31");
  });
  it("names the person it is given to, never a bot or an agent: a copy must not start one", () => {
    expect(read({ assignee: "user:usr_priya", assigneeLabel: "Priya Raman" }).person).toBe("Priya Raman");
    expect(read({ assignee: "bot:usr_1/helper", assigneeLabel: "Helper" }).person).toBe("");
    expect(read({ assignee: null, assigneeLabel: "Agent" }).person).toBe("");
  });
  it("says in plain words when the task is not there", () => {
    expect(() => oneTask("tsk_9", data(task({})), "2026-12-24", "done")).toThrow(NO_TASK);
    expect(() => oneTask("tsk_9", null, "2026-12-24", undefined)).toThrow(NO_TASK);
    expect(() => oneTask("tsk_9", null, "2026-12-24", undefined)).toThrow(expect.objectContaining({ code: "not_found" }));
  });
});

describe("teamboard.task.get.v1", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 12)); });
  afterEach(() => { vi.useRealTimers(); });
  const get = worker["teamboard.task.get.v1"];
  const personal = (stored?: unknown) => {
    const ops: string[] = [];
    const ctx = { context: { workspace: "local:ws_1" }, actor: { kind: "app", appId: "dev.mini.recipes" }, settings: {}, invoke: vi.fn(), log: () => {}, cap: async (_c: string, op: string, a: { key: string }) => { ops.push(op); return { value: a.key === personalKey("local:ws_1") ? stored : undefined }; } };
    return { ctx: ctx as unknown as WorkerCtx, ops };
  };
  it("is declared as reading, and only reads: a personal board nobody opened is not made for it", async () => {
    const a = manifest.actions.find((x) => x.id === "teamboard.task.get.v1");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    const none = personal();
    await expect(get({ id: "tsk_1" }, none.ctx)).rejects.toThrow(NO_TASK);
    expect(none.ops).toEqual(["get"]);
    const state = seedState("local:ws_1", 1), first = state.tasks[0];
    if (!first) throw new Error("no task");
    const some = personal(state);
    const out = await get({ id: first.id }, some.ctx);
    expect(out).toMatchObject({ id: first.id, title: first.title });
    // Every other key is there each time; these say in their description when they are.
    expect(Object.keys(a?.output.properties ?? {}).filter((k) => !(k in out))).toEqual(["milestone", "risk", "commentList", "commentsLeftOut"]);
    expect(new Set(some.ops)).toEqual(new Set(["get"]));
    await expect(get({ id: "../x" }, some.ctx)).rejects.toThrow('"id" must be a task id');
  });
  it("on a team's board it asks for the board that is open and nothing else, so it can't reach another project's task", async () => {
    const p = fakePortal();
    await expect(get({ id: "tsk_elsewhere" }, p.ctxFor())).rejects.toThrow(NO_TASK);
    expect(p.calls.every((c) => c.method === "GET" && /\/board/.test(c.path))).toBe(true);
  });
});

it("hands over the id and the title, and only of a task on the board that is open", () => {
  expect(forTask(task({ title: "T".repeat(300) }))).toEqual({ kind: "task", id: "tsk_1", title: "T".repeat(200) });
  expect(onThisBoard({ projectId: null }, false, null)).toBe(true);
  expect(onThisBoard({ projectId: "prj_1" }, false, "org_1/prj_1")).toBe(true);
  expect(onThisBoard({ projectId: "prj_2" }, false, "prj_1")).toBe(false);
  expect(onThisBoard({ projectId: "prj_2" }, false, undefined)).toBe(false);
  expect(onThisBoard({ projectId: null }, true, undefined)).toBe(true);
});

it("several go together, without the ones of another project's board, which are counted", () => {
  const all = [task({ id: "tsk_1", projectId: "prj_1" }), task({ id: "tsk_2", projectId: "prj_2" })];
  expect(recipesForTasks(all, false, "org_1/prj_1")?.label).toBe("Run a recipe on this…");
  expect(recipesForTasks(all, true, undefined)?.label).toBe("Run a recipe on these 2…");
  expect(recipesForTasks(all, false, "prj_3")).toBeNull();
});
