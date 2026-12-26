// What is kept here and cannot be read, cut short or written by a newer Car and bike, is the person's all the same.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const kept = (key: string) => host.kv.get(key) as Record<string, unknown>;

it("a deleted vehicle whose way back lost its date is not cleared away with everything written down about it", async () => {
  const { id } = await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
  await run("vehicles.fill.v1", { odometer: 1000, amount: 30 });
  await run("vehicles.work.v1", { what: "Service" });
  const gone = await run("vehicles.delete.v1", { id }), bin = String(gone.undo.input.id);
  host.kv.set(bin, { ...kept(bin), at: null });
  await run("vehicles.vehicle.v1", { name: "Activa" });
  expect([...host.kv.keys()].filter((k) => /^(fill|work):/.test(k))).toHaveLength(2);
  await run("vehicles.restore.v1", { id: bin });
  expect((await run("vehicles.get.v1", { vehicle: "Swift" })).fills).toHaveLength(1);
});

it("a change keeps what cannot be read beside what was changed, and the way back still works", async () => {
  const { id: car } = await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
  const { id } = await run("vehicles.fill.v1", { odometer: 1000, amount: 30 });
  const { id: work } = await run("vehicles.work.v1", { what: "Service", odometer: 900, day: "yesterday" });
  const was = { ...kept(id), cost: "3000.50", station: "Shell, MG Road" };
  host.kv.set(id, was);
  host.kv.set(work, { ...kept(work), cost: { paid: 900 }, garage: "Ravi" });
  host.kv.set(car, { ...kept(car), plate: "TS 09 AB 1234" });
  const c = await run("vehicles.fill.v1", { id, amount: 31, without: ["cost"] });
  expect(kept(id)).toEqual({ ...was, amount: 31 });
  await run("vehicles.work.v1", { id: work, what: "Big service" });
  expect(kept(work)).toMatchObject({ what: "Big service", cost: { paid: 900 }, garage: "Ravi" });
  await run("vehicles.vehicle.v1", { id: car, name: "Swift VXI" });
  expect(kept(car)).toMatchObject({ name: "Swift VXI", plate: "TS 09 AB 1234" });
  await run("vehicles.restore.v1", { id: String(c.undo?.input.id) });
  expect(kept(id)).toEqual(was);
  // One that is given a value takes it.
  await run("vehicles.fill.v1", { id, cost: 3100 });
  expect((await run("vehicles.get.v1", {})).fills[0]?.cost).toBe(3100);
});

it("a way back that cannot be read says so and stays", async () => {
  host.kv.set("bin:x", { v: 2, at: Date.now() });
  await expect(run("vehicles.restore.v1", { id: "bin:x" })).rejects.toThrow("could not be read. Nothing was changed");
  expect(kept("bin:x")).toBeTruthy();
});

it("an import that stopped halfway can be taken back, or finished without anything twice", async () => {
  const rows = Array.from({ length: 900 }, (_, i) => `${new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)},${i * 3},10`).join("\n"), text = `Date,Odometer,Litres\n${rows}\n`;
  const { id: car } = await run("vehicles.vehicle.v1", { name: "Swift", currency: "INR" });
  await run("vehicles.work.v1", { what: "Wash" });
  const set = host.kv.set.bind(host.kv);
  let writes = 0;
  host.kv.set = ((k: string, v: unknown) => { if (k.startsWith("fill:") && ++writes > 400) throw new Error("disk full"); return set(k, v); }) as typeof host.kv.set;
  await expect(run("vehicles.import.v1", { text, vehicle: car, name: "old.csv" })).rejects.toThrow();
  host.kv.set = set;
  const half = [...host.kv.keys()].filter((k) => k.startsWith("fill:")).length;
  expect(half).toBeGreaterThan(0);
  expect(half).toBeLessThan(900);
  const { last } = await run("vehicles.import.last.v1", {});
  expect(last?.name).toBe("old.csv");
  expect((await run("vehicles.import.v1", { text, vehicle: car })).added).toBe(900 - half);
  expect((await run("vehicles.get.v1", {})).fills).toHaveLength(900);
  await run("vehicles.import.undo.v1", { id: String(last?.id) });
  expect((await run("vehicles.get.v1", {})).fills).toHaveLength(900 - half);
  expect((await run("vehicles.get.v1", {})).works).toHaveLength(1);
});
