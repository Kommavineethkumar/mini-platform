import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(async () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); await host.run(worker, "bills.currency.set.v1", { currency: "INR" }); });
afterEach(() => restore());
const add = async (name: string, amount: number, next: string, x: object = {}) => (await host.run<{ bill: { id: string } }>(worker, "bills.add.v1", { name, amount, howOften: "1 month", next, ...x })).bill.id;
async function rows(from: string, to: string) {
  const out = await host.run<Actions["bills.payments.v1"]["output"]>(worker, "bills.payments.v1", { from, to });
  expect(misfit(out, manifest.actions.find((a) => a.id === "bills.payments.v1")?.output as unknown as Schema)).toBeNull();
  return { list: out.payments.map((p) => `${p.day} ${p.name} ${p.amount} ${p.state}`), sums: [out.paid, out.waiting, out.coming] };
}

describe("payments between two days", () => {
  it("says of each whether it is paid, waits or comes, with a sum of each", async () => {
    await add("Music", 119, "2026-12-24");
    await add("Rent", 25_000, "2026-12-28");
    // On the list since November, and not marked as paid since.
    host.clock.set(new Date(2026, 10, 20, 10));
    await add("Power", 900, "2026-11-20", { payMyself: true });
    host.clock.set(new Date(2026, 11, 24, 10));
    expect(await rows("2026-12-01", "2026-12-31")).toEqual({ list: ["2026-11-20 Power 900 waiting", "2026-12-20 Power 900 waiting", "2026-12-24 Music 119 paid", "2026-12-28 Rent 25000 coming"], sums: [119, 1800, 25_000] });
    // What still waits belongs to now, not to the month it was missed in or to a month to come.
    expect((await rows("2027-01-01", "2027-01-31")).sums).toEqual([0, 0, 26_019]);
  });
  it("counts one paid by hand on the day it was paid, once, also before its own day", async () => {
    const id = await add("Rent", 25_000, "2026-12-01", { payMyself: true });
    await host.run(worker, "bills.paid.v1", { id });
    await host.run(worker, "bills.paid.v1", { id });
    expect((await rows("2026-12-01", "2026-12-31")).list).toEqual(["2026-12-24 Rent 25000 paid", "2026-12-24 Rent 25000 paid"]);
    expect((await rows("2027-01-01", "2027-01-31")).list).toEqual([]);
  });
  it("leaves out what is free, and what a cancelled bill no longer asks for", async () => {
    await add("Trial", 499, "2027-01-05", { freeTrial: true });
    const id = await add("Gym", 1500, "2026-12-10", { payMyself: true });
    await host.run(worker, "bills.cancel.v1", { id });
    expect((await rows("2026-12-01", "2026-12-31")).list).toEqual([]);
  });
  it.each([[{}, "from and to are days written like 2026-12-03."], [{ from: "2026-12-02", to: "2026-12-01" }, "from is after to."], [{ from: "2025-01-01", to: "2026-12-01" }, "Ask for at most 400 days at once."]])("refuses %j", async (input, words) => { await expect(host.run(worker, "bills.payments.v1", input)).rejects.toThrow(words); });
});
