// "Move or copy to another workspace": a whole board, asked as Mini's window asks it. A small portal stands in for the real one: it checks a
// bundle the way crates/mini-portal/src/service/project_transfer.rs does (every field by name, the counts, the hash over sorted keys).
import { createHash } from "node:crypto";
import type { WorkerCtx } from "@mini/sdk/worker";
import { itemLinkParts } from "@mini/types/itemLink";
import { type MoveParcel, readMoveParcel, type TakeOutput } from "@mini/types/moveWork";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Comment, Milestone, Task } from "../src/core";
import { makeTask, personalKey, type PersonalState, seedState } from "../src/personal";
import worker from "../src/worker";

const TOKEN = "mf0abcde0123456789xyz", OTHER = "mf0abcde0123456789abc", HOME = { workspace: "local:ws_1" }, CABIN = { workspace: "local:ws_2" };
const TEAM = { account: "acc", org: "acc/org", workspace: "acc/wsp_a" }, SALES = { account: "acc", org: "acc/org", workspace: "acc/wsp_b" };
type Step = "give" | "take" | "leave" | "back" | "untake";
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
const sorted = (v: unknown): string => (Array.isArray(v) ? `[${v.map(sorted).join(",")}]` : v && typeof v === "object" ? `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${sorted(x)}`).join(",")}}` : JSON.stringify(v));

/** One workspace on this device: its storage, and the portal when it is a team's. */
function place(context: object, portal?: ReturnType<typeof fakePortal>) {
  const store = new Map<string, unknown>();
  const is = (key: string, e: { present: boolean; value?: unknown }) => (e.present ? store.has(key) && sorted(store.get(key)) === sorted(e.value) : !store.has(key));
  const ctx = {
    actor: { kind: "user" }, context, settings: {}, log: () => {}, invoke: async () => { throw new Error("not used"); },
    async cap(capability: string, op: string, raw: any) {
      const a = copy(raw);
      if (capability === "portal.api") { if (!portal) throw new Error("There is no portal here."); return portal.request(a.method, a.path, a.body); }
      if (capability !== "storage.kv") throw new Error(`${capability} was not expected`);
      if (op === "get") return { value: copy(store.get(a.key)) ?? null };
      if (op === "set") { store.set(a.key, a.value); return {}; }
      if (op === "delete") { store.delete(a.key); return {}; }
      if (op === "compareExchange") { const ok = is(a.key, a.expected); if (ok) store.set(a.key, a.replacement.value); return { swapped: ok }; }
      if (op === "compareExchangeMany") {
        const ok = Object.entries(a.checks).every(([k, e]) => is(k, e as never));
        if (ok) { for (const [k, v] of Object.entries(a.entries ?? {})) store.set(k, v); for (const k of a.deleteKeys ?? []) store.delete(k); }
        return { swapped: ok };
      }
      throw new Error(op);
    },
  } as unknown as WorkerCtx;
  const step = async <T = Record<string, unknown>>(what: Step, input: object): Promise<T> => copy(await (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<T>>)[`teamboard.move.${what}.v1`]!(copy(input), ctx));
  const board = () => store.get(personalKey((context as { workspace: string }).workspace)) as PersonalState;
  return { store, ctx, step, board, give: async (key: string) => { const p = readMoveParcel(await step("give", { key })); if (!p) throw new Error("no parcel"); return p; } };
}

const TASK_FIELDS = ["assigneeUserId", "columnId", "due", "id", "labels", "milestoneId", "notes", "parentId", "risk", "title"];
const COLUMNS = [["todo", "To do"], ["doing", "Doing"], ["review", "Review"], ["done", "Done"]].map(([id, name]) => ({ id: id!, name: name! }));
interface Prj { id: string; workspaceId: string; name: string; slug: string; status: string; description: string; tasks: Task[]; milestones: Milestone[]; columns: { id: string; name: string }[]; bundle?: any }
function fakePortal() {
  const projects: Prj[] = [], calls: string[] = [], receipts = new Map<string, string>();
  let n = 0; const flags = { manage: true, create: true, loseAnswer: false, down: false, decisions: [] as unknown[], shares: null as null | { status: string; workspaceName: string | null }[] };
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const no = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
  const task = (project: string, id: string, title: string, more: Partial<Task> = {}): Task => ({ ...makeTask("wsp", id, 1000, { title, column: "todo", order: 0 }), projectId: project, blockedBy: [], ...more });
  const add = (workspaceId: string, id: string, name: string, more: Partial<Prj> = {}): Prj => { const p = { id, workspaceId, name, slug: slug(name), status: "active", description: "", tasks: [], milestones: [], columns: COLUMNS, ...more }; projects.push(p); return p; };
  const bundle = (p: Prj) => {
    const payload = {
      project: { name: p.name, description: p.description, status: p.status, health: "on_track", targetDate: null, leadUserId: "usr_ana" }, milestones: p.milestones.map((m) => ({ id: m.id, title: m.title, description: "", dueDate: m.dueDate, status: m.status })),
      tasks: p.tasks.map((t) => ({ id: t.id, title: t.title, notes: t.notes, columnId: t.column, due: t.due, labels: t.labels, milestoneId: t.milestoneId ?? null, risk: "low", parentId: null, assigneeUserId: t.assignee ? String(t.assignee).slice(5) : null })),
      dependencies: p.tasks.flatMap((t) => (t.blockedBy ?? []).map((b) => [t.id, b.id])), projectUpdates: [], artifacts: [], decisions: flags.decisions,
    };
    const used = [...new Set(["usr_ana", ...payload.tasks.flatMap((t) => t.assigneeUserId ?? [])])];
    return { manifest: { format: "mini.project-export", version: 2, exportId: `pex_${++n}`, createdAt: 1, createdBy: "Ana", source: {}, payloadSha256: "x", counts: {}, identities: used.map((id) => ({ sourceUserId: id, name: id, usedAs: ["assignee"] })), excluded: [], unavailableLinks: 0 }, payload };
  };
  function handle(method: string, path: string, body: any): { status: number; body: unknown } {
    if (flags.down) return no(503, "unavailable", "The portal does not answer.");
    if (method === "DELETE") throw new Error("Nothing is ever deleted.");
    const [kind, id, what] = path.split("/");
    if (kind === "workspaces" && what === "projects") return { status: 200, body: { projects: projects.filter((p) => p.workspaceId === id).map(({ id, name, slug, status }) => ({ id, name, slug, status })) } };
    if (kind === "workspaces" && what === "board") return { status: 200, body: { board: { id: "brd", workspace: { id, name: "A" }, project: null, columns: COLUMNS, fields: [], cardFields: [] }, tasks: loose, people: [], can: { write: true, delete: true, columns: true } } };
    if (kind === "workspaces" && what === "milestones") return { status: 200, body: { milestones: [] } };
    if (kind === "workspaces" && what === "project-imports") {
      if (!flags.create) return no(403, "forbidden", "Not allowed.");
      const { manifest: m, payload: p } = body.bundle, sha = createHash("sha256").update(sorted(p)).digest("hex");
      expect(sha).toBe(m.payloadSha256);
      expect(m.counts).toEqual({ tasks: p.tasks.length, milestones: p.milestones.length, dependencies: p.dependencies.length, projectUpdates: p.projectUpdates.length, artifacts: 0, decisions: p.decisions.length });
      expect(Object.keys(m).sort()).toEqual(["counts", "createdAt", "createdBy", "excluded", "exportId", "format", "identities", "payloadSha256", "source", "unavailableLinks", "version"]);
      expect(Object.keys(p.project).sort()).toEqual(["description", "health", "leadUserId", "name", "status", "targetDate"]);
      for (const t of p.tasks) expect(Object.keys(t).sort()).toEqual(TASK_FIELDS);
      expect(Object.keys(body.identityMap).sort()).toEqual(m.identities.map((i: { sourceUserId: string }) => i.sourceUserId).sort());
      const key = `${id}:${m.exportId}:${sha}`, made = receipts.get(key);
      if (made) return { status: 200, body: { project: { id: made }, alreadyImported: true } };
      if (projects.some((x) => x.workspaceId === id && x.slug === slug(body.name))) return no(409, "conflict", `A project called '${slug(body.name)}' already exists in this workspace.`);
      const ids = new Map<string, string>(p.tasks.map((t: any) => [t.id, `tsk_new${++n}`]));
      const q = add(id!, `prj_new${++n}`, body.name, { bundle: body, milestones: p.milestones.map((x: any) => ({ ...x, id: `ms_new${++n}` })) });
      q.tasks = p.tasks.map((t: any, i: number) => task(q.id, ids.get(t.id)!, t.title, { notes: t.notes, due: t.due, labels: t.labels, column: t.columnId, order: i, blockedBy: p.dependencies.filter((d: string[]) => d[0] === t.id).map((d: string[]) => ({ id: ids.get(d[1]!)!, title: "", done: false })) }));
      receipts.set(key, q.id);
      if (flags.loseAnswer) { flags.loseAnswer = false; return no(504, "upstream_error", "The portal did not answer in time."); }
      return { status: 200, body: { project: { id: q.id } } };
    }
    const p = projects.find((x) => x.id === id);
    if (kind !== "projects" || !p) return no(404, "not_found", `No such endpoint: ${method} ${path}`);
    if (what === "board") return { status: 200, body: { board: { id: "brd", workspace: { id: p.workspaceId, name: "A" }, project: { id: p.id, name: p.name }, columns: p.columns, fields: [], cardFields: [] }, tasks: p.tasks, people: [], can: { write: true, delete: true, columns: true } } };
    if (what === "milestones") return { status: 200, body: { milestones: p.milestones } };
    if (what === "shares" && flags.shares) return { status: 200, body: { shares: flags.shares, canOffer: true } };
    if (what === "shares") return no(404, "not_found", "No such endpoint.");
    if (what === "export") {
      if (!flags.manage) return no(403, "forbidden", "Not allowed.");
      if (method === "POST") return { status: 200, body: bundle(p) };
      return { status: 200, body: { counts: { tasks: p.tasks.length, milestones: p.milestones.length, dependencies: 0, projectUpdates: 2, decisions: 0 }, excluded: [{ what: "Task comments", count: 3, reason: "" }, { what: "Custom field values", count: 1, reason: "" }, { what: "Shared artifacts not selected", count: 2, reason: "" }, { what: "Approval decisions", count: 0, reason: "" }] } };
    }
    if (method === "PATCH" && !what) {
      if (!flags.manage) return no(403, "forbidden", "Not allowed.");
      if (body.base?.status !== undefined && body.base.status !== p.status) return no(409, "conflict", "A teammate changed status.");
      p.status = body.status;
    }
    return { status: 200, body: { project: { id: p.id, name: p.name, slug: p.slug, status: p.status, description: p.description } } };
  }
  const loose: Task[] = [];
  return { projects, calls, flags, add, task, loose, async request(method: string, path: string, body: unknown) { calls.push(`${method} ${path}`); return copy(handle(method, path, copy(body))); } };
}

const T = (id: string, title: string, more: Partial<Task> = {}) => makeTask("local:ws_1", id, 1000, { title, column: "todo", order: 0, updatedAt: 2000, writtenBy: ["me"], ...more });
const say = (id: string, taskId: string, body: string): Comment => ({ id, taskId, author: { id: "me", name: "You" }, via: null, body, createdAt: 3000 });
const state = (tasks: Task[], more: Partial<PersonalState> = {}): PersonalState => ({ v: 1, seq: 9, createdAt: 500, tasks, comments: [], ...more });
/** A board with a bit of everything, and the starting points nobody touched. */
function trip(): PersonalState {
  const seed = seedState("local:ws_1", 100);
  return state([
    ...seed.tasks.slice(0, 1),
    T("tsk_a", "Book the cabin", { order: 1, notes: "- [x] Ask Sam\n- [ ] Pay\nSee [the plan](mini://open?app=dev.mini.notes&item=mine%3An_plan) and mini://open?app=dev.mini.teamboard&item=mine%3Atsk_b", labels: ["Trip"], due: "2027-03-05", fields: { priority: "high" }, milestoneId: "ms_1", commentCount: 1 }),
    T("tsk_b", "Pack", { column: "doing", order: 0, assignee: "bot:me/packer" as never, assigneeLabel: "Packer", work: { state: "queued" } }),
    T("tsk_c", "Look at maps", { column: "done", order: 0 }),
  ], { comments: [say("tcm_1", "tsk_a", "Sam says yes")], milestones: [{ id: "ms_1", title: "Leave", dueDate: "2027-04-01", status: "open", createdAt: 5, updatedAt: 6 }], deps: [{ taskId: "tsk_b", dependsOn: "tsk_a" }] });
}
const titles = (s: PersonalState) => s.tasks.map((t) => t.title);

describe("the five actions", () => {
  it("are declared, and only for the person in Mini's window", async () => {
    const side = Object.fromEntries(manifest.actions.filter((a) => a.id.startsWith("teamboard.move.")).map((a) => [a.id.split(".")[2], a.sideEffect]));
    expect(side).toEqual({ give: "none", take: "local", leave: "local", back: "local", untake: "local" });
    const a = place(HOME); a.store.set(personalKey(HOME.workspace), trip());
    for (const kind of ["agent", "app", "external"]) {
      const ctx = { ...a.ctx, actor: { kind, appId: "x", name: "x" } } as unknown as WorkerCtx;
      for (const what of ["give", "take", "leave", "back", "untake"]) await expect((worker as any)[`teamboard.move.${what}.v1`]({ key: "mine:board", token: TOKEN }, ctx)).rejects.toMatchObject({ code: "forbidden" });
    }
  });
});

describe("the person's own board to another of their workspaces", () => {
  const start = (s = trip()) => { const a = place(HOME), b = place(CABIN); a.store.set(personalKey(HOME.workspace), s); b.store.set(personalKey(CABIN.workspace), state([T("tsk_z", "Buy a lamp", { order: 4 })])); return { a, b }; };

  it("joins the board there with everything on it, once, and Undo puts both as they were", async () => {
    const { a, b } = start(), was = copy([...a.store]), wasB = copy([...b.store]);
    const p = await a.give("mine:board");
    expect(p).toMatchObject({ key: "mine:board", title: "Your board", shared: false, linksHere: 1, mine: ["1 comment", "Priorities", "Who has each task"], goes: ["3 tasks with notes, checklists, dates and labels", "1 milestone", "What waits on what"] });
    expect(p.becomes?.me).toBe("Its 3 tasks join your own board there.");
    expect(p.copyOnly).toBeUndefined();
    expect([...a.store]).toEqual(was);

    const took = await b.step<TakeOutput>("take", { token: TOKEN, from: HOME, parcel: p });
    expect(took).toMatchObject({ key: "mine:board", parts: true });
    const there = b.board(), book = there.tasks.find((t) => t.id === "tsk_a")!, pack = there.tasks.find((t) => t.id === "tsk_b")!;
    expect(titles(there)).toEqual(["Buy a lamp", "Pack", "Look at maps", "Book the cabin"]);
    expect(book).toMatchObject({ order: 5, labels: ["Trip"], due: "2027-03-05", fields: { priority: "high" }, milestoneId: "ms_1", commentCount: 1, createdAt: 1000, updatedAt: 2000, writtenBy: ["me"], workspaceId: "local:ws_2", boardId: personalKey(CABIN.workspace) });
    // The note stayed, so its link says where; the other task came along, so its link is as it was.
    expect(itemLinkParts(book.notes).flatMap((x) => ("link" in x ? [x.link] : []))).toEqual([{ app: "dev.mini.notes", key: "mine:n_plan", workspace: "local:ws_1" }, { app: "dev.mini.teamboard", key: "mine:tsk_b" }]);
    expect(book.notes).toContain("- [x] Ask Sam\n- [ ] Pay");
    // A bot does not start by itself on what was moved.
    expect(pack.work).toEqual({ state: "waiting_owner", wait: "start" });
    expect([there.comments.length, there.deps, there.milestones?.map((m) => m.title)]).toEqual([1, [{ taskId: "tsk_b", dependsOn: "tsk_a" }], ["Leave"]]);
    const kept = copy([...b.store]);
    expect(await b.step("take", { token: TOKEN, from: HOME, parcel: p })).toEqual(took);
    expect([...b.store]).toEqual(kept);

    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    expect(titles(a.board())).toEqual(["Move this card to Doing"]);
    expect([a.board().comments, a.board().milestones, a.board().seq]).toEqual([[], undefined, 9]);
    const left = copy([...a.store]);
    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    expect([...a.store]).toEqual(left);

    await a.step("back", { key: p.key, token: TOKEN });
    expect(new Map(a.store)).toEqual(new Map(was));
    await a.step("back", { key: p.key, token: TOKEN });
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark });
    expect(b.board()).toEqual({ ...(wasB[0]![1] as PersonalState), milestones: [], deps: [], seq: b.board().seq });
  });

  it("gives a new id where one is taken there, and what names the task follows", async () => {
    const { a, b } = start(), p = await a.give("mine:board");
    await b.step("take", { token: TOKEN, from: HOME, parcel: p });
    const again = await b.step<TakeOutput>("take", { token: OTHER, from: HOME, parcel: p }), s = b.board();
    expect(again.parts).toBeUndefined();
    expect(s.tasks).toHaveLength(7);
    expect(new Set(s.tasks.map((t) => t.id)).size).toBe(7);
    const [book, pack] = ["Book the cabin", "Pack"].map((n) => s.tasks.find((t) => t.title === n && t.brought?.by === `mov_${OTHER}`)!);
    expect(book!.id).not.toBe("tsk_a");
    expect(itemLinkParts(book!.notes).flatMap((x) => ("link" in x ? [x.link.key] : []))).toEqual(["mine:n_plan", `mine:${pack!.id}`]);
    expect(s.deps).toContainEqual({ taskId: pack!.id, dependsOn: book!.id });
    expect(s.comments.filter((c) => c.taskId === book!.id)).toHaveLength(1);
    expect(s.milestones?.find((m) => m.id === book!.milestoneId)?.brought).toBe(`mov_${OTHER}`);
    // Taking the second one back leaves the first.
    await b.step("untake", { key: "mine:board", token: OTHER, mark: again.mark });
    expect(b.board().tasks.map((t) => t.id).sort()).toEqual(["tsk_a", "tsk_b", "tsk_c", "tsk_z"]);
  });

  it("stays when it was changed on the way, and what was changed there is never taken back", async () => {
    const { a, b } = start(), p = await a.give("mine:board"), took = await b.step<TakeOutput>("take", { token: TOKEN, from: HOME, parcel: p });
    a.store.set(personalKey(HOME.workspace), { ...a.board(), tasks: [...a.board().tasks, T("tsk_new", "Buy milk")] });
    const was = copy([...a.store]);
    await expect(a.step("leave", { key: p.key, mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict" });
    expect([...a.store]).toEqual(was);
    // "back" after a leave that did not happen changes nothing.
    await a.step("back", { key: p.key, token: TOKEN });
    expect([...a.store]).toEqual(was);

    b.store.set(personalKey(CABIN.workspace), { ...b.board(), tasks: b.board().tasks.map((t) => (t.id === "tsk_c" ? { ...t, title: "Look at new maps", updatedAt: 9000 } : t)) });
    const there = copy([...b.store]);
    await expect(b.step("untake", { key: took.key, token: TOKEN, mark: took.mark })).rejects.toMatchObject({ code: "conflict" });
    expect([...b.store]).toEqual(there);
    // A try that failed takes back whatever it left.
    await b.step("untake", { key: "", token: TOKEN });
    expect(titles(b.board())).toEqual(["Buy a lamp"]);
  });

  it("comes back beside what was added since, and a task added to a moved milestone keeps it", async () => {
    const { a, b } = start(), p = await a.give("mine:board"), took = await b.step<TakeOutput>("take", { token: TOKEN, from: HOME, parcel: p });
    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    a.store.set(personalKey(HOME.workspace), { ...a.board(), tasks: [...a.board().tasks, T("tsk_new", "Buy milk")] });
    await a.step("back", { key: p.key, token: TOKEN });
    expect(titles(a.board()).sort()).toEqual(["Book the cabin", "Buy milk", "Look at maps", "Move this card to Doing", "Pack"]);
    expect([a.board().comments.length, a.board().deps?.length, a.board().milestones?.length]).toEqual([1, 1, 1]);
    b.store.set(personalKey(CABIN.workspace), { ...b.board(), tasks: b.board().tasks.map((t) => (t.id === "tsk_z" ? { ...t, milestoneId: "ms_1" } : t)) });
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark });
    expect([titles(b.board()), b.board().milestones?.length]).toEqual([["Buy a lamp"], 1]);
  });

  it("moves a long board that is kept in parts, and brings it back whole", async () => {
    const { a, b } = start(state([]));
    // 1.2 MB: more than one value holds.
    const many = Array.from({ length: 1500 }, (_, i) => T(`tsk_m${i}`, `Task ${i}`, { order: i, column: i % 2 ? "done" : "todo", notes: "x".repeat(400) }));
    await (await import("../src/personal")).personalBoard((await import("../src/worker")).workerStore(a.ctx), HOME).change((s) => { s.tasks = many; });
    expect((a.board() as { more?: string[] }).more?.length).toBeGreaterThan(0);
    const p = await a.give("mine:board"), took = await b.step<TakeOutput>("take", { token: TOKEN, from: HOME, parcel: p });
    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    expect(a.board().tasks).toEqual([]);
    await a.step("back", { key: p.key, token: TOKEN });
    expect((await a.give("mine:board")).mark).toBe(p.mark);
    expect([...a.store.keys()].filter((k) => k.startsWith("personal:board-moved"))).toEqual([]);
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark });
    expect(titles(b.board())).toEqual(["Buy a lamp"]);
  });

  it("says why not: nothing to take, no room there, a board that can't be read, a bot at work, or not a board", async () => {
    const { a, b } = start(state(seedState("local:ws_1", 100).tasks));
    await expect(a.give("mine:board")).rejects.toThrow("There are no tasks on your board to take along yet.");
    await expect(place(HOME).give("mine:board")).rejects.toThrow("no tasks");
    await expect(a.give("mine:tsk_a")).rejects.toMatchObject({ code: "not_found" });
    a.store.set(personalKey(HOME.workspace), { v: 9, odd: true });
    await expect(a.give("mine:board")).rejects.toThrow("could not be read");
    a.store.set(personalKey(HOME.workspace), trip());
    const p = await a.give("mine:board");
    b.store.set(personalKey(CABIN.workspace), state(Array.from({ length: 3999 }, (_, i) => T(`tsk_f${i}`, "Full"))));
    await expect(b.step("take", { token: TOKEN, from: HOME, parcel: p })).rejects.toMatchObject({ code: "too_large" });
    expect(b.board().tasks).toHaveLength(3999);
    for (const body of [{ v: 1 }, { v: 2, is: "tasks", tasks: [] }, "x"]) await expect(b.step("take", { token: TOKEN, from: HOME, parcel: { ...p, body } })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(b.step("take", { token: "short", from: HOME, parcel: p })).rejects.toMatchObject({ code: "invalid_input" });
    a.store.set(personalKey(HOME.workspace), { ...trip(), tasks: trip().tasks.map((t) => (t.id === "tsk_b" ? { ...t, work: { state: "running" } } : t)) });
    expect((await a.give("mine:board")).copyOnly).toContain("A bot is working");
  });
});

describe("the person's own board to a team workspace", () => {
  const start = () => { const portal = fakePortal(), a = place(HOME), b = place(TEAM, portal); a.store.set(personalKey(HOME.workspace), trip()); return { portal, a, b }; };
  const ask = (p: MoveParcel, token = TOKEN) => ({ token, from: HOME, parcel: p, team: true, fromName: "Home" });

  it("becomes one new project there, asked once or twice, and Undo archives it", async () => {
    const { portal, a, b } = start(), p = await a.give("mine:board");
    expect([p.onlyTeam, p.becomes?.team, p.notTeam]).toEqual(["A board in a team workspace is for everyone in it.", "It becomes a new project there.", undefined]);
    await expect(b.step("take", { ...ask(p), team: undefined })).rejects.toMatchObject({ code: "conflict" });
    const took = await b.step<TakeOutput>("take", ask(p)), made = portal.projects[0]!;
    expect(took).toMatchObject({ key: "board", title: "Home board", project: `acc/${made.id}` });
    expect(took.parts).toBeUndefined();
    expect(made.tasks.map((t) => [t.title, t.column, t.due, t.labels])).toEqual([["Book the cabin", "todo", "2027-03-05", ["Trip"]], ["Pack", "doing", null, []], ["Look at maps", "done", null, []]]);
    // Nobody else could open the person's own note or task, so a link to one is the words it showed.
    expect(made.tasks[0]!.notes).toBe("- [x] Ask Sam\n- [ ] Pay\nSee the plan and a task in Board");
    expect(made.tasks[0]!.notes).not.toContain("mini://");
    expect([made.tasks[1]!.blockedBy?.[0]?.id, made.milestones[0]?.title]).toEqual([made.tasks[0]!.id, "Leave"]);
    expect(await b.step("take", ask(p))).toEqual(took);
    expect(portal.projects).toHaveLength(1);
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark, team: true });
    expect(made.status).toBe("archived");
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark, team: true });
    expect(portal.calls.some((c) => c.startsWith("DELETE"))).toBe(false);
  });

  it("finds the project whose answer was lost: the next try, and the way back", async () => {
    const { portal, a, b } = start(), p = await a.give("mine:board");
    portal.flags.loseAnswer = true;
    await expect(b.step("take", ask(p))).rejects.toThrow();
    expect(portal.projects).toHaveLength(1);
    expect((await b.step<TakeOutput>("take", ask(p))).project).toBe(`acc/${portal.projects[0]!.id}`);
    expect(portal.projects).toHaveLength(1);
    portal.flags.loseAnswer = true;
    await expect(b.step("take", ask(p, OTHER))).rejects.toThrow();
    await b.step("untake", { key: "", token: OTHER, team: true });
    expect(portal.projects.map((x) => [x.name, x.status])).toEqual([["Home board", "active"], ["Home board 2", "archived"]]);
    // One that never began leaves nothing to take back, and never another project.
    await b.step("untake", { key: "", token: "mf0abcde0123456789zzz", team: true });
    expect(portal.projects[0]!.status).toBe("active");
  });

  it("stays when somebody used it there, and says in words when this person may not make one", async () => {
    const { portal, a, b } = start(), p = await a.give("mine:board"), took = await b.step<TakeOutput>("take", ask(p));
    portal.projects[0]!.tasks[0]!.commentCount = 1;
    await expect(b.step("untake", { key: took.key, token: TOKEN, mark: took.mark, team: true })).rejects.toMatchObject({ code: "conflict" });
    expect(portal.projects[0]!.status).toBe("active");
    portal.flags.create = false;
    await expect(b.step("take", ask(p, OTHER))).rejects.toThrow("You can’t make a project in that workspace.");
    expect(portal.projects).toHaveLength(1);
  });

  it("is not offered with more tasks than a team's board holds", async () => {
    const { a, b } = start();
    a.store.set(personalKey(HOME.workspace), state(Array.from({ length: 2001 }, (_, i) => T(`tsk_m${i}`, `Task ${i}`))));
    const p = await a.give("mine:board");
    expect(p.notTeam).toContain("2,000");
    await expect(b.step("take", ask(p))).rejects.toMatchObject({ code: "too_large" });
  });
});

describe("a project's board to another workspace of the organisation", () => {
  const PRJ = { ...TEAM, project: "acc/prj_1" };
  const start = () => {
    const portal = fakePortal(), a = place(PRJ, portal), b = place(SALES, portal);
    const src = portal.add("wsp_a", "prj_1", "Launch", { status: "at_risk", columns: [{ id: "todo", name: "To do" }, { id: "c_build", name: "Building" }, { id: "c_ship", name: "Shipped" }], milestones: [{ id: "ms_1", title: "Beta", dueDate: null, status: "open", updatedAt: 1 }] });
    src.tasks = [
      portal.task("prj_1", "tsk_1", "Write it", { assignee: "user:usr_priya" as never, notes: "From [the notes](mini://open?app=dev.mini.notes&item=note_7)" }),
      portal.task("prj_1", "tsk_2", "Build it", { column: "c_build", blockedBy: [{ id: "tsk_1", title: "Write it", done: false }] }), portal.task("prj_1", "tsk_3", "Name it", { column: "c_ship" }),
    ];
    return { portal, a, b, src };
  };

  it("arrives as a project, and a move archives the first one until Undo opens it as it was", async () => {
    const { portal, a, b, src } = start(), p = await a.give("board");
    expect(p).toMatchObject({ key: "board", title: "Launch", shared: true, linksHere: 1, goes: ["3 tasks with notes, checklists, dates and labels", "1 milestone", "2 check-ins"] });
    expect(p.stays).toEqual(["Who is in it and who has each task", "3 comments", "Its own fields", "2 shared pages and reviews", "Its own columns", "Linked work, covers, forms and saved views", "Notes, files and everything else in this project"]);
    expect(p.away).toContain("archives this project for everyone");
    expect(portal.calls.every((c) => c.startsWith("GET"))).toBe(true);

    const took = await b.step<TakeOutput>("take", { token: TOKEN, from: PRJ, parcel: p, team: true }), made = portal.projects[1]!;
    expect([took.title, took.project, made.workspaceId]).toEqual(["Launch", `acc/${made.id}`, "wsp_b"]);
    // What was finished is finished there, and nobody is given a task by a copy.
    expect(made.tasks.map((t) => t.column)).toEqual(["todo", "doing", "done"]);
    expect(made.bundle.bundle.payload.tasks.every((t: { assigneeUserId: unknown }) => t.assigneeUserId === null)).toBe(true);
    expect(made.bundle.identityMap).toEqual({ usr_ana: null, usr_priya: null });
    const link = itemLinkParts(made.tasks[0]!.notes).find((x) => "link" in x);
    expect(link && "link" in link && link.link).toMatchObject({ key: "note_7", workspace: "wsp_a", project: "prj_1" });
    expect(await b.step("take", { token: TOKEN, from: PRJ, parcel: p, team: true })).toEqual(took);
    expect(portal.projects).toHaveLength(2);

    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN, me: { id: "usr_ana", name: "Ana" } });
    expect(src.status).toBe("archived");
    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    await a.step("back", { key: p.key, token: TOKEN });
    await a.step("back", { key: p.key, token: TOKEN });
    expect(src.status).toBe("at_risk");
    await b.step("untake", { key: took.key, token: TOKEN, mark: took.mark, team: true });
    expect(made.status).toBe("archived");
  });

  it("keeps who made a decision, which the portal needs", async () => {
    const { portal, a, b } = start();
    portal.flags.decisions = [{ taskId: "tsk_1", versions: [{ version: 1, ownerUserId: "usr_ana", createdByUserId: "usr_ana", decidedByUserId: null }], reviewed: [] }];
    await b.step("take", { token: TOKEN, from: PRJ, parcel: await a.give("board"), team: true });
    expect(portal.projects[1]!.bundle.identityMap).toEqual({ usr_ana: "usr_ana", usr_priya: null });
  });

  it("is only copied while another workspace takes part in it, also when that one came in on the way", async () => {
    const { portal, a, src } = start(), before = await a.give("board");
    expect(before.copyOnly).toBeUndefined();
    portal.flags.shares = [{ status: "offered", workspaceName: null }];
    expect((await a.give("board")).copyOnly).toBeUndefined();
    portal.flags.shares = [{ status: "active", workspaceName: "Sales" }];
    expect((await a.give("board")).copyOnly).toBe("Sales takes part in this project, so it can only be copied.");
    await expect(a.step("leave", { key: before.key, mark: before.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict", message: "Sales takes part in this project, so it stays here." });
    expect(src.status).toBe("at_risk");
  });

  it("stays when a teammate changed it on the way, and only who manages it may take it", async () => {
    const { portal, a, b, src } = start(), p = await a.give("board");
    await b.step("take", { token: TOKEN, from: PRJ, parcel: p, team: true });
    src.tasks[0]!.updatedAt = 9000;
    await expect(a.step("leave", { key: p.key, mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict" });
    expect(src.status).toBe("at_risk");
    await a.step("back", { key: p.key, token: TOKEN });
    expect(src.status).toBe("at_risk");
    portal.flags.manage = false;
    await expect(a.give("board")).rejects.toThrow("Only someone who manages this project can move or copy its board.");
  });

  it("does not open again what a teammate opened or finished since", async () => {
    const { a, b, src } = start(), p = await a.give("board");
    await b.step("take", { token: TOKEN, from: PRJ, parcel: p, team: true });
    await a.step("leave", { key: p.key, mark: p.mark, token: TOKEN });
    src.status = "completed";
    await a.step("back", { key: p.key, token: TOKEN });
    expect(src.status).toBe("completed");
  });

  it("never goes to a personal workspace or another organisation", async () => {
    const { a, portal } = start(), p = await a.give("board");
    await expect(place(HOME).step("take", { token: TOKEN, from: PRJ, parcel: p })).rejects.toMatchObject({ code: "forbidden" });
    await expect(place({ ...SALES, org: "acc/other" }, portal).step("take", { token: TOKEN, from: PRJ, parcel: p, team: true })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a workspace's own board can only be copied, into a new project", async () => {
    const portal = fakePortal(), a = place(TEAM, portal), b = place(SALES, portal);
    await expect(a.give("board")).rejects.toThrow("no tasks");
    portal.loose.push(portal.task("", "tsk_1", "Order paper", { projectId: null, commentCount: 2, notes: "See mini://open?app=dev.mini.notes&item=note_7" }));
    const p = await a.give("board");
    expect([p.shared, p.copyOnly, p.stays[0], p.mine]).toEqual([true, "The workspace keeps its own board, so it can only be copied.", "2 comments", undefined]);
    const took = await b.step<TakeOutput>("take", { token: TOKEN, from: TEAM, parcel: p, team: true, fromName: "Office" });
    expect(took.title).toBe("Office board");
    expect(portal.projects[0]!.tasks[0]!.notes).toContain("&ws=wsp_a");
    await expect(a.step("leave", { key: "board", mark: p.mark, token: TOKEN })).rejects.toMatchObject({ code: "conflict" });
  });
});
