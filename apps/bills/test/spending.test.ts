// Bills beside the real Spending: what is written there, once, and what becomes of it after a change here.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { spendingBeside } from "./neighbour";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void, spending: ReturnType<typeof spendingBeside>;
const start = async (currency = "INR", kv: Record<string, unknown> = {}) => {
  restore?.();
  spending = spendingBeside(currency);
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), actions: spending.actions, kv }); restore = host.clock.install();
  await run("bills.currency.set.v1", { currency: "INR" });
};
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> } | null | undefined) => host.run<{ message: string; spending?: string }>(worker, u?.action ?? "", u?.input);
const add = async (name: string, amount: number, x: Actions["bills.add.v1"]["input"] = {}) => (await run("bills.add.v1", { name, amount, howOften: "1 month", next: "2026-12-20", ...x })).bill.id;
const rent = () => add("Rent", 25_000, { payMyself: true });
const at = (month: number, day: number, year = 2026) => host.clock.set(new Date(year, month - 1, day, 10));
const write = async () => (await run("bills.spending.write.v1", {})).message;
const put = (id: string, dates?: string[]) => run("bills.spending.set.v1", { id, ...(dates ? { dates } : {}) });

describe("a bill paid by hand", () => {
  it("goes there on the day it was paid, once, and out again with the undo of the payment", async () => {
    const id = await rent(), paid = await run("bills.paid.v1", { id });
    expect(paid.spending).toBeUndefined();
    const r = await put(id, paid.dates);
    expect(r.message).toBe("Added to Spending: Rent, the payment of 20 Dec.");
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
    expect((await run("bills.bill.v1", { id })).payments[0]).toMatchObject({ date: "2026-12-20", paid: true, inSpending: true });
    const again = await put(id, paid.dates);
    expect(again).toEqual({ id, dates: ["2026-12-20"], message: "Rent is in Spending already." });
    expect(await undo(paid.undo)).toMatchObject({ message: "Rent is as it was before. It is taken out of Spending too.", spending: "It is taken out of Spending too." });
    expect(await spending.rows()).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("spent:"))).toEqual([]);
    // Paid again, it can go there again.
    await run("bills.paid.v1", { id });
    await put(id);
    expect(await spending.rows()).toHaveLength(1);
  });
  it("comes back into Spending when “I pay it myself” is taken back for a bill that paid itself", async () => {
    const id = await add("Rent", 25_000, { next: "2026-12-24" });
    await put(id, ["2026-12-24"]);
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
    const mine = await run("bills.update.v1", { id, payMyself: true });
    expect(mine.spending).toBe("It is taken out of Spending too.");
    expect((await undo(mine.undo)).message).toBe("Rent is as it was before. It is in Spending again too.");
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
  });
  it("moves there to the day it was really paid, and back with Undo", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    const moved = await run("bills.paid.v1", { id, date: "2026-12-20", paidOn: "2026-12-21" });
    expect(moved.message).toBe("Marked as paid: Rent, the payment of 20 Dec, paid on 21 Dec. Spending is changed too.");
    expect(await spending.rows()).toEqual(["2026-12-21 Rent 25000 Bills"]);
    await undo(moved.undo);
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
    // The same day again changes nothing.
    expect((await run("bills.paid.v1", { id, date: "2026-12-20", paidOn: "2026-12-24" })).undo).toBeNull();
  });
  it("is not said to be taken out when it was not there", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id });
    await expect(run("bills.spending.set.v1", { id, dates: ["2026-12-20"], there: false })).rejects.toThrow("Nothing of “Rent” is in Spending.");
  });
  it("comes back into Spending when “not paid” is taken back, and goes again when that is made again", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    const not = await run("bills.paid.v1", { id, date: "2026-12-20", paid: false });
    expect(not.spending).toBe("It is taken out of Spending too.");
    expect(await spending.rows()).toEqual([]);
    const back = await run("bills.restore.v1", not.undo?.input as { id: string });
    expect(back.message).toBe("Rent is as it was before. It is in Spending again too.");
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
    const off = await run("bills.restore.v1", back.undo?.input as { id: string });
    expect(off.spending).toBe("It is taken out of Spending too.");
    expect(await spending.rows()).toEqual([]);
    await undo(off.undo);
    expect(await spending.rows()).toHaveLength(1);
  });
  it("says so when Spending is away while “not paid” is taken back", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    const not = await run("bills.paid.v1", { id, date: "2026-12-20", paid: false });
    spending.app.on = false;
    expect((await undo(not.undo)).message).toBe("Rent is as it was before. It is not in Spending again. Spending is not installed here, or it is turned off.");
  });
  it("writes each of several payments that waited", async () => {
    const id = await add("Tea", 50, { payMyself: true, howOften: "1 week", next: "2026-12-24" });
    at(1, 8, 2027);
    const paid = await run("bills.paid.v1", { id });
    expect((await put(id, paid.dates)).message).toBe("Added to Spending: Tea, 3 payments.");
    expect(await spending.rows()).toEqual(Array(3).fill("2027-01-08 Tea 50 Bills"));
  });
  it("follows what is changed here, but never over the person's own change there", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    expect((await run("bills.paid.v1", { id, date: "2026-12-20", amount: 26_000 })).message).toBe("Marked as paid: Rent, the payment of 20 Dec. Spending is changed too.");
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 26000 Bills"]);
    const [entry] = await spending.entries();
    await spending.run("spending.update.v1", { id: entry?.id, amount: 26_500 });
    expect((await run("bills.paid.v1", { id, date: "2026-12-20", amount: 27_000 })).spending).toBe("Spending stays as it is, because you changed the entry there.");
    expect((await run("bills.paid.v1", { id, date: "2026-12-20", paid: false })).spending).toBe("It stays in Spending, because you changed it there.");
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 26500 Bills"]);
  });
  it("says so when Spending is gone by the time a payment is taken back", async () => {
    const id = await rent(), paid = await run("bills.paid.v1", { id });
    await put(id);
    spending.app.on = false;
    expect((await undo(paid.undo)).spending).toBe("It stays as it is in Spending. Spending is not installed here, or it is turned off.");
    await run("bills.paid.v1", { id });
    await expect(put(id)).rejects.toThrow("Spending is not installed here, or it is turned off.");
    spending.app.on = true;
    expect((await put(id)).message).toBe("Rent is in Spending already.");
  });
  it("writes nothing into a Spending from before it could take payments", async () => {
    // Spending 0.1.0: it takes an entry but not the key, so the entry could be written twice and never be taken out again.
    const { "spending.add.v1": addThere, ...linked } = spending.actions;
    for (const a of Object.keys(linked)) delete spending.actions[a];
    spending.actions["spending.add.v1"] = (input, ctx) => { const { key: _key, currency: _currency, ...rest } = input as Record<string, unknown>; return addThere?.(rest, ctx); };
    const id = await rent();
    await run("bills.paid.v1", { id });
    await expect(put(id)).rejects.toThrow("Spending is not installed here, or it is turned off.");
    expect((await spending.run<{ entries: unknown[] }>("spending.search.v1", { query: "rent" })).entries).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("spent:"))).toEqual([]);
  });
  it("puts an entry right that Spending still has from before, so what is there is what was paid", async () => {
    const id = await rent(), paid = await run("bills.paid.v1", { id });
    await put(id);
    spending.app.on = false;
    await undo(paid.undo);
    spending.app.on = true;
    at(12, 26);
    await run("bills.paid.v1", { id, amount: 26_000 });
    expect((await put(id)).message).toBe("Rent is in Spending already.");
    expect(await spending.rows()).toEqual(["2026-12-26 Rent 26000 Bills"]);
  });
  it("is there once after it was deleted there, added again here, and brought back there", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    const [entry] = await spending.entries();
    await spending.run("spending.delete.v1", { id: entry?.id });
    await put(id);
    await spending.run("spending.restore.v1", { id: entry?.id });
    expect(await spending.rows()).toEqual(["2026-12-24 Rent 25000 Bills"]);
  });
  it("keeps the entries when the bill is deleted, and says so", async () => {
    const id = await rent();
    expect((await undo((await run("bills.delete.v1", { id })).undo)).spending).toBeUndefined();
    await run("bills.paid.v1", { id }); await put(id);
    const gone = await run("bills.delete.v1", { id });
    expect(gone.spending).toBe("What is in Spending stays there.");
    expect((await undo(gone.undo)).spending).toBeUndefined();
    await run("bills.delete.v1", { id });
    expect(await spending.rows()).toHaveLength(1);
    // What is remembered about it goes with the bill's last trace.
    at(1, 30, 2027);
    const other = await add("Gas", 5, { next: "2027-02-01" });
    await run("bills.delete.v1", { id: other });
    expect([...host.kv.keys()].filter((k) => k.startsWith("spent:"))).toEqual([]);
  });
  it("is refused with a sentence when there is nothing to write", async () => {
    const id = await rent();
    await expect(put(id, ["2026-12-20"])).rejects.toThrow("The payment of 20 Dec is not marked as paid yet.");
    await expect(put(id)).rejects.toThrow("“Rent” has no payment that is paid yet.");
    await expect(put(id, ["2026-12-21"])).rejects.toThrow("“Rent” has no payment on 21 Dec.");
    await expect(run("bills.spending.set.v1", { id, there: false })).rejects.toThrow("Nothing of “Rent” is in Spending.");
    await expect(put("nope")).rejects.toThrow("not there any more");
    const music = await add("Music", 119, { next: "2026-12-27" });
    await expect(put(music, ["2026-12-27"])).rejects.toThrow("The payment of 27 Dec is still to come.");
    expect(await spending.rows()).toEqual([]);
  });
  it("comes out alone, and goes back with the undo", async () => {
    const id = await rent();
    await run("bills.paid.v1", { id }); await put(id);
    const out = await run("bills.spending.set.v1", { id, there: false });
    expect(out.message).toBe("Rent is taken out of Spending.");
    expect(await spending.rows()).toEqual([]);
    await undo(out.undo);
    expect(await spending.rows()).toHaveLength(1);
    expect((await run("bills.spending.state.v1", { id })).dates).toEqual(["2026-12-20"]);
  });
});

describe("a bill that pays itself, with the switch on", () => {
  it("writes each payment once, from the day it was turned on", async () => {
    const id = await add("Music", 119, { next: "2026-10-24" });
    expect(await write()).toBe("");
    const on = await run("bills.update.v1", { id, intoSpending: true });
    expect(on.bill.intoSpending).toBe("2026-12-24");
    expect(await write()).toBe("Written into Spending: Music, ₹119");
    expect(await write()).toBe("");
    // Two months without opening Bills, and a price that rose in between.
    await run("bills.update.v1", { id, amount: 149, priceFrom: "2027-02-01" });
    at(2, 25, 2027);
    expect(await write()).toBe("2 payments written into Spending");
    expect(await write()).toBe("");
    expect(await spending.rows()).toEqual(["2026-12-24 Music 119 Bills", "2027-01-24 Music 119 Bills", "2027-02-24 Music 149 Bills"]);
  });
  it("takes its payment out again when adding the bill is undone, so adding it anew counts once", async () => {
    const wrong = await run("bills.add.v1", { name: "Musik", amount: 119, howOften: "1 month", next: "2026-12-24", intoSpending: true });
    await write();
    expect(await undo(wrong.undo)).toMatchObject({ message: "Musik is removed again. It is taken out of Spending too." });
    expect(await spending.rows()).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("spent:"))).toEqual([]);
    await add("Music", 119, { next: "2026-12-24", intoSpending: true });
    await write();
    expect(await spending.rows()).toEqual(["2026-12-24 Music 119 Bills"]);
  });
  it("says that a payment stays there when adding the bill is undone and Spending is gone", async () => {
    const wrong = await run("bills.add.v1", { name: "Musik", amount: 119, howOften: "1 month", next: "2026-12-24", intoSpending: true });
    await write();
    spending.app.on = false;
    expect((await undo(wrong.undo)).spending).toBe("It stays as it is in Spending. Spending is not installed here, or it is turned off.");
  });
  it("does not write again what the person deleted there, nor what fell while the switch was off", async () => {
    const id = await add("Tea", 50, { howOften: "1 week", next: "2026-12-24", intoSpending: true });
    await write();
    await spending.run("spending.delete.v1", { id: (await spending.entries())[0]?.id });
    expect(await write()).toBe("");
    await run("bills.update.v1", { id, intoSpending: false });
    at(1, 8, 2027);
    await run("bills.update.v1", { id, intoSpending: true });
    await write();
    expect(await spending.rows()).toEqual([]);
    at(1, 14, 2027);
    await write();
    expect(await spending.rows()).toEqual(["2027-01-14 Tea 50 Bills"]);
  });
  it("writes a payment once although Mini stopped before Bills remembered it", async () => {
    await add("Music", 119, { next: "2026-12-24", intoSpending: true });
    await write();
    for (const k of [...host.kv.keys()]) if (k.startsWith("spent:")) host.kv.delete(k);
    expect(await write()).toBe("");
    expect(await spending.rows()).toHaveLength(1);
  });
  it("goes on where it stopped when Spending fails in the middle", async () => {
    for (const n of ["A", "B", "C"]) await add(n, 5, { next: "2026-12-24", intoSpending: true });
    spending.app.failAfter = 2;
    await expect(write()).rejects.toThrow("Spending did not answer.");
    spending.app.failAfter = Infinity;
    await write();
    expect(await spending.rows()).toHaveLength(3);
  });
  it("waits while Spending is not there, or keeps another currency", async () => {
    await start("EUR");
    await add("Music", 119, { next: "2026-12-24", intoSpending: true });
    expect(await write()).toBe("");
    expect(await run("bills.spending.state.v1", {})).toEqual({ ready: false, differs: true, why: "Spending is in euros and Bills is in Indian rupees, so nothing can be written there.", dates: [] });
    spending.app.on = false;
    expect(await run("bills.spending.state.v1", {})).toEqual({ ready: false, why: "Spending is not installed here, or it is turned off.", dates: [] });
    spending.app.on = true;
    await spending.run("spending.currency.set.v1", { currency: "INR" });
    expect(await write()).toBe("Written into Spending: Music, ₹119");
  });
  it("writes an estimate, and puts it right once the person says what it came to", async () => {
    const id = await add("Electricity", 1800, { changesEachTime: true, next: "2026-12-24", intoSpending: true });
    expect(await write()).toBe("Written into Spending: Electricity, about ₹1,800");
    expect((await run("bills.paid.v1", { id, amount: 2140 })).message).toBe("Kept what it came to: Electricity, the payment of 24 Dec. Spending is changed too.");
    expect(await spending.rows()).toEqual(["2026-12-24 Electricity 2140 Bills"]);
  });
  it("is only for bills that pay themselves", async () => {
    const id = await rent();
    await expect(run("bills.update.v1", { id, intoSpending: true })).rejects.toThrow("“Rent” is paid by hand. Mark a payment as paid, then add that one to Spending.");
    const music = await add("Music", 119, { intoSpending: true });
    expect((await run("bills.update.v1", { id: music, payMyself: true })).bill.intoSpending).toBeUndefined();
    expect((await run("bills.update.v1", { id: music, payMyself: false })).bill.intoSpending).toBeUndefined();
  });
  it("catches up a long time away in steps", async () => {
    await add("Paper", 2, { howOften: "1 day", next: "2026-12-24", intoSpending: true });
    at(3, 1, 2027);
    let r = await run("bills.spending.write.v1", {}), n = r.written;
    while (r.more) { r = await run("bills.spending.write.v1", {}); n += r.written; }
    expect(n).toBe(68);
    expect(new Set(await spending.rows()).size).toBe(68);
  });
});

it("reads the bills of 0.1.0 as they were, and asks Spending nothing for them", async () => {
  await start("INR", { book: { v: 1, currency: "INR", scale: 2 }, "bill:a": { v: 1, id: "a", name: "Rent", kind: "Home", scale: 2, terms: [{ from: "2026-10-01", start: "2026-10-01", every: 1, unit: "month", amount: 2500000 }], log: { "2026-12-01": { paid: "2026-12-02" } }, manual: "2026-10-01", rev: 4 } });
  host.invoked.length = 0;
  const { bill, payments } = await run("bills.bill.v1", { id: "a" });
  expect([bill.waiting, bill.intoSpending, payments[0]]).toEqual([2, undefined, { date: "2026-12-01", amount: 25_000, estimated: false, paid: true, paidOn: "2026-12-02" }]);
  await run("bills.paid.v1", { id: "a" }); await run("bills.spending.write.v1", {});
  expect(host.invoked).toEqual([]);
});

describe("the marks of what was written there, when they cannot be read", () => {
  const setUp = async () => {
    const id = await add("Music", 499, { next: "2026-12-24", intoSpending: true });
    at(2, 25, 2027);
    await write();
    expect(await spending.rows()).toHaveLength(3);
    return id;
  };
  it("a payment the person took out of Spending does not come back, and the marks stay as they are", async () => {
    const id = await setUp(), newer = { v: 2, written: [["2026-12-24", "499"], ["2027-01-24", "499"]] };
    const [entry] = await spending.entries();
    await spending.run("spending.delete.v1", { id: entry?.id });
    host.kv.set(`spent:${id}`, newer);
    await write();
    expect(await spending.rows()).toHaveLength(2);
    expect(host.kv.get(`spent:${id}`)).toEqual(newer);
    await expect(put(id)).rejects.toThrow("could not be read. Nothing was changed");
    expect(host.kv.get(`spent:${id}`)).toEqual(newer);
  });
  it("one of them stays with the others, and its payment counts as written", async () => {
    const id = await setUp(), key = `spent:${id}`, was = host.kv.get(key) as { done: Record<string, unknown> }, odd = { sum: "499.00" };
    const entry = (await spending.entries()).find((e) => e.date === "2027-01-24");
    await spending.run("spending.delete.v1", { id: entry?.id });
    host.kv.set(key, { ...was, done: { ...was.done, "2027-01-24": odd } });
    at(3, 25, 2027);
    await write();
    expect(await spending.rows()).toHaveLength(3);
    expect((host.kv.get(key) as typeof was).done).toMatchObject({ "2027-01-24": odd, "2027-03-24": 499 });
  });
});
