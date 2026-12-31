// The planning half of the board API: the portal client's paths and bodies, and the personal board doing the same locally.
import { describe, expect, it } from "vitest";
import { boardApi } from "../src/portal";
import type { PortalClient } from "../src/portal";
import { personalApi, personalKey } from "../src/personal";
import type { KvStore, PersonalState } from "../src/personal";
import { MAX_DEPENDENCIES, blockedGate } from "../src/plan";
import type { Task } from "../src/core";

// ---------------------------------------------------------------- the portal client

describe("portal client: milestones, dependencies, forced moves and approvals", () => {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const answer: Record<string, unknown> = {};
  const client: PortalClient = {
    async request(method, path, body) {
      calls.push({ method, path, body });
      return (answer[`${method} ${path}`] ?? {}) as never;
    },
  };
  const projectApi = boardApi(client, { account: "a", org: "a/org_1", workspace: "a/ws_1", project: "a/prj_1" });
  const workspaceApi = boardApi(client, { account: "a", org: "a/org_1", workspace: "a/ws_1" });
  const last = () => calls[calls.length - 1];

  it("reads and writes milestones under the project, or under the workspace when there is no project", async () => {
    answer["GET /projects/prj_1/milestones"] = { milestones: [{ id: "m1", title: "Beta", dueDate: null, status: "open" }] };
    expect((await projectApi.milestones()).map((m) => m.id)).toEqual(["m1"]);
    await workspaceApi.milestones();
    expect(last()).toEqual({ method: "GET", path: "/workspaces/ws_1/milestones", body: undefined });

    answer["POST /projects/prj_1/milestones"] = { milestone: { id: "m2", title: "GA", dueDate: "2026-12-01", status: "open" } };
    expect((await projectApi.createMilestone({ title: "GA", dueDate: "2026-12-01" })).id).toBe("m2");
    expect(last()).toEqual({ method: "POST", path: "/projects/prj_1/milestones", body: { title: "GA", dueDate: "2026-12-01" } });
    await workspaceApi.createMilestone({ title: "Q4" });
    expect(last().path).toBe("/workspaces/ws_1/milestones");

    await projectApi.updateMilestone("m2", { status: "closed", dueDate: null });
    expect(last()).toEqual({ method: "PATCH", path: "/milestones/m2", body: { status: "closed", dueDate: null } });
    await projectApi.deleteMilestone("m2");
    expect(last()).toEqual({ method: "DELETE", path: "/milestones/m2", body: undefined });
  });

  it("treats a portal without milestones as having none", async () => {
    answer["GET /projects/prj_1/milestones"] = {};
    expect(await projectApi.milestones()).toEqual([]);
  });

  it("adds and removes a blocker", async () => {
    answer["POST /tasks/t1/dependencies"] = { task: { id: "t1", blocked: true } };
    expect(await projectApi.addDependency("t1", "t2")).toMatchObject({ id: "t1", blocked: true });
    expect(last()).toEqual({ method: "POST", path: "/tasks/t1/dependencies", body: { dependsOnTaskId: "t2" } });
    answer["DELETE /tasks/t1/dependencies/t2"] = { task: { id: "t1", blocked: false } };
    expect(await projectApi.removeDependency("t1", "t2")).toMatchObject({ blocked: false });
    expect(last()).toMatchObject({ method: "DELETE", path: "/tasks/t1/dependencies/t2" });
  });

  it("moves with force only when asked, in either call style", async () => {
    answer["POST /tasks/t1/move"] = { task: { id: "t1" } };
    await projectApi.moveTask("t1", "doing", 2);
    expect(last().body).toEqual({ column: "doing", index: 2 });
    await projectApi.moveTask("t1", { column: "doing", index: 0 });
    expect(last().body).toEqual({ column: "doing", index: 0 });
    expect(Object.keys(last().body as object)).not.toContain("force");
    await projectApi.moveTask("t1", { column: "doing", index: 0, force: true });
    expect(last().body).toEqual({ column: "doing", index: 0, force: true });
    await projectApi.moveTask("t1", { column: "doing", index: 2, above: "t7" });
    expect(last().body).toEqual({ column: "doing", index: 2, above: "t7" });
  });

  it("sends milestone, risk and force with a task edit, and milestone and risk with a new task", async () => {
    answer["PATCH /tasks/t1"] = { task: { id: "t1" } };
    await projectApi.updateTask("t1", { milestoneId: null, risk: "high", column: "doing", force: true });
    expect(last()).toEqual({ method: "PATCH", path: "/tasks/t1", body: { milestoneId: null, risk: "high", column: "doing", force: true } });
    answer["POST /projects/prj_1/tasks"] = { task: { id: "t9" } };
    await projectApi.createTask({ title: "x", milestoneId: "m1", risk: "low" });
    expect(last().body).toEqual({ clientId: expect.any(String), title: "x", milestoneId: "m1", risk: "low" });
  });

  it("asks for, gives and refuses approval, using the task the portal sends back", async () => {
    answer["POST /tasks/t1/request-approval"] = { task: { id: "t1", approvalStatus: "pending" } };
    expect(await projectApi.requestApproval("t1")).toMatchObject({ approvalStatus: "pending" });
    expect(last()).toMatchObject({ method: "POST", path: "/tasks/t1/request-approval" });
    answer["POST /tasks/t1/approve"] = { task: { id: "t1", approvalStatus: "approved", approvedBy: { id: "u2", name: "Priya" } } };
    expect(await projectApi.approveTask("t1")).toMatchObject({ approvalStatus: "approved" });
    answer["POST /tasks/t1/reject"] = { ok: true }; // a portal that answers without the task
    expect(await projectApi.rejectTask("t1")).toBeNull();
    expect(last().path).toBe("/tasks/t1/reject");
  });

  it("filters the board by milestone", async () => {
    answer["GET /projects/prj_1/board?milestone=none"] = { tasks: [] };
    await projectApi.board({ milestone: "none" });
    expect(last().path).toBe("/projects/prj_1/board?milestone=none");
  });
});

// ---------------------------------------------------------------- the personal board

function memStore(): KvStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return { map, get: async (k) => (map.has(k) ? JSON.parse(JSON.stringify(map.get(k))) : null), set: async (k, v) => { map.set(k, JSON.parse(JSON.stringify(v))); } };
}
const ctx = { workspace: "local:ws_plan" };
const fresh = () => { const store = memStore(); return { store, api: personalApi(store, ctx, () => 1_700_000_000_000) }; };
const err = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e as Error & { code?: string; detail?: { reason?: string; blockers?: { id: string; title: string }[] } });

describe("personal board: milestones", () => {
  it("creates, lists with progress, edits, closes and deletes a milestone, clearing it from its tasks", async () => {
    const { api } = fresh();
    expect(await api.milestones()).toEqual([]);
    const m = await api.createMilestone({ title: "  Launch week  ", description: "Ship it", dueDate: "2026-12-01" });
    expect(m).toMatchObject({ title: "Launch week", description: "Ship it", dueDate: "2026-12-01", status: "open", totalTasks: 0, doneTasks: 0, projectId: null });

    const a = await api.createTask({ title: "A", milestoneId: m.id });
    const b = await api.createTask({ title: "B", milestoneId: m.id, column: "done" });
    await api.createTask({ title: "C" });
    expect(a.milestoneId).toBe(m.id);
    expect((await api.milestones())[0]).toMatchObject({ totalTasks: 2, doneTasks: 1 });

    const closed = await api.updateMilestone(m.id, { title: "Launch", status: "closed", dueDate: null });
    expect(closed).toMatchObject({ title: "Launch", status: "closed", dueDate: null });
    expect(await err(api.updateMilestone(m.id, { status: "paused" as never }))).toMatchObject({ code: "invalid_input" });
    expect(await err(api.updateMilestone("ms_none", { title: "x" }))).toMatchObject({ code: "not_found" });

    expect(await api.deleteMilestone(m.id)).toEqual({ ok: true });
    const board = await api.board();
    expect(board.tasks.filter((t) => t.milestoneId).length).toBe(0);
    expect(board.tasks.find((t) => t.id === b.id)).not.toHaveProperty("milestoneId");
    expect(await api.milestones()).toEqual([]);
  });

  it("checks titles, dates and references", async () => {
    const { api } = fresh();
    expect(await err(api.createMilestone({ title: "  " }))).toMatchObject({ code: "invalid_input" });
    expect(await err(api.createMilestone({ title: "x", dueDate: "next week" }))).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/2026-12-01/) });
    expect(await err(api.createTask({ title: "x", milestoneId: "ms_gone" }))).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/no longer exists/) });
    const t = await api.createTask({ title: "x" });
    expect(await err(api.updateTask(t.id, { milestoneId: "ms_gone" }))).toMatchObject({ code: "invalid_input" });
  });

  it("sets, changes and clears the milestone of a task, and filters by it", async () => {
    const { api } = fresh();
    const m1 = await api.createMilestone({ title: "One" });
    const m2 = await api.createMilestone({ title: "Two" });
    const t = await api.createTask({ title: "T" });
    expect((await api.updateTask(t.id, { milestoneId: m1.id })).milestoneId).toBe(m1.id);
    expect((await api.updateTask(t.id, { milestoneId: m2.id })).milestoneId).toBe(m2.id);
    expect((await api.board({ milestone: m2.id })).tasks.map((x) => x.id)).toEqual([t.id]);
    expect((await api.board({ milestone: m1.id })).tasks).toEqual([]);
    expect((await api.board({ milestone: "none" })).tasks.map((x) => x.id)).not.toContain(t.id);
    const cleared = await api.updateTask(t.id, { milestoneId: null });
    expect(cleared).not.toHaveProperty("milestoneId");
    expect((await api.board({ milestone: "none" })).tasks.map((x) => x.id)).toContain(t.id);
  });

  it("keeps a plain board as it was: no blockers or milestone keys on tasks that have none", async () => {
    const { api, store } = fresh();
    const t = await api.createTask({ title: "Plain" });
    expect(t).not.toHaveProperty("blockedBy");
    expect(t).not.toHaveProperty("blocked");
    expect(t).not.toHaveProperty("risk");
    const saved = store.map.get(personalKey(ctx.workspace)) as PersonalState;
    expect(saved.deps ?? []).toEqual([]);
  });
});

describe("personal board: dependencies", () => {
  const three = async () => {
    const f = fresh();
    const a = await f.api.createTask({ title: "Design" });
    const b = await f.api.createTask({ title: "Build" });
    const c = await f.api.createTask({ title: "Ship" });
    return { ...f, a, b, c };
  };

  it("adds a blocker, shows it on the task, and removes it", async () => {
    const { api, a, b } = await three();
    const t = await api.addDependency(b.id, a.id);
    expect(t).toMatchObject({ blocked: true, blockedBy: [{ id: a.id, title: "Design", done: false }] });
    expect((await api.board()).tasks.find((x) => x.id === b.id)).toMatchObject({ blocked: true });
    expect((await api.task(b.id)).task.blockedBy).toHaveLength(1);
    // adding it twice changes nothing
    expect((await api.addDependency(b.id, a.id)).blockedBy).toHaveLength(1);
    const freed = await api.removeDependency(b.id, a.id);
    expect(freed).toMatchObject({ blocked: false, blockedBy: [] });
  });

  it("stops being blocked when the blocker reaches Done", async () => {
    const { api, a, b } = await three();
    await api.addDependency(b.id, a.id);
    await api.moveTask(a.id, "done");
    const t = (await api.task(b.id)).task;
    expect(t).toMatchObject({ blocked: false, blockedBy: [{ id: a.id, done: true }] });
    expect((await api.moveTask(b.id, "doing")).column).toBe("doing"); // nothing holds it back now
  });

  it("refuses itself, a direct loop and a longer loop with the portal's reason", async () => {
    const { api, a, b, c } = await three();
    expect(await err(api.addDependency(a.id, a.id))).toMatchObject({ code: "invalid_input" });
    await api.addDependency(b.id, a.id); // Build waits on Design
    await api.addDependency(c.id, b.id); // Ship waits on Build
    const direct = await err(api.addDependency(a.id, b.id));
    expect(direct).toMatchObject({ code: "invalid_input", detail: { reason: "dependency_cycle" } });
    const long = await err(api.addDependency(a.id, c.id));
    expect(long).toMatchObject({ code: "invalid_input", detail: { reason: "dependency_cycle" } });
    // the refused links were not stored
    expect((await api.task(a.id)).task.blockedBy).toEqual([]);
    // a diamond is fine
    expect((await api.addDependency(c.id, a.id)).blockedBy).toHaveLength(2);
  });

  it("allows at most 25 blockers and reports unknown tasks", async () => {
    const { api, a } = await three();
    for (let i = 0; i < MAX_DEPENDENCIES; i++) { const x = await api.createTask({ title: `Blocker ${i}` }); await api.addDependency(a.id, x.id); }
    const extra = await api.createTask({ title: "One too many" });
    expect(await err(api.addDependency(a.id, extra.id))).toMatchObject({ code: "invalid_input", message: expect.stringMatching(/at most 25/) });
    expect(await err(api.addDependency(a.id, "tsk_missing"))).toMatchObject({ code: "not_found" });
    expect(await err(api.addDependency("tsk_missing", a.id))).toMatchObject({ code: "not_found" });
  });

  it("removes a task's links when it is deleted", async () => {
    const { api, store, a, b } = await three();
    await api.addDependency(b.id, a.id);
    await api.deleteTask(a.id);
    expect((await api.task(b.id)).task).toMatchObject({ blockedBy: [] });
    expect(((store.map.get(personalKey(ctx.workspace)) as PersonalState).deps ?? [])).toEqual([]);
  });

  it("holds back a blocked task leaving To Do with a 409 the board can read, and lets force through", async () => {
    const { api, a, b } = await three();
    await api.addDependency(b.id, a.id);
    const refused = await err(api.moveTask(b.id, "doing"));
    expect(refused).toMatchObject({ code: "conflict", detail: { reason: "blocked_by_dependencies" } });
    expect(blockedGate(refused)).toEqual({ blockers: [{ id: a.id, title: "Design", done: false }] });
    expect((await api.task(b.id)).task.column).toBe("todo");
    // an edit that changes the column is held back the same way
    expect(await err(api.updateTask(b.id, { column: "doing" }))).toMatchObject({ code: "conflict" });
    // moving within To Do is not leaving it
    expect((await api.moveTask(b.id, { column: "todo", index: 0 })).column).toBe("todo");
    const forced = await api.moveTask(b.id, { column: "doing", force: true });
    expect(forced.column).toBe("doing");
    expect(forced.blocked).toBe(true);
    // a task already past To Do moves freely
    expect((await api.moveTask(b.id, "done")).column).toBe("done");
    // …and force works on an edit too
    const c = await api.createTask({ title: "Another" });
    await api.addDependency(c.id, a.id);
    expect((await api.updateTask(c.id, { column: "doing", force: true })).column).toBe("doing");
  });

  it("gives blocked tasks to the My tasks list too", async () => {
    const { api, a, b } = await three();
    await api.addDependency(b.id, a.id);
    const mine = await api.orgTasks();
    expect(mine.find((t) => t.id === b.id)).toMatchObject({ blocked: true, columnName: "To do" });
  });
});

describe("personal board: risk and approvals", () => {
  it("stores a risk on the task, validates it and clears it", async () => {
    const { api } = fresh();
    const t = await api.createTask({ title: "Rotate keys", risk: "high" });
    expect(t.risk).toBe("high");
    expect((await api.updateTask(t.id, { risk: "low" })).risk).toBe("low");
    expect(await err(api.updateTask(t.id, { risk: "extreme" as never }))).toMatchObject({ code: "invalid_input" });
    expect(await api.updateTask(t.id, { risk: null })).not.toHaveProperty("risk");
  });

  it("has no approval flow: an agent run on a personal board needs none", async () => {
    const { api } = fresh();
    const t = await api.createTask({ title: "x", risk: "high" });
    for (const call of [api.requestApproval, api.approveTask, api.rejectTask]) expect(await err(call(t.id))).toMatchObject({ message: expect.stringMatching(/need no approval/) });
  });
});

describe("tasks stay tasks", () => {
  it("returns plain Task objects whose keys the board knows", async () => {
    const { api } = fresh();
    const t: Task = await api.createTask({ title: "Check" });
    expect(Object.keys(t).sort()).toEqual(["assignee", "assigneeLabel", "boardId", "column", "commentCount", "createdAt", "createdBy", "due", "fields", "id", "labels", "notes", "order", "projectId", "title", "updatedAt", "via", "workspaceId", "writtenBy"].sort());
  });
});
