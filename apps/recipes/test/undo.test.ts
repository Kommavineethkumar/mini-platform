// The bar knows the pane, one undo in Recipes (CONTRACT "Undo from the bar"): pausing or resuming a routine from the bar
// answers with the other one, bound to the routine as the change left it, and the dry run says whether Undo can take it back.
import { describe, expect, it } from "vitest";
import type { Routine } from "../src/core";
import worker from "../src/worker";
import { dryUndo, recipesDryRun, type DryRoutine, type RecipesDryContext } from "../src/barPreview";
import { expectedProblem, type RoutineState, routineName, stoodBack, undoPause, undoResume } from "../src/undo";
import { fakeCtx } from "./fake-ctx";

const PERSON = { kind: "user" } as never;
const AGENT = { kind: "agent", runId: "r1", appId: "dev.mini.agent" } as never;

async function made(o: Parameters<typeof fakeCtx>[0] = {}) {
  const c = fakeCtx({ actor: PERSON, ...o });
  const { routine } = await worker["recipes.routine.create.v1"]({ conversationId: "conv_1", prompt: "Any news?", every: 15, label: "Morning sweep" } as never, c.ctx);
  return { ...c, routine };
}
const stored = (store: Map<string, unknown>, id: string) => store.get(`routine:${id}`) as Routine;
const must = <T>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };

describe("the undo hint", () => {
  it("turns a paused routine back on, and pauses a resumed one again, naming it", () => {
    const paused = { id: "rt_1", label: "Morning sweep", enabled: false, updatedAt: 5 };
    expect(undoPause(paused, { ...paused, enabled: true, updatedAt: 4 })).toEqual({ action: "recipes.routine.resume.v1", input: { id: "rt_1", expectedRoutine: { updatedAt: 5, enabled: false, was: 4 } }, title: "Turn “Morning sweep” back on" });
    expect(undoResume({ ...paused, enabled: true }, { ...paused, updatedAt: 4 })).toEqual({ action: "recipes.routine.pause.v1", input: { id: "rt_1", expectedRoutine: { updatedAt: 5, enabled: true, was: 4 } }, title: "Pause “Morning sweep” again" });
  });

  it("offers none when nothing changed", () => {
    expect(undoPause({ id: "rt_1", enabled: false, updatedAt: 5 }, { id: "rt_1", enabled: false })).toBeUndefined();
    expect(undoResume({ id: "rt_1", enabled: true, updatedAt: 5 }, { id: "rt_1", enabled: true })).toBeUndefined();
  });

  it("names the routine on one line, cut past 40 characters", () => {
    expect(routineName("  Morning\n‮sweep ")).toBe("“Morning sweep”");
    expect(routineName("")).toBe("the routine");
    expect([...routineName("x".repeat(60))].length).toBe(42);
  });

  it("checks the routine is as the change left it, and refuses a malformed expectation", () => {
    const r = { id: "rt_1", enabled: false, updatedAt: 5 };
    expect(expectedProblem(undefined, r)).toBeNull();
    expect(expectedProblem({ updatedAt: 5, enabled: false }, r)).toBeNull();
    expect(expectedProblem({ updatedAt: 6, enabled: false }, r)).toMatch(/changed since/);
    expect(expectedProblem({ updatedAt: 5, enabled: true }, r)).toMatch(/changed since/);
    expect(expectedProblem("5", r)).toMatch(/changed since/);
    expect(expectedProblem(null, r)).toMatch(/changed since/);
  });

  it("lets the way back of an earlier change fit again once what came after it was taken back, and not after a new change", () => {
    const earlier = { updatedAt: 5, enabled: false, was: 3 }, back = stoodBack<RoutineState>({ id: "rt_1", enabled: false, updatedAt: 9 }, { updatedAt: 8, enabled: true, was: 5 });
    expect(back.stands).toEqual({ at: 9, as: 5 });
    expect(expectedProblem(earlier, back)).toBeNull();
    expect(expectedProblem(earlier, { ...back, updatedAt: 10 })).toMatch(/changed since/);
    expect(stoodBack({ ...back, updatedAt: 11 }, undefined)).toEqual({ id: "rt_1", enabled: false, updatedAt: 11 });
  });
});

describe("pause and resume answer with one undo", () => {
  it("a pause answers with a resume that turns it back on, and that answers with a pause again", async () => {
    const { ctx, routine, store, sched } = await made();
    const paused = await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    const undo = must(paused.undo);
    expect(undo.action).toBe("recipes.routine.resume.v1");
    expect(undo.title).toBe("Turn “Morning sweep” back on");
    // Only ids, a time and an on state: nothing of the routine's prompt or schedule rides along.
    expect(JSON.stringify(undo.input)).not.toContain("Any news?");
    const back = await worker["recipes.routine.resume.v1"](undo.input as never, ctx);
    expect(stored(store, routine.id).enabled).toBe(true);
    expect(sched.get(routine.id).enabled).toBe(true);
    expect(must(back.undo).action).toBe("recipes.routine.pause.v1");
    await worker["recipes.routine.pause.v1"](must(back.undo).input as never, ctx);
    expect(stored(store, routine.id).enabled).toBe(false);
  });

  it("a resume answers with a pause, and offers none when the routine was already on", async () => {
    const { ctx, routine } = await made();
    expect((await worker["recipes.routine.resume.v1"]({ id: routine.id }, ctx)).undo).toBeNull();
    await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    const resumed = await worker["recipes.routine.resume.v1"]({ id: routine.id }, ctx);
    expect(must(resumed.undo).title).toBe("Pause “Morning sweep” again");
  });

  it("pausing a routine already paused offers no undo", async () => {
    const { ctx, routine } = await made();
    await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    expect((await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx)).undo).toBeNull();
  });

  it("refuses, changing nothing, once the routine changed since", async () => {
    const { ctx, routine, store, sched } = await made();
    const { undo } = await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    // Mini paused it itself since (say its chat was deleted), or the person turned it on and off again.
    store.set(`routine:${routine.id}`, { ...stored(store, routine.id), updatedAt: stored(store, routine.id).updatedAt + 1, pausedReason: "The chat was deleted." });
    await expect(worker["recipes.routine.resume.v1"](must(undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict", message: "That routine changed since, so it was left as it is." });
    expect(stored(store, routine.id)).toMatchObject({ enabled: false, pausedReason: "The chat was deleted." });
    expect(sched.get(routine.id).enabled).toBe(false);
  });

  it("a pause undone after the host switched the routine back off by itself is refused too", async () => {
    const { ctx, routine, store } = await made();
    await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    const { undo } = await worker["recipes.routine.resume.v1"]({ id: routine.id }, ctx);
    // The list folds in the host's own pause (repeated failures) without touching updatedAt.
    store.set(`routine:${routine.id}`, { ...stored(store, routine.id), enabled: false, pausedReason: "Paused after 5 failed runs in a row: boom" });
    await expect(worker["recipes.routine.pause.v1"](must(undo).input as never, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(stored(store, routine.id).pausedReason).toBe("Paused after 5 failed runs in a row: boom");
  });

  it("an agent still can't resume a routine the person made, even with an undo's input", async () => {
    const { ctx, routine } = await made();
    const { undo } = await worker["recipes.routine.pause.v1"]({ id: routine.id }, ctx);
    await expect(worker["recipes.routine.resume.v1"](must(undo).input as never, { ...ctx, actor: AGENT })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("the dry run says whether Undo can take it back", () => {
  const routine = (over: Partial<DryRoutine> = {}): DryRoutine => ({
    id: "r1", label: "Morning sweep", recipeId: "inbox-sweep", enabled: true, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, inputs: {}, allow: [], ...over,
  });
  const ctx = (routines: DryRoutine[]): RecipesDryContext => ({
    recipes: [{ id: "inbox-sweep", title: "Inbox sweep", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "full" }],
    routines, actions: [], openRecipeId: null, openRoutineId: null, now: Date.UTC(2026, 11, 10, 8, 0), tz: 0,
  });
  const undoLine = (action: string, routines: DryRoutine[]) => dryUndo(must(recipesDryRun({ action, input: { id: "r1" } }, ctx(routines))).run);

  it("a pause or a resume can be taken back; nothing to say when nothing would change", () => {
    expect(undoLine("recipes.routine.pause.v1", [routine()])).toBe("For 10 minutes, Undo in the bar can turn it back on, if it has not changed since.");
    expect(undoLine("recipes.routine.resume.v1", [routine({ enabled: false })])).toBe("For 10 minutes, Undo in the bar can pause it again, if it has not changed since.");
    expect(undoLine("recipes.routine.resume.v1", [routine({ enabled: false, pausedReason: "It failed 5 times in a row." })])).toMatch(/note on why it was paused would not come back/);
    expect(undoLine("recipes.routine.pause.v1", [routine({ enabled: false })])).toBeNull();
    expect(undoLine("recipes.routine.resume.v1", [routine()])).toBeNull();
    expect(undoLine("recipes.routine.pause.v1", [])).toBeNull(); // refused: no such routine
  });

  it("of a run, only what its steps can take back", () => {
    expect(undoLine("recipes.routine.run.v1", [routine()])).toMatch(/takes back the steps that can be undone/);
    expect(dryUndo(must(recipesDryRun({ action: "recipes.run.v1", input: { id: "inbox-sweep" } }, ctx([]))).run)).toMatch(/The others stay as they are/);
  });
});
