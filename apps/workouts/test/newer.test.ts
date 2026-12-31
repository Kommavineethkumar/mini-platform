// What a newer Workouts wrote and this one does not know is the person's all the same: a change beside it leaves it as it is, and one
// that would let go of it puts a copy aside first.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const MONTH = "month:2026-12";
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv: { setup: { v: 1, weight: "kg", distance: "km", rest: 0 } } }); restore = host.clock.install(); });
afterEach(() => restore());
const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => { host.clock.advance(1000); return await host.run(worker, action, input) as Awaited<Actions[K]["output"]>; };
type Row = Record<string, unknown> & { id: string };
const rows = (key: string) => (host.kv.get(key) as { items: Row[] }).items;
const put = (key: string, id: string, more: (r: Row) => Row) => { const v = host.kv.get(key) as { items: Row[] }, items = v.items.map((r) => (r.id === id ? more(r) : r)); host.kv.set(key, { ...v, items }); return structuredClone(items.find((r) => r.id === id)); };
const copies = (key: string) => [...host.kv].filter(([k]) => k.startsWith(`aside:${key}:`)).map(([, v]) => v as { items: Row[] });
const log = async (text: string) => (await run("workouts.log.v1", { text })).workout.id;

it("a workout written down beside it leaves another one of that month as it was", async () => {
  const id = await log("Squat 3x5 100 kg");
  const was = put(MONTH, id, (r) => ({ ...r, gym: "City gym", items: (r.items as Record<string, unknown>[]).map((i) => ({ ...i, tempo: "3-1-1", s: [...i.s as unknown[], { hold: 30 }] })) }));
  await log("Row 3x8 60 kg");
  expect(rows(MONTH)).toHaveLength(2);
  expect(rows(MONTH).find((r) => r.id === id)).toEqual(was);
  expect(copies(MONTH)).toEqual([]);
});

it("deleting the workout itself keeps a copy of what Undo cannot bring back", async () => {
  const id = await log("Squat 3x5 100 kg");
  const was = put(MONTH, id, (r) => ({ ...r, gym: "City gym" }));
  await run("workouts.delete.v1", { id });
  expect(copies(MONTH).map((c) => c.items)).toEqual([[was]]);
});

it("your settings and exercises keep what is not known here when a workout is written down", async () => {
  await log("Squat 3x5 100 kg");
  const ex = rows("exercises")[0]?.id ?? "", was = put("exercises", ex, (r) => ({ ...r, muscles: ["legs"] }));
  host.kv.set("setup", { ...host.kv.get("setup") as object, theme: "dark" });
  await log("Row 3x8 60 kg");
  expect(rows("exercises").find((r) => r.id === ex)).toEqual(was);
  expect(host.kv.get("setup")).toMatchObject({ theme: "dark" });
});

it("the workout under way is put aside once before a number typed here writes over what is not known", async () => {
  await run("workouts.start.v1", {});
  const was = { ...host.kv.get("current") as object, playlist: "Slow mornings" };
  host.kv.set("current", structuredClone(was));
  await log("Row 3x8 60 kg");
  expect(host.kv.get("current")).toEqual(was);
  for (const note of ["a", "ab"]) { const { current } = await run("workouts.current.get.v1", {}); if (current) await run("workouts.current.save.v1", { current: { ...current, note } }); }
  expect(host.kv.get("current")).toMatchObject({ note: "ab" });
  expect(copies("current")).toEqual([was]);
});
