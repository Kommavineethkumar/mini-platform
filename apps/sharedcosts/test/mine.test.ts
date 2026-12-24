import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = (action: keyof Actions & string, input: object) => host.run(worker, action, input as never) as Promise<{ group: { id: string } }>;
async function mine(from = "2026-12-01", to = "2026-12-31") {
  const out = await host.run(worker, "sharedcosts.mine.v1", { from, to }) as Actions["sharedcosts.mine.v1"]["output"];
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === "sharedcosts.mine.v1")?.output)).toBeNull();
  return out;
}

describe("my own part between two days", () => {
  it("is what I paid and what is mine of it, in every group and each currency by itself", async () => {
    const goa = (await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana", "Ben"], currency: "INR" })).group.id, rome = (await run("sharedcosts.group.add.v1", { name: "Rome", people: ["Ana"], currency: "EUR" })).group.id;
    await run("sharedcosts.cost.add.v1", { group: goa, what: "Dinner", amount: 900, date: "2026-12-03" });
    await run("sharedcosts.cost.add.v1", { group: goa, what: "Taxi", amount: 300, date: "2026-12-04", paidBy: "Ana" });
    await run("sharedcosts.cost.add.v1", { group: goa, what: "Boat", amount: 300, date: "2026-11-30" });
    await run("sharedcosts.cost.add.v1", { group: goa, what: "Theirs", amount: 100, date: "2026-12-05", paidBy: "Ana", for: ["Ana", "Ben"] });
    await run("sharedcosts.cost.add.v1", { group: rome, what: "Pizza", amount: 30, date: "2026-12-06" });
    await run("sharedcosts.payment.add.v1", { group: goa, from: "Ben", to: "Me", amount: 100, date: "2026-12-07" });
    // Put away, and paid all the same.
    await run("sharedcosts.group.update.v1", { group: rome, archived: true });
    const out = await mine();
    expect(out.lines.map((l) => [l.what, l.kind, l.paid, l.part, l.currency, l.person])).toEqual([["Ben paid you", "payment", 0, 100, "INR", "Ben"], ["Pizza", "cost", 30, 15, "EUR", undefined], ["Taxi", "cost", 0, 100, "INR", undefined], ["Dinner", "cost", 900, 300, "INR", undefined]]);
    expect(out.sums).toEqual(expect.arrayContaining([{ currency: "INR", paid: 900, part: 400 }, { currency: "EUR", paid: 30, part: 15 }]));
    expect((await mine("2026-10-01", "2026-10-31"))).toEqual({ lines: [], sums: [], leftOut: [] });
  });
  it("asks for days that make sense", async () => {
    await expect(mine("2026-12-31", "2026-12-01")).rejects.toThrow("from is after to.");
    await expect(mine("December")).rejects.toThrow("from and to are days written like 2026-12-03.");
    await expect(mine("2024-01-01")).rejects.toThrow("Ask for at most 400 days at once.");
  });
});
