// One recipe after another: what starts, what never does, and what it is given.
import { describe, expect, it } from "vitest";
import { MAX_IN_A_ROW, afterWords, chainProblem, finishedHow, givesOf, goneWords, readAfter, renamedWords } from "../src/chain";
import { KNOWN_EVENTS, type Recipe, type Routine, type RunRecord, describeWhen } from "../src/core";
import { FINISHED, answersFromEvent, suggestedFill, thingsFor } from "../src/events";
import { eventStarts } from "../src/eventStart";
import { findAnswer } from "../src/find";
import { offerRecipe, readRoutineStart } from "../src/offer";
import { startWords } from "../src/routineWords";
import { didOf, undoStays, undoneText } from "../src/runDid";
import { planWeek } from "../src/week";
import worker from "../src/worker";
import { type FakeOpts, fakeCtx } from "./fake-ctx";

const LOG = [{ action: "notes.append.v1", input: { title: "Log", text: "{{what}}" } }];
const rec = (id: string, o: object = {}) => ({ id, title: id, description: "", icon: "note", category: "notes", mode: "ask", apps: ["dev.mini.notes"], prompt: "", inputs: [] as object[], actions: ["notes.append.v1"], steps: [{ action: "notes.append.v1", input: { title: "Log", text: id } }], ...o });
const actions = [
  { id: "notes.append.v1", appId: "dev.mini.notes", sideEffect: "local" }, { id: "files.trash.v1", appId: "dev.mini.files", sideEffect: "destructive" },
  { id: "recipes.run.v1", appId: "dev.mini.recipes", sideEffect: "local" }, { id: "schedule.event.create.v1", appId: "dev.mini.schedule", sideEffect: "local" },
];

/** A host that runs what it is asked to, one after another, as `settle` lets it. */
async function rig(recipes: object[], o: FakeOpts = {}) {
  const due: string[] = [];
  const f = fakeCtx({ actions, invoke: () => ({ id: "n_1" }), schedule: { onRun: (a: { id: string }) => { due.push(a.id); return { started: true }; } }, ...o });
  for (const r of recipes) await worker["recipes.save.v1"]({ recipe: r as never }, f.ctx);
  const after = async (recipeId: string, first: object, more: object = {}) => (await worker["recipes.routine.create.v1"]({ recipeId, triggerOnEvent: FINISHED, after: first, cooldownSec: 0, ...more } as never, f.ctx)).routine;
  const settle = async () => { for (let i = 0; due.length; i++) { if (i > 30) throw new Error("It never stops"); await worker["recipes.routine.fire.v1"]({ routineId: due.shift() as string }, f.ctx); } };
  const run = async (id: string, input: object = {}, ctx: object = {}) => { const out = await worker["recipes.run.v1"]({ id, ...input } as never, { ...f.ctx, ...ctx }); await settle(); return out; };
  const history = (id: string) => (f.store.get(`history:${id}`) ?? []) as RunRecord[];
  const wrote = () => f.invoked.filter((i) => i.action === "notes.append.v1").map((i) => i.input.text as string);
  return { ...f, after, settle, run, history, wrote, due };
}

it("starts what waits for a recipe, through the host, once it worked, and both runs say so", async () => {
  const t = await rig([rec("a"), rec("b")]);
  const b = await t.after("b", { recipeId: "a" });
  expect(b).toMatchObject({ schedule: { kind: "event" }, after: { recipeId: "a", title: "a" } });
  expect(startWords(b)).toBe("After “a”");
  const out = await t.run("a");
  expect(t.wrote()).toEqual(["a", "b"]);
  expect(out.started).toEqual([{ id: b.id, label: "b" }]);
  expect(t.history(b.id)[0]).toMatchObject({ status: "ok", via: "manual", event: FINISHED, after: { title: "a", runId: out.id } });
});

it("waits for one routine only, when that is what was picked, and never for one left out or stopped", async () => {
  const t = await rig([rec("a"), rec("b")]);
  const first = (await worker["recipes.routine.create.v1"]({ recipeId: "a", daily: "09:00", label: "Morning" } as never, t.ctx)).routine;
  await t.after("b", { routineId: first.id });
  await t.run("a");
  expect(t.wrote()).toEqual(["a"]);
  await worker["recipes.routine.fire.v1"]({ routineId: first.id }, t.ctx); await t.settle();
  expect(t.wrote()).toEqual(["a", "a", "b"]);
  const run = (o: object) => finishedHow({ status: "ok", steps: [], ...o } as unknown as RunRecord);
  expect([run({}), run({ stopped: true }), run({ status: "handoff" }), run({ status: "skipped" }), run({ status: "error" })]).toEqual(["worked", null, null, null, "failed"]);
  expect(run({ status: "partial", steps: [{ status: "error", passedOver: true }, { status: "ok" }] })).toBe("worked"); // told to go on without it
  expect(run({ status: "partial", steps: [{ status: "skipped" }] })).toBe("failed"); // a step that asks first was not done
});

it("starts nothing while the first one waits for an answer, and starts it once that is given", async () => {
  const asks = rec("a", { steps: [{ action: "recipes.question.v1", input: { question: "Go?", kind: "yesno" } }, { action: "notes.append.v1", input: { title: "Log", text: "a" } }] });
  const t = await rig([asks, rec("b"), rec("c")]);
  const b = await t.after("b", { recipeId: "a" }, { evenIfFailed: true });
  await t.after("c", { recipeId: "b" });
  const first = await t.run("a");
  expect(first).toMatchObject({ status: "waiting" });
  expect(first.started).toBeUndefined();
  expect(t.wrote()).toEqual([]);
  const answer = async (runId: string, o: object) => { const out = await worker["recipes.run.answer.v1"]({ runId, step: 0, ...o } as never, t.ctx); await t.settle(); return out; };
  const done = await answer(first.id, { yes: true });
  expect(done).toMatchObject({ status: "ok", started: [{ id: b.id, label: "b" }] });
  expect(t.wrote()).toEqual(["a", "b", "c"]);
  expect((t.store.get("recent") as RunRecord[])[0]?.started).toEqual([{ id: b.id, label: "b" }]);
  // Stopped at the question, nothing follows; nor does anything when a recipe's own step ran it.
  await answer((await t.run("a")).id, { stop: true });
  await answer((await t.run("a", { alone: true })).id, { yes: true });
  expect(t.wrote()).toEqual(["a", "b", "c", "a"]);
  // One in the middle of a chain keeps its place in it, and what it ran after.
  const m = await rig([rec("a"), { ...asks, id: "b", title: "b" }, rec("c")]);
  const mid = await m.after("b", { recipeId: "a" });
  const last = await m.after("c", { recipeId: "b" });
  const start = await m.run("a");
  const waits = m.history(mid.id)[0] as RunRecord;
  expect(waits).toMatchObject({ status: "waiting", after: { title: "a", runId: start.id } });
  await worker["recipes.run.answer.v1"]({ runId: waits.id, step: 0, yes: true } as never, m.ctx); await m.settle();
  expect(m.history(mid.id)[0]).toMatchObject({ status: "ok", after: { title: "a", runId: start.id }, started: [{ id: last.id }] });
  expect(m.history(last.id)[0]).toMatchObject({ status: "ok", after: { title: "b", runId: waits.id } });
});

it("starts nothing after a run that failed, unless it was told to", async () => {
  const t = await rig([rec("a"), rec("b"), rec("c")], { invoke: (_a, i) => { if (i.text === "a") throw new Error("The disk is full."); return { id: "n" }; } });
  await t.after("b", { recipeId: "a" });
  await t.after("c", { recipeId: "a", evenIfFailed: true });
  expect((await t.run("a")).status).toBe("error");
  expect(t.wrote()).toEqual(["a", "c"]);
});

it("does not start a paused one, one whose cooldown is not over, or one after a recipe that is gone", async () => {
  const t = await rig([rec("a"), rec("b")]);
  const b = await t.after("b", { recipeId: "a" }, { cooldownSec: 60 });
  await t.run("a"); await t.run("a");
  expect(t.wrote()).toEqual(["a", "b", "a"]);
  t.store.delete(`event-cooldown:${b.id}`);
  await worker["recipes.routine.pause.v1"]({ id: b.id }, t.ctx);
  await t.run("a");
  expect(t.wrote().filter((x) => x === "b")).toHaveLength(1);
  await worker["recipes.delete.v1"]({ id: "a" }, t.ctx);
  const row = (await worker["recipes.routines.list.v1"]({}, t.ctx)).routines[0] as Routine;
  expect(row.after).toMatchObject({ gone: true, title: "a" });
  expect(startWords(row)).toBe("After “a”, which was deleted");
  expect(row.recipeId).toBe("b"); // it stays
});

it("follows a new name", async () => {
  const t = await rig([rec("a"), rec("b")]);
  await t.after("b", { recipeId: "a" });
  await worker["recipes.save.v1"]({ recipe: rec("a", { title: "Tidy up" }) as never }, t.ctx);
  expect(startWords((await worker["recipes.routines.list.v1"]({}, t.ctx)).routines[0] as Routine)).toBe("After “Tidy up”");
});

it("hands on only what the next one uses", async () => {
  const folder = { name: "folder", label: "Folder", type: "folder", required: true }, what = { name: "what", label: "What", type: "text", multiline: true };
  const t = await rig([rec("a", { inputs: [folder], prompt: "Say it" }), rec("b", { inputs: [{ ...folder, name: "where" }], steps: [{ action: "notes.append.v1", input: { title: "Log", text: "in {{where}}" } }] }), rec("c", { inputs: [what], steps: LOG })],
    { invoke: (a) => (a === "agent.ask.v1" ? { text: "Two lines\nof text" } : { id: "n" }) });
  const b = await t.after("b", { recipeId: "a" }, { eventInputs: { where: "folder" } });
  const c = await t.after("c", { recipeId: "a" }, { eventInputs: { what: "text" } });
  await worker["recipes.run.v1"]({ id: "a", inputs: { folder: "Downloads" }, headless: true } as never, t.ctx);
  expect((t.store.get(`event-waiting:${b.id}`) as { payload: object }).payload).toEqual({ recipe: "a", worked: true, folder: "Downloads" });
  expect((t.store.get(`event-waiting:${c.id}`) as { payload: object }).payload).toEqual({ recipe: "a", worked: true, text: "Two lines\nof text" });
  await t.settle();
  expect(t.wrote().slice(1).sort()).toEqual(["Two lines\nof text", "in Downloads"]);
  // by hand there is no first run to take it from
  expect(await worker["recipes.routine.fire.v1"]({ routineId: b.id, manual: true }, t.ctx)).toMatchObject({ status: "error", summary: "“Folder” uses the folder the first one worked on, so this runs only when another recipe has finished." });
  expect(() => answersFromEvent(FINISHED, { recipe: "a" }, [folder as never], {}, { folder: "folder" })).toThrow("“Folder” uses the folder the first one worked on, and “a” did not say. Nothing was run.");
  const input = { ...folder, type: "folder" as const };
  expect(thingsFor(FINISHED, input, givesOf(rec("x") as unknown as Recipe))).toEqual([]); // the first one has no folder
  expect(suggestedFill(FINISHED, [input], {}, ["folder"])).toEqual({ folder: "folder" });
});

describe("no circles", () => {
  it("refuses one at save, in plain words", async () => {
    const t = await rig([rec("a"), rec("b"), rec("c")]);
    await expect(t.after("a", { recipeId: "a" })).rejects.toThrow("“a” can’t start itself: it would never stop. Pick something else to wait for.");
    await t.after("b", { recipeId: "a" });
    await expect(t.after("a", { recipeId: "b" })).rejects.toThrow("“b” already runs after “a”, so the two would start each other and never stop.");
    const c = await t.after("c", { recipeId: "b" });
    await expect(t.after("a", { recipeId: "c" })).rejects.toThrow("“c” already runs after “a”");
    await expect(t.after("a", { routineId: c.id })).rejects.toThrow("“c” already runs after “a”");
    expect(t.sched.size).toBe(2);
  });

  it("counts a paused half, and a deleted one that is put back", async () => {
    const t = await rig([rec("a"), rec("b")]);
    const b = await t.after("b", { recipeId: "a" });
    await worker["recipes.routine.pause.v1"]({ id: b.id }, t.ctx);
    await expect(t.after("a", { recipeId: "b" })).rejects.toThrow("already runs after");
    const { undo } = await worker["recipes.routine.delete.v1"]({ id: b.id }, t.ctx);
    await t.after("a", { recipeId: "b" });
    await expect(worker["recipes.routine.restore.v1"](undo?.input as never, t.ctx)).rejects.toThrow("already runs after");
  });

  it("never starts one twice in a chain, even when a circle got into the store", async () => {
    const t = await rig([rec("a"), rec("b")]);
    const b = await t.after("b", { recipeId: "a" });
    t.store.set("routine:rt_x", { ...b, id: "rt_x", recipeId: "a", label: "a again", after: { recipeId: "b", title: "b" } }); // no entry with the host: it runs here, in place
    await t.run("a");
    expect(t.wrote()).toEqual(["a", "b", "a"]);
    expect(t.history(b.id)).toHaveLength(2);
    expect(t.history(b.id).find((h) => h.status === "skipped")).toMatchObject({ status: "skipped", summary: "It already ran in this chain, so it did not run again." });
  });

  it("stops at the most in a row: refused at save, and again when it runs", async () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const t = await rig(ids.map((i) => rec(i)));
    for (let i = 1; i < MAX_IN_A_ROW; i++) await t.after(ids[i] as string, { recipeId: ids[i - 1] });
    await expect(t.after("f", { recipeId: "e" })).rejects.toThrow("That makes more than 5 in a row, which is the most.");
    const last = [...t.store.entries()].find(([k]) => k.startsWith("routine:"))?.[1] as Routine;
    t.store.set("routine:rt_f", { ...last, id: "rt_f", recipeId: "f", label: "f", after: { recipeId: "e", title: "e" } });
    await t.run("a");
    expect(t.wrote()).toEqual(["a", "b", "c", "d", "e"]);
    expect(t.history("rt_f")[0]).toMatchObject({ status: "skipped", summary: expect.stringContaining("5 recipes ran in a row") });
  });

  it("is not made through an event either: something further on that causes what the chain began with", async () => {
    const plan = rec("plan", { actions: ["schedule.event.create.v1"], steps: [{ action: "schedule.event.create.v1", input: {} }] });
    const t = await rig([rec("a"), plan]);
    const a = (await worker["recipes.routine.create.v1"]({ recipeId: "a", triggerOnEvent: "schedule.event.starting" } as never, t.ctx)).routine;
    await expect(t.after("plan", { recipeId: "a" })).rejects.toThrow("“plan” can make that an event is about to start, which starts “a”");
    // the other way round: the chain is there first
    await worker["recipes.routine.delete.v1"]({ id: a.id }, t.ctx);
    const p = await t.after("plan", { recipeId: "a" });
    await expect(worker["recipes.routine.create.v1"]({ recipeId: "a", triggerOnEvent: "schedule.event.starting" } as never, t.ctx)).rejects.toThrow("keep starting each other");
    // and when the recipe was changed to do so later
    t.store.set("routine:rt_s", { ...a, id: "rt_s" });
    await worker["recipes.trigger.event.v1"]({ event: "schedule.event.starting", payload: {} } as never, { ...t.ctx, actor: { kind: "app", appId: "dev.mini.schedule" } as never });
    await t.settle();
    expect(t.invoked.map((i) => i.action)).not.toContain("schedule.event.create.v1");
    expect(t.history("rt_s")[0]).toMatchObject({ status: "error", summary: expect.stringContaining("keep starting each other") });
    expect(t.history(p.id)).toEqual([]);
  });

  it("starts nothing for a recipe's own step, an agent or another app, and nobody can say one finished", async () => {
    let inner: { ctx?: object } = {};
    const t = await rig([rec("a"), rec("b"), rec("runs-a", { actions: ["recipes.run.v1"], steps: [{ action: "recipes.run.v1", input: { id: "a" } }] })],
      { invoke: async (action, input) => (action === "recipes.run.v1" ? worker["recipes.run.v1"](input, inner.ctx as never) : { id: "n" }) });
    inner = { ctx: t.ctx };
    await t.after("runs-a", { recipeId: "b" });
    await t.after("b", { recipeId: "a" }); // runs-a does a, b waits for a, and runs-a waits for b
    await t.run("runs-a");
    expect(t.wrote()).toEqual(["a"]);
    await t.run("a", {}, { actor: { kind: "agent" } });
    await t.run("a", {}, { task: "run_1" });
    await t.run("a", {}, { actor: { kind: "app", appId: "dev.acme.other" } });
    expect(t.wrote()).toEqual(["a", "a", "a", "a"]);
    for (const actor of [{ kind: "user" }, { kind: "agent" }, { kind: "app", appId: "dev.mini.recipes" }]) expect(eventStarts(FINISHED, actor)).toBe(false);
    await worker["recipes.trigger.event.v1"]({ event: FINISHED, payload: { recipe: "a" } } as never, { ...t.ctx, actor: { kind: "user" } as never });
    expect(t.due).toEqual([]);
  });
});

it("runs the second under its own rules: its mode, its list, and its questions", async () => {
  const wipe = [{ action: "files.trash.v1", input: { path: "x" } }];
  const t = await rig([rec("a", { mode: "full" }), rec("b", { actions: ["files.trash.v1"], steps: wipe }), rec("c", { mode: "full", actions: ["files.trash.v1"], steps: [{ ...wipe[0], ask: true }] })]);
  const b = await t.after("b", { recipeId: "a" }), c = await t.after("c", { recipeId: "a" });
  await t.run("a", { confirmed: [0] });
  expect(t.invoked.map((i) => i.action)).not.toContain("files.trash.v1");
  expect(t.history(b.id)[0]).toMatchObject({ status: "waiting", waiting: { goAhead: true } }); // Ask mode does not delete on its own
  expect(t.history(c.id)[0]).toMatchObject({ status: "waiting", waiting: { goAhead: true } }); // the yes to the first run is not a yes to this one
});

it("puts nothing another run found into a command, straight or by way of a step", async () => {
  const what = { name: "what", label: "What", type: "text", required: true };
  const command = (input: string, before: object[] = []) => ({ inputs: [what], mode: "full", actions: ["platform.command.run.v1", "recipes.text.join.v1"], steps: [...before, { action: "platform.command.run.v1", input: { command: input } }] });
  const t = await rig([rec("a"), rec("b", command("echo {{what}}")), rec("c", command("echo {{steps.0.output.text}}", [{ action: "recipes.text.join.v1", input: { parts: ["{{ what }}"] } }])), rec("d", command("ls"))]);
  for (const id of ["b", "c"]) await expect(t.after(id, { recipeId: "a" }, { eventInputs: { what: "text" } })).rejects.toThrow("“What” goes into a command, so it can’t come from another recipe. Write it here instead.");
  await t.after("b", { recipeId: "a" }, { inputs: { what: "hello" } });
  const d = await t.after("d", { recipeId: "a" }, { eventInputs: { what: "text" } });
  t.store.set("recipe:d", { ...(t.store.get("recipe:d") as object), ...command("echo {{what}}") }); // changed since
  await t.run("a");
  expect(t.history(d.id)[0]).toMatchObject({ status: "error", summary: expect.stringContaining("goes into a command") });
});

it("keeps the agent part of a chained run in Ask", async () => {
  const t = await rig([rec("a"), rec("b", { mode: "full", prompt: "Look" })], { invoke: () => ({ id: "n", text: "ok" }) });
  await t.after("b", { recipeId: "a" });
  await t.run("a");
  expect(t.invoked.find((i) => i.action === "agent.ask.v1")?.input).toMatchObject({ mode: "ask" });
});

it("says what an undo leaves, what a delete stops and what a new name keeps", () => {
  const run = { id: "r", recipeId: "a", at: Date.now(), durationMs: 1, via: "manual", status: "ok", summary: "", started: [{ id: "rt", label: "List it" }], steps: [{ action: "notes.append.v1", status: "ok", ms: 1, undo: { action: "notes.revisions.restore.v1", input: {} } }] } as unknown as RunRecord;
  const list = [...actions, { id: "notes.revisions.restore.v1", appId: "dev.mini.notes", sideEffect: "local" }] as never;
  const did = didOf(run, list, Date.now());
  const said = "“List it” ran after this and stays as it is. You can undo it in its own history, under Routines.";
  expect(did && undoStays(did)).toBe(said);
  expect(undoneText(run, [0], [])).toMatch(new RegExp(`^Undone: .*${said}$`));
  expect(goneWords([])).toBe("");
  expect(goneWords([{ label: "List it" }])).toBe("“List it” runs after it. It stays, but won’t start until you pick something else to wait for.");
  expect(goneWords([{ label: "A" }, { label: "B" }])).toBe("“A” and “B” run after it. They stay, but won’t start until you pick something else to wait for.");
  expect(renamedWords([{ label: "List it" }])).toBe("“List it” still runs after it, under its new name.");
});

it("reads the same everywhere, and is not offered where there is no recipe to pick", () => {
  const r = { id: "x", label: "X", schedule: { kind: "event" as const }, tzOffsetMinutes: 0, enabled: true, triggerOnEvent: FINISHED, after: { recipeId: "a", title: "Tidy a folder" } };
  expect(describeWhen(r)).toBe("Runs after “Tidy a folder”");
  expect(startWords({ ...r, schedule: { kind: "daily", at: "09:00" } })).toBe("Every day at 09:00, and after “Tidy a folder”");
  expect(afterWords({ ...r, after: { ...r.after, evenIfFailed: true } })).toBe("After “Tidy a folder”, also when it fails");
  expect(planWeek([r], { tz: 0 }, Date.UTC(2026, 11, 24)).events).toEqual([{ id: "x", label: "X", what: "After “Tidy a folder”" }]);
  expect(KNOWN_EVENTS).not.toContain(FINISHED);
  expect(JSON.stringify(findAnswer([rec("a") as never], { want: "a" }))).not.toContain(FINISHED);
  expect(() => offerRecipe(rec("a") as never, { recipeId: "a", triggerOnEvent: FINISHED })).toThrow("There is no event");
  expect(readRoutineStart({ event: FINISHED, after: { recipeId: "a" } })).toEqual({});
  expect([readAfter({}), readAfter({ recipeId: "a", routineId: "b" }), readAfter({ recipeId: " a ", evenIfFailed: 1 })]).toEqual([null, null, { recipeId: "a" }]);
  expect(chainProblem({ id: "x", label: "X", recipeId: "b", triggerOnEvent: "browser.bookmarked" }, [], () => true)).toBeNull();
});
