// How fuel use is shown: L/100 km, miles for a UK gallon, kWh/100 km or how far on one unit. What is written down never changes.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { economiesOf, economyText, type VehicleRow } from "../src/core";
import { lineWords } from "../src/over";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); };
beforeEach(start);
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
/** Three full tanks: 500 on 30, then 500 on 40. */
async function driven(x: Actions["vehicles.vehicle.v1"]["input"]): Promise<string> {
  const { id } = await run("vehicles.vehicle.v1", { name: "Golf", ...x });
  for (const [odometer, amount, day] of [[1000, 20, "2026-10-01"], [1500, 30, "2026-11-01"], [2000, 40, "2026-12-01"]] as const) await run("vehicles.fill.v1", { vehicle: id, odometer, amount, day, cost: 50 });
  return id;
}

it("begins with what is usual for the units and the money", () => {
  const first = (distance: VehicleRow["distance"], fuel: VehicleRow["fuel"], currency: string) => economyText(20, { distance, fuel, currency });
  expect([first("km", "l", "EUR"), first("km", "l", "PLN"), first("km", "l", "INR"), first("km", "l", "DKK")]).toEqual(["5 L/100 km", "5 L/100 km", "20 km/L", "20 km/L"]);
  expect([first("mi", "l", "GBP"), first("mi", "gal", "USD"), first("mi", "kwh", "USD"), first("km", "kwh", "EUR"), first("km", "kg", "EUR")]).toEqual(["90.9 mpg", "20 mi/gal", "20 mi/kWh", "5 kWh/100 km", "5 kg/100 km"]);
  expect(economiesOf({ distance: "mi", fuel: "gal", currency: "USD" })).toHaveLength(1);
});

describe("a car in euros", () => {
  it("says litres for 100 km in every answer, with less as less, and keeps the distance for each litre beside it", async () => {
    const id = await driven({ currency: "EUR" }), book = await run("vehicles.get.v1", {});
    expect(book).toMatchObject({ summary: expect.stringMatching(/^Golf: 7 L\/100 km, /), economy: 14.2857, economyText: "7 L/100 km", fills: [{ economy: 12.5, economyText: "8 L/100 km" }, { economyText: "6 L/100 km" }, {}] });
    expect(await run("vehicles.costs.v1", { year: 2026 })).toMatchObject({ answer: expect.stringContaining("It used 7 L/100 km."), economyText: "7 L/100 km" });
    expect(host.kv.get(id)).not.toHaveProperty("economy");
  });
  it("changes only how it is shown, and is taken back", async () => {
    const id = await driven({ currency: "EUR" }), fills = () => [...host.kv.entries()].filter(([k]) => k.startsWith("fill:")), was = structuredClone(fills());
    const done = await run("vehicles.vehicle.v1", { id, economy: "per_unit" });
    expect((await run("vehicles.get.v1", {})).economyText).toBe("14.3 km/L");
    expect(fills()).toEqual(was);
    await run("vehicles.restore.v1", { id: String(done.undo.input.id) });
    expect((await run("vehicles.get.v1", {})).economyText).toBe("7 L/100 km");
  });
  it("draws what each tank used, so a thirstier one stands higher", async () => {
    await driven({ currency: "EUR" });
    await run("vehicles.fill.v1", { odometer: 2500, amount: 25, day: "2026-12-20" });
    const { spanOf, EVERY } = await import("../src/over"), span = spanOf(await run("vehicles.get.v1", {}), EVERY, "2026-12-24");
    expect(span.economies.map((p) => p.value)).toEqual([expect.closeTo(6, 3), 8, 5]);
    expect(lineWords(span.economies, "2026-12-24", (n) => `${Math.round(n)}`)).toBe("5 last time. Lowest 5 on 20 Dec, highest 8 on 1 Dec.");
  });
});

it("counts UK gallons from litres, and says whose gallons they are", async () => {
  await driven({ currency: "GBP", distance: "mi" });
  expect(await run("vehicles.get.v1", {})).toMatchObject({ summary: expect.stringContaining("64.9 mpg (UK gallons)"), economyText: "64.9 mpg (UK gallons)" });
});

it("refuses a way that does not fit the units, by its name", async () => {
  await expect(host.run(worker, "vehicles.vehicle.v1", { name: "A", distance: "mi", fuel: "gal", currency: "USD", economy: "uk_mpg" })).rejects.toMatchObject({ code: "invalid_input", message: "economy for mi and gal is always per_unit." });
  await expect(host.run(worker, "vehicles.vehicle.v1", { name: "A", currency: "EUR", economy: "uk_mpg" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("one of per_100, per_unit") });
  // Chosen before the units were changed: it waits, and the likeliest stands in.
  const { id } = await run("vehicles.vehicle.v1", { name: "B", currency: "GBP", distance: "mi", economy: "uk_mpg" });
  expect((await run("vehicles.vehicle.v1", { id, distance: "km" })).text).toBe("B");
});

it("opens a vehicle kept until now, and leaves it as it was written", async () => {
  const stored = { v: 1, id: "car:old", name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR", at: 5 };
  host.kv.set("car:old", structuredClone(stored));
  expect((await run("vehicles.list.v1", {})).vehicles).toEqual([{ id: "car:old", name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR" }]);
  await run("vehicles.vehicle.v1", { id: "car:old", name: "Swift VXi" });
  expect(host.kv.get("car:old")).toEqual({ ...stored, name: "Swift VXi" });
});

it("goes into the file with its unit, and comes back out of it", async () => {
  await driven({ currency: "EUR", economy: "per_unit" });
  const { csv } = await run("vehicles.export.v1", {});
  expect(csv).toContain("Fuel use (km/L)");
  expect(csv).toMatch(/2026-12-01,2000,40,50,yes,no,,,,12.5/);
  restore(); start();
  await run("vehicles.import.v1", { text: csv });
  expect(await run("vehicles.get.v1", {})).toMatchObject({ vehicle: { currency: "EUR", economy: "per_unit" }, economyText: "14.3 km/L" });
});
