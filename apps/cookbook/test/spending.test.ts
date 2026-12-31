// What a shop came to, written into the real Spending beside Cookbook.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readTotals, THINGS_MAX, TOTALS_MAX, totalsOut, withoutThing } from "../src/shopTotals";
import type { Actions, Undo } from "../src/worker";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { mismatch } from "./schema";

let host: TestHost, spending: ReturnType<typeof spendingBeside>, restore: () => void;
const start = (currency = "EUR"): void => { spending = spendingBeside(currency); host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions }); };
beforeEach(() => { start(); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const put = (more: Partial<Actions["cookbook.spending.set.v1"]["input"]> = {}) => run("cookbook.spending.set.v1", { key: "shop_1", amount: 42.5, currency: "EUR", items: ["a", "b"], ...more });
const back = (undo: Undo | undefined) => run(undo?.action as "cookbook.spending.set.v1", undo?.input as never);
const counted = (): string[] => readTotals(host.kv.get("spent")).flatMap((t) => t.ids);

describe("what the shop came to", () => {
  it("is in Spending as groceries of today, once however often it is asked for, and Undo takes it out", async () => {
    const r = await put();
    expect(r.message).toBe("€42.50 for groceries is in Spending.");
    await put();
    expect(await spending.rows()).toEqual(["2026-12-24 Groceries 42.5 EUR Food"]);
    expect(counted()).toEqual(["a", "b"]);
    expect(r.undo?.title).toBe("Take €42.50 for groceries out of Spending");
    expect((await back(r.undo)).message).toBe("It is taken out of Spending.");
    expect([await spending.rows(), host.kv.has("spent")]).toEqual([[], false]);
    expect((await back(r.undo)).message).toBe("It is not in Spending any more.");
  });
  it("goes into a category the person named so", async () => {
    await spending.run("spending.category.save.v1", { name: "Groceries" });
    await put();
    expect(await spending.rows()).toEqual(["2026-12-24 Groceries 42.5 EUR Groceries"]);
  });
  it("is written once when the answer was lost, and is what the person made of it when they press again", async () => {
    spending.app.loses = true;
    await expect(put()).rejects.toThrow("Spending did not answer.");
    spending.app.loses = false;
    expect((await put({ amount: 40 })).message).toBe("€40 for groceries is in Spending.");
    expect(await spending.rows()).toEqual(["2026-12-24 Groceries 40 EUR Food"]);
  });
  it("stays when the person changed it in Spending", async () => {
    const r = await put(), [e] = await spending.entries();
    await spending.run("spending.update.v1", { id: e?.id, amount: 50 });
    await expect(back(r.undo)).rejects.toThrow("It stays in Spending, because you changed it there.");
    expect([await spending.rows(), counted()]).toEqual([["2026-12-24 Groceries 50 EUR Food"], ["a", "b"]]);
    await expect(put({ amount: 41 })).rejects.toThrow("This shop is in Spending already, and you changed it there, so it stays as it is.");
  });
  it("says plainly that Spending is away, and writes nothing down", async () => {
    spending.app.on = false;
    const why = "Spending is not installed here, or it is turned off.";
    expect(await run("cookbook.spending.state.v1", {})).toEqual({ ready: false, why });
    await expect(put()).rejects.toThrow(why);
    expect(host.kv.has("spent")).toBe(false);
  });
  it("counts in Spending's currency, whatever Cookbook would take", async () => {
    start("JPY");
    expect(await run("cookbook.spending.state.v1", {})).toEqual({ ready: true, currency: "JPY" });
    await expect(put()).rejects.toThrow("Spending counts in another currency now. Nothing was written.");
    await expect(put({ currency: "JPY" })).rejects.toThrow("A cost is an amount above 0 with at most 0 decimals.");
    expect((await put({ currency: undefined, amount: 4200 })).message).toBe("¥4,200 for groceries is in Spending.");
    expect(await spending.rows()).toEqual(["2026-12-24 Groceries 4200 JPY Food"]);
  });
  it("refuses what is no total and writes nothing", async () => {
    for (const bad of [{ amount: 0 }, { amount: -3 }, { amount: 1.234 }, { amount: undefined }, { amount: "42" as unknown as number }, { key: "" }, { key: "a b" }, { currency: "euro" }, { items: "a" as unknown as string[] }, { items: Array.from({ length: THINGS_MAX + 1 }, String) }]) await expect(put(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: "invalid_input" });
    expect([await spending.rows(), host.kv.has("spent")]).toEqual([[], false]);
  });
  it("asks about a thing again once it was back on the list", async () => {
    const id = (await run("cookbook.shopping.add.v1", { text: "milk" })).added[0]?.id ?? "";
    await run("cookbook.shopping.tick.v1", { id });
    await put({ items: [id, "b"] });
    await run("cookbook.shopping.tick.v1", { id, ticked: false });
    expect(counted()).toEqual(["b"]);
  });
});

it("remembers the last totals, and reads nothing into what it cannot read", () => {
  const many = Array.from({ length: TOTALS_MAX + 5 }, (_, i) => ({ key: `k${i}`, ids: [`i${i}`] }));
  expect(readTotals(totalsOut(many))).toEqual(many.slice(5));
  for (const odd of [undefined, null, 3, { totals: "x" }, { totals: [null, { key: 1, ids: [] }, { key: "k", ids: [4] }] }]) expect(readTotals(odd)).toEqual([]);
  expect(withoutThing({ v: 1, totals: [{ key: "k", ids: ["a"] }] }, "a")).toBeUndefined();
  expect(withoutThing({ v: 9 }, "a")).toEqual({ v: 9 });
});
