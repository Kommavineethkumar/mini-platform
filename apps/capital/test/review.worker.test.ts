// The actions behind week reviews, over a store in memory.
import type { WorkerCtx } from "@mini/sdk/worker";
import { homeOf } from "@mini/types/region";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";

const FROM = "2026-12-14", place = globalThis as { miniHome?: unknown };
// A week that begins on Monday, wherever the test runs.
beforeEach(() => { place.miniHome = homeOf({ country: "GB" }); });
afterEach(() => { delete place.miniHome; vi.useRealTimers(); });
type Answer = { review?: Record<string, unknown>; undo?: { action: string; input: Record<string, unknown> } | null; reviews?: Record<string, unknown>[]; declined?: string[] };
function host(kind: "user" | "agent" = "user") {
  const store = new Map<string, unknown>();
  const ctx = {
    actor: { kind }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_c: string, op: string, a: { key: string; prefix: string; value?: unknown }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(a.key) ?? null) };
        case "set": store.set(a.key, structuredClone(a.value)); return {};
        case "delete": store.delete(a.key); return {};
        default: return { entries: [...store].filter(([k]) => k.startsWith(a.prefix)).map(([key, value]) => ({ key, value })) };
      }
    },
  } as unknown as WorkerCtx;
  const actions = worker as unknown as Record<string, (input: object, ctx: WorkerCtx) => Promise<Answer>>;
  const run = async (name: string, input: object = {}): Promise<Answer> => { const action = actions[name.startsWith("capital.") ? name : `capital.${name}.v1`]; if (!action) throw new Error(`Missing ${name}`); return action(input, ctx); };
  const back = (a: Answer) => { if (!a.undo) throw new Error("No way back"); return run(a.undo.action, a.undo.input); };
  return { store, run, back };
}

it("keeps what is written, says only what a change touched, and takes each change back", async () => {
  const { store, run, back } = host("agent");
  const first = await run("review.save", { from: FROM, well: "Shipped" });
  const second = await run("review.save", { from: FROM, change: "Start earlier", finished: true });
  expect(second.review).toMatchObject({ from: FROM, well: "Shipped", change: "Start earlier", finished: true });
  expect((await run("review.save", { from: FROM, well: "Shipped" })).undo).toBeNull();
  await back(second);
  expect((await run("review.list")).reviews).toMatchObject([{ well: "Shipped", change: "", finished: false }]);
  await back(first);
  expect(store.size).toBe(0);
});
it("does not take back over words that came after", async () => {
  const { run, back } = host();
  await run("review.save", { from: FROM, well: "One" });
  const two = await run("review.save", { from: FROM, well: "Two" });
  await run("review.save", { from: FROM, blocked: "Meetings" });
  await back(two);
  expect((await run("review.list")).reviews).toMatchObject([{ well: "One", blocked: "Meetings" }]);
  await expect(back(two)).rejects.toMatchObject({ code: "conflict" });
});
it("deletes a review and puts it back whole, however long it is", async () => {
  const { run, back } = host();
  const words = "ம".repeat(4000);
  await run("review.save", { from: FROM, well: words, blocked: words, change: words, finished: true, carried: [{ title: "Draft", to: "backlog" }] });
  const gone = await run("review.delete", { from: FROM });
  expect((await run("review.list")).reviews).toEqual([]);
  await back(gone);
  expect((await run("review.list")).reviews).toMatchObject([{ well: words, change: words, finished: true, carried: [{ title: "Draft", to: "backlog" }] }]);
  await expect(run("review.delete", { from: "2026-01-05" })).rejects.toMatchObject({ code: "not_found" });
});
it("remembers a week nobody wants to review without calling it one", async () => {
  const { run } = host();
  await run("review.save", { from: FROM, declined: true });
  expect(await run("review.list")).toEqual({ reviews: [], declined: [FROM] });
});
it("answers one week with its hours, and refuses what is not one", async () => {
  const { store, run } = host("agent");
  store.set("capital.hours.a", { id: "a", date: FROM, startTime: "09:00", intention: "Write", category: "Learning", status: "completed", score: 4 });
  store.set("capital.hours.b", { id: "b", date: "2026-12-15", startTime: "09:00", intention: "Call", category: "Learning", status: "planned" });
  expect(await run("review.week", { from: FROM })).toMatchObject({ to: "2026-12-20", closed: 1, closedBefore: 0, averageValue: 4, categories: [{ category: "Learning", hours: 1, before: 0 }], open: [{ id: "b" }], review: null });
  for (const bad of [{ from: "" }, { from: "2026-02-30" }]) await expect(run("review.week", bad)).rejects.toMatchObject({ code: "invalid_input" });
  await expect(run("review.save", { from: FROM })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(run("review.save", { from: FROM, well: "x".repeat(4001) })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(run("review.save", { from: FROM, well: "x", expectedWorkspace: "other" })).rejects.toMatchObject({ code: "conflict" });
});
it("goes with a backup, comes back from one, and leaves an older backup as it was", async () => {
  const one = host(), two = host();
  await one.run("review.save", { from: FROM, well: "Shipped", finished: true });
  const backup = await one.run("backup.export");
  const added = await two.run("backup.import", { backup, batch: "b", name: "x.json" });
  expect(added).toMatchObject({ imported: { reviews: 1 } });
  expect((await two.run("review.list")).reviews).toMatchObject([{ from: FROM, well: "Shipped", finished: true }]);
  await two.back(added);
  expect((await two.run("review.list")).reviews).toEqual([]);
  expect(await two.run("backup.import", { backup: { version: 1, hours: [], backlog: [], tasks: [] } })).toMatchObject({ imported: { reviews: 0 } });
  await expect(two.run("backup.import", { backup: { version: 1, hours: [], backlog: [], tasks: [], reviews: [{}] } })).rejects.toMatchObject({ code: "invalid_input" });
});

it("takes any day of the week from the Agent, and without one means the week worth looking back on", async () => {
  const { store, run } = host("agent"), hour = (id: string, date: string) => store.set(`capital.hours.${id}`, { id, date, startTime: "09:00", intention: id, category: "Learning", status: "completed" });
  hour("a", "2026-12-15"); hour("b", "2026-12-22");
  expect(await run("review.week", { from: "2026-12-18" })).toMatchObject({ from: FROM, closed: 1 });
  expect((await run("review.save", { from: "2026-12-20", well: "Shipped" })).review).toMatchObject({ from: FROM });
  await run("review.save", { from: FROM, finished: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  // Early in a week: the one before, while it was not reviewed yet. This one from its last working day on.
  vi.setSystemTime(new Date("2026-12-28T10:00:00")); expect(await run("review.week")).toMatchObject({ from: "2026-12-21", closed: 1 });
  vi.setSystemTime(new Date("2026-12-25T17:00:00")); expect(await run("review.week")).toMatchObject({ from: "2026-12-21" });
  vi.setSystemTime(new Date("2026-12-21T10:00:00")); expect(await run("review.week")).toMatchObject({ from: "2026-12-21" });
});
