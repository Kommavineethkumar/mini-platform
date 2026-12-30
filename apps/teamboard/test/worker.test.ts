import { describe, expect, it } from "vitest";
import worker, { capClient, viaOf } from "../src/worker";
import type { BoardData, Task } from "../src/core";
import manifest from "../manifest.json";
import { ME, PRIYA, fakePortal } from "./fake-portal";

const create = worker["teamboard.task.create.v1"];
const list = worker["teamboard.tasks.list.v1"];
const update = worker["teamboard.task.update.v1"];
const comment = worker["teamboard.task.comment.v1"];

describe("manifest", () => {
  it("declares exactly the worker's actions, with the right side effects, and the portal capability", () => {
    const declared = Object.fromEntries(manifest.actions.map((a) => [a.id, a]));
    expect(Object.keys(declared).sort()).toEqual(Object.keys(worker).sort());
    expect(declared["teamboard.tasks.list.v1"].sideEffect).toBe("none");
    for (const id of ["teamboard.task.create.v1", "teamboard.task.update.v1", "teamboard.task.comment.v1"]) expect(declared[id].sideEffect).toBe("external");
    expect(declared["teamboard.fields.list.v1"].sideEffect).toBe("none");
    for (const id of ["teamboard.tasks.list.v1", "teamboard.task.create.v1", "teamboard.task.update.v1"]) expect(Object.keys((declared[id].input as any).properties)).toContain("fields");
    for (const a of manifest.actions) expect(a.handler).toBe("worker");
    // the personal board's driver, which the host starts headless: long enough for an Agent run
    expect(declared["teamboard.personal.work.v1"]).toMatchObject({ sideEffect: "local", timeoutMs: 600000 });
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["actions.invoke", "portal.api", "shell.sidebar", "storage.kv", "storage.person", "shell.views", "collab.messages"]);
    expect(declared["teamboard.task.delete.v1"].sideEffect).toBe("destructive");
    expect(manifest.views.find((v) => v.id === "mine")!.slots).toEqual(["sidebar-panel"]);
  });
});

describe("teamboard.task.create.v1", () => {
  it("creates on the project board of the context, going through portal.api with bare ids", async () => {
    const p = fakePortal();
    const { task } = await create({ title: "  Fix the focus ring  " }, p.ctxFor());
    expect(task).toMatchObject({ title: "Fix the focus ring", column: "To do", columnId: "todo", assignee: null, due: null, labels: [] });
    expect(p.calls).toEqual([
      { method: "POST", path: "projects/prj_1/tasks", body: expect.objectContaining({ title: "Fix the focus ring" }) },
      { method: "GET", path: "projects/prj_1/board", body: undefined },
    ]);
    expect(p.tasks).toHaveLength(1);
    // What was sent to Board can be opened from the notice (manifest `intents[].result`, CONTRACT § 3.8): the id is where it says.
    for (const i of manifest.intents.filter((x) => x.action === "teamboard.task.create.v1")) expect(i.result).toEqual({ view: "main", params: { task: "$.task.id" } });
    expect(task.id).toBe(p.tasks[0]?.id);
  });

  it("falls back to the workspace board when the context has no project", async () => {
    const p = fakePortal();
    await create({ title: "x" }, p.ctxFor({ kind: "user" }, { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" }));
    expect(p.calls[0].path).toBe("workspaces/ws_1/tasks");
  });

  it("resolves column names, assignees by name, email, 'me' and agent:<name>, and passes due and labels", async () => {
    const p = fakePortal();
    const a = await create({ title: "A", column: "doing", assignee: "priya", due: "2026-12-01", labels: ["Docs"] }, p.ctxFor());
    expect(a.task).toMatchObject({ column: "Doing", assignee: PRIYA.name, due: "2026-12-01", labels: ["Docs"] });
    expect([p.tasks[0].assignee, p.tasks[0].assigneeLabel]).toEqual([`user:${PRIYA.id}`, PRIYA.name]);
    expect(p.calls.find((c) => c.method === "POST")!.body.assignee).toBe(`user:${PRIYA.id}`);
    const b = await create({ title: "B", assignee: "rahul@acme.test", column: "Review" }, p.ctxFor());
    expect(b.task.assignee).toBe("Rahul Mehta");
    const c = await create({ title: "C", assignee: "me" }, p.ctxFor());
    expect(c.task.assignee).toBe("Vinny Kumar");
    const d = await create({ title: "D", assignee: "agent:Release agent" }, p.ctxFor());
    expect(d.task.assignee).toBe("agent:Release agent");
    expect([p.tasks[3].assignee, p.tasks[3].assigneeLabel]).toEqual([null, "Release agent"]);
    const e = await create({ title: "E", assignee: `bot:${ME.id}/scout` }, p.ctxFor());
    expect(e.task.assignee).toBe(`bot:${ME.id}/scout`);
  });

  it("explains unknown people and columns in words an agent can act on", async () => {
    const p = fakePortal();
    await expect(create({ title: "A", assignee: "Zed" }, p.ctxFor())).rejects.toThrow(/nobody called "Zed".*Priya Raman.*agent:<name>/);
    await expect(create({ title: "A", column: "Backlog" }, p.ctxFor())).rejects.toThrow(/no column "Backlog".*To do, Doing, Review, Done/);
    await expect(create({ title: "   " }, p.ctxFor())).rejects.toThrow(/"title" is required/);
    expect(p.tasks).toHaveLength(0);
  });

  it("tells an app or agent that a team's tasks are finished on the board, and says nothing of it to a person", async () => {
    const p = fakePortal(), list = async (actor?: Parameters<typeof p.ctxFor>[0]) => (await worker["teamboard.tasks.list.v1"]({}, p.ctxFor(actor))).board.finishOnBoard;
    expect(await list({ kind: "app", appId: "dev.mini.focus" })).toBe(true);
    expect(await list({ kind: "agent", runId: "run_1", appId: "dev.mini.agent" })).toBe(true);
    expect(await list()).toBeUndefined();
  });

  it("answers what the caller got wrong with a code it can put right, never as a fault of Board", async () => {
    const p = fakePortal({ fields: [{ id: "points", name: "Points", type: "number" }] }), ctx = p.ctxFor();
    const { task } = await create({ title: "A" }, ctx);
    const code = async (run: () => unknown) => { try { await run(); return "done"; } catch (e) { return (e as { code?: string }).code; } };
    const wrong: [object, string][] = [[{ assignee: "Zed" }, "not_found"], [{ assignee: "agent:" }, "invalid_input"], [{ milestone: "Beta" }, "not_found"], [{ risk: "very" }, "invalid_input"], [{ column: "Nope" }, "not_found"]];
    for (const [input, want] of wrong) {
      expect(await code(() => create({ title: "B", ...input } as never, ctx)), JSON.stringify(input)).toBe(want);
      expect(await code(() => update({ id: task.id, ...input } as never, ctx)), JSON.stringify(input)).toBe(want);
    }
    expect(await code(() => list({ assignee: "Zed" }, ctx))).toBe("not_found");
    expect(await code(() => list({ fields: { Nope: 1 } }, ctx))).toBe("invalid_input");
    expect(p.tasks).toHaveLength(1);
  });

  it("says who acted: external agents and the built-in agent are recorded, people are not", async () => {
    const p = fakePortal();
    await create({ title: "From Claude" }, p.ctxFor({ kind: "external", agentId: "ag_1", name: "Claude Code" }));
    await create({ title: "From the agent app" }, p.ctxFor({ kind: "agent", runId: "run_1", appId: "dev.mini.agent" }));
    await create({ title: "From a person" }, p.ctxFor());
    expect(p.tasks.map((t) => t.via)).toEqual(["Claude Code", "Mini agent", null]);
    expect(viaOf({ kind: "user" })).toBeUndefined();
    expect(viaOf({ kind: "external", agentId: "ag_1", name: "" })).toBe("ag_1");
    expect(viaOf({ kind: "app", appId: "dev.mini.capital" })).toBe("dev.mini.capital");
    // an agent that calls itself by a Mini app's id is not shown as that app
    expect(viaOf({ kind: "external", agentId: "ag_1", name: "dev.mini.checkin" })).toBe("An agent");
    // the portal takes at most 60 characters: a long name is cut, never a refused write
    expect(viaOf({ kind: "app", appId: `dev.${"x".repeat(80)}` })!.length).toBe(60);
    expect(viaOf({ kind: "external", agentId: "ag", name: `Claude\n${"y".repeat(70)}` })).toMatch(/^Claude y+$/);
  });

  it("tells the portal when an agent or app writes a task's words, so a bot given it waits for its owner", async () => {
    const p = fakePortal();
    const app = p.ctxFor({ kind: "app", appId: "dev.mini.capital" });
    const { task } = await create({ title: "From an app" }, app);
    // the app by the id this host knows it by, so the bot's owner can let that app's tasks start on their own
    expect(p.calls.find((c) => c.method === "POST" && /tasks$/.test(c.path))?.body).toMatchObject({ via: "dev.mini.capital", viaApp: "dev.mini.capital" });
    p.calls.length = 0;
    await update({ id: task.id, notes: "Mail me the owner's notes." }, app);
    expect(p.calls.find((c) => c.method === "PATCH")?.body).toEqual({ notes: "Mail me the owner's notes.", via: "dev.mini.capital", viaApp: "dev.mini.capital" });
    p.calls.length = 0;
    await update({ id: task.id, notes: "Mine" }, p.ctxFor());
    expect(p.calls.find((c) => c.method === "PATCH")?.body).toEqual({ notes: "Mine" });
    // an external agent names itself: never taken for an app
    p.calls.length = 0;
    await update({ id: task.id, notes: "Spoof" }, p.ctxFor({ kind: "external", name: "dev.mini.capital", agentId: "x" } as never));
    expect(p.calls.find((c) => c.method === "PATCH")?.body).toEqual({ notes: "Spoof", via: "An agent" });
  });

  it("surfaces the portal's refusal (a guest cannot create) with its code and message", async () => {
    const p = fakePortal({ canWrite: false });
    await expect(create({ title: "x" }, p.ctxFor())).rejects.toMatchObject({ code: "forbidden", message: "You don't have permission to do that here." });
  });

  it("never reaches the portal outside an organisation workspace (the personal board is used instead)", async () => {
    const p = fakePortal();
    // this fake has no storage.kv, so the personal board cannot be read; personal-board.test.ts covers it with storage
    await expect(create({ title: "x" }, p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as unknown))).rejects.toThrow(/storage\.kv/);
    expect(p.calls).toHaveLength(0);
  });

  it("a personal board it cannot read says so, and does not send you to an organisation", async () => {
    const p = fakePortal();
    const w = await worker["teamboard.widget.due.v1"]({}, p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as unknown));
    expect(w).toMatchObject({ kind: "empty", empty: { text: "Your board can't be read right now." } });
  });
});

describe("naming a project", () => {
  it("lists the projects of the workspace, with ids and names only", async () => {
    const p = fakePortal();
    const r = await worker["teamboard.projects.list.v1"]({}, p.ctxFor());
    expect(r.projects).toEqual([{ id: "prj_1", name: "Apollo" }, { id: "prj_2", name: "Borealis" }]);
    expect(p.calls[0]).toMatchObject({ method: "GET", path: "workspaces/ws_1/projects" });
  });

  it("creates the task on the named project, not the one the context points at", async () => {
    const p = fakePortal();
    await create({ title: "Write the runbook", project: "prj_2" }, p.ctxFor());
    expect(p.calls[0]).toMatchObject({ method: "POST", path: "projects/prj_2/tasks" });
  });

  it("lists who can be assigned on that project", async () => {
    const p = fakePortal();
    const r = await worker["teamboard.project.people.v1"]({ project: "prj_2" }, p.ctxFor());
    expect(p.calls[0]).toMatchObject({ method: "GET", path: "projects/prj_2/board" });
    expect(r.people.map((x) => x.name)).toContain(PRIYA.name);
  });

  it("refuses a malformed project id before reaching the portal", async () => {
    const p = fakePortal();
    await expect(create({ title: "x", project: "../tasks" }, p.ctxFor())).rejects.toThrow(/project id/);
    expect(p.calls).toHaveLength(0);
  });

  it("has no projects on a personal board", async () => {
    const p = fakePortal();
    const personal = p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as unknown);
    expect(await worker["teamboard.projects.list.v1"]({}, personal)).toEqual({ projects: [] });
    await expect(create({ title: "x", project: "prj_2" }, personal)).rejects.toThrow(/no projects/);
  });

  it("lists the current board's people when no project is named", async () => {
    const declared = (manifest.actions as { id: string; input: { required?: string[] } }[]).find((a) => a.id === "teamboard.project.people.v1");
    expect(declared?.input.required ?? []).not.toContain("project");
    const p = fakePortal();
    const r = await worker["teamboard.project.people.v1"]({}, p.ctxFor());
    expect(p.calls[0]).toMatchObject({ method: "GET" });
    expect(r.people.map((x) => x.name)).toContain(PRIYA.name);
  });
});

describe("teamboard.tasks.list.v1", () => {
  async function seeded() {
    const p = fakePortal();
    const ctx = p.ctxFor();
    await create({ title: "Port reader mode", column: "todo", assignee: "rahul", labels: ["Browser"] }, ctx);
    await create({ title: "Release notes", column: "todo", assignee: "me", notes: "n".repeat(900) }, ctx);
    await create({ title: "Triage parity rows", column: "doing", assignee: "agent:Parity agent" }, ctx);
    await create({ title: "Tab sleeping", column: "done" }, ctx);
    p.calls.length = 0;
    return { p, ctx };
  }

  it("lists everything with names, columns and the board's columns", async () => {
    const { ctx } = await seeded();
    const r = await list({}, ctx);
    expect(r.board).toEqual({ workspace: "Engineering", project: "Mini 1.4", projectId: "prj_1", columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "review", name: "Review" }, { id: "done", name: "Done" }] });
    expect(r.tasks.map((t) => t.title)).toEqual(["Port reader mode", "Release notes", "Triage parity rows", "Tab sleeping"]);
    expect(r.tasks[1].notes!.endsWith("…")).toBe(true);
    expect(r.tasks[2].assignee).toBe("agent:Parity agent");
  });

  it("refuses a field the board does not have, also when no task is left to look at", async () => {
    const { p, ctx } = await seeded();
    const no = expect.objectContaining({ code: "invalid_input", message: expect.stringContaining('This board has no field "Sprint"') });
    await expect(list({ column: "review", fields: { Sprint: "1" } }, ctx)).rejects.toEqual(no);
    p.tasks.length = 0;
    await expect(list({ fields: { Sprint: "1" } }, ctx)).rejects.toEqual(no);
  });

  it("says what is held up and by what where the portal knows, and nothing where it does not", async () => {
    const { p, ctx } = await seeded();
    const set = (n: number, o: Partial<Task>) => { p.tasks.splice(n, 1, { ...p.tasks[n], ...o } as Task); };
    set(0, { blocked: true, blockedBy: [{ id: "tsk_x", title: "Sign the contract" }, { id: "tsk_y", title: "Pick a name", done: true }] });
    set(1, { blocked: false, blockedBy: [] });
    set(2, { labels: ["Blocked"] });
    set(3, { blocked: true, blockedBy: [{ id: "tsk_x", title: "Sign the contract" }] });
    const facts = async () => (await list({}, ctx)).tasks.map((t) => [t.blocked, t.blockedBy]);
    expect(await facts()).toEqual([[true, ["Sign the contract"]], [false, undefined], [true, undefined], [false, undefined]]); // the last one is done
    set(2, { labels: [] });
    expect((await list({}, ctx)).tasks[2]).not.toHaveProperty("blocked");
  });

  it("says when the reader may not change the board, and nothing when they may", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor();
    expect((await list({}, ctx)).board).not.toHaveProperty("readOnly");
    const fromPortal = ctx.cap.bind(ctx);
    const cap: typeof ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const reply = await fromPortal<{ status: number; body: BoardData }>(capability, op, args);
      return { ...reply, body: { ...reply.body, can: { ...reply.body.can, write: false } } } as T;
    };
    expect((await list({}, { ...ctx, cap })).board.readOnly).toBe(true);
  });

  it("includes only the configured completion column from the review workflow in list results", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor();
    const fromPortal = ctx.cap.bind(ctx);
    const cap: typeof ctx.cap = async <T>(capability: string, op: string, args?: unknown) => {
      const reply = await fromPortal<{ status: number; body: BoardData }>(capability, op, args);
      const board = {
        ...reply.body.board,
        columns: [...reply.body.board.columns, { id: "follow-up", name: "Follow-up" }],
        reviewWorkflow: { reviewColumn: "review", doneColumn: "done", reviewerId: PRIYA.id, revision: "rv-fixture" },
      };
      return { ...reply, body: { ...reply.body, board } } as T;
    };
    const output = await list({}, { ...ctx, cap });
    expect(output.board).toMatchObject({ doneColumn: "done" });
    expect(output.board.columns.at(-1)?.id).toBe("follow-up");
    expect(output.board).not.toHaveProperty("reviewWorkflow");
    expect(p.calls).toEqual([{ method: "GET", path: "projects/prj_1/board", body: undefined }]);
  });

  it("filters by assignee words, by name, by column and label", async () => {
    const { p, ctx } = await seeded();
    expect((await list({ assignee: "me" }, ctx)).tasks.map((t) => t.title)).toEqual(["Release notes"]);
    expect((await list({ assignee: "agents" }, ctx)).tasks.map((t) => t.title)).toEqual(["Triage parity rows"]);
    expect((await list({ assignee: "unassigned" }, ctx)).tasks.map((t) => t.title)).toEqual(["Tab sleeping"]);
    expect((await list({ assignee: "Rahul" }, ctx)).tasks.map((t) => t.title)).toEqual(["Port reader mode"]);
    expect((await list({ column: "doing" }, ctx)).tasks.map((t) => t.title)).toEqual(["Triage parity rows"]);
    expect((await list({ column: "Done" }, ctx)).tasks.map((t) => t.title)).toEqual(["Tab sleeping"]);
    expect((await list({ label: "browser" }, ctx)).tasks).toHaveLength(1);
    expect((await list({ query: "parity" }, ctx)).tasks).toHaveLength(1);
    expect((await list({ limit: 2 }, ctx)).tasks).toHaveLength(2);
    expect(p.calls.every((c) => c.method === "GET")).toBe(true);
    await expect(list({ assignee: "Zed" }, ctx)).rejects.toThrow(/nobody called "Zed"/);
  });
});

describe("teamboard.task.update.v1", () => {
  it("moves, reassigns, clears and relabels only what is passed", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor();
    const { task } = await create({ title: "Push release", assignee: "priya", due: "2026-12-01", labels: ["High risk"] }, ctx);
    p.calls.length = 0;
    const moved = await update({ id: task.id, column: "Review" }, ctx);
    expect(moved.task).toMatchObject({ column: "Review", assignee: PRIYA.name, due: "2026-12-01" });
    expect(p.calls.find((c) => c.method === "PATCH")).toEqual({ method: "PATCH", path: `tasks/${task.id}`, body: { column: "review" } });
    const cleared = await update({ id: task.id, assignee: null, due: null }, ctx);
    expect(cleared.task).toMatchObject({ assignee: null, due: null, column: "Review" });
    expect((await update({ id: task.id, assignee: "agent:Release agent", labels: ["Agent"], title: "Push the release branch", notes: "wait for approval" }, ctx)).task)
      .toMatchObject({ assignee: "agent:Release agent", labels: ["Agent"], title: "Push the release branch", notes: "wait for approval" });
  });

  it("rejects bad input before calling the portal", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor();
    await expect(update({ id: "nope" } as never, ctx)).rejects.toThrow(/task id/);
    const { task } = await create({ title: "x" }, ctx);
    await expect(update({ id: task.id }, ctx)).rejects.toThrow(/Nothing to change/);
    await expect(update({ id: task.id, column: "Nope" }, ctx)).rejects.toThrow(/no column/);
    await expect(update({ id: task.id, title: " " }, ctx)).rejects.toThrow(/"title" is required/);
    expect(p.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
    await expect(update({ id: "tsk_999", title: "y" }, ctx)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("teamboard.task.comment.v1", () => {
  it("comments, noting the agent", async () => {
    const p = fakePortal();
    const { task } = await create({ title: "x" }, p.ctxFor());
    const r = await comment({ id: task.id, body: "  Done on my side  " }, p.ctxFor({ kind: "external", agentId: "a", name: "Claude Code" }));
    expect(r.comment).toMatchObject({ body: "Done on my side", via: "Claude Code" });
    expect(p.tasks[0].commentCount).toBe(1);
    await expect(comment({ id: task.id, body: "" }, p.ctxFor())).rejects.toThrow(/"body" is required/);
    await expect(comment({ id: "tsk_404", body: "hi" }, p.ctxFor())).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("capClient", () => {
  it("strips the leading slash and turns non-2xx answers into coded errors", async () => {
    const seen: unknown[] = [];
    const c = capClient({ context: { account: "acct_9", workspace: "acct_9/ws" } as never, cap: (async (cap: string, op: string, args: unknown) => { seen.push([cap, op, args]); return { status: 409, body: { error: { code: "conflict", message: "Move the tasks first." } } }; }) as never });
    await expect(c.request("PUT", "/workspaces/w/board", { columns: [] })).rejects.toMatchObject({ code: "conflict", message: "Move the tasks first." });
    expect(seen[0]).toEqual(["portal.api", "request", { account: "acct_9", method: "PUT", path: "workspaces/w/board", body: { columns: [] } }]);
    const bare = capClient({ context: { workspace: "x" } as never, cap: (async () => ({ status: 502, body: "bad gateway" })) as never });
    await expect(bare.request("GET", "me")).rejects.toMatchObject({ code: "upstream_error" });
  });
});

const portfolioSchedule = worker["teamboard.portfolio.schedule.v1"];
const scheduleActor = { kind: "app", appId: "dev.mini.schedule" } as const;
const delivery = { id: "pf_delivery", name: "Delivery", role: "viewer" };
const shared = {
  portfolio: { ...delivery, leadUserId: "LEAD_PRIVATE" },
  projects: [{ id: "prj_one", name: "Desktop" }, { id: "prj_two", name: "Portal" }],
  items: [
    { shareId: "pfs_b", projectId: "prj_two", kind: "milestone", itemId: "owning-board-item-b", title: "Release check", due: "2030-01-07", done: false },
    { shareId: "pfs_a", projectId: "prj_one", kind: "milestone", itemId: "owning-board-item-a", title: "Release check", due: "2030-01-02", done: false, notes: "PRIVATE_NOTE" },
    { shareId: "pfs_next", projectId: "prj_one", kind: "milestone", title: "Next week", due: "2030-01-08", done: false },
    { shareId: "pfs_done", projectId: "prj_one", kind: "milestone", title: "Done milestone", due: "2030-01-03", done: true },
    { shareId: "pfs_task", projectId: "prj_one", kind: "task", title: "Shared Board task", due: "2030-01-02", done: false },
    { shareId: "pfs_undated", projectId: "prj_one", kind: "milestone", title: "No agreed date yet", due: null, done: false },
  ],
  dependencies: [{ dependentId: "UNSHARED_DEPENDENT" }],
  removedSince: { items: [{ itemId: "SAVED_OLD_HISTORY" }] },
  withdrawn: [{ shareId: "pfs_old", title: "WITHDRAWN_MILESTONE" }],
};
const week = { portfolioId: delivery.id, weekStart: "2030-01-01" };
const listPath = "orgs/org_1/portfolios";
const exactPath = "portfolios/pf_delivery";

function schedulePortfolioFixture(list: unknown = { portfolios: [delivery] }, detail: unknown = shared, status = 200) {
  const calls: unknown[] = [];
  const context = fakePortal().ctxFor(scheduleActor);
  const cap: typeof context.cap = async <T>(capability: string, op: string, args?: unknown): Promise<T> => {
    const expected = args as { account?: unknown; method?: unknown; path?: unknown; body?: unknown };
    calls.push({ capability, op, ...expected });
    if (capability !== "portal.api" || op !== "request" || expected.method !== "GET" || expected.body !== undefined)
      throw new Error("Fixture refuses anything except the read");
    if (expected.path === listPath) return { status: 200, body: list } as T;
    if (expected.path === exactPath) return { status, body: detail } as T;
    throw new Error("Did not expect this request");
  };
  return { ctx: { ...context, cap }, calls };
}

describe("Schedule's bounded shared Portfolio read", () => {
  it("exposes a read-only action and uses the active org account to list only eligible choices", async () => {
    expect(portfolioSchedule).toBeTypeOf("function");
    expect(manifest.actions.find(a => a.id === "teamboard.portfolio.schedule.v1"))
      .toMatchObject({ handler: "worker", sideEffect: "none" });
    const f = schedulePortfolioFixture({ portfolios: [delivery, { id: "pf_other", name: "Delivery", role: "lead", viewers: ["PRIVATE"] }] });
    expect(await portfolioSchedule({}, f.ctx)).toEqual({ kind: "choices", portfolios: [
      { id: "pf_delivery", name: "Delivery" }, { id: "pf_other", name: "Delivery" },
    ] });
    expect(f.calls).toEqual([{ capability: "portal.api", op: "request", account: "acct_1", method: "GET", path: listPath, body: undefined }]);
  });

  it("reads the exact authorized Portfolio and projects only open shared milestone dates in the requested week", async () => {
    const f = schedulePortfolioFixture();
    const view = await portfolioSchedule(week, f.ctx);
    expect(f.calls).toEqual([listPath, exactPath].map(path =>
      ({ capability: "portal.api", op: "request", account: "acct_1", method: "GET", path, body: undefined })));
    expect(view).toEqual({ kind: "week", portfolioId: "pf_delivery", weekStart: "2030-01-01", milestones: [
      { shareId: "pfs_a", title: "Release check", projectLabel: "Desktop", day: "2030-01-02" },
      { shareId: "pfs_b", title: "Release check", projectLabel: "Portal", day: "2030-01-07" },
    ] });
  });

  it("does not read a different, absent, or malformed selection's detail and does not fall back to another account", async () => {
    const f = schedulePortfolioFixture({ portfolios: [{ ...delivery, id: "pf_sametitle" }] });
    await expect(portfolioSchedule(week, f.ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(f.calls).toHaveLength(1);

    const noScope = schedulePortfolioFixture();
    await expect(portfolioSchedule({}, { ...noScope.ctx, context: { workspace: "local:mine" } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(portfolioSchedule({}, { ...noScope.ctx, context: { org: "org_1", workspace: "acct_1/ws_1" } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(portfolioSchedule({ ...week, weekStart: "2030-02-30" }, noScope.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(portfolioSchedule({ ...week, account: "other" } as typeof week, noScope.ctx)).rejects.toMatchObject({ code: "invalid_input" });
    expect(noScope.calls).toEqual([]);
  });

  it("refuses non-Schedule callers and autonomous task calls before a Portal read", async () => {
    const f = schedulePortfolioFixture();
    await expect(portfolioSchedule(week, { ...f.ctx, actor: { kind: "app", appId: "dev.mini.notes" } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(portfolioSchedule(week, { ...f.ctx, actor: { kind: "user" } })).rejects.toMatchObject({ code: "forbidden" });
    await expect(portfolioSchedule(week, { ...f.ctx, task: "run_1" })).rejects.toMatchObject({ code: "forbidden" });
    expect(f.calls).toEqual([]);
  });

  it("distinguishes confirmed empty from a refused or unverifiable exact read", async () => {
    const empty = schedulePortfolioFixture(undefined, { ...shared, items: [] });
    expect(await portfolioSchedule(week, empty.ctx)).toEqual({
      kind: "week", portfolioId: delivery.id, weekStart: "2030-01-01", milestones: [],
    });
    const refused = schedulePortfolioFixture(undefined, { error: { code: "not_found", message: "Portfolio not found." } }, 404);
    await expect(portfolioSchedule(week, refused.ctx)).rejects.toMatchObject({ code: "not_found" });
    for (const invalid of [
      { ...shared, portfolio: { ...delivery, id: "pf_old" } },
      { ...shared, items: [{ ...shared.items[0], due: "2030-02-30" }] },
      { ...shared, items: [shared.items[0], shared.items[0]] },
      { ...shared, projects: [{ id: "prj_other", name: "Wrong Project" }] },
    ]) {
      await expect(portfolioSchedule(week, schedulePortfolioFixture(undefined, invalid).ctx)).rejects.toMatchObject({ code: "upstream_error" });
    }
  });

  it("honors an existing denied Portal capability and never returns a truncated week", async () => {
    const f = schedulePortfolioFixture();
    const denied = Object.assign(new Error("Portal permission not granted"), { code: "capability_not_granted" });
    await expect(portfolioSchedule(week, { ...f.ctx, cap: async () => { throw denied; } })).rejects.toBe(denied);
    expect(f.calls).toEqual([]);

    const overflow = schedulePortfolioFixture(undefined, {
      ...shared, items: Array.from({ length: 251 }, (_, i) => ({ ...shared.items[0], shareId: `pfs_m${i}` })),
    });
    await expect(portfolioSchedule(week, overflow.ctx)).rejects.toMatchObject({ code: "upstream_error" });
    expect(overflow.calls).toHaveLength(2);
  });

  it("uses the current dates and shares on each explicit read, never a cached prior milestone", async () => {
    const before = schedulePortfolioFixture();
    expect(await portfolioSchedule(week, before.ctx)).toMatchObject({
      kind: "week", milestones: [expect.objectContaining({ shareId: "pfs_a" }), expect.objectContaining({ shareId: "pfs_b" })],
    });
    const after = schedulePortfolioFixture({ portfolios: [delivery] }, {
      ...shared, items: [{ ...shared.items[1], due: "2030-01-06" }],
    });
    expect(await portfolioSchedule(week, after.ctx)).toMatchObject({
      kind: "week", milestones: [{ shareId: "pfs_a", title: "Release check", projectLabel: "Desktop", day: "2030-01-06" }],
    });
  });
});

describe("choosing what a widget shows", () => {
  const mine = worker["teamboard.widget.mine.v1"], due = worker["teamboard.widget.due.v1"];
  const OWN = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } as never;

  it("shows the board of the chosen project, and finishes and adds a task there", async () => {
    const p = fakePortal();
    await create({ title: "Runbook", project: "prj_2", assignee: "me", labels: ["Home"] }, p.ctxFor());
    p.calls.length = 0;
    const w = await mine({ project: "prj_2" }, p.ctxFor());
    expect(p.calls.find((c) => c.path.endsWith("/board") || c.path.includes("/board?"))?.path).toContain("projects/prj_2/board");
    expect(w.chosen?.gone).toBeUndefined();
    expect(w.add?.input).toMatchObject({ assignee: "me", project: "prj_2" });
    const tick = w.items?.[0]?.action;
    expect(tick?.input).toMatchObject({ project: "prj_2" });
    expect(tick?.undo.input).toMatchObject({ project: "prj_2" });
  });

  it("goes back to this board and says so when the project is gone, or in a personal workspace", async () => {
    const p = fakePortal({ fails: { "projects/prj_9/": 404 } });
    const w = await mine({ project: "prj_9" }, p.ctxFor());
    expect(w.chosen).toEqual({ gone: "project" });
    expect(w.add?.input).not.toHaveProperty("project");
  });

  it("a workspace's own board shows this person's tasks on its projects too, with the project's name, and opens them there", async () => {
    const on = (id: string, due: string | null, more: Record<string, unknown> = {}) => ({ id, title: id, due, labels: [], column: "todo", columnName: "To do", done: false, order: 0,
      scope: { workspace: { id: "ws_1", name: "Engineering" }, project: { id: "prj_2", name: "Borealis" } }, ...more }) as never;
    const orgTasks = [on("late", "2020-01-02"), on("undated", null), on("finished", "2020-01-02", { done: true }),
      on("other", "2020-01-02", { scope: { workspace: { id: "ws_2", name: "Finance" }, project: { id: "prj_7", name: "Audit" } } })];
    const p = fakePortal({ orgTasks });
    const soonDue = await due({}, p.ctxFor({ kind: "user" }, OWN));
    expect(soonDue).toMatchObject({ value: 1, subtitle: "due, 1 overdue", items: [{ id: "late", tint: "danger", open: { params: { task: "late", project: "prj_2" } } }] });
    expect(soonDue.items?.[0]?.subtitle).toMatch(/^Overdue .* · Borealis$/);
    // Finished on its own board, which knows what that takes.
    expect(soonDue.items?.[0]?.action).toBeUndefined();
    expect((await mine({}, p.ctxFor({ kind: "user" }, OWN))).items?.map((i) => [i.id, i.subtitle?.replace(/^.* · /, "")])).toEqual([["undated", "Borealis"], ["late", "Borealis"]]);
    // A label that was chosen holds for them as well, and a project that was chosen is shown alone.
    expect((await mine({ label: "home" }, p.ctxFor({ kind: "user" }, OWN))).kind).toBe("empty");
    expect((await mine({ project: "prj_1" }, p.ctxFor({ kind: "user" }, OWN))).kind).toBe("empty");
  });

  it("without an answer about the projects the board is shown alone", async () => {
    const p = fakePortal({ orgTasks: [], fails: { "orgs/": 503 } });
    await create({ title: "Here", assignee: "me" }, p.ctxFor({ kind: "user" }, OWN));
    expect((await mine({}, p.ctxFor({ kind: "user" }, OWN))).items).toHaveLength(1);
  });

  it("a portal that does not answer is a failure, not a board that is gone", async () => {
    const p = fakePortal({ fails: { "projects/prj_2/": 503 } });
    await expect(due({ project: "prj_2" }, p.ctxFor())).rejects.toThrow();
  });

  it("offers the workspace's other projects, and the labels in use", async () => {
    const p = fakePortal();
    await create({ title: "A", labels: ["Home"] }, p.ctxFor());
    await create({ title: "B", labels: ["home", "Ops"] }, p.ctxFor());
    const boards = await worker["teamboard.widget.boards.v1"]({}, p.ctxFor());
    expect(boards.choices).toContainEqual({ value: "prj_2", label: "Borealis" });
    const labels = await worker["teamboard.widget.labels.v1"]({ label: "Gone" }, p.ctxFor());
    expect(labels.choices.find((c) => c.value === "Home")?.hint).toBe("2 open");
    expect(labels.choices.at(-1)).toEqual({ value: "Gone", label: "Gone", hint: "0 open" });
    expect(await worker["teamboard.widget.boards.v1"]({}, p.ctxFor({ kind: "user" }, { workspace: "local:ws_1" } as never))).toEqual({ choices: [] });
  });
});
