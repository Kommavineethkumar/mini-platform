import { checkWidgetData } from "@mini/sdk";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { newlyAside } from "../src/aside";
import { addDays } from "../src/days";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { keepWorkout, type UnderWay, type Workout } from "../src/workout";
import { mismatch } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let host: TestHost, restore: () => void;
const start = (now = new Date(2026, 11, 23, 10), kv: Record<string, unknown> = { setup: { v: 1, weight: "kg", distance: "km", rest: 0 } }): void => {
  host = createTestHost({ manifest, now, kv });
  restore = host.clock.install();
};
beforeEach(() => start());
afterEach(() => restore());

/** Runs an action and holds its answer to the manifest's schema. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  if (!/launcher|widget/.test(action)) expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = async <K extends keyof Actions & string>(action: K, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const undo = async (u: { action: string; input: Record<string, unknown> } | null | undefined): Promise<unknown> => { if (!u) throw new Error("no undo"); return run(u.action as keyof Actions, u.input as never); };
const log = async (text: string): Promise<string> => (await run("workouts.log.v1", { text })).workout.id;
const recent = async (): Promise<string[]> => (await run("workouts.recent.v1", {})).workouts.map((w) => `${w.date.slice(5)} ${w.title}: ${w.exercises.map((e) => e.text).join("; ")}`);
const kg = (weight: number, reps: number) => ({ weight, weightUnit: "kg" as const, reps });
const now = async (): Promise<UnderWay> => { const { current } = await run("workouts.current.get.v1", {}); if (!current) throw new Error("none under way"); return current; };

it("declares exactly the actions it has, and none that looks may change something", () => {
  expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
  for (const a of manifest.actions) expect("preview" in a, a.id).toBe(a.sideEffect !== "none");
  // A command that asks for more would otherwise stand beside a bare action of the same name.
  const commands = manifest.launcher.commands.map((c) => c.title);
  expect(manifest.actions.filter((a) => commands.includes(a.title))).toEqual([]);
});

describe("for another app", () => {
  const days = async () => (await run("workouts.days.v1", {})).days;
  it("tells how many workouts each of the last 7 days had, across months, and nothing that was in them", async () => {
    host.clock.set(new Date(2027, 0, 2, 10));
    expect(await days()).toEqual(["2027-01-02", "2027-01-01", "2026-12-31", "2026-12-30", "2026-12-29", "2026-12-28", "2026-12-27"].map((date) => ({ date, workouts: 0 })));
    for (const text of ["squat 100 kg 3x5", "ran 5 km in 28 min", "plank 1 min 2026-12-31", "plank 1 min 2026-12-26"]) await log(text);
    expect((await days()).map((d) => d.workouts)).toEqual([2, 0, 1, 0, 0, 0, 0]);
    for (const d of await days()) expect(Object.keys(d)).toEqual(["date", "workouts"]);
  });
  it("counts a workout once it is finished, on the day it was begun, and no longer when it is deleted", async () => {
    host.clock.set(new Date(2026, 11, 23, 23, 50));
    const c = (await run("workouts.start.v1", { starter: "no-equipment" })).current;
    if (!c) throw new Error("not begun");
    const [first, ...rest] = c.items;
    if (!first) throw new Error("nothing in it");
    await run("workouts.current.save.v1", { current: { ...c, items: [{ ...first, sets: [{ v: { reps: 20 } }] }, ...rest] } });
    expect((await days())[0]).toEqual({ date: "2026-12-23", workouts: 0 });
    host.clock.set(new Date(2026, 11, 24, 0, 10));
    const { workout } = await run("workouts.finish.v1", {});
    expect((await days()).slice(0, 2)).toEqual([{ date: "2026-12-24", workouts: 0 }, { date: "2026-12-23", workouts: 1 }]);
    const gone = await run("workouts.delete.v1", { id: workout.id });
    expect((await days())[1]?.workouts).toBe(0);
    await undo(gone.undo);
    expect((await days())[1]?.workouts).toBe(1);
  });
});

describe("writing down", () => {
  it("takes a line, says how it was understood, and takes it back", async () => {
    const r = await run("workouts.log.v1", { text: "ran 5 km in 28 min yesterday" });
    expect(r.message).toBe("Added Run, 5 km in 28 min, yesterday.");
    expect(await recent()).toEqual(["12-22 Run: 5 km in 28 min"]);
    await undo(r.undo);
    expect(await recent()).toEqual([]);
    expect((await run("workouts.restore.v1", { id: r.workout.id })).message).toBe("Brought back Run.");
    expect(await recent()).toEqual(["12-22 Run: 5 km in 28 min"]);
  });
  it("takes exercises with their sets, in kilograms or pounds", async () => {
    const r = await run("workouts.log.v1", { name: "Upper body", date: "2026-12-20", note: "Easy", exercises: [{ name: "bench", sets: [kg(60, 8), { weight: 135, weightUnit: "lb", reps: 5 }] }, { name: "Dead hang", sets: [{ seconds: 40 }] }] });
    expect(r.workout.exercises.map((e) => [e.name, e.kind, e.text])).toEqual([["Bench press", "weight", "60 kg × 8 · 61.2 kg × 5"], ["Dead hang", "time", "40 s"]]);
    expect(r.workout.exercises[0]?.sets[1]).toEqual({ weight: 135, weightUnit: "lb", reps: 5 });
    await run("workouts.setup.set.v1", { weightUnit: "lb" });
    expect((await run("workouts.get.v1", { id: r.workout.id })).workout.exercises[0]?.text).toBe("132.3 lb × 8 · 135 lb × 5");
    await run("workouts.setup.set.v1", { weightUnit: "kg" });
    expect((await run("workouts.get.v1", { id: r.workout.id })).workout.exercises[0]?.sets[0]).toEqual(kg(60, 8));
  });
  it("refuses what it cannot keep, in a sentence", async () => {
    expect(await refusal("workouts.log.v1", {})).toBe("Give text like “ran 5 km in 28 min”, or exercises with their sets.");
    expect(await refusal("workouts.log.v1", { text: "leg day" })).toContain("Add how much");
    expect(await refusal("workouts.log.v1", { text: "word ".repeat(200) })).toBe("That is too long for one workout. Write down up to 600 characters.");
    expect(await refusal("workouts.log.v1", { text: 5 })).toBe("text must be text.");
    expect(await refusal("workouts.log.v1", { text: "ran 5 km", date: "2026-12-24" })).toBe("That day is still to come. Only what was done is written down here.");
    expect(await refusal("workouts.log.v1", { text: "ran 5 km", date: "2026-02-30" })).toBe("date must be a real day written like 2026-12-03.");
    expect(await refusal("workouts.log.v1", { exercises: [] })).toBe("exercises needs at least one exercise with its sets.");
    expect(await refusal("workouts.log.v1", { exercises: [{ name: "Squat", sets: [] }] })).toContain("needs sets");
    expect(await refusal("workouts.log.v1", { exercises: [{ name: "Plank", kind: "time", sets: [{ reps: 5 }] }] })).toBe("Plank is written down as time, so reps do not fit.");
    expect(await refusal("workouts.log.v1", { exercises: [{ name: "Squat", kind: "weight", sets: [{ weight: 5 }] }] })).toBe("Squat needs reps in every set.");
    expect(await refusal("workouts.log.v1", { exercises: [{ id: "nope", sets: [{ reps: 1 }] }] })).toContain("There is no exercise with the id nope");
    expect(await refusal("workouts.log.v1", { text: "ran 5 km", name: "x".repeat(81) })).toBe("name can be up to 80 characters.");
    expect(await refusal("workouts.get.v1", { id: "w_no" })).toBe("That workout is not here any more.");
    expect(await refusal("workouts.delete.v1", {})).toContain("id is needed");
  });
  it("corrects a workout, also to another month, and puts it back", async () => {
    const id = await log("bench 60 3x8, plank 1 min");
    const r = await run("workouts.update.v1", { id, date: "2026-11-30", name: "Push", exercises: [{ id: "bench-press", sets: [kg(62.5, 8)] }] });
    expect(await recent()).toEqual(["11-30 Push: 62.5 kg × 8"]);
    expect(host.kv.has("month:2026-12")).toBe(false);
    await undo(r.undo);
    expect(await recent()).toEqual(["12-23 Bench press, Plank: 60 kg × 8, 8, 8; 1 min"]);
    expect(host.kv.get("used")).toMatchObject({ months: { "2026-12": { "bench-press": "2026-12-23", plank: "2026-12-23" } } });
  });
});

describe("looking back", () => {
  it("gives workouts newest first, page after page, and none twice", async () => {
    for (let i = 0; i < 25; i++) await run("workouts.log.v1", { text: "ran 5 km", date: addDays("2026-12-23", -Math.floor(i / 2) * 5) });
    const first = await run("workouts.recent.v1", { limit: 10 }), second = await run("workouts.recent.v1", { limit: 10, before: first.next }), third = await run("workouts.recent.v1", { limit: 10, before: second.next });
    const all = [...first.workouts, ...second.workouts, ...third.workouts];
    expect([all.length, new Set(all.map((w) => w.id)).size, third.next]).toEqual([25, 25, undefined]);
    expect(all.map((w) => w.date)).toEqual(all.map((w) => w.date).sort().reverse());
    expect(first.thisWeek).toBe(2);
    expect(await refusal("workouts.recent.v1", { before: "soon" })).toBe("before must be the next that the last answer gave.");
  });
  it("tells an exercise's history by a part of its name", async () => {
    await run("workouts.log.v1", { text: "bench 60 3x8", date: "2026-11-02" });
    await run("workouts.log.v1", { text: "bench 62.5 8, 8, 6", date: "2026-12-01" });
    const h = await run("workouts.exercise.history.v1", { name: "bench" });
    expect(h.entries.map((e) => [e.date, e.text])).toEqual([["2026-12-01", "62.5 kg × 8, 8, 6"], ["2026-11-02", "60 kg × 8, 8, 8"]]);
    expect(h.text).toBe("Bench press, last on 1 December: 62.5 kg × 8, 8, 6. Heaviest: 62.5 kg × 8, on 1 December.");
    expect(await refusal("workouts.exercise.history.v1", { name: "swim" })).toBe("There is no exercise called “swim” yet.");
    expect((await run("workouts.exercise.list.v1", {})).exercises).toEqual([{ id: "bench-press", name: "Bench press", kind: "weight", last: "2026-12-01" }]);
  });
  it("makes its list of months again when that cannot be read", async () => {
    await run("workouts.log.v1", { text: "bench 60 3x8", date: "2026-11-02" });
    host.kv.set("used", "junk");
    expect((await run("workouts.exercise.history.v1", { name: "bench" })).count).toBe(1);
    await log("ran 5 km");
    expect(host.kv.get("used")).toMatchObject({ months: { "2026-11": { "bench-press": "2026-11-02" }, "2026-12": { run: "2026-12-23" } } });
  });
  it("answers from nothing, and beside things it cannot read", async () => {
    expect((await run("workouts.recent.v1", {})).text).toBe("Nothing is written down yet.");
    start(undefined, { setup: 5, exercises: "x", plans: { items: 3 }, "month:2026-12": { items: [null, { id: "a" }] }, "month:soon": 1, trash: [], current: {} });
    expect((await run("workouts.recent.v1", {})).workouts).toEqual([]);
    expect((await run("workouts.current.get.v1", {})).current).toBeNull();
    await log("ran 5 km");
    expect(await recent()).toEqual(["12-23 Run: 5 km"]);
  });
});

describe("what is kept but cannot be read", () => {
  const aside = (key: string): unknown[] => [...host.kv].filter(([k]) => k.startsWith(`aside:${key}:`)).map(([, v]) => v);
  it("is put aside whole before a change writes over it", async () => {
    const bad = { exercises: { v: 2, byId: { squat: "Squat" } }, plans: { v: 2, byId: { a: "Leg day" } }, current: { v: 2, sets: [5] }, "month:2026-12": { v: 2, days: { "2026-12-01": "Squat 100 kg" } } };
    restore();
    start(undefined, structuredClone(bad));
    await run("workouts.setup.set.v1", { restSeconds: 60 }); // touches none of them
    await log("ran 5 km");
    for (const [key, value] of Object.entries(bad)) expect(aside(key), key).toEqual([value]);
    await log("ran 6 km");
    expect([...host.kv.keys()].filter((k) => k.startsWith("aside:"))).toHaveLength(4);
  });
  it("is put aside too when only some of a list can be read, and when a workout begins over it", async () => {
    const month = { v: 1, items: [{ id: "a", date: "2026-12-01", at: 1, lifts: "Squat 100 kg" }] };
    restore();
    start(undefined, { "month:2026-12": structuredClone(month), current: { v: 2, sets: [5] } });
    await log("ran 5 km");
    await run("workouts.start.v1", {});
    expect([aside("month:2026-12"), aside("current")]).toEqual([[month], [{ v: 2, sets: [5] }]]);
    // The person hears of it once.
    const cap = <T>(c: string, op: string, args: unknown): Promise<T> => host.ctx.cap<T>(c, op, args);
    expect([await newlyAside(cap), await newlyAside(cap)]).toEqual([true, false]);
  });
});

describe("the workout under way", () => {
  it("begins from a plan with last time beside it, is saved as it goes, and joins the others", async () => {
    await run("workouts.log.v1", { text: "bench 60 kg 8, 8, 7", date: "2026-12-16" });
    const { plan } = await run("workouts.plan.save.v1", { name: "Upper body", exercises: [{ name: "Bench press", sets: 3, each: { reps: 8 } }, { name: "Row" }] });
    const s = await run("workouts.start.v1", { plan: plan.id });
    expect(s.last).toEqual([{ exercise: "bench-press", date: "2026-12-16", sets: [kg(60, 8), kg(60, 8), kg(60, 7)] }]);
    expect(s.current?.items.map((i) => [i.ex, i.sets.length])).toEqual([["bench-press", 3], ["row", 3]]);
    expect(await refusal("workouts.start.v1", {})).toBe("A workout is under way already. Finish or discard it first.");
    expect(await refusal("workouts.finish.v1", {})).toBe("Nothing is written down yet. Fill in a set first, or discard the workout.");

    const c = await now(), [bench, row] = c.items;
    if (!bench || !row) throw new Error("no items");
    const { rev } = await run("workouts.current.save.v1", { current: { ...c, items: [{ ...bench, sets: [{ v: kg(60, 8) }, { v: { weight: 62.5, weightUnit: "kg" } }, { v: {} }] }, row] } });
    expect(rev).toBe(c.rev + 1);
    expect(await refusal("workouts.current.save.v1", { current: c })).toBe("This workout was changed in another window.");
    const f = await run("workouts.finish.v1", {});
    expect([f.message, f.leftOut, f.workout.text]).toEqual(["Saved Upper body.", 1, "Bench press: 60 kg × 8"]);
    expect((await run("workouts.current.get.v1", {})).current).toBeNull();
    expect(await refusal("workouts.current.save.v1", { current: { ...c, rev } })).toBe("This workout is not under way any more.");

    await undo(f.undo);
    expect((await now()).items[0]?.sets[1]?.v).toEqual({ weight: 62.5, weightUnit: "kg" });
    expect(await recent()).toEqual(["12-16 Bench press: 60 kg × 8, 8, 7"]);
  });
  it("keeps the day it began on when it is finished after midnight", async () => {
    restore();
    start(new Date(2026, 11, 31, 23, 50));
    await run("workouts.start.v1", { starter: "no-equipment" });
    const c = await now(), [first, ...rest] = c.items;
    if (!first) throw new Error("no items");
    await run("workouts.current.save.v1", { current: { ...c, items: [{ ...first, sets: [{ v: { reps: 20 } }] }, ...rest] } });
    host.clock.advance(30 * 60_000);
    const f = await run("workouts.finish.v1", {});
    expect(f.workout.date).toBe("2026-12-31");
    expect(f.message).toBe("Saved Without equipment, yesterday.");
  });
  it("makes a starter the person's own plan, once", async () => {
    await run("workouts.start.v1", { starter: "full-body" });
    expect((await run("workouts.discard.v1", {})).message).toBe("The workout was discarded.");
    await run("workouts.start.v1", { starter: "full-body" });
    const { plans } = await run("workouts.plan.list.v1", {});
    expect(plans.map((p) => p.text)).toEqual(["Squat, Bench press, Row, Overhead press, Plank"]);
  });
  it("brings a discarded one back, but not over another", async () => {
    await run("workouts.start.v1", {});
    const d = await run("workouts.discard.v1", {});
    await run("workouts.start.v1", {});
    expect(await refusal("workouts.restore.v1", d.undo?.input)).toBe("Another workout is under way. Finish it first.");
    await run("workouts.discard.v1", {});
    await undo(d.undo);
    expect((await now()).items).toEqual([]);
  });
  it("starts again from one that is done", async () => {
    const id = await log("bench 60 3x8, plank 1 min");
    const s = await run("workouts.start.v1", { workout: id });
    expect(s.current?.items.map((i) => i.ex)).toEqual(["bench-press", "plank"]);
    expect(s.last).toHaveLength(2);
  });
  it("looks for the last time before the workout that is corrected", async () => {
    await run("workouts.log.v1", { text: "bench 50 3x8", date: "2026-10-01" });
    const mid = (await run("workouts.log.v1", { text: "bench 55 3x8", date: "2026-11-01" })).workout.id;
    await log("bench 60 3x8");
    const { last } = await run("workouts.last.v1", { exercises: ["bench-press", "none"], upTo: "2026-11-01", except: mid });
    expect(last).toEqual([{ exercise: "bench-press", date: "2026-10-01", sets: [kg(50, 8), kg(50, 8), kg(50, 8)] }]);
  });
});

describe("plans and exercises", () => {
  it("saves, changes, orders and deletes plans, each with a way back", async () => {
    const a = await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "run", each: { distance: 5, distanceUnit: "km" } }, { name: "plank", sets: 2, each: { seconds: 45 } }] }), b = await run("workouts.plan.save.v1", { name: "B" });
    expect(a.plan.text).toBe("Run 5 km, Plank 2 × 45 s");
    expect((await run("workouts.plan.order.v1", { ids: [b.plan.id, a.plan.id] })).plans.map((p) => p.name)).toEqual(["B", "A"]);
    const c = await run("workouts.plan.save.v1", { id: a.plan.id, name: "C", exercises: [] });
    await undo(c.undo);
    expect((await run("workouts.plan.list.v1", {})).plans.map((p) => p.text)).toEqual(["", "Run 5 km, Plank 2 × 45 s"]);
    const d = await run("workouts.plan.delete.v1", { name: "b" });
    await undo(d.undo);
    expect((await run("workouts.plan.list.v1", {})).plans.map((p) => p.name)).toEqual(["B", "A"]);
    expect(await refusal("workouts.plan.save.v1", { name: "a" })).toBe("There is a plan called A already. Give this one another name.");
    expect(await refusal("workouts.plan.save.v1", { name: " " })).toBe("Give the plan a name, like Upper body.");
    expect(await refusal("workouts.plan.save.v1", { name: "D", exercises: [{ name: "run", each: { reps: 5 } }] })).toContain("so reps do not fit in its plan");
    expect(await refusal("workouts.plan.delete.v1", { name: "z" })).toBe("There is no plan called “z”.");
  });
  it("keeps no weight in a plan: that comes from the last time", async () => {
    const { plan } = await run("workouts.plan.save.v1", { name: "A", exercises: [{ name: "Squat", sets: 3, each: { weight: 100, reps: 5 } as never }] });
    expect(plan.exercises[0]?.each).toEqual({ reps: 5 });
  });
  it("renames an exercise everywhere, and never makes two of one name", async () => {
    await log("bench 60 3x8, row 50 3x8");
    const r = await run("workouts.exercise.save.v1", { id: "bench-press", name: "Flat bench" });
    expect((await recent())[0]).toContain("Flat bench, Row");
    await undo(r.undo);
    expect((await recent())[0]).toContain("Bench press, Row");
    expect(await refusal("workouts.exercise.save.v1", { id: "row", name: "bench-press" })).toBe("There is an exercise called Bench press already.");
    expect(await refusal("workouts.exercise.save.v1", { id: "row", name: "Row", kind: "time" })).toContain("written down as weight and reps");
    expect((await run("workouts.exercise.save.v1", { name: "ROWS" })).message).toBe("Row is in your list already.");
  });
  it("deletes an exercise with its sets from every month, and puts all of it back", async () => {
    await run("workouts.log.v1", { text: "bench 55 3x8", date: "2026-10-05" });
    await run("workouts.log.v1", { text: "row 50 3x8, bench 60 3x8, plank 1 min", date: "2026-12-05" });
    await run("workouts.plan.save.v1", { name: "A", exercises: [{ id: "row" }, { id: "bench-press", sets: 3 }] });
    const before = JSON.stringify([await run("workouts.recent.v1", {}), await run("workouts.plan.list.v1", {})]);
    const r = await run("workouts.exercise.delete.v1", { name: "bench press" });
    expect(r.message).toBe("Deleted Bench press from 2 workouts.");
    expect(await recent()).toEqual(["12-05 Row, Plank: 50 kg × 8, 8, 8; 1 min"]);
    expect(host.kv.has("month:2026-10")).toBe(false);
    await undo(r.undo);
    expect(JSON.stringify([await run("workouts.recent.v1", {}), await run("workouts.plan.list.v1", {})])).toBe(before);
  });
  it("does not take an exercise out from under a workout", async () => {
    await run("workouts.start.v1", { starter: "full-body" });
    expect(await refusal("workouts.exercise.delete.v1", { id: "squat" })).toBe("Squat is in the workout under way. Take it out there first.");
  });
});

describe("setup, the table, the launcher and the widget", () => {
  it("starts with units from the computer's place, and keeps what is chosen", async () => {
    restore();
    start(undefined, {});
    expect((await run("workouts.setup.get.v1", {})).decided).toBe(false);
    expect(await run("workouts.setup.set.v1", { restSeconds: 90 })).toMatchObject({ restSeconds: 90, decided: false });
    expect(await run("workouts.setup.set.v1", { weightUnit: "lb", distanceUnit: "mi" })).toEqual({ weightUnit: "lb", distanceUnit: "mi", restSeconds: 90, decided: true, weekStart: 1 });
    expect(await run("workouts.setup.set.v1", { weekStart: 7 })).toMatchObject({ weekStart: 7, weightUnit: "lb", decided: true });
    expect(await refusal("workouts.setup.set.v1", { weekStart: 3 })).toContain("weekStart must be");
    expect(await refusal("workouts.setup.set.v1", { restSeconds: 5000 })).toContain("from 0 (off) to 900");
    expect(await refusal("workouts.setup.set.v1", { weightUnit: "stone" })).toBe("weightUnit must be kg or lb.");
  });
  it("takes the unit a person types over the guess, until they choose one", async () => {
    restore();
    start(undefined, {});
    const guess = await run("workouts.setup.get.v1", {}), other = guess.weightUnit === "kg" ? "lb" : "kg";
    const { workout } = await run("workouts.log.v1", { text: `bench 60 ${other} 3x8` });
    expect(JSON.stringify(workout)).toContain(`60 ${other}`);
    expect(await run("workouts.setup.get.v1", {})).toMatchObject({ weightUnit: other, distanceUnit: "km", decided: true });
    expect((await run("workouts.log.v1", { text: `bench 60 ${guess.weightUnit} 3x8` })).message).not.toContain("now");
    expect((await run("workouts.setup.get.v1", {})).weightUnit).toBe(other);
  });
  it("keeps a guess as a guess, which never takes the place of a choice", async () => {
    restore();
    start(undefined, {});
    const { weightUnit } = await run("workouts.setup.get.v1", {}), other = weightUnit === "kg" ? "lb" : "kg";
    expect(await run("workouts.setup.set.v1", { weightUnit: other, distanceUnit: "mi", guess: true })).toMatchObject({ weightUnit: other, distanceUnit: "mi", decided: false });
    expect(await run("workouts.setup.get.v1", {})).toMatchObject({ weightUnit: other, distanceUnit: "mi", decided: false });
    await run("workouts.log.v1", { text: `bench 60 ${weightUnit} 3x8` });
    expect(await run("workouts.setup.set.v1", { weightUnit: other, guess: true })).toMatchObject({ weightUnit, decided: true });
  });
  it("takes kilograms over pounds and miles for both, and a distance for distances alone", async () => {
    const lb = { weightUnit: "lb", distanceUnit: "mi", guess: true } as const;
    restore();
    start(undefined, {});
    await run("workouts.setup.set.v1", lb);
    expect((await run("workouts.log.v1", { text: "ran 5 km in 28 min" })).workout.exercises[0]?.text).toBe("5 km in 28 min");
    expect(await run("workouts.setup.get.v1", {})).toMatchObject({ weightUnit: "lb", distanceUnit: "km", decided: false });
    restore();
    start(undefined, {});
    await run("workouts.setup.set.v1", lb);
    await run("workouts.log.v1", { text: "plank 1 min" });
    expect((await run("workouts.log.v1", { text: "bench 60 kg 3x8" })).message).toBe("Added Bench press, 60 kg × 8, 8, 8. Weights show in kg and distances show in km now.");
    expect(await run("workouts.setup.get.v1", {})).toMatchObject({ weightUnit: "kg", distanceUnit: "km", decided: true });
  });
  it("says so when a typed unit changes how the list already there shows", async () => {
    restore();
    start(undefined, {});
    const { distanceUnit } = await run("workouts.setup.get.v1", {}), other = distanceUnit === "km" ? "mi" : "km";
    expect((await run("workouts.log.v1", { text: "plank 1 min" })).message).toBe("Added Plank, 1 min.");
    expect((await run("workouts.log.v1", { text: `ran 5 ${other} in 45 min` })).message).toBe(`Added Run, 5 ${other} in 45 min. Distances show in ${other} now.`);
  });
  it("exports every set", async () => {
    await log("bench 60 3x8, ran 5 km in 28 min");
    expect(await run("workouts.export.v1", {})).toMatchObject({ name: "workouts.csv", rows: 4, workouts: 1 });
  });
  it("lists the plans to begin with in the launcher, or the one under way", async () => {
    const [, command] = launcherCommandsOf(manifest);
    if (!command) throw new Error("no command");
    const plan = (await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Squat" }] })).plan;
    await run("workouts.log.v1", { text: "squat 60 3x5", name: "Legs", date: "2026-12-20" });
    const screen = await run("workouts.launcher.start.v1", {});
    expect(checkLauncherScreen(screen)).toBeNull();
    if (screen.screen !== "list" || !("items" in screen)) throw new Error("no list");
    expect(screen.items.map((i) => [i.title, i.tags?.[0]?.text])).toEqual([["Legs", "Last 20 December"], ["Empty workout", undefined]]);
    for (const i of screen.items) for (const a of i.actions ?? []) expect(launcherActionAllowed(manifest, a)).toBe(true);
    await run("workouts.start.v1", { plan: plan.name });
    const busy = await run("workouts.launcher.start.v1", {});
    expect(checkLauncherScreen(busy)).toBeNull();
    expect(JSON.stringify(busy)).toContain("Go on with Legs");
  });
  it("finds an exercise, a plan and a workout in the command bar, and a press opens it", async () => {
    await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Squat" }] });
    await run("workouts.log.v1", { text: "bench 60 3x8", name: "Push day", date: "2026-12-20", note: "Shoulder felt fine" });
    const s = await run("workouts.launcher.find.v1", { query: "bench" });
    expect(checkLauncherScreen(s)).toBeNull();
    const items = (s as { sections: { title: string; items: LauncherItem[] }[] }).sections.flatMap((x) => x.items);
    expect(items.map((i) => [i.title, i.subtitle])).toEqual([["Bench press", "Exercise · Last 20 December"], ["Squat", "Exercise · Not done yet"], ["Legs", "Plan · Squat"], ["Push day", "Workout · 20 December"]]);
    expect(items.map((i) => Object.keys((i.actions?.[0] as { params: object } | undefined)?.params ?? {})[0])).toEqual(["exercise", "exercise", "plans", "workout"]);
    expect(items[3]?.keywords).toEqual(["Shoulder felt fine"]);
    for (const i of items) for (const a of i.actions ?? []) expect(launcherActionAllowed(manifest, a)).toBe(true);
  });
  it("shows this week in the widget, or the last time, and judges neither", async () => {
    const widget = async () => { const w = await run("workouts.widget.week.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
    expect((await widget()).empty?.text).toBe("No workouts yet. Write down the first one here.");
    await run("workouts.log.v1", { text: "ran 5 km", date: "2026-12-13" });
    expect(await widget()).toMatchObject({ value: "", subtitle: "Last time", items: [{ title: "Run", subtitle: "Sunday 13 December · 5 km" }] });
    await log("bench 60 3x8, row 50 3x8");
    expect(await widget()).toMatchObject({ value: 1, subtitle: "this week", glance: { text: "1 this week" }, items: [{ title: "Bench press, Row", subtitle: "Today · 60 kg × 8, 8, 8; 50 kg × 8, 8, 8" }] });
    await run("workouts.start.v1", { starter: "upper-body" });
    expect((await widget()).footer?.text).toBe("Upper body is under way");
    for (const w of manifest.widgets) { expect(checkWidgetData(w.preview)).toBeNull(); expect(w.preview.subtitle.length).toBeLessThan(16); }
  });
  it("stays quick with ten years behind it", async () => {
    const kv: Record<string, unknown> = { setup: { v: 1, weight: "kg", distance: "km", rest: 0 }, exercises: { v: 1, items: [{ id: "squat", name: "Squat", kind: "weight" }, { id: "row", name: "Row", kind: "weight" }] } }, used: Record<string, unknown> = {};
    for (let y = 2017; y < 2027; y++) for (let m = 1; m < 13; m++) {
      const month = `${y}-${String(m).padStart(2, "0")}`, set = { w: 600_000_000_000, wu: "kg", r: 5 };
      kv[`month:${month}`] = { v: 1, items: Array.from({ length: 14 }, (_, i) => ({ id: `w${month}${i}`, date: `${month}-${String(23 - i).padStart(2, "0")}`, at: i, items: [{ ex: "squat", s: [set, set, set] }, { ex: "row", s: [set, set, set] }] })) };
      used[month] = { squat: `${month}-23`, row: `${month}-23` };
    }
    restore();
    start(undefined, { ...kv, used: { v: 1, months: used } });
    host.calls.length = 0;
    expect((await run("workouts.widget.week.v1", {})).value).toBe(3);
    // The newest months are enough: nothing older is opened.
    expect(host.calls.filter((c) => JSON.stringify(c).includes("2025-"))).toEqual([]);
    expect((await run("workouts.exercise.history.v1", { id: "squat" })).count).toBe(1680);
  });
});

it("writes the same workout down once when an assistant asks twice, and twice when a person does", async () => {
  const input = { text: "ran 5 km in 28 min" }, ask = (): Promise<unknown> => worker["workouts.log.v1"](input, host.ctxFor(AGENT)) as Promise<unknown>;
  expect(await ask()).not.toHaveProperty("already");
  expect(await ask()).toMatchObject({ message: "That workout is written down already.", already: true, undo: null });
  expect((await run("workouts.recent.v1", {})).workouts).toHaveLength(1);
  await run("workouts.log.v1", input);
  expect((await run("workouts.recent.v1", {})).workouts).toHaveLength(2);
});

describe("workouts.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["workouts.linked.items.v1"]["input"], actor: object = PERSON) => host.run<Actions["workouts.linked.items.v1"]["output"]>(worker, "workouts.linked.items.v1", input, { actor: actor as never });
  it("names a workout by its title and day and a plan by its name, and nothing of what was done", async () => {
    const { workout: w } = await run("workouts.log.v1", { text: "ran 5 km in 28 min", date: "2025-03-04", note: "Knee hurt" }), { plan } = await run("workouts.plan.save.v1", { name: "Upper body", exercises: [{ name: "Bench press", sets: 3 }] });
    await log("bench press 60x8");
    const ran = { key: `mine:${w.id}`, title: "Run", kind: "Workout", detail: "Tuesday 4 March 2025" }, upper = { key: `mine:${plan.id}`, title: "Upper body", kind: "Workout plan" };
    expect(await ask({ keys: [`mine:${w.id}`, w.id, "mine:gone", `mine:${plan.id}`] })).toEqual({ items: [upper, ran] });
    expect(await ask({ query: "run" }, AGENT)).toEqual({ items: [ran] });
    expect(await ask({ query: "upper" })).toEqual({ items: [upper] });
    await run("workouts.delete.v1", { id: w.id });
    await run("workouts.plan.delete.v1", { id: plan.id });
    expect(await ask({ keys: [`mine:${w.id}`, `mine:${plan.id}`] })).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "run" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("what comes back after more was changed", () => {
  it("puts the sets of a deleted exercise under the one that has its name by now", async () => {
    await log("cable crunch 30 kg 3x10");
    await run("workouts.plan.save.v1", { name: "Core", exercises: [{ name: "Cable crunch", sets: 3 }] });
    const gone = await run("workouts.exercise.delete.v1", { name: "Cable crunch" });
    await log("cable crunch 35 kg 3x10");
    await undo(gone.undo);
    expect(await recent()).toEqual(["12-23 Cable crunch: 35 kg × 10, 10, 10", "12-23 Cable crunch: 30 kg × 10, 10, 10"]);
    expect((await run("workouts.plan.list.v1", {})).plans[0]?.text).toBe("Cable crunch 3 sets");
    expect((await run("workouts.exercise.list.v1", {})).exercises).toHaveLength(1);
  });
  it("keeps its weights where the new one of that name has none", async () => {
    await log("cable crunch 30 kg 3x10");
    const gone = await run("workouts.exercise.delete.v1", { name: "Cable crunch" });
    await log("cable crunch 3x12");
    await undo(gone.undo);
    expect(await recent()).toEqual(["12-23 Cable crunch: 12, 12, 12 reps", "12-23 Cable crunch (earlier): 30 kg × 10, 10, 10"]);
  });
  it("takes back a name typed wrong with the workout it came with, and brings both back", async () => {
    const names = async () => (await run("workouts.exercise.list.v1", {})).exercises.map((e) => e.name).sort();
    await log("cable crunch 30 kg 3x10");
    const typo = await run("workouts.log.v1", { text: "bnch pres 60 kg 3x8, cable crunch 30 kg 3x10" });
    expect(await names()).toEqual(["Bnch pres", "Cable crunch"]);
    const gone = await undo(typo.undo) as { undo: Parameters<typeof undo>[0] };
    expect(await names()).toEqual(["Cable crunch"]);
    await undo(gone.undo);
    expect(await names()).toEqual(["Bnch pres", "Cable crunch"]);
    expect((await recent())[0]).toBe("12-23 Bnch pres, Cable crunch: 60 kg × 8, 8, 8; 30 kg × 10, 10, 10");
  });
  it("leaves a new exercise that something uses by now", async () => {
    const first = await run("workouts.log.v1", { text: "sled push 80 kg 3x10" });
    await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ name: "Sled push", sets: 3 }] });
    await undo(first.undo);
    expect((await run("workouts.exercise.list.v1", {})).exercises.map((e) => e.name)).toEqual(["Sled push"]);
    // One deleted by hand says nothing of its exercise: that stays, as it did.
    await run("workouts.delete.v1", { id: await log("ran 5 km") });
    expect((await run("workouts.exercise.list.v1", {})).exercises.map((e) => e.name)).toContain("Run");
  });
  it("brings a workout, a plan or the one under way back with an exercise deleted after it", async () => {
    const w = await run("workouts.delete.v1", { id: await log("cable crunch 30 kg 3x10") });
    const { plan } = await run("workouts.plan.save.v1", { name: "Core", exercises: [{ name: "Cable crunch", sets: 3 }] });
    await run("workouts.start.v1", { plan: plan.id });
    const open = await run("workouts.discard.v1", {}), p = await run("workouts.plan.delete.v1", { id: plan.id });
    await run("workouts.exercise.delete.v1", { name: "Cable crunch" });
    await undo(w.undo); await undo(p.undo); await undo(open.undo);
    expect(await recent()).toEqual(["12-23 Cable crunch: 30 kg × 10, 10, 10"]);
    expect((await run("workouts.plan.list.v1", {})).plans[0]?.text).toBe("Cable crunch 3 sets");
    expect((await run("workouts.current.get.v1", {})).exercises.map((e) => e.name)).toEqual(["Cable crunch"]);
  });
});

describe("years of workouts", () => {
  /** 1,900 workouts over ten years, each with the same eight exercises. */
  const years = (): Record<string, unknown> => {
    const exercises = "ABCDEFGH".split("").map((c) => ({ id: `x_${c}`, name: `Machine ${c}`, kind: "weight" as const })), months = new Map<string, Workout[]>();
    for (let i = 0; i < 1900; i++) {
      const date = addDays("2016-01-01", i * 2), key = `month:${date.slice(0, 7)}`;
      months.set(key, [...(months.get(key) ?? []), { id: `w_${i}`, date, at: i, name: "", note: "", items: exercises.map((e, n) => ({ ex: e.id, sets: [0, 1, 2, 3].map((s) => kg(40 + n * 5 + s, 8)) })) }]);
    }
    return { setup: { v: 1, weight: "kg", distance: "km", rest: 0 }, exercises: { v: 1, items: exercises }, ...Object.fromEntries([...months].map(([k, w]) => [k, { v: 1, items: w.reverse().map(keepWorkout) }])) };
  };
  it("deletes an exercise from all of them and brings it back, and a workout can still be finished after several", async () => {
    restore(); start(new Date(2026, 11, 23, 10), years());
    const months = (): string => JSON.stringify([...host.kv].filter(([k]) => k.startsWith("month:")).sort(([a], [b]) => (a < b ? -1 : 1))), before = months();
    const r = await run("workouts.exercise.delete.v1", { name: "Machine A" });
    expect(r.message).toBe("Deleted Machine A from 1900 workouts.");
    expect((await run("workouts.recent.v1", { limit: 1 })).workouts[0]?.exercises).toHaveLength(7);
    await undo(r.undo);
    expect(months() === before).toBe(true);
    for (const c of "ABC") await run("workouts.exercise.delete.v1", { name: `Machine ${c}` });
    await run("workouts.start.v1", {});
    const c = await now();
    await run("workouts.current.save.v1", { current: { ...c, items: [{ key: "a", ex: "x_F", sets: [{ v: kg(50, 5) }] }] } });
    expect((await run("workouts.finish.v1", {})).message).toBe("Saved Machine F, 50 kg × 5.");
  }, 60_000);
  it("goes on with a delete that broke off, and brings back all of it", async () => {
    restore(); start(new Date(2026, 11, 23, 10), years());
    const months = (): string => JSON.stringify([...host.kv].filter(([k]) => k.startsWith("month:")).sort(([a], [b]) => (a < b ? -1 : 1))), before = months();
    let writes = 0;
    const ctx = host.ctx, full = { ...ctx, cap: (async (cap: string, op: string, args: unknown) => { if (op === "compareExchangeMany" && ++writes === 3) throw new Error("The disk is full."); return ctx.cap(cap, op, args); }) as typeof ctx.cap };
    await expect(worker["workouts.exercise.delete.v1"]?.({ name: "Machine A" }, full)).rejects.toThrow("The disk is full.");
    const r = await run("workouts.exercise.delete.v1", { name: "Machine A" });
    expect(r.message).toBe("Deleted Machine A from 1900 workouts.");
    await undo(r.undo);
    expect(months() === before).toBe(true);
  }, 60_000);
});

it("keeps a workout that goes on past midnight on the day it was begun, with its rest", async () => {
  restore(); start(new Date(2026, 11, 31, 23, 50));
  await run("workouts.start.v1", {});
  const c = await now(), rest = { ends: Date.now() + 90_000, seconds: 90 };
  await log("squat 60 kg x 5");
  const { rev } = await run("workouts.current.save.v1", { current: { ...c, rest, items: [{ key: "a", ex: "squat", sets: [{ v: kg(100, 5) }, { v: {} }] }] } });
  restore(); host.clock.advance(30 * 60_000); restore = host.clock.install();
  expect(await now()).toMatchObject({ rev, date: "2026-12-31", rest });
  await run("workouts.current.save.v1", { current: { ...await now(), items: [{ key: "a", ex: "squat", sets: [{ v: kg(100, 5) }, { v: kg(105, 5) }] }] } });
  const r = await run("workouts.finish.v1", {});
  expect(r.message).toBe("Saved Squat, 100 kg × 5 · 105 kg × 5, yesterday.");
  await undo(r.undo);
  expect((await now()).date).toBe("2026-12-31");
});

describe("a rest of its own for an exercise", () => {
  const squat = async () => (await run("workouts.exercise.list.v1", {})).exercises.find((e) => e.id === "squat");
  it("is kept with the exercise, taken back, and put back to the usual one", async () => {
    await log("squat 100 kg 3x5, bench press 60 kg 3x8");
    const r = await run("workouts.exercise.save.v1", { id: "squat", restSeconds: 180 });
    expect(r.message).toBe("The rest after Squat is 3 min now.");
    expect(await squat()).toMatchObject({ name: "Squat", kind: "weight", restSeconds: 180 });
    expect((await run("workouts.exercise.list.v1", {})).exercises.find((e) => e.id === "bench-press")).not.toHaveProperty("restSeconds");
    await undo(r.undo);
    expect(await squat()).not.toHaveProperty("restSeconds");
    await run("workouts.exercise.save.v1", { id: "squat", restSeconds: 0 });
    expect(await squat()).toMatchObject({ restSeconds: 0 });
    expect((await run("workouts.exercise.save.v1", { id: "squat", restSeconds: null })).message).toBe("The rest after Squat is the usual one now.");
    expect(await squat()).not.toHaveProperty("restSeconds");
  });
  it("stays when the exercise is renamed, and comes back with a deleted one", async () => {
    await log("squat 100 kg 3x5");
    await run("workouts.exercise.save.v1", { id: "squat", restSeconds: 180 });
    const named = await run("workouts.exercise.save.v1", { id: "squat", name: "Back squat" });
    expect(named.exercise).toEqual({ id: "squat", name: "Back squat", kind: "weight", restSeconds: 180 });
    await undo(named.undo);
    await undo((await run("workouts.exercise.delete.v1", { id: "squat" })).undo);
    expect(await squat()).toMatchObject({ name: "Squat", restSeconds: 180 });
    expect((await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ id: "squat", sets: 3 }] })).plan.exercises).toEqual([{ id: "squat", name: "Squat", kind: "weight", sets: 3, text: "3 sets" }]);
  });
  it("names what is wrong, and an exercise saved before there was one opens the same", async () => {
    restore(); start(new Date(2026, 11, 23, 10), { exercises: { v: 1, items: [{ id: "squat", name: "Squat", kind: "weight" }, { id: "x_1", name: "Sled", kind: "weight", restSeconds: "long" }] } });
    expect((await run("workouts.exercise.list.v1", {})).exercises).toEqual([{ id: "x_1", name: "Sled", kind: "weight" }, { id: "squat", name: "Squat", kind: "weight" }]);
    for (const restSeconds of [-1, 901, 1.5, "3 min"]) expect(await refusal("workouts.exercise.save.v1", { id: "squat", restSeconds })).toContain("restSeconds must be a whole number from 0 (none) to 900");
    expect(await refusal("workouts.exercise.save.v1", { id: "squat" })).toBe("Say what to change: a name, or restSeconds.");
    expect(await refusal("workouts.exercise.save.v1", { name: "Squat", restSeconds: 90 })).toContain("is in the list already");
    expect((await run("workouts.exercise.save.v1", { name: "Cossack squat", restSeconds: 90 })).exercise).toMatchObject({ name: "Cossack squat", restSeconds: 90 });
  });
});

describe("warm-ups", () => {
  const lift = (weight: number, reps: number, warmUp = false) => ({ ...kg(weight, reps), ...(warmUp ? { warmUp } : {}) });
  it("count for no best, are told apart, and are taken by the Agent's action", async () => {
    await log("squat 100 kg 3x5 last monday");
    await run("workouts.log.v1", { exercises: [{ name: "squat", sets: [lift(140, 1, true), lift(110, 5)] }] });
    const h = await run("workouts.exercise.history.v1", { name: "squat" });
    expect(h.best).toMatchObject([{ label: "Heaviest", text: "110 kg × 5" }]);
    expect(h.entries[0]?.sets).toEqual([lift(140, 1, true), lift(110, 5)]);
    expect(h.entries[0]?.text).toBe("warm-up 140 kg × 1 · 110 kg × 5");
    expect(await refusal("workouts.log.v1", { exercises: [{ name: "squat", sets: [{ ...kg(60, 5), warmUp: "yes" }] }] })).toBe("warmUp must be true or false.");
  });
  it("come back the next time as warm-ups, beside as many sets as planned", async () => {
    await log("squat w 40x5, w 60x5, 100 kg 3x5");
    const { plan } = await run("workouts.plan.save.v1", { name: "Legs", exercises: [{ id: "squat", sets: 2 }] });
    const c = await run("workouts.start.v1", { plan: plan.id });
    expect(c.current?.items[0]?.sets).toEqual([{ v: { warmUp: true } }, { v: { warmUp: true } }, { v: {} }, { v: {} }]);
    // Kept as such while nothing is typed in them, and left out of the workout like any empty set.
    const { current: open } = c;
    if (!open) throw new Error("none under way");
    await run("workouts.current.save.v1", { current: { ...open, items: open.items.map((i) => ({ ...i, sets: [{ v: { warmUp: true } }, { v: lift(60, 5, true) }, { v: lift(100, 5) }, { v: {} }] })) } });
    expect((await now()).items[0]?.sets).toEqual([{ v: { warmUp: true } }, { v: lift(60, 5, true) }, { v: lift(100, 5) }, { v: {} }]);
    const r = await run("workouts.finish.v1", {});
    expect(r.workout.exercises[0]?.sets).toEqual([lift(60, 5, true), lift(100, 5)]);
    expect((await run("workouts.last.v1", { exercises: ["squat"] })).last[0]?.sets).toEqual([lift(60, 5, true), lift(100, 5)]);
  });
  it("were not there before: a workout of then reads the same, and is written back the same", async () => {
    const old = { v: 1, items: [{ id: "w_1", date: "2026-12-20", at: 5, items: [{ ex: "squat", s: [{ w: 600_000_000_000, wu: "kg", r: 5 }] }] }] };
    restore(); start(new Date(2026, 11, 23, 10), { "month:2026-12": old, exercises: { v: 1, items: [{ id: "squat", name: "Squat", kind: "weight" }] } });
    expect((await run("workouts.get.v1", { id: "w_1" })).workout.exercises[0]?.sets).toEqual([kg(60, 5)]);
    await log("ran 5 km in 28 min");
    expect((host.kv.get("month:2026-12") as typeof old).items.find((w) => w.id === "w_1")?.items).toEqual(old.items[0]?.items);
    expect((await run("workouts.export.v1", {})).csv).not.toContain("Set type");
  });
});
