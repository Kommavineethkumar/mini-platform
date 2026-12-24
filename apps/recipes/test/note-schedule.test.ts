// A recipe note on a schedule ("run this note every morning"): Recipes keeps the routine and a copy of the note's text
// taken at the person's press in Notes, fires it like any routine (headless, under the copy's mode, asks-first steps
// skipped), and keeps each run under the note too. Only the person schedules a note; an edit to the note (anyone's) runs
// only after Update schedule.
import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { RUN_ACTIONS, definitionDigest, parseNoteSchedule, parseRecipeRun, parseRuns } from "@mini/sdk/runs";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { FIRE_ACTION, KEY, type Routine, nextRoutinesWidget, slimOutput } from "../src/core";
import { NOTE_TURN_ON, NOT_YOURS, noteRecipeId } from "../src/noteRuns";
import { fakeCtx } from "./fake-ctx";

const NOTES_APP: WorkerCtx["actor"] = { kind: "app", appId: "dev.mini.notes" };
const RECIPES_HOST: WorkerCtx["actor"] = { kind: "app", appId: "dev.mini.recipes" };
const ACTIONS = [
  { id: "notes.create.v1", appId: "dev.mini.notes", sideEffect: "local" },
  { id: "notes.list.v1", appId: "dev.mini.notes", sideEffect: "none" },
  { id: "mail.send.v1", appId: "dev.acme.mail", sideEffect: "external" },
];

const MORNING = `# Morning list

## Steps
1. List notes: \`notes.list.v1\`
2. Write it: \`notes.create.v1\` {"text": "Morning {{today}}"} (asks first)
3. Mail it: \`mail.send.v1\` {"to": "a@b.c"}

## Ask the Agent
Sum up the notes in three lines.

## Settings
Mode: ask
`;

type Input = Parameters<(typeof worker)["recipes.note.schedule.v1"]>[0];
const schedule = (input: Partial<Input>, ctx: WorkerCtx) => worker["recipes.note.schedule.v1"]({ noteId: "n_abc", ...input } as Input, ctx);
const as = (ctx: WorkerCtx, actor: WorkerCtx["actor"], task?: string): WorkerCtx => ({ ...ctx, actor, ...(task ? { task } : {}) });
const fire = (ctx: WorkerCtx, routineId: string) => worker["recipes.routine.fire.v1"]({ routineId }, as(ctx, RECIPES_HOST));

function setup() {
  const f = fakeCtx({
    actor: NOTES_APP, actions: ACTIONS,
    invoke: (action) => (action === "notes.list.v1" ? { notes: [{ id: "n_1", title: "Plan" }] } : action === "agent.ask.v1" ? { text: "Three lines." } : { id: "n_new" }),
  });
  return f;
}

describe("recipes.note.schedule.v1", () => {
  it("schedules a copy of the note as the person's own routine, and Notes reads it back with the note's runs", async () => {
    const { ctx, store, sched } = setup();
    const out = await schedule({ text: MORNING, schedule: { kind: "weekdays", at: "08:00" }, tzOffsetMinutes: 60 }, ctx);
    const view = parseNoteSchedule(JSON.parse(JSON.stringify(out.schedule)));
    expect(view).toMatchObject({ form: { kind: "weekdays", at: "08:00" }, enabled: true, mode: "ask", digest: definitionDigest(MORNING), nextAt: 1000 });
    const id = view?.routineId ?? "";
    const routine = store.get(KEY.routine + id) as Routine;
    expect(routine).toMatchObject({ kind: "note", recipeId: noteRecipeId("n_abc"), createdBy: "you", label: "Morning list", enabled: true, note: { noteId: "n_abc", mode: "ask" } });
    expect(store.get(KEY.noteDef + id)).toBe(MORNING);
    expect(sched.get(id)).toMatchObject({ action: FIRE_ACTION, input: { routineId: id }, daily: "08:00", days: [1, 2, 3, 4, 5], enabled: true });
    const runs = await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx);
    expect(runs.runs).toEqual([]);
    expect(parseNoteSchedule(runs.schedule)?.routineId).toBe(id);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_other" }, ctx)).schedule).toBeNull();
  });

  it("never lists the note's text with the routines", async () => {
    const { ctx } = setup();
    await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const listed = JSON.stringify(await worker["recipes.routines.list.v1"]({}, as(ctx, { kind: "user" })));
    expect(listed).toContain("Morning list");
    expect(listed).not.toContain("Sum up the notes");
  });

  it("fires like a routine: the copy's steps under its mode, asks-first skipped, the Agent part headless, the run kept under the note", async () => {
    const { ctx, invoked } = setup();
    const out = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const id = out.schedule?.routineId ?? "";
    const rec = await fire(ctx, id);
    expect(invoked.map((i) => i.action)).toEqual(["notes.list.v1", "agent.ask.v1"]);
    expect(rec.steps.map((s) => [s.action, s.status, s.error ?? ""])).toEqual([
      ["notes.list.v1", "ok", ""],
      ["notes.create.v1", "skipped", "it asks you first, and was not confirmed for this run"],
      ["mail.send.v1", "skipped", "a step that sends something out needs “Run every step”"],
    ]);
    expect(rec).toMatchObject({ via: "schedule", text: "Three lines.", routineId: id });
    const kept = parseRuns(await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx), parseRecipeRun);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ via: "schedule", text: "Three lines." });
    expect(kept[0]?.steps[0]?.view).toMatchObject({ kind: "records", items: [{ title: "Plan" }] });
    const history = await worker["recipes.routine.list.v1"]({}, as(ctx, { kind: "user" }));
    expect(history.routines[0]?.history).toHaveLength(1);
  });

  it("runs the copy, not the note as it is now: an edit runs only after Update schedule, on the same routine", async () => {
    const { ctx, invoked, store } = setup();
    const first = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const id = first.schedule?.routineId ?? "";
    const edited = MORNING.replace("1. List notes: `notes.list.v1`", "1. List notes: `notes.list.v1`\n2. Mail everyone: `mail.send.v1` {}").replace("Mode: ask", "Mode: full");
    // Notes shows the change (the digest differs) without Recipes running anything
    expect(definitionDigest(edited)).not.toBe(first.schedule?.digest);
    await fire(ctx, id);
    expect(invoked.filter((i) => i.action === "mail.send.v1")).toEqual([]);
    const again = await schedule({ text: edited, schedule: { kind: "hours", every: 2 } }, ctx);
    expect(again.schedule).toMatchObject({ routineId: id, form: { kind: "hours", every: 2 }, mode: "full", digest: definitionDigest(edited) });
    expect([...store.keys()].filter((k) => k.startsWith(KEY.routine))).toEqual([KEY.routine + id]);
    expect(store.get(KEY.noteDef + id)).toBe(edited);
  });

  it("stops: the routine, its host schedule and its copy go; the note keeps its runs", async () => {
    const { ctx, store, sched } = setup();
    const out = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const id = out.schedule?.routineId ?? "";
    await fire(ctx, id);
    expect(await schedule({ stop: true }, ctx)).toEqual({ schedule: null });
    expect(sched.has(id)).toBe(false);
    expect([...store.keys()].filter((k) => k.includes(id))).toEqual([]);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx)).runs).toHaveLength(1);
    // stopping a note with no schedule is fine
    expect(await schedule({ stop: true, noteId: "n_none" }, ctx)).toEqual({ schedule: null });
  });

  it("as the real host has it: from Notes the routine is kept but off until the person turns it on in Recipes; Stop from Notes leaves nothing to run", async () => {
    const f = fakeCtx({ actor: NOTES_APP, actions: ACTIONS, schedule: { hostRules: true }, invoke: () => ({ notes: [] }) });
    const out = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, f.ctx);
    expect(out.schedule).toMatchObject({ enabled: false, pausedReason: NOTE_TURN_ON, form: { kind: "daily", at: "07:30" } });
    const id = out.schedule?.routineId ?? "";
    expect(f.store.get(KEY.noteDef + id)).toBe(MORNING);
    expect(f.sched.size).toBe(0);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, f.ctx)).schedule).toMatchObject({ enabled: false, pausedReason: NOTE_TURN_ON });
    // the person turns it on in Recipes: Recipes itself puts it on the host's schedule
    await worker["recipes.routine.resume.v1"]({ id }, as(f.ctx, RECIPES_HOST));
    expect(f.sched.get(id)).toMatchObject({ action: FIRE_ACTION, daily: "07:30", enabled: true });
    // Notes may not read the host's list either: the next time is worked out from the schedule
    const on = (await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, f.ctx)).schedule;
    expect(on).toMatchObject({ enabled: true });
    expect(on?.nextAt).toBeGreaterThan(Date.now());
    // a change from Notes goes off again until turned on; the entry the host holds fires into "paused"
    const changed = await schedule({ text: MORNING, schedule: { kind: "daily", at: "09:00" } }, f.ctx);
    expect(changed.schedule).toMatchObject({ routineId: id, enabled: false, pausedReason: NOTE_TURN_ON, form: { at: "09:00" } });
    expect((await fire(f.ctx, id)).status).toBe("skipped");
    expect(f.invoked).toEqual([]);
    // Stop from Notes: the routine and its copy go; the host's entry stays until it fires, then Recipes takes it away
    expect((await schedule({ stop: true }, f.ctx)).schedule).toBeNull();
    expect(f.store.has(KEY.routine + id)).toBe(false);
    expect(f.store.has(KEY.noteDef + id)).toBe(false);
    expect(f.sched.has(id)).toBe(true);
    const gone = await worker["recipes.routine.fire.v1"]({ routineId: id, scheduledFor: Date.now() }, as(f.ctx, RECIPES_HOST));
    expect(gone.status).toBe("skipped");
    expect(f.sched.has(id)).toBe(false);
    expect(f.invoked).toEqual([]);
  });

  it("is only for the person: never an agent run, another app or a call with a run behind it", async () => {
    const { ctx, store, sched } = setup();
    const refused: [WorkerCtx["actor"], string | undefined][] = [
      [{ kind: "agent", appId: "dev.mini.agent", runId: "r1" }, "r1"], [{ kind: "app", appId: "dev.mini.browser" }, undefined], [NOTES_APP, "r1"], [{ kind: "external", agentId: "x" } as WorkerCtx["actor"], undefined],
    ];
    for (const [actor, task] of refused) {
      await expect(schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, as(ctx, actor, task))).rejects.toThrow(NOT_YOURS);
      await expect(schedule({ stop: true }, as(ctx, actor, task))).rejects.toThrow(NOT_YOURS);
    }
    expect(store.size).toBe(0);
    expect(sched.size).toBe(0);
    // an agent cannot make one through the routine action either: a note is not a recipe it can name
    await expect(worker["recipes.routine.create.v1"]({ recipeId: noteRecipeId("n_abc"), daily: "07:30" }, as(ctx, { kind: "agent", appId: "dev.mini.agent", runId: "r1" }))).rejects.toThrow(/no recipe/);
  });

  it("refuses a schedule Notes does not offer and a note that is not a recipe yet, scheduling nothing", async () => {
    const { ctx, store, sched } = setup();
    for (const bad of [{ kind: "minutes", every: 1 }, { kind: "cron", cron: "* * * * *" }, { kind: "daily", at: "7:30" }, { kind: "hours", every: 48 }, undefined]) {
      await expect(schedule({ text: MORNING, schedule: bad as never }, ctx)).rejects.toThrow(/"schedule" must be/);
    }
    await expect(schedule({ text: "# T\n## Steps\n1. `notes.create.v1` {broken", schedule: { kind: "daily", at: "07:30" } }, ctx)).rejects.toThrow(/^Line 3:/);
    await expect(schedule({ schedule: { kind: "daily", at: "07:30" } }, ctx)).rejects.toThrow(/title/);
    expect(store.size).toBe(0);
    expect(sched.size).toBe(0);
  });

  it("a copy that went missing pauses the routine with why, instead of failing every morning", async () => {
    const { ctx, store } = setup();
    const out = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const id = out.schedule?.routineId ?? "";
    store.delete(KEY.noteDef + id);
    const rec = await fire(ctx, id);
    expect(rec.status).toBe("error");
    expect((store.get(KEY.routine + id) as Routine).enabled).toBe(false);
    expect((await worker["recipes.note.runs.v1"]({ noteId: "n_abc" }, ctx)).schedule).toMatchObject({ enabled: false, pausedReason: expect.stringMatching(/copy/) });
  });

  it("delete from Recipes keeps the copy for the way back; a note scheduled again since is not overwritten", async () => {
    const { ctx, store } = setup();
    const user = as(ctx, { kind: "user" });
    const out = await schedule({ text: MORNING, schedule: { kind: "daily", at: "07:30" } }, ctx);
    const id = out.schedule?.routineId ?? "";
    const del = await worker["recipes.routine.delete.v1"]({ id }, user);
    expect(store.has(KEY.noteDef + id)).toBe(false);
    const keptAt = Number((del.undo?.input as { keptAt?: number } | undefined)?.keptAt);
    await worker["recipes.routine.restore.v1"]({ id, keptAt }, user);
    expect(store.get(KEY.noteDef + id)).toBe(MORNING);
    const again = await worker["recipes.routine.delete.v1"]({ id }, user);
    await schedule({ text: MORNING, schedule: { kind: "daily", at: "09:00" } }, ctx);
    await expect(worker["recipes.routine.restore.v1"]({ id, keptAt: Number((again.undo?.input as { keptAt?: number } | undefined)?.keptAt) }, user)).rejects.toThrow(/another schedule/);
  });

  it("shows in the Next routines widget, opening the note in Notes", () => {
    const now = Date.UTC(2026, 11, 14, 6, 0);
    const r: Routine = {
      id: "rt_1", kind: "note", recipeId: noteRecipeId("n_abc"), createdBy: "you", label: "Morning list", inputs: {}, schedule: { kind: "weekdays", at: "08:00" },
      tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, note: { noteId: "n_abc", digest: "x-1", savedAt: 1, mode: "ask" },
    };
    const w = nextRoutinesWidget([r], () => undefined, {}, now);
    expect(w.items?.[0]).toMatchObject({ title: "Morning list", icon: "note", open: { app: "dev.mini.notes", view: "main", params: { noteId: "n_abc" } } });
  });

  it("is declared for Notes' press: local, answered by the worker, named by RUN_ACTIONS", () => {
    const a = manifest.actions.find((x) => x.id === RUN_ACTIONS.recipe.schedule);
    expect(a).toMatchObject({ sideEffect: "local", handler: "worker", input: { required: ["noteId"] } });
  });
});

describe("slimOutput", () => {
  it("keeps whole items of a long list, and cuts anything else as text", () => {
    const notes = Array.from({ length: 200 }, (_, i) => ({ id: `n_${i}`, title: `Note number ${i}` }));
    const kept = slimOutput({ notes, total: 200 }) as { notes: unknown[]; total: number };
    expect(kept.total).toBe(200);
    expect(kept.notes.length).toBeGreaterThan(10);
    expect(kept.notes.length).toBeLessThan(200);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(2000);
    expect((slimOutput(notes) as unknown[]).length).toBeGreaterThanOrEqual(kept.notes.length);
    expect(slimOutput({ text: "x".repeat(3000) })).toMatch(/^\{"text":"x+…$/);
    expect(slimOutput({ a: 1 })).toEqual({ a: 1 });
  });
});
