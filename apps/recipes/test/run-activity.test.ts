// A run that takes a while in the island: nothing under five seconds, then its steps, a Stop that works, and how it ended.
import { parseActivityCall } from "@mini/sdk/activities";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEY, type Recipe, type Routine } from "../src/core";
import { SHOW_AFTER_MS, activityOfRun, endWords, runOfActivity } from "../src/runActivity";
import { watchRunStop } from "../src/ui/runStop";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const ACTIONS = [{ id: "files.move.v1", appId: "dev.mini.files", sideEffect: "local" }];
const step = { action: "files.move.v1", input: {} };
const recipe = (o: Partial<Recipe> = {}): Recipe => ({ id: "mine", title: "Payslips for Dr Hale", description: "", category: "other", prompt: "", inputs: [], actions: ["files.move.v1"], steps: [step, step, step], mode: "ask", ...o }) as unknown as Recipe;
const user = { kind: "user" } as FakeOpts["actor"];

/** A host whose step takes `ms` each. */
function host(ms: number, o: FakeOpts = {}, kept = recipe()) {
  const f = fakeCtx({ actor: user, actions: ACTIONS, invoke: () => new Promise((r) => { setTimeout(() => r({ ok: true }), ms); }), ...o });
  f.store.set(KEY.recipe + kept.id, kept);
  const shown = () => f.caps.filter((c) => c.capability === "notify" && c.op === "activity").map((c) => c.args);
  return { ...f, shown };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("a run in the island", () => {
  it("shows nothing for a run that is over in five seconds", async () => {
    const f = host(1_000);
    const run = worker["recipes.run.v1"]({ id: "mine" }, f.ctx);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS + 10_000);
    expect((await run).status).toBe("ok");
    expect(f.shown()).toEqual([]);
  });

  it("says which step it is at, how far it is, and that it is done, without a word about the recipe", async () => {
    const f = host(4_000);
    const run = worker["recipes.run.v1"]({ id: "mine" }, f.ctx);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS + 100);
    expect(f.shown()).toEqual([expect.objectContaining({ op: "start", kind: "progress", title: "Running a recipe", subtitle: "Step 2 of 3", actions: [{ id: "stop", label: "Stop", action: "recipes.run.stop.v1", input: { runId: expect.any(String) } }] })]);
    await vi.advanceTimersByTimeAsync(20_000);
    await run;
    expect(f.shown().slice(1)).toMatchObject([{ op: "update", subtitle: "Step 3 of 3", progress: 2 / 3 }, { op: "end", final: { title: "Recipe done", tint: "ok" } }]);
    expect(JSON.stringify(f.shown())).not.toContain("Hale");
    // The host takes every one of them.
    for (const args of f.shown()) expect(parseActivityCall(args)).toMatchObject({ ok: true, ignored: [] });
  });

  it("Stop ends the run after the step under way, and the entry says so", async () => {
    const f = host(6_000);
    const run = worker["recipes.run.v1"]({ id: "mine" }, f.ctx);
    await vi.advanceTimersByTimeAsync(SHOW_AFTER_MS + 100);
    const runId = runOfActivity(f.shown()[0].id) ?? "";
    expect(await worker["recipes.run.stop.v1"]({ runId }, f.ctx)).toEqual({ stopping: true });
    expect(f.shown().at(-1)).toMatchObject({ op: "update", id: activityOfRun(runId), subtitle: "Stopping after this step", actions: null });
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await run).stopped).toBe(true);
    expect(f.invoked).toHaveLength(1);
    expect(f.shown().at(-1)).toMatchObject({ op: "end", final: { title: "Recipe stopped" } });
    // Nothing of the run is left behind, and a late press changes nothing.
    expect([...f.store.keys()].filter((k) => k.startsWith(KEY.noteStop) || k.startsWith(KEY.running))).toEqual([]);
    expect(await worker["recipes.run.stop.v1"]({ runId }, f.ctx)).toEqual({ stopping: false });
    for (const args of f.shown()) expect(parseActivityCall(args)).toMatchObject({ ok: true });
  });

  it("says when it did not finish", async () => {
    const f = host(0, { invoke: () => new Promise((_r, no) => { setTimeout(() => no(new Error("the disk is full")), 7_000); }) });
    const run = worker["recipes.run.v1"]({ id: "mine" }, f.ctx);
    await vi.advanceTimersByTimeAsync(10_000);
    await run;
    expect(f.shown().at(-1)).toMatchObject({ op: "end", final: { title: "Recipe did not finish", subtitle: "Open Recipes to see why", tint: "warn" } });
    expect(JSON.stringify(f.shown())).not.toContain("disk");
  });

  it("leaves the failure of a scheduled routine to its own card, and an agent's run to the agent", async () => {
    const f = host(0, { actor: { kind: "system" } as unknown as FakeOpts["actor"], invoke: () => new Promise((_r, no) => { setTimeout(() => no(new Error("no")), 7_000); }) });
    f.store.set(`${KEY.routine}rt`, { id: "rt", recipeId: "mine", label: "Morning", inputs: {}, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: true, createdAt: 1, updatedAt: 1 } as unknown as Routine);
    const fired = Promise.resolve(worker["recipes.routine.fire.v1"]({ routineId: "rt" }, f.ctx)).catch(() => null);
    await vi.advanceTimersByTimeAsync(10_000);
    await fired;
    expect(f.shown()).toMatchObject([{ op: "start", title: "Running a routine" }, { op: "end", dismissAfterMs: 0 }]);

    const g = host(4_000, { actor: { kind: "agent", runId: "t1", appId: "dev.mini.agent" } as unknown as FakeOpts["actor"] });
    const run = worker["recipes.run.v1"]({ id: "mine" }, g.ctx);
    await vi.advanceTimersByTimeAsync(20_000);
    await run;
    expect(g.shown()).toEqual([]);
  });

  it("only the person, Recipes or Notes can stop a run", async () => {
    const f = host(0, { actor: { kind: "agent", runId: "t1", appId: "dev.mini.agent" } as unknown as FakeOpts["actor"] });
    await expect(worker["recipes.run.stop.v1"]({ runId: "run_12345678" }, f.ctx)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a routine told to say it in the island does not say it twice", () => {
    expect(endWords({ routine: true, saysDone: true }, { status: "ok" })).toBeNull();
    expect(endWords({ routine: true }, { status: "ok" })?.title).toBe("Routine done");
    expect(endWords({ routine: false }, null)?.title).toBe("Recipe did not finish");
    expect(endWords({ routine: false }, { status: "waiting" })?.title).toBe("Recipe is waiting for your answer");
    expect(endWords({ routine: true, saysDone: true }, { status: "waiting" })).toBeNull();
  });
});

describe("a press on Stop", () => {
  const press = (stop: () => Promise<{ stopping: boolean }>) => {
    let fn: ((e: { id: string; action: string }) => unknown) | undefined;
    const say = vi.fn(), spy = vi.fn(stop);
    watchRunStop({ activities: { onAction: (f: (e: { id: string; action: string }) => unknown) => { fn = f; return () => {}; } } } as never, spy, say);
    return { say, spy, press: async (id: string, action: string) => { fn?.({ id, action }); await vi.advanceTimersByTimeAsync(0); } };
  };

  it("stops that run, and says so when it was over or could not", async () => {
    const ok = press(async () => ({ stopping: true }));
    await ok.press("run.run_1", "stop");
    expect(ok.spy).toHaveBeenCalledWith("run_1");
    expect(ok.say).not.toHaveBeenCalled();
    await ok.press("other", "stop");
    await ok.press("run.run_1", "open");
    expect(ok.spy).toHaveBeenCalledTimes(1);
    const late = press(async () => ({ stopping: false }));
    await late.press("run.run_1", "stop");
    expect(late.say).toHaveBeenCalledWith("That run is already over.");
    const no = press(async () => { throw new Error("x"); });
    await no.press("run.run_1", "stop");
    expect(no.say).toHaveBeenCalledWith("The run could not be stopped. Try again.");
  });
});
