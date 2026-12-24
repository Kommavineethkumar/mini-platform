// What an agent can read and change on a board by action: a task's comments, a project it names, a milestone and a risk, and
// where each of these stops.
import { describe, expect, it } from "vitest";
import type { Actor, WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import type { Comment, Milestone, Task } from "../src/core";
import { COMMENTS_MOST, COMMENT_MOST, NO_TASK, commentsOf } from "../src/oneTask";
import worker from "../src/worker";
import { fakePortal } from "./fake-portal";
import { personalKey } from "../src/personal";

const list = worker["teamboard.tasks.list.v1"], get = worker["teamboard.task.get.v1"], create = worker["teamboard.task.create.v1"];
const update = worker["teamboard.task.update.v1"], comment = worker["teamboard.task.comment.v1"], fields = worker["teamboard.fields.list.v1"];
const agent: Actor = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" };
const milestone = (id: string, title: string, more: Partial<Milestone> = {}): Milestone => ({ id, title, dueDate: null, status: "open", ...more });
const MILESTONES = [milestone("ms_1", "Beta", { dueDate: "2026-12-31" }), milestone("ms_2", "Launch"), milestone("ms_3", "launch "), milestone("ms_4", "Alpha", { status: "closed" })];
const writes = (p: ReturnType<typeof fakePortal>) => p.calls.filter((c) => c.method !== "GET");

/** A personal workspace that keeps its board on this device. */
function personal(actor: Actor = agent) {
  const store = new Map<string, unknown>(), ops: string[] = [];
  const wrap = (key: string) => (store.has(key) ? { present: true, value: store.get(key) } : { present: false });
  const cap = async (name: string, op: string, args: unknown): Promise<unknown> => {
    if (name !== "storage.kv") throw new Error(`${name} was not expected`);
    const a = args as { key: string; value: unknown; expected: unknown; replacement: { value: unknown }; checks: Record<string, unknown>; entries: Record<string, unknown>; deleteKeys?: string[] };
    ops.push(op);
    if (op === "get") return { value: store.get(a.key) ?? null };
    if (op === "set") { store.set(a.key, a.value); return {}; }
    if (op === "compareExchange") {
      const swapped = JSON.stringify(wrap(a.key)) === JSON.stringify(a.expected);
      if (swapped) store.set(a.key, structuredClone(a.replacement.value));
      return { swapped };
    }
    if (op === "compareExchangeMany") {
      const swapped = Object.entries(a.checks).every(([k, v]) => JSON.stringify(wrap(k)) === JSON.stringify(v));
      if (swapped) { for (const [k, v] of Object.entries(a.entries)) store.set(k, structuredClone(v)); for (const k of a.deleteKeys ?? []) store.delete(k); }
      return { swapped };
    }
    throw new Error(op);
  };
  const ctx = { actor, context: { workspace: "local:ws_1" }, settings: {}, log: () => {}, cap, invoke: async () => { throw new Error("not used"); } } as unknown as WorkerCtx;
  return { ctx, store, ops };
}

describe("a task's comments", () => {
  const said = (n: number, more: Partial<Comment> = {}): Comment => ({ id: `tcm_${n}`, taskId: "tsk_1", author: { id: "usr_priya", name: "Priya Raman" }, via: null, body: `Word ${n}`, createdAt: n, ...more });

  it("come only when they are asked for, the newest last, with who wrote them and when", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    const { task } = await create({ title: "Ship" }, ctx);
    p.comments.push(said(20, { taskId: task.id }), said(10, { taskId: task.id, via: "Claude Code" }), said(15, { taskId: "tsk_other" }));
    p.calls.length = 0;
    expect(await get({ id: task.id }, ctx)).not.toHaveProperty("commentList");
    expect(p.calls.map((c) => c.path)).toEqual(["projects/prj_1/board"]);
    const out = await get({ id: task.id, comments: true }, ctx);
    expect(out.commentList).toEqual([{ id: "tcm_10", author: "Priya Raman", via: "Claude Code", at: 10, text: "Word 10" }, { id: "tcm_20", author: "Priya Raman", at: 20, text: "Word 20" }]);
    expect(out.commentsLeftOut).toBe(0);
    expect(writes(p)).toEqual([]);
  });

  it("are capped, say what was left out, and name a bot that wrote one", () => {
    const { commentList, commentsLeftOut } = commentsOf(Array.from({ length: COMMENTS_MOST + 3 }, (_, n) => said(n)));
    expect([commentList.length, commentList[0]?.id, commentList.at(-1)?.id, commentsLeftOut]).toEqual([COMMENTS_MOST, "tcm_3", `tcm_${COMMENTS_MOST + 2}`, 3]);
    const [long, bot] = commentsOf([said(1, { body: "x".repeat(COMMENT_MOST + 1) }), said(2, { from: "bot:u1/scout", fromName: "Scout" } as Partial<Comment>)]).commentList;
    expect(long).toMatchObject({ cut: true });
    expect(long?.text).toHaveLength(COMMENT_MOST + 1);
    expect(bot).toMatchObject({ bot: "Scout" });
  });

  it("of a task that is not on the board at hand are never asked for", async () => {
    const p = fakePortal();
    await expect(get({ id: "tsk_elsewhere", comments: true }, p.ctxFor(agent))).rejects.toThrow(NO_TASK);
    expect(p.calls.some((c) => c.path.includes("comments"))).toBe(false);
  });

  it("are read on a personal board too, without writing to it", async () => {
    const w = personal(), { task } = await create({ title: "Pay rent" }, w.ctx);
    await comment({ id: task.id, body: "Done on Friday" }, w.ctx);
    w.ops.length = 0;
    expect((await get({ id: task.id, comments: true }, w.ctx)).commentList).toMatchObject([{ author: "You", via: "Mini agent", text: "Done on Friday" }]);
    expect(new Set(w.ops)).toEqual(new Set(["get"]));
  });
});

describe("naming a project", () => {
  it("lists, reads and comments there, and without one stays on the board that is open", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    const { task } = await create({ title: "Runbook", project: "prj_2" }, ctx);
    p.calls.length = 0;
    expect((await list({ project: "prj_2" }, ctx)).tasks.map((t) => t.id)).toEqual([task.id]);
    expect((await get({ id: task.id, project: "prj_2", comments: true }, ctx)).id).toBe(task.id);
    expect((await fields({ project: "prj_2" }, ctx)).milestones).toEqual([]);
    expect((await comment({ id: task.id, body: "On it", project: "prj_2" }, ctx)).comment.via).toBe("Mini agent");
    expect(p.calls.filter((c) => !c.path.startsWith("projects/prj_2/")).map((c) => `${c.method} ${c.path}`)).toEqual([`GET tasks/${task.id}/comments`, `POST tasks/${task.id}/comments`]);
    p.calls.length = 0;
    await list({}, ctx);
    await comment({ id: task.id, body: "As before" }, ctx);
    expect(p.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET projects/prj_1/board", `POST tasks/${task.id}/comments`]);
  });

  it("asks a person's name of the board that is named", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    await create({ title: "Runbook", assignee: "priya", project: "prj_2" }, ctx);
    p.calls.length = 0;
    expect((await list({ project: "prj_2", assignee: "Priya" }, ctx)).tasks).toHaveLength(1);
    expect(p.calls.every((c) => c.path.startsWith("projects/prj_2/board"))).toBe(true);
  });

  it("refuses a project of another workspace, though the person can open it there, and answers nothing of it", async () => {
    const p = fakePortal({ elsewhere: ["prj_9"] }), ctx = p.ctxFor(agent);
    const { task } = await create({ title: "Here" }, ctx);
    p.calls.length = 0;
    for (const run of [() => list({ project: "prj_9" }, ctx), () => get({ id: task.id, project: "prj_9", comments: true }, ctx), () => fields({ project: "prj_9" }, ctx), () => comment({ id: task.id, body: "x", project: "prj_9" }, ctx)]) {
      await expect(run()).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("not in this workspace") });
    }
    expect(p.calls.some((c) => c.path.includes("comments"))).toBe(false);
  });

  it("passes on the portal's no, refuses an id that is none, and has no projects on a personal board", async () => {
    const p = fakePortal({ fails: { "projects/prj_3/": 404 } }), ctx = p.ctxFor(agent), own = personal();
    for (const run of [(c: WorkerCtx, project: string) => list({ project }, c), (c: WorkerCtx, project: string) => get({ id: "tsk_1", project }, c), (c: WorkerCtx, project: string) => comment({ id: "tsk_1", body: "x", project }, c), (c: WorkerCtx, project: string) => fields({ project }, c)]) {
      await expect(run(ctx, "prj_3")).rejects.toMatchObject({ code: "not_found" });
      p.calls.length = 0;
      await expect(run(ctx, "../tasks")).rejects.toThrow(/project id/);
      expect(p.calls).toEqual([]);
      await expect(run(own.ctx, "prj_2")).rejects.toThrow(/leave project out/);
    }
    expect(own.store.size).toBe(0);
  });

  it("writes no comment when the task is not on that project's board", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    await expect(comment({ id: "tsk_77", body: "x", project: "prj_2" }, ctx)).rejects.toMatchObject({ code: "not_found" });
    expect(writes(p)).toEqual([]);
  });
});

describe("a milestone", () => {
  it("is listed with the board's fields while it is open, and left out when it cannot be read", async () => {
    expect((await fields({}, fakePortal({ milestones: MILESTONES }).ctxFor(agent))).milestones).toEqual([{ id: "ms_1", name: "Beta", due: "2026-12-31" }, { id: "ms_2", name: "Launch", due: null }, { id: "ms_3", name: "launch ", due: null }]);
    const out = await fields({}, fakePortal({ fails: { "/milestones": 503 } }).ctxFor(agent));
    expect(out).not.toHaveProperty("milestones");
    expect(out.columns).toHaveLength(4);
  });

  it("is given by name or id, shows on the task, and is taken off with null", async () => {
    const p = fakePortal({ milestones: MILESTONES }), ctx = p.ctxFor(agent);
    const { task } = await create({ title: "Write the post", milestone: "beta" }, ctx);
    expect(task.milestone).toBe("ms_1");
    expect((await update({ id: task.id, milestone: "ms_2" }, ctx)).task.milestone).toBe("ms_2");
    expect((await list({}, ctx)).tasks[0]?.milestone).toBe("ms_2");
    expect((await update({ id: task.id, milestone: null }, ctx)).task).not.toHaveProperty("milestone");
    p.calls.length = 0;
    await update({ id: task.id, title: "Write it" }, ctx);
    expect(p.calls.some((c) => c.path.includes("milestones"))).toBe(false);
    expect(writes(p)[0]?.body).not.toHaveProperty("milestoneId");
  });

  it("that is unknown, closed or named twice is refused with what there is, and nothing is made", async () => {
    const p = fakePortal({ milestones: MILESTONES }), ctx = p.ctxFor(agent);
    await expect(create({ title: "x", milestone: "Gamma" }, ctx)).rejects.toThrow(/no open milestone "Gamma".*Beta, Launch/);
    await expect(create({ title: "x", milestone: "Alpha" }, ctx)).rejects.toThrow(/no open milestone/);
    await expect(create({ title: "x", milestone: "Launch" }, ctx)).rejects.toThrow(/More than one milestone/);
    await expect(create({ title: "x", milestone: 4 } as never, ctx)).rejects.toThrow(/id or name/);
    expect(writes(p)).toEqual([]);
  });

  it("works on a personal board", async () => {
    const w = personal(), { task } = await create({ title: "Pack", risk: "medium" }, w.ctx);
    expect(task.risk).toBe("medium");
    const state = w.store.get(personalKey("local:ws_1")) as { milestones?: Milestone[] };
    w.store.set(personalKey("local:ws_1"), { ...state, milestones: [milestone("ms_7", "Trip")] });
    expect((await update({ id: task.id, milestone: "trip", risk: "low" }, w.ctx)).task).toMatchObject({ milestone: "ms_7" });
    expect((await fields({}, w.ctx)).milestones).toEqual([{ id: "ms_7", name: "Trip", due: null }]);
  });
});

describe("a risk", () => {
  it("is set on a new task and raised by an agent", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    expect((await create({ title: "Deploy", risk: "high" }, ctx)).task.risk).toBe("high");
    const { task } = await create({ title: "Tidy" }, ctx);
    expect(task).not.toHaveProperty("risk");
    expect((await update({ id: task.id, risk: "high" }, ctx)).task.risk).toBe("high");
    expect(writes(p).at(-1)?.body).toMatchObject({ risk: "high", via: "Mini agent" });
    await expect(update({ id: task.id, risk: "none" } as never, ctx)).rejects.toThrow("low, medium or high");
  });

  it("of a high risk task is lowered by a person only: it is what holds the task for an approver", async () => {
    const p = fakePortal(), { task } = await create({ title: "Deploy", risk: "high" }, p.ctxFor());
    p.calls.length = 0;
    for (const actor of [agent, { kind: "external", agentId: "a", name: "Claude Code" }, { kind: "app", appId: "dev.mini.capital" }] satisfies Actor[]) {
      await expect(update({ id: task.id, risk: "low" }, p.ctxFor(actor))).rejects.toMatchObject({ code: "forbidden" });
    }
    await expect(update({ id: "tsk_404", risk: "low" }, p.ctxFor(agent))).rejects.toMatchObject({ code: "not_found" });
    expect(writes(p)).toEqual([]);
    expect((await update({ id: task.id, risk: "low" }, p.ctxFor())).task).not.toHaveProperty("risk");
  });
});

describe("what the manifest says", () => {
  const A = new Map(manifest.actions.map((a) => [a.id, a]));
  const inputs = (id: string) => Object.keys((A.get(id)?.input as { properties?: object } | undefined)?.properties ?? {});

  it("a cut note is marked, and the list sends its reader to the whole task", async () => {
    const p = fakePortal(), ctx = p.ctxFor(agent);
    await create({ title: "Long", notes: "n".repeat(601) }, ctx);
    await create({ title: "Short", notes: "n".repeat(600) }, ctx);
    const { tasks } = await list({}, ctx);
    expect(tasks.map((t) => t.notesCut)).toEqual([true, undefined]);
    expect((await get({ id: tasks[0]?.id ?? "" }, ctx)).notes).toHaveLength(601);
    expect(await get({ id: tasks[0]?.id ?? "" }, ctx)).not.toHaveProperty("notesCut");
    expect(A.get("teamboard.tasks.list.v1")?.description).toMatch(/cut here.*teamboard\.task\.get\.v1/);
  });

  it("declares the new inputs, and that Mini's own actions are Mini's", () => {
    for (const id of ["teamboard.tasks.list.v1", "teamboard.task.get.v1", "teamboard.task.comment.v1", "teamboard.fields.list.v1"]) expect(inputs(id), id).toContain("project");
    for (const id of ["teamboard.task.create.v1", "teamboard.task.update.v1"]) expect(inputs(id), id).toEqual(expect.arrayContaining(["milestone", "risk"]));
    for (const id of ["teamboard.personal.work.v1", "teamboard.portfolio.schedule.v1", "teamboard.page.links.v1"]) expect(A.get(id)?.description, id).toMatch(/^For Mini itself:/);
    expect(["teamboard.tasks.list.v1", "teamboard.task.get.v1", "teamboard.task.comment.v1"].map((id) => A.get(id)?.sideEffect)).toEqual(["none", "none", "external"]);
  });

  it("declares every key the reads answer with", async () => {
    const p = fakePortal({ milestones: MILESTONES }), ctx = p.ctxFor(agent);
    const { task } = await create({ title: "Ship", milestone: "Beta", risk: "high" }, ctx);
    await comment({ id: task.id, body: "Hi" }, ctx);
    const declared = (id: string) => (A.get(id)?.output as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
    for (const key of ["commentList", "commentsLeftOut", "comments", "milestone", "risk"]) expect(declared("teamboard.task.get.v1"), key).toHaveProperty(key);
    expect(Object.keys(await get({ id: task.id, comments: true }, ctx))).toEqual(expect.arrayContaining(["commentList", "commentsLeftOut", "milestone", "risk"]));
    expect(Object.keys(await fields({}, ctx)).filter((k) => !(k in declared("teamboard.fields.list.v1")))).toEqual([]);
  });
});
