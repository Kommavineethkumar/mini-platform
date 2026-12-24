// The kept copies of what could not be read: which there are, and bringing back what can be read in them.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const SETUP = { v: 1, weight: "kg", distance: "km", rest: 0 };
const AT = new Date(2026, 11, 20, 9).getTime();
const workout = (id: string, day: number, ex = "squat", kg = 100) => ({ id, date: `2026-12-${String(day).padStart(2, "0")}`, at: day, items: [{ ex, s: [{ w: kg * 1e10, wu: "kg", r: 5 }] }] });
let host: TestHost, restore: () => void;
const start = (kv: Record<string, unknown> = {}): void => { host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv: { setup: SETUP, ...structuredClone(kv) } }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());
const again = (kv: Record<string, unknown>): void => { restore(); start(kv); };

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refused = async (action: keyof Actions, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]), message = await host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const list = async () => (await run("workouts.copy.list.v1", {})).copies;
const ids = async (): Promise<string[]> => (await run("workouts.recent.v1", {})).workouts.map((w) => w.id);
const MONTH = "aside:month:2026-12:";

it("has none until something could not be read", async () => {
  expect(await list()).toEqual([]);
  await run("workouts.log.v1", { text: "ran 5 km" });
  expect(await list()).toEqual([]);
});

it("says in words what each copy is, the newest first, and how much of it can come back", async () => {
  again({
    [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1), workout("b", 2), { id: "c", lifts: "Squat" }] },
    [`aside:plans:${AT + 1}`]: { v: 2, byId: { a: "Leg day" } }, [`aside:current:${AT + 2}`]: { v: 2, sets: [5] }, [`aside:exercises:${AT + 3}`]: { v: 1, items: [{ id: "x_1", name: "Sled push", kind: "distance" }, 7] },
    "month:2026-12": { v: 1, items: [workout("a", 1)] },
  });
  expect(await list()).toEqual([
    { id: `exercises:${AT + 3}`, what: "Your exercises", at: AT + 3, back: 1, says: "1 exercise can come back. 1 more cannot be read." },
    { id: `current:${AT + 2}`, what: "The workout under way", at: AT + 2, back: 0, says: "This version of Mini cannot read it. A later one may." },
    { id: `plans:${AT + 1}`, what: "Your plans", at: AT + 1, back: 0, says: "This version of Mini cannot read it. A later one may." },
    { id: `month:2026-12:${AT}`, what: "Workouts in December 2026", at: AT, back: 1, says: "1 workout can come back. 1 more cannot be read." },
  ]);
});

it("adds what is not here, leaves newer work as it is, and adds nothing the second time", async () => {
  again({
    [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1), workout("b", 2), { id: "c" }] },
    // Since then: “a” was corrected, and a new one was written down.
    "month:2026-12": { v: 1, items: [workout("a", 1, "squat", 120), workout("n", 22)] },
  });
  const copy = host.kv.get(`${MONTH}${AT}`), id = `month:2026-12:${AT}`;
  expect(await run("workouts.copy.restore.v1", { id })).toEqual({ added: 1, message: "Brought back 1 workout. 1 more cannot be read." });
  expect(await ids()).toEqual(["n", "b", "a"]);
  expect((await run("workouts.get.v1", { id: "a" })).workout.text).toBe("Squat: 120 kg × 5");
  expect((await run("workouts.exercise.history.v1", { id: "squat" })).count).toBe(3);
  const after = JSON.stringify([...host.kv]);
  expect(await run("workouts.copy.restore.v1", { id })).toEqual({ added: 0, message: "What can be read in it is here already. 1 more cannot be read." });
  expect(JSON.stringify([...host.kv])).toBe(after);
  expect(host.kv.get(`${MONTH}${AT}`)).toEqual(copy);
  expect((await list())[0]?.back).toBe(0);
});

it("knows a workout that was moved to another month since", async () => {
  again({ [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1)] }, "month:2026-11": { v: 1, items: [{ ...workout("a", 1), date: "2026-11-30" }] } });
  expect((await list())[0]?.back).toBe(0);
  expect((await run("workouts.copy.restore.v1", { id: `month:2026-12:${AT}` })).added).toBe(0);
  expect(host.kv.has("month:2026-12")).toBe(false);
});

it("does not double a workout that was deleted since when that delete is undone too", async () => {
  again({ exercises: { v: 1, items: [{ id: "squat", name: "Squat", kind: "weight" }] }, [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1), workout("b", 2)] }, "month:2026-12": { v: 1, items: [workout("a", 1), workout("b", 2)] } });
  await run("workouts.delete.v1", { id: "a" });
  await run("workouts.exercise.delete.v1", { id: "squat" }); // “b” goes with it
  expect(await ids()).toEqual([]);
  expect((await run("workouts.copy.restore.v1", { id: `month:2026-12:${AT}` })).message).toBe("Brought back 2 workouts.");
  await run("workouts.restore.v1", { id: "squat" });
  await refused("workouts.restore.v1", { id: "a" });
  expect(await ids()).toEqual(["b", "a"]);
});

it("brings back exercises and plans, and tells two exercises of one name apart", async () => {
  again({
    exercises: { v: 1, items: [{ id: "x_new", name: "Sled push", kind: "distance" }] },
    [`aside:exercises:${AT}`]: { v: 1, items: [{ id: "x_old", name: "Sled push", kind: "distance" }, { id: "x_2", name: "Dead hang", kind: "time" }] },
    [`aside:plans:${AT}`]: { v: 1, items: [{ id: "p_1", name: "Leg day", items: [{ ex: "squat", sets: 3 }] }] },
  });
  expect((await run("workouts.copy.restore.v1", { id: `exercises:${AT}` })).message).toBe("Brought back 2 exercises.");
  expect((await run("workouts.exercise.list.v1", {})).exercises.map((e) => `${e.id} ${e.name}`)).toEqual(["x_2 Dead hang", "x_new Sled push", "x_old Sled push (earlier)"]);
  expect((await run("workouts.copy.restore.v1", { id: `plans:${AT}` })).message).toBe("Brought back 1 plan.");
  expect((await run("workouts.plan.list.v1", {})).plans).toMatchObject([{ id: "p_1", exercises: [{ name: "Squat", sets: 3 }] }]);
});

it("names the exercises of a workout it brings back", async () => {
  again({ [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1, "x_old")] }, [`aside:exercises:${AT}`]: { v: 1, items: [{ id: "x_old", name: "Sled push", kind: "weight" }, null] } });
  await run("workouts.copy.restore.v1", { id: `month:2026-12:${AT}` });
  expect((await run("workouts.get.v1", { id: "a" })).workout.text).toBe("Sled push: 100 kg × 5");
});

it("leaves the workout under way alone, and brings the kept one back once there is none", async () => {
  // As a later version of Mini would meet it: what it keeps for this one can be read.
  await run("workouts.start.v1", {});
  const kept = structuredClone(host.kv.get("current"));
  again({ current: { ...kept as object, id: "c_new" }, [`aside:current:${AT}`]: kept });
  expect(await refused("workouts.copy.restore.v1", { id: `current:${AT}` })).toBe("Another workout is under way. Finish it first.");
  await run("workouts.discard.v1", {});
  expect((await run("workouts.copy.restore.v1", { id: `current:${AT}` })).message).toBe("Brought back 1 workout.");
  expect((await run("workouts.current.get.v1", {})).current?.id).toBe((kept as { id: string }).id);
});

it("changes nothing when a copy cannot be read, and gives it as a file as it was", async () => {
  const value = { v: 2, days: { "2026-12-01": "Squat 100 kg" } };
  again({ [`${MONTH}${AT}`]: value, "month:2026-12": { v: 1, items: [workout("n", 22)] } });
  const id = `month:2026-12:${AT}`;
  expect(await run("workouts.copy.restore.v1", { id })).toEqual({ added: 0, message: "This version of Mini cannot read it. A later one may." });
  expect(await ids()).toEqual(["n"]);
  const file = await run("workouts.copy.file.v1", { id });
  expect([file.name, JSON.parse(file.text)]).toEqual(["workouts-copy-2026-12.json", value]);
});

it("changes nothing at all when there is no room to save", async () => {
  again({ [`${MONTH}${AT}`]: { v: 1, items: [workout("a", 1)] }, "month:2026-12": { v: 1, items: [workout("n", 22)] } });
  const { ctx } = host, before = JSON.stringify([...host.kv]);
  const full = { ...ctx, cap: (c: string, op: string, args: unknown) => (/^(set|compareExchange)/.test(op) ? Promise.reject(Object.assign(new Error("database or disk is full"), { code: "internal" })) : ctx.cap(c, op, args)) } as typeof ctx;
  await expect(worker["workouts.copy.restore.v1"]({ id: `month:2026-12:${AT}` }, full)).rejects.toThrow("Mini could not save it, so nothing was brought back. The copy is still here.");
  expect(JSON.stringify([...host.kv])).toBe(before);
});

it("deletes a copy and only a copy", async () => {
  again({ [`${MONTH}${AT}`]: { v: 2 }, "month:2026-12": { v: 1, items: [workout("n", 22)] } });
  for (const id of ["", "month:2026-12", "setup", undefined]) expect(await refused("workouts.copy.delete.v1", { id })).toBe("That copy is not here any more.");
  expect((await run("workouts.copy.delete.v1", { id: `month:2026-12:${AT}` })).message).toBe("Deleted the copy: Workouts in December 2026.");
  expect([await list(), await ids()]).toEqual([[], ["n"]]);
});

it("brings back a copy that a save made, and what is damaged now is put aside before it is written over", async () => {
  again({ "month:2026-12": { v: 1, items: [workout("a", 1), workout("b", 2), { id: "c" }] } });
  await run("workouts.log.v1", { text: "ran 5 km" });
  const [copy] = await list();
  // Damaged once more, by something else.
  host.kv.set("month:2026-12", { v: 1, items: [workout("n", 22), "?"] });
  expect((await run("workouts.copy.restore.v1", { id: copy?.id ?? "" })).message).toBe("Brought back 2 workouts. 1 more cannot be read.");
  expect(await ids()).toEqual(["n", "b", "a"]);
  expect((await list()).map((c) => c.back)).toEqual([0, 0]);
});
