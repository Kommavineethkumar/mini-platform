// A run that did not finish goes on from the step it stopped at, every run stays in its recipe's history, and its card says how it goes.
import { describe, expect, it } from "vitest";
import { type RunRecord, KEY } from "../src/core";
import { healthOfRuns } from "../src/runHealth";
import { noteRecipeId } from "../src/noteRuns";
import { RUNS_KEPT, hasLog, keptWords, runsOf, withInLog } from "../src/runLog";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const actions = [
  { id: "notes.search.v1", appId: "dev.mini.notes", sideEffect: "none" },
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", sideEffect: "local" },
];
const steps = [
  { id: "a", action: "notes.create.v1", label: "Start a note", input: { title: "{{topic}}" } },
  { id: "b", action: "teamboard.task.create.v1", label: "Add a task", input: { title: "Read {{steps.0.output.id}}", column: "{{column}}" } },
  { id: "c", action: "notes.create.v1", label: "Write it up", input: { title: "Done", text: "{{steps.1.output.id}}" } },
];
const recipe = (o: object = {}) => ({ id: "r", title: "Plan it", description: "", icon: "note", category: "notes", mode: "ask", apps: [], prompt: "", inputs: [{ name: "topic", label: "Topic", type: "text", required: true }, { name: "column", label: "Column", type: "text", required: false }], actions: actions.map((a) => a.id), steps, ...o });
const err = (code: string, message: string) => Object.assign(new Error(message), { code });

async function set(o: { recipe?: object; fail?: (action: string, input: any, n: number) => unknown } = {}) {
  let n = 0;
  const broken = { now: true };
  const f = fakeCtx({ actions, invoke: (action, input) => { n++; if (broken.now) { const e = o.fail ? o.fail(action, input, n) : action === "teamboard.task.create.v1" ? err("invalid_input", "There is no column “Later”.") : null; if (e) throw e; } return { id: `x${n}` }; } });
  const save = (r: object) => worker["recipes.save.v1"]({ recipe: recipe({ ...o.recipe, ...r }) as never }, f.ctx);
  await save({});
  const run = (inputs: object = { topic: "Trees", column: "Later" }, more: object = {}) => worker["recipes.run.v1"]({ id: "r", inputs, ...more } as never, f.ctx);
  const again = (runId: string, more: object = {}) => worker["recipes.run.retry.v1"]({ runId, ...more }, f.ctx);
  const log = () => (f.store.get(`${KEY.runLog}r`) ?? []) as RunRecord[];
  return { ...f, save, run, again, log, broken, asked: () => f.invoked.map((i) => i.action) };
}

describe("trying again from the step that failed", () => {
  it("does only what is left, with what the finished steps gave, and links the two runs", async () => {
    const t = await set();
    const bad = await t.run();
    expect(bad).toMatchObject({ status: "partial", retry: { step: 1 } });
    expect(bad.retry?.maybe).toBeUndefined(); // turned away: nothing can have happened
    t.broken.now = false;
    t.invoked.length = 0;
    const good = await t.again(bad.id, { inputs: { column: "To do", topic: "Not this one" } });
    expect(t.invoked).toEqual([
      { action: "teamboard.task.create.v1", input: { title: "Read x1", column: "To do" } }, // the other answer; `topic` was used already and stays
      { action: "notes.create.v1", input: { title: "Done", text: "x1".replace("1", "3") } },
    ]);
    expect(good).toMatchObject({ status: "ok", retryOf: { id: bad.id, step: 1 }, steps: [{ reused: true, status: "ok" }, { status: "ok" }, { status: "ok" }] });
    expect(good.id).not.toBe(bad.id);
    expect(t.log().map((r) => [r.id, r.retriedBy])).toEqual([[good.id, undefined], [bad.id, good.id]]);
    expect(healthOfRuns((t.store.get(KEY.runHealth) as any).r)).toMatchObject({ kind: "good", word: "Working" });
    // once: nothing is kept to do it twice
    await expect(t.again(bad.id)).rejects.toMatchObject({ code: "not_found" });
    expect([...t.store.keys()].filter((k) => k.startsWith(KEY.retryRun))).toEqual([]);
  });

  it("is there for a recipe whose name begins with Note, with its history; a recipe note keeps its own runs", async () => {
    const f = fakeCtx({ actions, invoke: () => { throw err("invalid_input", "There is no such page."); } });
    await worker["recipes.save.v1"]({ recipe: recipe({ id: undefined, title: "Note to self" }) as never }, f.ctx);
    const bad = await worker["recipes.run.v1"]({ id: "note-to-self", inputs: { topic: "Trees" } }, f.ctx);
    expect(bad.retry).toMatchObject({ step: 0 });
    expect(await worker["recipes.run.history.v1"]({ id: "note-to-self" }, f.ctx)).toMatchObject({ runs: [{ id: bad.id }] });
    expect([noteRecipeId("n_mya1b2c3d4e5"), "note-to-flashcards", "note-download"].map(hasLog)).toEqual([false, true, true]);
  });

  it("is there for each of two runs that fail at the same moment", async () => {
    const t = await set(), bad = await Promise.all([t.run({ topic: "Trees", column: "Later" }), t.run({ topic: "Birds", column: "Later" })]);
    expect((t.store.get(KEY.retryRuns) as { runId: string }[]).map((l) => l.runId).sort()).toEqual(bad.map((r) => r.id).sort());
  });

  it("asks before doing a change again that may have happened, and can fail again", async () => {
    const t = await set({ fail: (a) => (a === "teamboard.task.create.v1" ? err("timeout", "It took too long.") : null) });
    const bad = await t.run();
    expect(bad.retry).toMatchObject({ step: 1, maybe: true });
    await expect(t.again(bad.id)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("may have changed something") });
    const second = await t.again(bad.id, { sure: true });
    expect(second).toMatchObject({ status: "partial", retry: { step: 1, maybe: true }, retryOf: { id: bad.id } });
    expect((await t.again(second.id, { sure: true })).retryOf).toEqual({ id: second.id, step: 1 });
    expect(t.asked().filter((a) => a === "notes.create.v1")).toHaveLength(1);
  });

  it("goes on with a recipe that was put right, and starts over when a finished step was changed", async () => {
    const t = await set(), bad = await t.run();
    t.broken.now = false;
    await t.save({ steps: [{ ...steps[0], input: { title: "Other" } }, steps[1], steps[2]] });
    await expect(t.again(bad.id)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("already done") });
    await t.save({ steps: [steps[0], { ...steps[1], input: { title: "Better" } }] });
    expect(await t.again(bad.id)).toMatchObject({ status: "ok" });
    expect(t.invoked.at(-1)).toEqual({ action: "teamboard.task.create.v1", input: { title: "Better" } });
  });

  it("applies the rules as they are now", async () => {
    const t = await set(), bad = await t.run();
    t.broken.now = false;
    await t.save({ mode: "read" });
    t.invoked.length = 0;
    expect(await t.again(bad.id)).toMatchObject({ status: "partial", steps: [{ reused: true }, { status: "skipped" }, { status: "skipped" }] });
    expect(t.invoked).toEqual([]);
  });

  it("asks first again, and leaves such a step out without a yes", async () => {
    const t = await set({ recipe: { steps: [steps[0], steps[1], { ...steps[2], ask: true }] } });
    const bad = await t.run(undefined, { confirmed: [2] });
    t.broken.now = false;
    expect((await t.again(bad.id)).steps[2]).toMatchObject({ status: "skipped" });
    t.broken.now = true;
    const next = await t.run(undefined, { confirmed: [2] });
    t.broken.now = false;
    expect((await t.again(next.id, { confirmed: [0, 2] })).steps[2]).toMatchObject({ status: "ok" });
  });

  it("does not keep a secret answer, and asks for it", async () => {
    const t = await set({ recipe: { inputs: [{ name: "topic", label: "Topic", type: "text", required: true }, { name: "column", label: "Password", type: "text", required: true }] } });
    const bad = await t.run({ topic: "Trees", column: "hunter2-hunter2" });
    expect(JSON.stringify(t.store.get(KEY.retryRun + bad.id))).not.toContain("hunter2");
    t.broken.now = false;
    await expect(t.again(bad.id)).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("Password") });
    expect(await t.again(bad.id, { inputs: { column: "hunter2-hunter2" } })).toMatchObject({ status: "ok" });
  });

  it("goes on with the rest of a list, from the one that failed", async () => {
    const list = [{ id: "s", action: "notes.search.v1", label: "Find them", input: {} }, { id: "e", action: "notes.create.v1", label: "Copy each", each: "{{steps.0.output.items}}", input: { title: "{{item.name}}" } }, { id: "z", action: "notes.create.v1", input: { title: "{{steps.1.output.done}} of {{steps.1.output.count}}" } }];
    const items = ["a", "b", "c"].map((name) => ({ id: name, name }));
    let bad = true;
    const f = fakeCtx({ actions, invoke: (a, i: any) => { if (a === "notes.search.v1") return { items }; if (bad && i.title === "b") throw err("invalid_input", "No."); return { id: i.title }; } });
    await worker["recipes.save.v1"]({ recipe: recipe({ inputs: [], steps: list }) as never }, f.ctx);
    const first = await worker["recipes.run.v1"]({ id: "r" }, f.ctx);
    expect(first).toMatchObject({ retry: { step: 1 }, steps: [{ status: "ok" }, { times: { done: 1, of: 3 } }] });
    bad = false;
    f.invoked.length = 0;
    const next = await worker["recipes.run.retry.v1"]({ runId: first.id }, f.ctx);
    expect(f.invoked.map((i) => i.input.title)).toEqual(["b", "c", "3 of 3"]);
    expect(next.steps[1]).toMatchObject({ status: "ok", times: { done: 3, of: 3 }, note: expect.stringContaining("earlier run") });
  });

  it("is only for the person", async () => {
    const t = await set(), bad = await t.run();
    for (const c of [{ actor: { kind: "agent" } }, { actor: { kind: "app", appId: "dev.mini.notes" } }, { task: { id: "t" } }]) {
      await expect(worker["recipes.run.retry.v1"]({ runId: bad.id }, { ...t.ctx, ...c } as never)).rejects.toMatchObject({ code: "forbidden" });
    }
  });

  it("goes on with a routine's run in the routine's history, under its list of today", async () => {
    const t = await set();
    const { routine } = await worker["recipes.routine.create.v1"]({ recipeId: "r", inputs: { topic: "Trees", column: "Later" }, daily: "09:00" } as never, t.ctx);
    await Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: routine.id }, t.ctx)).catch(() => undefined); // the host is told that it failed
    const bad = (t.store.get(KEY.history + routine.id) as RunRecord[])[0]!;
    t.broken.now = false;
    const good = await t.again(bad.id);
    expect(good).toMatchObject({ status: "ok", routineId: routine.id, retryOf: { id: bad.id } });
    expect((t.store.get(KEY.history + routine.id) as RunRecord[]).map((r) => r.id)).toEqual([good.id, bad.id]);
    expect(t.log()).toHaveLength(2);
  });

  it("keeps the record of a run that was cut off, with the steps it did, and goes on from there", async () => {
    const t = await set({ fail: () => null });
    // The computer stops during step 2: what storage held then is what is there after.
    let left: Map<string, unknown> | undefined;
    const ctx = { ...t.ctx, invoke: async (a: string, i: never) => { if (a === "teamboard.task.create.v1") left ??= new Map(t.store); return t.ctx.invoke(a, i); } };
    await worker["recipes.run.v1"]({ id: "r", inputs: { topic: "Trees" } }, ctx as never);
    t.store.clear();
    for (const [k, v] of left ?? []) t.store.set(k, k.startsWith(KEY.running) ? { ...(v as object), at: Date.now() - 3_600_000 } : v);
    await worker["recipes.save.v1"]({ recipe: recipe({ id: "other", title: "Other" }) as never }, t.ctx); // anything that writes the sidebar looks for it
    const [cut] = t.log();
    expect(cut).toMatchObject({ status: "partial", retry: { step: 1, maybe: true }, steps: [{ status: "ok" }, { status: "error", error: expect.stringContaining("Mini closed") }] });
    t.invoked.length = 0;
    expect(await t.again(cut!.id, { sure: true })).toMatchObject({ status: "ok" });
    expect(t.asked()).toEqual(["teamboard.task.create.v1", "notes.create.v1"]);
  });
});

describe("the history", () => {
  const one = (i: number, o: Partial<RunRecord> = {}): RunRecord => ({ id: `run_${i}`, recipeId: "r", at: i, durationMs: 1, via: "manual", status: "ok", summary: "Done", steps: [{ action: "a.b.v1", status: "ok", output: "x".repeat(900), ms: 1 }], ...o });
  it("keeps every run up to its number, and lets go of what the oldest gave when there is no room", () => {
    let list: RunRecord[] = [];
    for (let i = 1; i <= RUNS_KEPT + 5; i++) list = withInLog(list, one(i), 20_000);
    expect(list).toHaveLength(RUNS_KEPT);
    expect(list[0]?.steps[0]?.output).toBeDefined();
    expect(list.at(-1)).toMatchObject({ id: "run_6", short: true });
    expect(list.at(-1)?.steps[0]).toEqual({ action: "a.b.v1", status: "ok", ms: 1 });
    expect(keptWords(list)).toBe("The last 200 runs are kept. The oldest keep how they went, not what their steps gave.");
  });
  it("puts the runs kept before together with the log, each once", () => {
    expect(runsOf("r", [one(3), one(1)], [one(3), one(2, { recipeId: "x" })], [[one(4, { routineId: "q" }), one(5, { status: "skipped" })]]).map((r) => r.id)).toEqual(["run_4", "run_3", "run_1"]);
  });
  it("says how a recipe goes in words", () => {
    const h = (...w: string[]) => healthOfRuns(w.map((went, i) => ({ id: `${i}`, at: 100 - i, went: went as never }))).word;
    expect([h(), h("ok"), h("error", "ok"), h("ok", "error"), h("error", "ok", "error", "error"), h("partial"), h("waiting", "ok"), h("stopped", "ok"), h("ok", "ok", "ok", "ok", "ok", "ok", "ok", "error", "error", "error")])
      .toEqual(["Not run yet", "Working", "Last run failed", "Working again", "Fails often", "Partly done", "Waiting for you", "Working", "Working"]);
  });
  it("answers the agent in words, without what the steps gave", async () => {
    const t = await set(), bad = await t.run();
    const out = await worker["recipes.run.history.v1"]({ id: "r" }, { ...t.ctx, actor: { kind: "agent" } } as never);
    expect(out).toMatchObject({ health: expect.stringMatching(/^Last run failed/), total: 1, runs: [{ id: bad.id, result: "did not finish", stoppedAt: 2, canTryAgain: true, steps: [{ name: "Start a note", result: "done" }, { result: "failed" }] }] });
    expect(JSON.stringify(out)).not.toContain('"output"');
  });
});
