// @vitest-environment happy-dom
// The personal board: Team board in a local workspace, kept in storage.kv instead of on a portal.
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import worker from "../src/worker";
import { PERSONAL_COLUMNS, loadPersonal, personalApi, personalKey, seedState } from "../src/personal";
import { privateKey } from "../src/privateWork";
import type { KvStore, PersonalState } from "../src/personal";
import { AGENT_APP, agentHandoff, buildTaskPrompt } from "../src/handoff";
import type { Task } from "../src/core";
import { fakePortal } from "./fake-portal";

// ---------------------------------------------------------------- fakes

function memStore(): KvStore & { map: Map<string, unknown>; writes: number } {
  const map = new Map<string, unknown>();
  const s = {
    map, writes: 0,
    get: async (key: string) => (map.has(key) ? JSON.parse(JSON.stringify(map.get(key))) : null),
    set: async (key: string, value: unknown) => { s.writes++; await Promise.resolve(); map.set(key, JSON.parse(JSON.stringify(value))); },
  };
  return s;
}

/** A worker ctx in a local workspace: storage.kv in memory, and a record of every capability call. */
function localCtx(workspace = "local:ws_1") {
  const store = new Map<string, unknown>();
  const calls: { capability: string; op: string; args: any }[] = [];
  const ctx: WorkerCtx = {
    actor: { kind: "agent" } as any, context: { workspace } as any, settings: {},
    log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(capability: string, op: string, args: any) {
      calls.push({ capability, op, args });
      if (capability !== "storage.kv") throw new Error(`capability ${capability} was not declared`);
      if (op === "get") return { value: store.has(args.key) ? structuredClone(store.get(args.key)) : null } as any;
      if (op === "set") { store.set(args.key, structuredClone(args.value)); return {} as any; }
      throw new Error(`unknown op ${op}`);
    },
  };
  return { ctx, store, calls };
}

const sdk = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  return {
    kv,
    mini: {
      context: { workspace: "local:ws_ui" },
      view: { id: "main", params: undefined as unknown, slot: "full-page" },
      kv: {
        get: vi.fn(async (key: string, _ws?: string) => (kv.has(key) ? JSON.parse(JSON.stringify(kv.get(key))) : undefined)),
        set: vi.fn(async (key: string, value: unknown, _ws?: string) => { kv.set(key, JSON.parse(JSON.stringify(value))); }),
      },
      ui: { openView: vi.fn(), toast: vi.fn(), setTitle: vi.fn() },
      call: vi.fn(async (_action: string, _args?: unknown): Promise<unknown> => ({})),
      on: vi.fn((_type: string, _cb: (value: boolean) => void) => () => {}),
      sidebar: { on: () => () => {}, set: vi.fn(async () => {}) },
      portal: { request: vi.fn(async () => { throw new Error("the portal must not be called on a personal board"); }) },
    },
  };
});
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: sdk.mini }));

// ---------------------------------------------------------------- seeding

const whoField = (): HTMLButtonElement => { const b = document.querySelector<HTMLButtonElement>('button.mini-listbox[aria-label^="Assignee"]'); if (!b) throw new Error("no assignee field"); return b; };
const whoRows = async () => { await act(async () => { whoField().click(); }); return [...document.querySelectorAll<HTMLElement>('[role="option"]')]; };
const whoPick = async (label: string) => { const r = (await whoRows()).find((x) => x.querySelector(".t")?.textContent === label); if (!r) throw new Error(`no row ${label}`); await act(async () => { r.click(); }); };
it("cuts words that are too long before an emoji, never through it: storage takes no half of one", async () => {
  const store = new Map<string, unknown>(), emoji = (n: number) => `${"a".repeat(n - 1)}🎉🎉`;
  const api = personalApi({ get: async <T,>(k: string) => store.get(k) as T, set: async (k, v) => { store.set(k, structuredClone(v)); } }, { workspace: "local:ws_1" });
  const t = await api.createTask({ title: emoji(200), notes: emoji(10_000) });
  await api.addComment(t.id, emoji(4000));
  await api.createMilestone({ title: emoji(120), description: emoji(2000) });
  expect(t.title).toBe("a".repeat(199));
  expect(JSON.stringify([...store.values()])).not.toMatch(/\\ud[89ab]/i);
});

describe("a long personal board", () => {
  it("is read without going through every wait again for each task, and still says who waits for whom", async () => {
    let looks = 0;
    const [base] = seedState("local:ws_1").tasks;
    const tasks = Array.from({ length: 400 }, (_, i): Task => ({ ...(base as Task), id: `t${i}`, title: `Task ${i}`, column: i === 1 ? "done" : "todo", order: i }));
    const dep = (taskId: string, dependsOn: string) => ({ get taskId() { looks++; return taskId; }, dependsOn });
    const deps = [...Array.from({ length: 100 }, (_, i) => dep(`t${i + 10}`, "t0")), dep("t10", "t1"), dep("t11", "gone")];
    const state: PersonalState = { v: 1, seq: 400, createdAt: 1, tasks, comments: [], deps };
    const board = await personalApi({ get: async <T>() => state as T, set: async () => {} }, { workspace: "local:ws_1" }).board();
    const of = (id: string) => board.tasks.find((t) => t.id === id);
    expect(of("t10")).toMatchObject({ blocked: true, blockedBy: [{ id: "t0", title: "Task 0", done: false }, { id: "t1", title: "Task 1", done: true }] });
    expect(of("t11")?.blockedBy).toHaveLength(1);
    expect(of("t5")).toMatchObject({ blocked: false, blockedBy: [] });
    expect(looks).toBeLessThan(1000);
  });
});

describe("auto-seeded personal Kanban", () => {
  it("seeds To do, Doing, Done with three useful cards the first time, and saves it under the workspace's key", async () => {
    const store = memStore();
    const s = await loadPersonal(store, "local:ws_1", 1_000);
    expect(PERSONAL_COLUMNS.map((c) => c.name)).toEqual(["To do", "Doing", "Done"]);
    expect(s.tasks).toHaveLength(3);
    for (const t of s.tasks) {
      expect(t.id).toMatch(/^tsk_[a-z0-9]+$/);
      expect(t.notes.length).toBeGreaterThan(60);
      expect(PERSONAL_COLUMNS.some((c) => c.id === t.column)).toBe(true);
    }
    const titles = s.tasks.map((t) => t.title).join(" | ");
    expect(titles).toMatch(/Doing/);
    expect(titles).toMatch(/this week/);
    expect(titles).toMatch(/Agent/);
    expect([...store.map.keys()]).toEqual([personalKey("local:ws_1")]);
    expect(personalKey("local:ws_1")).toBe("personal:board:local:ws_1");
  });

  it("never seeds twice: an emptied board stays empty", async () => {
    const store = memStore();
    const api = personalApi(store, { workspace: "local:ws_1" });
    const first = await api.board();
    for (const t of first.tasks) await api.deleteTask(t.id);
    expect((await api.board()).tasks).toEqual([]);
    expect((await personalApi(store, { workspace: "local:ws_1" }).board()).tasks).toEqual([]);
  });

  it("re-seeds a corrupt value instead of failing", async () => {
    const store = memStore();
    store.map.set(personalKey("local:ws_1"), { nonsense: true });
    expect((await loadPersonal(store, "local:ws_1")).tasks).toHaveLength(3);
  });

  it("keeps each local workspace's board apart", async () => {
    const store = memStore();
    const a = personalApi(store, { workspace: "local:ws_a" });
    const b = personalApi(store, { workspace: "local:ws_b" });
    await a.createTask({ title: "Only in A" });
    expect((await a.board()).tasks.map((t) => t.title)).toContain("Only in A");
    expect((await b.board()).tasks.map((t) => t.title)).not.toContain("Only in A");
    expect([...store.map.keys()].sort()).toEqual([personalKey("local:ws_a"), personalKey("local:ws_b")]);
  });
});

// ---------------------------------------------------------------- CRUD and moves

describe("personal board CRUD and moves persist in storage.kv", () => {
  it("creates, edits title/notes/priority, moves across columns, comments and deletes", async () => {
    const store = memStore();
    let now = 10_000;
    const api = personalApi(store, { workspace: "local:ws_1" }, () => now);
    const board = await api.board();
    expect(board.can).toEqual({ write: true, delete: true, columns: false });
    expect(board.board).toMatchObject({ personal: true, onboarded: true, cardFields: ["priority"] });
    expect(board.people.map((p) => p.name)).toEqual(["You"]);

    now += 1;
    const t = await api.createTask({ title: "  Write the changelog  ", fields: { Priority: "High" }, labels: ["Docs"] });
    expect(t).toMatchObject({ title: "Write the changelog", column: "todo", fields: { priority: "high" }, labels: ["Docs"], createdBy: { name: "You" } });

    now += 1;
    const edited = await api.updateTask(t.id, { title: "Write the 1.2 changelog", notes: "List every fix", fields: { priority: "urgent" } });
    expect(edited).toMatchObject({ title: "Write the 1.2 changelog", notes: "List every fix", fields: { priority: "urgent" }, updatedAt: now });

    for (const due of ["2026-02-31", "2026-13-01"]) await expect(api.updateTask(t.id, { due })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining(`There is no ${due}`) });
    await expect(api.createMilestone({ title: "Beta", dueDate: "2027-02-29" })).rejects.toMatchObject({ code: "invalid_input" });
    expect((await api.board()).tasks.find((x) => x.id === t.id)?.due).toBeNull();

    now += 1;
    const moved = await api.moveTask(t.id, "doing", 0);
    expect(moved).toMatchObject({ column: "doing", order: 0 });
    const viaUpdate = await api.updateTask(t.id, { column: "done" });
    expect(viaUpdate.column).toBe("done");

    const c = await api.addComment(t.id, "Drafted the fixes section");
    expect(c).toMatchObject({ taskId: t.id, body: "Drafted the fixes section", author: { name: "You" } });
    expect((await api.comments(t.id)).map((x) => x.body)).toEqual(["Drafted the fixes section"]);

    // a fresh api (another view, or the worker) reads the same board back
    const again = personalApi(store, { workspace: "local:ws_1" });
    const reread = (await again.board()).tasks.find((x) => x.id === t.id)!;
    expect(reread).toMatchObject({ title: "Write the 1.2 changelog", column: "done", commentCount: 1 });

    await again.deleteTask(t.id);
    const state = store.map.get(personalKey("local:ws_1")) as PersonalState;
    expect(state.tasks.some((x) => x.id === t.id)).toBe(false);
    expect(state.comments).toEqual([]);
    await expect(again.updateTask(t.id, { title: "x" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("orders cards within a column and renumbers both columns on a move", async () => {
    const api = personalApi(memStore(), { workspace: "local:ws_1" });
    const a = await api.createTask({ title: "A", column: "done" });
    const b = await api.createTask({ title: "B", column: "done" });
    expect([a.order, b.order]).toEqual([0, 1]);
    await api.moveTask(b.id, "done", 0);
    const done = (await api.board()).tasks.filter((t) => t.column === "done").sort((x, y) => x.order - y.order).map((t) => t.title);
    expect(done).toEqual(["B", "A"]);
  });

  it("filters by words, label and assignee like the portal does", async () => {
    const api = personalApi(memStore(), { workspace: "local:ws_1" });
    await api.createTask({ title: "Ship the release", labels: ["Release"], assignee: "user:me" });
    await api.createTask({ title: "Triage bugs", assignee: { kind: "agent", name: "Triage bot" } });
    expect((await api.board({ q: "ship release" })).tasks.map((t) => t.title)).toEqual(["Ship the release"]);
    expect((await api.board({ label: "release" })).tasks.map((t) => t.title)).toEqual(["Ship the release"]);
    expect((await api.board({ assignee: "me" })).tasks.map((t) => t.title)).toEqual(["Ship the release"]);
    expect((await api.board({ assignee: "agents" })).tasks.map((t) => t.title)).toEqual(["Triage bugs"]);
    expect((await api.board({ assignee: "unassigned" })).tasks).toHaveLength(3); // the seeded cards
  });

  it("explains bad input, and never loses a write when changes arrive together", async () => {
    const store = memStore();
    const api = personalApi(store, { workspace: "local:ws_1" });
    await expect(api.createTask({ title: "x", column: "backlog" })).rejects.toThrow(/no column "backlog".*To do, Doing, Done/);
    await expect(api.createTask({ title: "x", fields: { Priority: "Sky high" } })).rejects.toThrow(/Low, Medium, High, Urgent/);
    await expect(api.createTask({ title: "x", assignee: "user:usr_9" })).rejects.toThrow(/you, one of your bots or an agent/);
    await expect(api.createTask({ title: "x", assignee: "bot:me/b@other.test" })).rejects.toThrow(/you, one of your bots or an agent/);
    await expect(api.putConfig({ level: "org" }, {})).rejects.toThrow(/To do, Doing, Done/);
    await Promise.all(["one", "two", "three", "four"].map((title) => api.createTask({ title })));
    expect((await api.board()).tasks.map((t) => t.title)).toEqual(expect.arrayContaining(["one", "two", "three", "four"]));
    expect((await api.board()).tasks).toHaveLength(7);
  });
});

// ---------------------------------------------------------------- worker actions on the personal board

describe("worker actions in a local workspace", () => {
  const list = worker["teamboard.tasks.list.v1"];
  const create = worker["teamboard.task.create.v1"];
  const update = worker["teamboard.task.update.v1"];

  it("lists the board's people without a project, and refuses one, since a personal board has none", async () => {
    const { ctx, calls } = localCtx();
    const { people } = await worker["teamboard.project.people.v1"]({}, ctx);
    expect(people.length).toBeGreaterThan(0);
    await expect(worker["teamboard.project.people.v1"]({ project: "prj_2" }, ctx)).rejects.toThrow(/leave project out/);
    expect(calls.every((c) => c.capability === "storage.kv")).toBe(true);
  });

  it("a new task says how to take it away, and that leaves one alone that was worked on since", async () => {
    const { ctx } = localCtx(), del = worker["teamboard.task.delete.v1"];
    const made = await create({ title: "Book the van" }, ctx), kept = await create({ title: "Pack" }, ctx);
    expect(made.undo).toMatchObject({ action: "teamboard.task.delete.v1", input: { id: made.task.id } });
    await expect(del({ ...kept.undo!.input, expectedUpdatedAt: kept.undo!.input.expectedUpdatedAt - 1 }, ctx)).rejects.toThrow("That task changed since, so it was left as it is.");
    expect(await del(made.undo!.input, ctx)).toEqual({ deleted: true });
    expect((await list({ query: "Pack" }, ctx)).tasks).toHaveLength(1);
    expect((await list({ query: "van" }, ctx)).tasks).toHaveLength(0);
  });

  it("a change says how to put the task back, its place in the column too, and not over what was changed since", async () => {
    const { ctx } = localCtx(), all = async () => (await list({}, ctx)).tasks.map(({ updatedAt: _, ...t }) => t);
    const { task } = await create({ title: "Pack", notes: "Tent", labels: ["Trip"], due: "2026-12-30" }, ctx);
    await create({ title: "Under it" }, ctx);
    const before = await all(), id = task.id;
    for (const change of [{ column: "Done" }, { title: "Pack it all", notes: "Tent, lamp" }, { due: null, labels: [], assignee: "me" }, { fields: { Priority: "high" } }, { column: "Doing", title: "x", due: "2027-01-02" }]) {
      const { undo } = await update({ id, ...change }, ctx);
      expect(undo, JSON.stringify(change)).toMatchObject({ action: "teamboard.task.update.v1", input: { id } });
      await update(undo!.input as Parameters<typeof update>[0], ctx);
      expect(await all(), JSON.stringify(change)).toEqual(before);
    }
    expect((await update({ id, title: "Pack" }, ctx)).undo).toBeNull();
    const { undo } = await update({ id, title: "Pack more" }, ctx);
    await update({ id, title: "Mine" }, ctx);
    await expect(update(undo!.input as Parameters<typeof update>[0], ctx)).rejects.toMatchObject({ code: "conflict" });
    // All taken back, a new task can still be taken away again.
    const later = async <T>(x: T) => { await new Promise((r) => { setTimeout(r, 3); }); return x; };
    const made = await later(await create({ title: "Van" }, ctx)), first = await later(await update({ id: made.task.id, title: "The van" }, ctx)), second = await later(await update({ id: made.task.id, column: "Done" }, ctx));
    const away = () => worker["teamboard.task.delete.v1"](made.undo!.input, ctx);
    for (const back of [second, first]) { await expect(away()).rejects.toThrow("That task changed since"); await later(await update(back.undo!.input as Parameters<typeof update>[0], ctx)); }
    expect(await away()).toEqual({ deleted: true });
    // A risk can't be taken off again, and a bot's task handed back would start anew.
    expect(await update({ id, risk: "low" }, ctx)).not.toHaveProperty("undo");
  });

  it("list, create, update, comment and delete work against storage.kv and never the portal", async () => {
    const { ctx, calls } = localCtx();
    const seeded = await list({}, ctx);
    expect(seeded.board.columns.map((c) => c.name)).toEqual(["To do", "Doing", "Done"]);
    expect(seeded.tasks).toHaveLength(3);
    expect(seeded.tasks.every((t) => t.createdBy === "You")).toBe(true);

    const { task } = await create({ title: "Review the onboarding copy", column: "Doing", assignee: "me", fields: { Priority: "Urgent" }, notes: "Check tone" }, ctx);
    expect(task).toMatchObject({ title: "Review the onboarding copy", column: "Doing", assignee: "You", fields: { Priority: "Urgent" } });
    const fields = await worker["teamboard.fields.list.v1"]({}, ctx);
    expect(fields.fields.map((f) => f.name)).toEqual(["Priority"]);

    const moved = await update({ id: task.id, column: "done", title: "Reviewed the onboarding copy" }, ctx);
    expect(moved.task).toMatchObject({ column: "Done", title: "Reviewed the onboarding copy" });
    const { comment } = await worker["teamboard.task.comment.v1"]({ id: task.id, body: "Done, two fixes" }, ctx);
    expect(comment.via).toBe("Mini agent");
    expect((await list({ column: "Done" }, ctx)).tasks.map((t) => t.id)).toEqual([task.id]);
    expect((await list({ query: "onboarding" }, ctx)).tasks).toHaveLength(1);
    expect((await list({ fields: { Priority: "Urgent" } }, ctx)).tasks).toHaveLength(1);

    // How a task just added is taken back: only while it is as it was made.
    const { task: added, undo } = await create({ title: "Pay rent", due: "2026-12-25" }, ctx);
    expect(undo).toMatchObject({ action: "teamboard.task.delete.v1", input: { id: added.id } });
    expect(await worker["teamboard.task.delete.v1"](undo?.input ?? { id: "" }, ctx)).toEqual({ deleted: true });
    await expect(worker["teamboard.task.delete.v1"]({ id: task.id, expectedUpdatedAt: 1 }, ctx)).rejects.toThrow(/left as it is/);

    expect(await worker["teamboard.task.delete.v1"]({ id: task.id }, ctx)).toEqual({ deleted: true });
    expect((await list({}, ctx)).tasks).toHaveLength(3);
    expect(calls.every((c) => c.capability === "storage.kv")).toBe(true);
    // The board, and the person's own links, which go with a deleted task.
    expect(new Set(calls.map((c) => c.args.key))).toEqual(new Set([personalKey("local:ws_1"), privateKey({ workspace: "local:ws_1" })]));
  });

  it("widgets read the personal board too", async () => {
    const { ctx } = localCtx();
    const today = new Date();
    const due = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    await worker["teamboard.task.create.v1"]({ title: "Pay the invoice", assignee: "me", due }, ctx);
    for (const id of ["teamboard.widget.due.v1", "teamboard.widget.mine.v1"] as const) {
      const w = await worker[id](undefined, ctx);
      expect(checkWidgetData(w)).toBeNull();
      expect(w.kind).toBe("list");
      expect(w.items!.map((i) => i.title)).toEqual(["Pay the invoice"]);
      expect(w.items?.[0]?.action).toMatchObject({ icon: "check", input: { column: "done" }, undo: { input: { column: "todo" } } });
    }
  });

  it("Undo puts a task back in its own place, and a card that is out of date moves nothing", async () => {
    const { ctx } = localCtx();
    type Input = Parameters<typeof update>[0];
    for (const title of ["One", "Two", "Three"]) await create({ title }, ctx);
    const titles = async () => (await list({ column: "todo" }, ctx)).tasks.map((t) => t.title);
    const row = async (title: string) => (await worker["teamboard.widget.mine.v1"](undefined, ctx)).items?.find((i) => i.title === title);
    const before = await titles(), two = await row("Two");
    await update(two?.action?.input as Input, ctx);
    expect(await titles()).not.toContain("Two");
    // A second press finds it done: nothing changed, so there is nothing to take back.
    expect((await update(two?.action?.input as Input, ctx)).undo).toBeNull();
    await update(two?.action?.undo.input as Input, ctx);
    expect(await titles()).toEqual(before);
    // Begun again elsewhere since it was ticked: the old Undo does not take it from there, nor does the old card's button.
    const id = two?.action?.input?.id as string;
    await update({ id, column: "doing" }, ctx);
    await expect(update(two?.action?.undo.input as Input, ctx)).rejects.toThrow("changed since you read it");
    await expect(update(two?.action?.input as Input, ctx)).rejects.toThrow("changed since you read it");
    expect((await list({ column: "doing" }, ctx)).tasks.map((t) => t.title)).toContain("Two");
  });

  it("My open tasks on a personal board: a task that names nobody is mine, a bot's is not, and a new board's own cards wait until they are touched", async () => {
    const { ctx } = localCtx();
    const mine = async () => (await worker["teamboard.widget.mine.v1"](undefined, ctx)).items?.map((i) => i.title) ?? [];
    expect(await worker["teamboard.widget.mine.v1"](undefined, ctx)).toMatchObject({ kind: "empty", add: { input: { assignee: "me" } } });
    await create({ title: "Water the plants" }, ctx);
    await create({ title: "Sort the photos", assignee: "agent:Helper" }, ctx);
    expect(await mine()).toEqual(["Water the plants"]);
    const [starter] = (await list({ query: "Move this card" }, ctx)).tasks;
    // The list other apps read says which these are, until they are touched.
    expect((await list({}, ctx)).tasks.filter((t) => t.starter)).toHaveLength(3);
    await new Promise((r) => setTimeout(r, 2));
    await update({ id: starter?.id ?? "", column: "doing" }, ctx);
    expect(await mine()).toEqual(["Move this card to Doing", "Water the plants"]);
    // "Show my open tasks" in the launcher goes by the same rule
    const screen = await worker["teamboard.launcher.tasks.v1"]({ mine: true }, ctx);
    expect((screen as { items: { title: string }[] }).items.map((i) => i.title)).toEqual(["Move this card to Doing", "Water the plants"]);
  });

  it("org boards are untouched: the portal is used, storage.kv never is, and deletes stay in the view", async () => {
    const p = fakePortal();
    const ctx = p.ctxFor(); // its cap() throws for anything but portal.api
    const { task } = await create({ title: "Org task" }, ctx);
    expect(task.title).toBe("Org task");
    expect(p.calls.map((c) => c.path)).toEqual(["projects/prj_1/tasks", "projects/prj_1/board"]);
    await expect(worker["teamboard.task.delete.v1"]({ id: p.tasks[0].id }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(p.tasks).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- Run with Agent

const sample = (over: Partial<Task> = {}): Task => ({
  ...seedState("local:ws_1", 1_000).tasks[0],
  title: "Fix the flaky login test", column: "doing", notes: "Fails one run in five on CI.\nSee test/login.spec.ts.", fields: { priority: "high" }, due: "2026-12-01", labels: ["Bug"],
  ...over,
});

describe("Run with Agent handoff", () => {
  it("builds a clear, actionable prompt from the card", () => {
    const t = sample();
    const prompt = buildTaskPrompt(t, { columns: PERSONAL_COLUMNS, personal: true });
    expect(prompt).toContain("from my personal board");
    expect(prompt).toContain("Task: Fix the flaky login test");
    expect(prompt).toContain("Status: Doing");
    expect(prompt).toContain("Priority: High");
    expect(prompt).toContain("Due: 2026-12-01");
    expect(prompt).toContain("Labels: Bug");
    expect(prompt).toContain("Fails one run in five on CI.\nSee test/login.spec.ts.");
    expect(prompt).toContain(`move the card to Done with teamboard.task.update.v1 (id ${t.id})`);
    expect(buildTaskPrompt(sample({ notes: "", fields: {}, due: null, labels: [] }))).toMatch(/Priority: Not set[\s\S]*Notes:\n\(none yet\)/);
  });

  it("opens the Agent's sidebar panel with the prompt, unsent, from teamboard", () => {
    const t = sample();
    expect(agentHandoff(t, { columns: PERSONAL_COLUMNS, personal: true })).toEqual({
      app: AGENT_APP, view: "panel", slot: "sidebar-panel",
      params: { prompt: buildTaskPrompt(t, { columns: PERSONAL_COLUMNS, personal: true }), send: false, source: "teamboard", task: { title: t.title, labels: t.labels, notes: t.notes } },
    });
    expect(AGENT_APP).toBe("dev.mini.agent");
  });
});

// ---------------------------------------------------------------- the view

describe("Board view in a local workspace", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => { render(null, host); sdk.kv.clear(); vi.clearAllMocks(); });
  const firstCard = () => vi.waitFor(() => {
    const card = host.querySelector<HTMLButtonElement>("[data-task]");
    expect(card).not.toBeNull();
    return card!;
  });
  const sheetButton = (label: string) => vi.waitFor(() => {
    const button = [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")]
      .find(b => b.textContent?.trim() === label);
    expect(button).toBeDefined();
    expect(button!.disabled).toBe(false);
    return button!;
  });

  it("shows the seeded personal board with its pill, and hands a card to the Agent", async () => {
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: "local:ws_ui" } }), host); });
    await vi.waitFor(() => expect(host.querySelectorAll("[data-task]")).toHaveLength(3));
    expect(host.textContent).toContain("Personal board · On this device");
    const cols = [...host.querySelectorAll(".col")];
    expect(cols.map((c) => c.querySelector(".col-head .name")?.textContent)).toEqual(["To do", "Doing", "Done"]);
    expect(host.querySelectorAll("[data-task]")).toHaveLength(3);
    expect(sdk.kv.has(personalKey("local:ws_ui"))).toBe(true);
    expect(sdk.mini.kv.set.mock.calls[0][2]).toBe("local:ws_ui"); // writes are guarded by the workspace
    expect(sdk.mini.portal.request).not.toHaveBeenCalled();

    const run = host.querySelector('.t-run[aria-label="Run with Agent"]') as HTMLButtonElement;
    const titleId = run.getAttribute("aria-describedby")!;
    const title = host.querySelector(`#${titleId}`)!.textContent;
    await act(async () => { run.click(); });
    await vi.waitFor(() => expect(sdk.mini.ui.openView).toHaveBeenCalledTimes(1));
    const opts = sdk.mini.ui.openView.mock.calls[0][0] as ReturnType<typeof agentHandoff>;
    expect(opts).toMatchObject({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { send: false, source: "teamboard" } });
    expect(opts.params.prompt).toContain(`Task: ${title}`);
    expect(opts.params.prompt).toContain("Status: To do");
  });

  it("adds a task through the personal board and filters by words", async () => {
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: "local:ws_ui" } }), host); });
    await firstCard();
    const add = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("New task")) as HTMLButtonElement;
    await act(async () => { add.click(); });
    const input = host.querySelector('input[aria-label="New task in To do"]') as HTMLInputElement;
    input.value = "Book the venue";
    await act(async () => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await vi.waitFor(() => expect(host.querySelectorAll("[data-task]")).toHaveLength(4));
    const saved = sdk.kv.get(personalKey("local:ws_ui")) as PersonalState;
    expect(saved.tasks.map((t) => t.title)).toContain("Book the venue");
    expect(host.querySelectorAll("[data-task]")).toHaveLength(4);

    const filter = host.querySelector('input[aria-label="Search tasks"]') as HTMLInputElement;
    filter.value = "venue";
    await act(async () => { filter.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...host.querySelectorAll("[data-task] .t-title")].map((n) => n.textContent)).toEqual(["Book the venue"]);
  });

  it("the task sheet offers Run with Agent too", async () => {
    const { Board } = await import("../src/Board");
    await act(async () => { render(h(Board, { ctx: { workspace: "local:ws_ui" } }), host); });
    const card = await firstCard();
    await act(async () => { card.click(); });
    const run = await sheetButton("Run with Agent");
    await act(async () => { run.click(); });
    await vi.waitFor(() => expect(sdk.mini.ui.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" })));
  });
  it("saves an external agent assignee cleanly without failing Bot dispatch, and coalesces BotRun lookups", async () => {
    sdk.mini.call.mockImplementation(async (action: string) => {
      if (action === "agent.conversations.list.v1") return { conversations: [{ id: "bot_1", title: "Scout", bot: true }] };
      if (action === "agent.runs.list.v1") return { runs: [{ id: "run_a", status: "done" }, { id: "run_b", status: "done" }] };
      return {};
    });
    const { Board } = await import("../src/Board");
    const { BotRun, notifyBotRun } = await import("../src/parts");
    notifyBotRun("reset");
    await act(async () => { render(h(Board, { ctx: { workspace: "local:ws_ui" } }), host); });
    const card = await firstCard();
    await act(async () => { card.click(); });
    await vi.waitFor(() => expect(document.querySelector('.mini-sheet button.mini-listbox[aria-label^="Assignee"]')).not.toBeNull());
    // The sheet is a lazy chunk: the first time, it mounts outside act and moves the focus in only after paint. Opened before
    // that, the assignee menu closes again when the focus moves (a person cannot click within that frame).
    await vi.waitFor(() => expect(document.querySelector(".mini-sheet")?.contains(document.activeElement)).toBe(true));
    await whoPick("Another agent…");
    const name = document.querySelector('input[aria-label="Agent name"]') as HTMLInputElement;
    name.value = "Claude Code";
    await act(async () => { name.dispatchEvent(new Event("input", { bubbles: true })); });
    const save = await sheetButton("Save");
    await act(async () => { save.click(); });
    await vi.waitFor(() => {
      expect(document.querySelector(".mini-sheet")).toBeNull();
      const saved = sdk.kv.get(personalKey("local:ws_ui")) as PersonalState;
      expect(saved.tasks.find(t => t.id === card.dataset.task)).toMatchObject({ assignee: null, assigneeLabel: "Claude Code" });
    });

    sdk.kv.set("bot-run:t1", { runId: "run_a" });
    sdk.kv.set("bot-run:t2", { runId: "run_b" });
    sdk.mini.call.mockClear();
    const badges = document.createElement("div");
    document.body.append(badges);
    await act(async () => { render(h("div", null, h(BotRun, { taskId: "t1" }), h(BotRun, { taskId: "t2" })), badges); });
    await vi.waitFor(() => expect(badges.querySelectorAll(".bot-run")).toHaveLength(2));
    expect(sdk.mini.call.mock.calls.filter((c) => c[0] === "agent.runs.list.v1")).toHaveLength(1);
    render(null, badges);
    badges.remove();
  });
});

it("shares the run-list request when running badges poll together", async () => {
  const { BotRun, notifyBotRun } = await import("../src/parts");
  notifyBotRun("reset-poll");
  sdk.kv.set("bot-run:poll-a", { runId: "run_a" });
  sdk.kv.set("bot-run:poll-b", { runId: "run_b" });
  sdk.mini.call.mockImplementation(async () => ({ runs: [{ id: "run_a", status: "running" }, { id: "run_b", status: "waiting" }] }));
  sdk.mini.call.mockClear();
  const badges = document.createElement("div");
  vi.useFakeTimers();
  try {
    await act(async () => { render(h("div", null, h(BotRun, { taskId: "poll-a" }), h(BotRun, { taskId: "poll-b" })), badges); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    sdk.mini.call.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    expect(badges.querySelectorAll(".bot-run")).toHaveLength(2);
  } finally {
    act(() => render(null, badges));
    vi.useRealTimers();
    sdk.kv.clear();
    vi.clearAllMocks();
  }
});

it("does not poll the run list while the view is hidden, and refreshes once when it is shown", async () => {
  const { BotRun, notifyBotRun } = await import("../src/parts");
  notifyBotRun("reset-poll");
  sdk.kv.set("bot-run:hide-a", { runId: "run_a" });
  sdk.kv.set("bot-run:hide-b", { runId: "run_b" });
  let runs = [{ id: "run_a", status: "running" }, { id: "run_b", status: "waiting" }];
  sdk.mini.call.mockImplementation(async () => ({ runs }));
  sdk.mini.call.mockClear();
  const shell = new Set<(visible: boolean) => void>();
  sdk.mini.on.mockImplementation((type, cb) => { if (type === "visibility") shell.add(cb); return () => { shell.delete(cb); }; });
  const setDocument = (state: "visible" | "hidden") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const badges = document.createElement("div");
  const labels = () => [...badges.querySelectorAll(".bot-run")].map((b) => b.textContent);
  vi.useFakeTimers();
  try {
    await act(async () => { render(h("div", null, h(BotRun, { taskId: "hide-a" }), h(BotRun, { taskId: "hide-b" })), badges); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    expect(shell.size).toBe(2);

    // the shell hides the view: no request at all, however long it stays hidden
    sdk.mini.call.mockClear();
    await act(async () => { shell.forEach((cb) => cb(false)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sdk.mini.call).not.toHaveBeenCalled();

    // shown again: one shared request, and the badges are fresh
    runs = [{ id: "run_a", status: "done" }, { id: "run_b", status: "waiting" }];
    await act(async () => { shell.forEach((cb) => cb(true)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(["Bot · Done · View Bot Run", "Bot · Needs approval · View Bot Run"]);

    // polling resumes for the run that is still moving, and only that one
    sdk.mini.call.mockClear();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);

    // a hidden document stops it the same way, and a bot event still refreshes immediately
    sdk.mini.call.mockClear();
    await act(async () => { setDocument("hidden"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sdk.mini.call).not.toHaveBeenCalled();
    runs = [{ id: "run_a", status: "done" }, { id: "run_b", status: "done" }];
    await act(async () => { notifyBotRun("hide-b"); await vi.advanceTimersByTimeAsync(0); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(["Bot · Done · View Bot Run", "Bot · Done · View Bot Run"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(sdk.mini.call).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, badges));
    Reflect.deleteProperty(document, "visibilityState");
    sdk.mini.on.mockImplementation(() => () => {});
    vi.useRealTimers();
    sdk.kv.clear();
    vi.clearAllMocks();
  }
});

it("labels Bot run states and includes a card identifier in handoffs", async () => {
  const { botRunLabel } = await import("../src/parts");
  expect(["running", "waiting", "done"].map(botRunLabel)).toEqual(["Working", "Needs approval", "Done"]);
  expect(buildTaskPrompt(sample({ assignee: null, assigneeLabel: "Scout" }))).toContain("Assignee: agent:Scout");
  expect(buildTaskPrompt(sample())).toContain("Card ID: tsk_rs001");
});
