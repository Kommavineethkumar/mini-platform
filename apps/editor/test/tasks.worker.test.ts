// The code of a task (Labs, `labsTask`): who may ask the Editor for it (worker.ts), and the store that two panes share.
import { describe, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { inHand, type Kept, NOTHING, readKept, renamed, tasksKey } from "../src/tasks/model";
import { TaskStore } from "../src/tasks/store";

const context = { account: "acc", workspace: "ws", project: "p" }, NOW = { id: "tsk_a", title: "Fix price" };
const place = (id: string, path = "src/a.ts") => ({ id, path, line: 3, to: 7, at: 5, name: "priceOf", first: "abc", above: [], below: [] });
const KEPT = { v: 1, now: NOW, tasks: [{ ...NOW, at: 5, places: [place("p1")] }] };

describe("the actions", () => {
  const ctx = (actor: unknown, over: Record<string, unknown> = {}) => {
    const cap = vi.fn(async (_c: string, _op: string, { key }: { key: string }) => ({ value: key === tasksKey(context) ? KEPT : null }));
    return { cap, ctx: { actor, context, settings: { labsTask: true }, log: () => {}, cap, ...over } as never };
  };
  const code = (c: never) => worker["editor.task.code.v1"]({ task: NOW.id }, c), now = (c: never) => worker["editor.task.now.v1"]({}, c);
  it("answer the person, and Mini's own apps for them", async () => {
    for (const actor of [{ kind: "user" }, { kind: "app", appId: "dev.mini.teamboard" }, { kind: "app", appId: "dev.mini.terminal" }]) {
      expect(await code(ctx(actor).ctx)).toEqual({ files: 1, total: 1, places: [{ path: "src/a.ts", name: "priceOf", line: 3, to: 7 }] });
      expect(await now(ctx(actor).ctx)).toEqual({ task: NOW });
    }
  });
  it("refuse an agent run, a guest and any other app, and read nothing for them", async () => {
    const run = { task: "run_1" };
    for (const [actor, over] of [[{ kind: "agent", appId: "dev.mini.agent", runId: "r" }, {}], [{ kind: "external", id: "g" }, {}], [{ kind: "app", appId: "com.acme.x" }, {}], [{ kind: "app", appId: "dev.mini.teamboard" }, run], [{ kind: "user" }, run], [undefined, {}]] as const) {
      const c = ctx(actor, over);
      await expect(code(c.ctx)).rejects.toMatchObject({ code: "forbidden", message: expect.stringMatching(/only for the person/) });
      await expect(now(c.ctx)).rejects.toMatchObject({ code: "forbidden" });
      expect(c.cap).not.toHaveBeenCalled();
    }
  });
  it("are empty while the lab is off, on another board, and for a task nothing is kept for", async () => {
    const off = ctx({ kind: "user" }, { settings: {} });
    expect(await code(off.ctx)).toEqual({ files: 0, total: 0, places: [] });
    expect(await now(off.ctx)).toEqual({});
    expect(off.cap).not.toHaveBeenCalled();
    expect(await now(ctx({ kind: "user" }, { context: { ...context, project: "other" } }).ctx)).toEqual({});
    expect(await worker["editor.task.code.v1"]({ task: "tsk_none" }, ctx({ kind: "user" }).ctx)).toMatchObject({ total: 0 });
    expect(await worker["editor.task.code.v1"](undefined as never, ctx({ kind: "user" }).ctx)).toMatchObject({ total: 0 });
  });
});

describe("the commits of a task", () => {
  const user = { kind: "user" }, sha = (c: string) => c.repeat(40);
  const git = (log: unknown, bodies: Record<string, string> = {}, over: Record<string, unknown> = {}) => {
    const cap = vi.fn(async (c: string, op: string, a: { key?: string; rev?: string }) => {
      if (c === "storage.kv") return { value: a.key === tasksKey(context) ? KEPT : null };
      if (op === "commitInfo") return { body: bodies[a.rev ?? ""] ?? "" };
      if (log instanceof Error) throw log;
      return { commits: log };
    });
    return { cap, ctx: { actor: user, context, settings: { labsTask: true }, log: () => {}, cap, ...over } as never };
  };
  const one = (c: string, subject = c) => ({ sha: sha(c), short: c.repeat(7), subject, at: 7, author: "A", email: "a@x", parents: [] });
  const code = (c: never, task = NOW.id) => worker["editor.task.code.v1"]({ task }, c);
  it("come with its places: only those with its own line, the newest five, and nothing else of them", async () => {
    const all = ["a", "b", "c", "d", "e", "f", "1"].map((c) => one(c)), bodies = Object.fromEntries(all.map((c) => [c.sha, "Why.\n\nTask: fix  PRICE"]));
    bodies[sha("b")] = "Like Task: Fix price"; bodies[sha("c")] = "Task: Fix price twice";
    const g = git(all, bodies), told = await code(g.ctx);
    expect(told.commits?.map((c) => c.subject)).toEqual(["a", "d", "e", "f", "1"]);
    expect(told.commits?.[0]).toEqual({ sha: sha("a"), short: "aaaaaaa", subject: "a", at: 7 });
    expect(told.total).toBe(1);
    expect(g.cap).toHaveBeenCalledWith("host.git", "log", { search: "Task: Fix price", limit: 12 });
  });
  it("are left out without git, and nobody else is told of them", async () => {
    expect(await code(git(new Error("no git")).ctx)).toEqual({ files: 1, total: 1, places: [expect.anything()] });
    expect(await code(git([]).ctx)).toMatchObject({ commits: [] });
    const agent = git([one("a")], {}, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r" } });
    await expect(code(agent.ctx)).rejects.toMatchObject({ code: "forbidden" });
    expect(agent.cap).not.toHaveBeenCalled();
    const other = git([one("a")]);
    expect(await code(other.ctx, "tsk_other")).toEqual({ files: 0, total: 0, places: [] });
    expect(other.cap).toHaveBeenCalledTimes(1);
  });
});

describe("the store", () => {
  const shared = (over: Record<string, unknown> = {}) => {
    const all = new Map<string, unknown>(), copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
    const kv = {
      get: vi.fn(async (k: string) => copy(all.get(k))), set: vi.fn(async (k: string, v: unknown) => { all.set(k, copy(v)); }),
      compareExchange: vi.fn(async (k: string, was: unknown, v: unknown) => { if (JSON.stringify(all.get(k)) !== JSON.stringify(was)) return false; all.set(k, copy(v)); return true; }), ...over,
    };
    return { all, kv };
  };
  const keep = (id: string) => (k: Kept): Kept => readKept({ ...k, tasks: [...k.tasks.filter((t) => t.id !== NOW.id), { ...NOW, at: 5, places: [...(k.tasks.find((t) => t.id === NOW.id)?.places ?? []), place(id)] }] });
  const pane = async (kv: unknown, where = context) => { const s = new TaskStore(kv as never, () => {}, { delayMs: 0, log: () => {} }); await s.open(where, where.workspace); return s; };
  const ids = (k: Kept) => k.tasks.flatMap((t) => t.places.map((p) => p.id)).sort();

  it("two panes both keep theirs", async () => {
    const { all, kv } = shared(), a = await pane(kv), b = await pane(kv);
    a.change(keep("one")); b.change(keep("two"));
    await Promise.all([a.flush(), b.flush()]);
    expect(ids(readKept(all.get(tasksKey(context))))).toEqual(["one", "two"]);
    await a.look();
    expect(ids(a.kept)).toEqual(["one", "two"]);
    expect(kv.get.mock.calls.every((c) => (c as unknown[])[1] === "ws")).toBe(true);
  });
  it("without compare-and-swap it reads before it writes", async () => {
    const { all, kv } = shared({ compareExchange: undefined }), a = await pane(kv), b = await pane(kv);
    a.change(keep("one")); await a.flush();
    b.change(keep("two")); await b.flush();
    expect(ids(readKept(all.get(tasksKey(context))))).toEqual(["one", "two"]);
  });
  it("a change made before the first read is back is not lost", async () => {
    const { all, kv } = shared();
    all.set(tasksKey(context), KEPT);
    const s = new TaskStore(kv as never, () => {}, { delayMs: 0 }), opened = s.open(context, "ws");
    s.change((k) => renamed(k, "src", "code"));
    await opened; await s.flush();
    expect(readKept(all.get(tasksKey(context))).tasks[0]?.places[0]?.path).toBe("code/a.ts");
  });
  it("sends what waits for one board there when another is opened, and keeps them apart", async () => {
    const { all, kv } = shared(), s = await pane(kv), other = { ...context, project: "q" };
    s.change((k) => inHand(k, NOW));
    await s.open(other, "ws");
    expect(s.kept).toEqual(NOTHING);
    expect(readKept(all.get(tasksKey(context))).now).toEqual(NOW);
    expect(all.has(tasksKey(other))).toBe(false);
  });
  it("a refused write is tried with the next one, and nothing breaks", async () => {
    let refuse = true;
    const { all, kv } = shared(), swap = kv.compareExchange;
    const s = await pane({ ...kv, compareExchange: async (...a: Parameters<typeof swap>) => { if (refuse) throw new Error("no"); return swap(...a); } });
    s.change(keep("one")); await s.flush();
    expect(ids(s.kept)).toEqual(["one"]);
    refuse = false;
    s.change(keep("two")); await s.flush();
    expect(ids(readKept(all.get(tasksKey(context))))).toEqual(["one", "two"]);
  });
  it("works without a store at all", async () => {
    const s = await pane(null);
    s.change((k) => inHand(k, NOW)); await s.flush();
    expect(s.kept.now).toEqual(NOW);
  });
});
