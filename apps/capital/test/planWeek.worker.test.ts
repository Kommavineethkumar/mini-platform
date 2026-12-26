// capital.week.arrange.v1 and what backlog items keep since: all of it or nothing, two hours that change places, and old items as they were.
import type { WorkerCtx } from "@mini/sdk/worker";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";

let store: Map<string, unknown>, events: object[] | null;
const ctx = {
  actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({ events }),
  async cap(name: string, op: string, a: { key: string; value?: unknown; prefix?: string }) {
    if (name === "actions.invoke") return { actions: events ? [{ id: "schedule.events.list.v1" }] : [] };
    switch (op.replace(/Guarded$/, "")) {
      case "get": return { value: structuredClone(store.get(a.key) ?? null) };
      case "set": store.set(a.key, structuredClone(a.value)); return {};
      case "delete": store.delete(a.key); return {};
      case "list": return { keys: [...store.keys()].filter(k => k.startsWith(a.prefix ?? "")) };
      default: throw new Error(op);
    }
  },
} as unknown as WorkerCtx;
const run = (action: string, input: object = {}) => (worker as unknown as Record<string, (i: object, c: WorkerCtx) => Promise<any>>)[action]?.(input, ctx);
const plan = async (intention: string, date: string, startTime: string) => (await run("capital.hour.plan.v1", { intention, date, startTime, category: "Learning", workMode: "human" })).hour.id as string;
const add = async (title: string, more: object = {}) => (await run("capital.backlog.add.v1", { title, category: "Learning", energy: "Low", minutes: 120, ...more })).item;
const rows = async () => (await run("capital.hour.list.v1")).hours.map((h: any) => `${h.date} ${h.startTime} ${h.intention}`).sort();
const WED = "2026-12-23", THU = "2026-12-24";
beforeEach(() => { store = new Map(); events = []; vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 0) }); });
afterEach(() => vi.useRealTimers());

it("plans items and swaps hours in one change with one way back", async () => {
  const a = await plan("A", WED, "09:00"), b = await plan("B", THU, "14:00"), item = await add("Write"), was = await rows();
  const done = await run("capital.week.arrange.v1", { put: [{ item: item.id, date: WED }, { item: item.id, date: WED }], move: [{ hour: a, date: THU, startTime: "14:00" }, { hour: b, date: WED, startTime: "09:00" }] });
  expect(done).toMatchObject({ planned: 2, moved: 2, scheduleRead: true });
  expect(await rows()).toEqual([`${WED} 09:00 B`, `${WED} 10:00 Write`, `${WED} 11:00 Write`, `${THU} 14:00 A`]);
  expect(done.hours[0].backlogId).toBe(item.id);
  await run(done.undo.action, done.undo.input);
  expect(await rows()).toEqual(was);
});

it("changes nothing when one of them cannot go there, unless told to keep both", async () => {
  const a = await plan("A", WED, "09:00"), item = await add("Write"), was = await rows();
  events = [{ title: "Private lunch", start: `${THU}T12:00`, end: `${THU}T13:00`, mine: true }];
  const both = { put: [{ item: item.id, date: WED, startTime: "10:00" }, { item: item.id, date: THU, startTime: "12:00" }] };
  // What Schedule has there is never named.
  await expect(run("capital.week.arrange.v1", both)).rejects.toThrow(/^Something is on the schedule then: 12:00 on 2026-12-24/);
  for (const bad of [{}, { put: [{ item: "none", date: WED }] }, { move: [{ hour: a, date: "2026-12-21" }] }, { move: [{ hour: a, date: THU }, { hour: a, date: WED }] }, { move: [{ hour: a, date: THU, expectedUpdatedAt: "other" }] }, { put: "x" }, { put: [{ item: item.id, date: "2026-02-31" }] }])
    await expect(run("capital.week.arrange.v1", bad)).rejects.toThrow();
  expect(await rows()).toEqual(was);
  expect(await run("capital.week.arrange.v1", { ...both, anyway: true })).toMatchObject({ planned: 2 });
  events = null;
  expect(await run("capital.week.arrange.v1", { move: [{ hour: a, date: THU }] })).toMatchObject({ moved: 1, scheduleRead: false });
});

it("keeps how much an item matters and its date, and leaves an item without them as it was", async () => {
  const old = await add("Old"), item = await add("New", { importance: "High", due: WED });
  expect("importance" in old || "due" in old).toBe(false);
  expect(item).toMatchObject({ importance: "High", due: WED });
  expect((await run("capital.backlog.update.v1", { id: item.id, importance: "", due: "" })).item).toMatchObject({ importance: "", due: "", title: "New" });
  await expect(run("capital.backlog.update.v1", { id: item.id, due: "soon" })).rejects.toThrow("YYYY-MM-DD");
  await expect(run("capital.backlog.add.v1", { title: "x", category: "Learning", energy: "Low", minutes: 60, importance: "Huge" })).rejects.toThrow();
  // An hour planned for an item says so, and a backup brings all of it back.
  await run("capital.hour.plan.v1", { intention: "New", date: WED, startTime: "09:00", category: "Learning", workMode: "human", item: item.id });
  const backup = await run("capital.backup.export.v1");
  store = new Map();
  await run("capital.backup.import.v1", { backup });
  expect((await run("capital.hour.list.v1")).hours[0].backlogId).toBe(item.id);
  expect((await run("capital.backlog.list.v1")).backlog).toHaveLength(2);
});
