// Working an hour: what is kept on it, the block Focus has for it, and what begins after it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import type { Row } from "../src/core";
import { hourLines } from "../src/history";
import worker from "../src/worker";
import { clockLeft, fromSteps, isOn, leftOf, lengthNow, nextAfter, readSteps, readTimer, runsInto, shortTime, spentOn, stepsWords, workFromParams } from "../src/work/workModel";

const MIN = 60_000, NOW = new Date("2026-12-26T16:20:00").getTime();
const session = (o: object = {}) => ({ session: { title: "Write", linkedHourId: "h1", startedAt: "2026-12-26T16:00:00.000Z", endsAt: new Date(NOW + 10 * MIN).toISOString(), durationMin: 30, status: "active", ...o } });

describe("the block of Focus", () => {
  it("runs, is paused, ran out, was finished early or was stopped", () => {
    const t = readTimer(session());
    expect(t).toMatchObject({ hourId: "h1", state: "running", minutes: 30 });
    if (!t) throw new Error("no timer");
    expect(leftOf(t, NOW)).toBe(10 * MIN);
    // A clock that was set back a day adds nothing, and one past the end leaves nothing.
    expect(leftOf(t, NOW - 86_400_000)).toBe(30 * MIN);
    expect(leftOf(t, NOW + 86_400_000)).toBe(0);
    const paused = readTimer(session({ status: "paused", remainingMs: 5 * MIN }));
    expect(paused && leftOf(paused, NOW + 86_400_000)).toBe(5 * MIN);
    const state = (o: object) => readTimer(session(o))?.state, ends = session().session.endsAt;
    expect([state({ status: "completed", completedAt: ends }), state({ status: "completed", completedAt: new Date(NOW).toISOString() }), state({ status: "completed", completedAt: ends, remainingMs: 1000 }), state({ status: "cancelled" })]).toEqual(["over", "finished", "finished", "stopped"]);
    expect(isOn(readTimer(session({ status: "completed", completedAt: ends })))).toBe(false);
  });
  it("is none when there is none, or it cannot be read", () => expect([null, {}, { session: {} }, session({ endsAt: "soon" }), session({ durationMin: 0 })].map(readTimer)).toEqual([null, null, null, null, null]));
  it("adds up what was for the hour", () => {
    const d = (linkedHourId: string, focusedMin: unknown) => ({ linkedHourId, focusedMin });
    expect(spentOn({ digests: [d("h1", 25), d("h2", 50), d("h1", 12), d("h1", "x")] }, "h1")).toEqual({ minutes: 37, times: 2 });
    expect(spentOn({ digests: [d("h2", 50)] }, "h1")).toBeNull();
    expect(spentOn(null, "h1")).toBeNull();
  });
  it("says a time in few words", () => expect([clockLeft(65_000), clockLeft(3_670_000), clockLeft(200), shortTime(45), shortTime(60), shortTime(70)]).toEqual(["1:05", "1:01:10", "0:01", "45 min", "1 h", "1 h 10 min"]));
});

describe("what begins after it", () => {
  const h = (id: string, startTime: string, o: object = {}): Row => ({ id, date: "2026-12-26", startTime, intention: id, status: "planned", ...o });
  it("is the soonest of the other hours and the events, and sets how long there is", () => {
    const hours = [h("h1", "16:00"), h("done", "16:30", { status: "completed" }), h("call", "17:00"), h("past", "15:00")];
    expect(nextAfter("h1", hours, [], NOW)?.name).toBe("call");
    expect(lengthNow(nextAfter("h1", hours, [], NOW), NOW)).toBe(40);
    expect(nextAfter("h1", hours, [{ title: "Standup", start: NOW + 25 * MIN, end: NOW + 40 * MIN }], NOW)).toEqual({ name: "Standup", at: NOW + 25 * MIN });
    // Too little to start on: a full hour, and the page says what it runs into.
    const soon = nextAfter("h1", [h("call", "16:25")], [], NOW);
    expect(lengthNow(soon, NOW)).toBe(60);
    expect(runsInto(soon, NOW + 60 * MIN)?.name).toBe("call");
    expect(runsInto(soon, NOW + 5 * MIN)).toBeNull();
    expect(lengthNow(null, NOW)).toBe(60);
  });
});

it("keeps steps that can be read, each with an id of its own", () => {
  expect(readSteps([{ id: "a", text: " One\nstep " }, { id: "a", text: "Two", done: true }, { text: "" }, 4])).toEqual([{ id: "a", text: "One step", done: false }, { id: "s2-1", text: "Two", done: true }]);
  const steps = [{ id: "a", text: "Outline", done: true }, { id: "b", text: "Pictures" }], hour: Row = { id: "h", steps, spentMinutes: 70, notes: "Slow", status: "completed", intention: "Write" };
  expect(stepsWords(steps)).toBe("Done: Outline. Not done: Pictures");
  expect(fromSteps(hour)).toEqual({ output: "Outline", followUp: "Pictures" });
  expect(fromSteps({ ...hour, expectedOutput: "A draft" }).output).toBe("A draft");
  expect(hourLines(hour, "").map(l => `${l.name}: ${l.text}`)).toEqual(["Notes: Slow", "Time spent: 1 h 10 min", "Steps: Done: Outline. Not done: Pictures"]);
  expect([workFromParams({ workHourId: "h" }), workFromParams({ work: true }), workFromParams({ closeHourId: "h" })]).toEqual([{ id: "h" }, { id: null }, null]);
});

it("writes steps, notes and the time spent through its actions, and takes them back", async () => {
  const store = new Map<string, unknown>();
  const ctx = { actor: { kind: "agent" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}), async cap(_c: string, op: string, a: { key: string; prefix: string; value?: unknown }) {
    switch (op.replace(/Guarded$/, "")) { case "get": return { value: structuredClone(store.get(a.key) ?? null) }; case "set": store.set(a.key, structuredClone(a.value)); return {}; case "delete": store.delete(a.key); return {}; default: return { entries: [...store].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) }; }
  } } as unknown as WorkerCtx;
  // biome-ignore lint/suspicious/noExplicitAny: answers of many shapes, checked field by field.
  const run = (name: string, input: object): Promise<any> => (worker as any)[name.includes(".v1") ? name : `capital.${name}.v1`](input, ctx);
  const { hour } = await run("hour.plan", { intention: "Write", category: "Learning", workMode: "human", date: "2026-12-26", startTime: "09:00" });
  const wrote = await run("hour.update", { id: hour.id, steps: [{ text: "Outline", done: true }], notes: "Slow" });
  expect(wrote.hour).toMatchObject({ notes: "Slow", steps: [{ id: "s1", text: "Outline", done: true }], intention: "Write" });
  await run(wrote.undo.action, wrote.undo.input);
  expect((await run("hour.list", {})).hours[0].steps).toBeUndefined();
  await expect(run("hour.update", { id: hour.id, steps: [{ text: " " }] })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(run("hour.update", { id: hour.id, notes: "x".repeat(4001) })).rejects.toMatchObject({ code: "invalid_input" });
  await run("hour.update", { id: hour.id, steps: [{ text: "Outline" }] });
  const close = { id: hour.id, actualActivity: "Wrote", score: 4, focus: 4, energy: "Medium", interruptions: 0 };
  await expect(run("hour.close", { ...close, spentMinutes: -1 })).rejects.toMatchObject({ code: "invalid_input" });
  expect((await run("hour.close", { ...close, spentMinutes: 37 })).hour).toMatchObject({ spentMinutes: 37, steps: [{ text: "Outline" }], status: "completed" });
});
