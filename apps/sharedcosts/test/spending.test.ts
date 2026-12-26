// Shared costs beside the real Spending: my shares there, each once, and what becomes of them after a change here.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void, spending: ReturnType<typeof spendingBeside>, goa: string;
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> } | undefined) => host.run<{ message: string; spending?: string }>(worker, u?.action ?? "", u?.input);
const start = async (currency = "INR") => {
  restore?.();
  spending = spendingBeside(currency);
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), actions: spending.actions }); restore = host.clock.install();
  goa = (await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana", "Ben", "Carla"], currency: "INR" })).group.id;
};
beforeEach(() => start());
afterEach(() => restore());
const cost = (what: string, amount: number, x: Partial<Actions["sharedcosts.cost.add.v1"]["input"]> = {}) => run("sharedcosts.cost.add.v1", { group: goa, what, amount, ...x });
const put = (id: string) => run("sharedcosts.spending.set.v1", { id });
const turn = (intoSpending: boolean) => run("sharedcosts.group.update.v1", { group: goa, intoSpending });
const write = async () => (await run("sharedcosts.spending.write.v1", { group: goa })).message;
const marked = async () => (await run("sharedcosts.costs.list.v1", { group: goa })).entries.filter((e) => e.inSpending).map((e) => e.what);

describe("one share", () => {
  it("goes there once, with the group in its note, whoever paid", async () => {
    const { entry } = await cost("Dinner", 1250, { paidBy: "Ana" });
    expect(await spending.rows()).toEqual([]);
    const r = await put(entry.id);
    expect(r.message).toBe("Your share of Dinner is in Spending now.");
    expect(await spending.entries()).toMatchObject([{ what: "Dinner", amount: 312.5, date: "2026-12-20", category: "Food", note: "My share, Goa" }]);
    expect(await put(entry.id)).toEqual({ id: entry.id, message: "Your share of Dinner is in Spending already." });
    expect(await marked()).toEqual(["Dinner"]);
    expect((await undo(r.undo)).message).toBe("Your share of Dinner is taken out of Spending.");
    expect([await spending.rows(), await marked()]).toEqual([[], []]);
  });
  it("follows the cost: its amount, day, words, and out when I have no part in it any more", async () => {
    const { entry: { id } } = await cost("Dinner", 1200);
    await put(id);
    const changed = await run("sharedcosts.cost.update.v1", { id, amount: 1600, date: "2026-11-30", what: "Supper" });
    expect(changed).toMatchObject({ spending: "Your share in Spending is changed too.", message: "Saved Supper, ₹1,600, 30 November, in Goa. Your share in Spending is changed too." });
    expect(await spending.rows()).toEqual(["2026-11-30 Supper 400"]);
    expect((await run("sharedcosts.cost.update.v1", { id, note: "By the sea" })).spending).toBeUndefined();
    await undo(changed.undo);
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 300"]);
    const without = await run("sharedcosts.cost.update.v1", { id, for: ["Ana", "Ben"] });
    expect(without).toMatchObject({ spending: "Your share is taken out of Spending too." });
    expect(without.entry.inSpending).toBeUndefined();
    await expect(put(id)).rejects.toThrow("You have no share in “Dinner”.");
  });
  it("goes with a deleted cost and comes back with it", async () => {
    const { entry: { id } } = await cost("Dinner", 1200);
    await put(id);
    const gone = await run("sharedcosts.entry.delete.v1", { id });
    expect(gone.spending).toBe("Your share is taken out of Spending too.");
    expect(await spending.rows()).toEqual([]);
    await undo(gone.undo);
    expect([await spending.rows(), await marked()]).toEqual([["2026-12-20 Dinner 300"], ["Dinner"]]);
  });
  it("stays out when the person had taken it out before the cost was deleted", async () => {
    await turn(true);
    const { entry: { id } } = await cost("Dinner", 1200);
    await spending.run("spending.delete.v1", { id: (await spending.entries())[0]?.id });
    await undo((await run("sharedcosts.entry.delete.v1", { id })).undo);
    expect(await spending.rows()).toEqual([]);
  });
  it("is left alone once the person changed it there", async () => {
    const { entry: { id } } = await cost("Dinner", 1200);
    await put(id);
    await spending.run("spending.update.v1", { id: (await spending.entries())[0]?.id, amount: 350 });
    expect((await run("sharedcosts.cost.update.v1", { id, amount: 1600 })).spending).toBe("Your share in Spending stays as it is, because you changed it there.");
    expect((await run("sharedcosts.spending.set.v1", { id, there: false })).message).toBe("Your share of Dinner stays in Spending, because you changed it there.");
    expect((await run("sharedcosts.entry.delete.v1", { id })).spending).toBe("Your share stays in Spending, because you changed it there.");
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 350"]);
  });
  it("is said to stay when Spending is away, and put right when it is back", async () => {
    const { entry: { id } } = await cost("Dinner", 1200);
    await put(id);
    spending.app.on = false;
    expect((await run("sharedcosts.cost.update.v1", { id, amount: 1600 })).spending).toBe("Your share in Spending stays as it is. Spending is not installed here, or it is turned off.");
    await expect(put(id)).rejects.toThrow("Spending is not installed here, or it is turned off.");
    spending.app.on = true;
    await write();
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 400"]);
  });
  it("is not written into a Spending from before it could take shares, by hand or by the switch", async () => {
    // Spending 0.1.0: it takes an entry but not the key, so the entry could be written twice and never be taken out again.
    const { "spending.add.v1": addThere, ...linked } = spending.actions;
    for (const a of Object.keys(linked)) delete spending.actions[a];
    spending.actions["spending.add.v1"] = (input, ctx) => { const { key: _key, currency: _currency, ...rest } = input as Record<string, unknown>; return addThere?.(rest, ctx); };
    const { entry: { id } } = await cost("Dinner", 1200);
    await expect(put(id)).rejects.toThrow("Spending is not installed here, or it is turned off.");
    await turn(true);
    await cost("Taxi", 400);
    expect([await write(), await marked()]).toEqual(["", []]);
    expect((await spending.run<{ entries: unknown[] }>("spending.month.v1")).entries).toEqual([]);
  });
  it("counts in the group's currency, and a payment to settle is none", async () => {
    const { entry: { id } } = await cost("Taxi", 40, { currency: "EUR", rate: 90 });
    await put(id);
    expect(await spending.rows()).toEqual(["2026-12-20 Taxi 900"]);
    const pay = await run("sharedcosts.payment.add.v1", { group: goa, from: "Ana", to: "Me", amount: 900 });
    await expect(put(pay.entry.id)).rejects.toThrow("A payment settles what was spent already");
  });
});

describe("a group with the switch on", () => {
  it("writes my share of each cost from that day on, once, and nothing from before", async () => {
    await cost("Boat", 4000, { date: "2026-12-19" });
    await cost("Lunch", 800);
    const on = await turn(true);
    expect(on.message).toBe("From today, your shares go into Spending: Goa.");
    expect(await write()).toBe("1 share written into Spending.");
    expect(await write()).toBe("");
    const r = await cost("Dinner", 1200, { paidBy: "Ben" });
    expect(r).toMatchObject({ spending: "Your share is in Spending too.", entry: { inSpending: true } });
    expect((await cost("Old hotel", 9000, { date: "2026-12-10" })).spending).toBeUndefined();
    expect((await cost("For Ana", 100, { for: ["Ana"] })).spending).toBeUndefined();
    await run("sharedcosts.payment.add.v1", { group: goa, from: "Ana", to: "Me", amount: 5 });
    expect(await spending.rows()).toEqual(["2026-12-20 Lunch 200", "2026-12-20 Dinner 300"]);
    await undo(r.undo);
    expect(await spending.rows()).toEqual(["2026-12-20 Lunch 200"]);
    await turn(false);
    await cost("Tea", 40);
    expect(await spending.rows()).toHaveLength(1);
  });
  it("starts on the day it had again when switching it off is undone", async () => {
    await turn(true);
    host.clock.advance(4 * 86_400_000);
    const off = (await turn(false)).undo, r = await host.run<Actions["sharedcosts.group.update.v1"]["output"]>(worker, off.action, off.input);
    expect(r.message).toBe("From 20 December, your shares go into Spending: Goa.");
    expect(await cost("Bus", 400, { date: "2026-12-22" })).toMatchObject({ entry: { inSpending: true } });
    // Off again: an undo of the undo, and never a day that is still to come.
    await undo(r.undo);
    expect((await run("sharedcosts.group.update.v1", { group: goa, intoSpending: true, spendFrom: "2030-01-01" })).message).toBe("From today, your shares go into Spending: Goa.");
  });
  it("does not write again what the person deleted there or took out", async () => {
    await turn(true);
    const dinner = (await cost("Dinner", 1200)).entry.id, tea = (await cost("Tea", 40)).entry.id;
    await spending.run("spending.delete.v1", { id: (await spending.entries()).find((e) => e.what === "Dinner")?.id });
    await run("sharedcosts.spending.set.v1", { id: tea, there: false });
    await write();
    await run("sharedcosts.cost.update.v1", { id: dinner, amount: 1600 });
    expect(await spending.rows()).toEqual([]);
    expect((await run("sharedcosts.spending.state.v1", { group: goa })).ids).toEqual([]);
    // Asked for by hand, it goes there all the same.
    await put(dinner);
    expect(await spending.rows()).toEqual(["2026-12-20 Dinner 400"]);
  });
  it("waits while Spending is away, without a word at each cost, and catches up when the group is opened", async () => {
    await turn(true);
    spending.app.on = false;
    expect((await cost("Dinner", 1200)).spending).toBeUndefined();
    expect(await write()).toBe("");
    spending.app.on = true;
    spending.app.failAfter = 0;
    await expect(write()).rejects.toThrow("Spending did not answer.");
    spending.app.failAfter = Infinity;
    for (let i = 0; i < 44; i++) { spending.app.on = false; await cost(`Item ${i}`, 4); }
    spending.app.on = true;
    const first = await run("sharedcosts.spending.write.v1", { group: goa });
    expect(first).toMatchObject({ written: 40, more: true });
    expect(await run("sharedcosts.spending.write.v1", { group: goa })).toMatchObject({ written: 5, more: false });
    expect(await spending.rows()).toHaveLength(45);
  });
  it("is not written twice although Mini stopped before the cost remembered it", async () => {
    await turn(true);
    await cost("Dinner", 1200);
    const [key, month] = [...host.kv].find(([k]) => k.startsWith("costs:")) ?? [];
    const { entries } = month as { entries: { spent?: unknown }[] };
    host.kv.set(key ?? "", { v: 1, entries: entries.map(({ spent: _gone, ...e }) => e) });
    expect(await write()).toBe("");
    expect([await spending.rows(), await marked()]).toEqual([["2026-12-20 Dinner 300"], ["Dinner"]]);
  });
  it("puts right what Spending has from before the cost was changed, although Mini stopped in between", async () => {
    await turn(true);
    const { entry } = await cost("Dinner", 1200);
    const [key, month] = [...host.kv].find(([k]) => k.startsWith("costs:")) ?? [];
    const { entries } = month as { entries: { spent?: unknown }[] };
    host.kv.set(key ?? "", { v: 1, entries: entries.map(({ spent: _gone, ...e }) => e) });
    await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 1600, what: "Supper" });
    expect(await spending.rows()).toEqual(["2026-12-20 Supper 400"]);
  });
  it("cannot write into another currency, and says which", async () => {
    await start("EUR");
    await turn(true);
    expect((await cost("Dinner", 1200)).spending).toBeUndefined();
    expect(await run("sharedcosts.spending.state.v1", { group: goa })).toEqual({ ready: false, differs: true, why: "Spending is in euros and this group is in Indian rupees, so nothing can be written there.", ids: [] });
    expect(await spending.rows()).toEqual([]);
  });
  it("keeps the shares when the group is deleted, and says so", async () => {
    await turn(true);
    await cost("Dinner", 1200);
    expect((await run("sharedcosts.group.delete.v1", { group: goa })).spending).toBe("Your shares stay in Spending.");
    expect(await spending.rows()).toHaveLength(1);
  });
  it("keeps its place among the groups when shares are only written", async () => {
    await turn(true);
    spending.app.on = false;
    await cost("Dinner", 1200);
    await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Dan"] });
    spending.app.on = true;
    await write();
    expect((await run("sharedcosts.groups.list.v1", {})).currency).toBe("INR");
    expect(host.kv.get(`group:${goa}`)).toMatchObject({ sums: { costs: 1 } });
    expect(Number((host.kv.get(`group:${goa}`) as { changed: number }).changed)).toBeLessThan(host.clock.now() - 1500);
  });
});

it("reads the groups of 0.1.0 as they were, and asks Spending nothing for them", async () => {
  const { entry } = await cost("Dinner", 1200);
  host.invoked.length = 0;
  expect(JSON.stringify([...host.kv])).not.toMatch(/spent|spend/);
  await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 1300 });
  await run("sharedcosts.entry.delete.v1", { id: entry.id });
  await run("sharedcosts.entry.restore.v1", { id: entry.id });
  await run("sharedcosts.group.delete.v1", { group: goa });
  expect(host.invoked).toEqual([]);
});
