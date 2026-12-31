// Payments added to the money that came in, in the real Spending: each once, taken out with its payment, and nothing written where it cannot be.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void, there: ReturnType<typeof spendingBeside>;
function start(currency?: string): void {
  restore?.();
  there = spendingBeside(currency);
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } }, actions: there.actions });
  restore = host.clock.install();
}
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = (action: keyof Actions, input: unknown): Promise<string> => host.run(worker, action, input as never).then(() => "it went through", (e: Error & { code?: string }) => `${e.code}: ${e.message}`);
const back = (d: { undo?: { action: string; input: unknown } | null }): Promise<{ message: string }> => run(d.undo?.action as "invoices.undo.v1", d.undo?.input as { change: string });
/** One that was sent, of 100, and what was paid on it. */
async function paid(...amounts: number[]): Promise<{ id: string; payments: string[] }> {
  const { invoice: { id } } = await run("invoices.create.v1", { client: "Acorn", date: "2026-12-01", lines: [{ what: "Design", price: 100 }] });
  await run("invoices.sent.v1", { id, date: "2026-12-01" });
  for (const [i, amount] of amounts.entries()) await run("invoices.paid.v1", { id, amount, date: `2026-12-0${5 + i}` });
  return { id, payments: (await run("invoices.get.v1", { id })).payments.map((p) => p.id) };
}
const state = (id: string) => run("invoices.spending.state.v1", { id });

describe("adding a payment", () => {
  it.each([["KWD", 1.234], ["JPY", 40], ["EUR", 12.55]])("keeps an amount in %s to its last decimal", async (currency, amount) => {
    start(currency);
    const { invoice: { id } } = await run("invoices.create.v1", { client: "Acorn", currency, date: "2026-12-01", lines: [{ what: "Design", price: 100 }] });
    await run("invoices.sent.v1", { id, date: "2026-12-01" });
    await run("invoices.paid.v1", { id, amount, date: "2026-12-05" });
    await run("invoices.spending.set.v1", { id });
    const [entry] = await there.income();
    expect(entry).toMatchObject({ amount, currency, date: "2026-12-05" });
  });
  it("writes it once, on the day it was paid, and takes it out and puts it back with Undo", async () => {
    const { id, payments: [first = "", second = ""] } = await paid(40, 60);
    expect(await state(id)).toEqual({ ready: true, payments: [] });
    const r = await run("invoices.spending.set.v1", { id, payment: first });
    expect(r).toMatchObject({ message: "Added €40 to money in.", detail: "It is in Spending, on 5 Dec.", undo: { title: "Take €40 out of Spending" } });
    expect(await there.rows()).toEqual(["2026-12-05 Acorn, invoice 2026-001 40"]);
    expect(await state(id)).toEqual({ ready: true, payments: [first] });
    const twice = await run("invoices.spending.set.v1", { id, payment: first });
    expect(twice.message).toBe("€40 on 2026-001 is in Spending already.");
    expect(twice.undo).toBeUndefined();
    // Without a payment it is the latest one.
    expect((await run("invoices.spending.set.v1", { number: "Acorn" })).payment).toBe(second);
    expect(await there.rows()).toEqual(["2026-12-06 Acorn, invoice 2026-001 60", "2026-12-05 Acorn, invoice 2026-001 40"]);
    const out = await back(r) as { message: string; undo?: { action: string; input: unknown } };
    expect(out.message).toBe("Took €40 on 2026-001 out of Spending.");
    expect(await there.rows()).toHaveLength(1);
    await back(out);
    expect(await there.rows()).toHaveLength(2);
    expect(await refusal("invoices.spending.set.v1", { id, payment: "p_none" })).toBe("not_found: That payment is not here any more.");
  });
  it("is one payment still when a corrected invoice takes it over", async () => {
    const { id, payments: [p = ""] } = await paid(40);
    await run("invoices.spending.set.v1", { id, payment: p });
    const { invoice } = await run("invoices.copy.v1", { id, corrected: true });
    await run("invoices.sent.v1", { id: invoice.id });
    expect(await state(invoice.id)).toEqual({ ready: true, payments: [p] });
    expect((await run("invoices.spending.set.v1", { id: invoice.id, payment: p })).message).toContain("already");
    expect(await refusal("invoices.spending.set.v1", { id, payment: p })).toBe("conflict: 2026-001 no longer counts, so nothing of it is added to Spending.");
    expect(await there.rows()).toHaveLength(1);
  });
  it("keeps the whole number where the client's name is long", async () => {
    const { invoice: { id } } = await run("invoices.create.v1", { client: "é".repeat(120), lines: [{ what: "a", price: 5 }] });
    await run("invoices.paid.v1", { id });
    await run("invoices.spending.set.v1", { id });
    const [row] = await there.income();
    expect(row?.what).toHaveLength(120);
    expect(row?.what).toMatch(/é, invoice 2026-001$/);
  });
  it("takes no refund, and nothing where nothing is paid", async () => {
    const { id } = await paid(100);
    await run("invoices.credit.v1", { id });
    const { invoice } = await run("invoices.refunded.v1", { id });
    const refund = invoice.refunds?.[0]?.id;
    expect(refund).toBeDefined();
    expect(await refusal("invoices.spending.set.v1", { id, payment: refund })).toBe("not_found: That payment is not here any more.");
    const none = await paid();
    expect(await state(none.id)).toEqual({ ready: false, payments: [] });
    expect(await refusal("invoices.spending.set.v1", { id: none.id })).toBe("not_found: Nothing is paid on 2026-002 yet.");
    expect(await there.rows()).toEqual([]);
  });
});

describe("where it cannot be written", () => {
  it("says so when Spending keeps another currency, and writes nothing", async () => {
    start("INR");
    const { id } = await paid(40), why = "Spending is in Indian rupees and this invoice is in euros, so its payments cannot be added there.";
    expect(await state(id)).toEqual({ ready: false, why, payments: [] });
    expect(await refusal("invoices.spending.set.v1", { id })).toBe(`conflict: ${why}`);
    expect(await there.rows()).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("moneyin:"))).toEqual([]);
  });
  it("says so when Spending is away, or too old to keep it once", async () => {
    const { id } = await paid(40);
    there.app.on = false;
    expect(await state(id)).toEqual({ ready: false, payments: [] });
    expect(await refusal("invoices.spending.set.v1", { id })).toBe("conflict: Spending is not installed here, or it is turned off.");
    there.app.on = true; there.app.old = true;
    expect(await state(id)).toEqual({ ready: false, payments: [] });
    expect(await refusal("invoices.spending.set.v1", { id })).toBe("conflict: This Spending is an older one. Update it, then try again.");
    expect(await there.rows()).toEqual([]);
  });
});

describe("when the payment goes", () => {
  it("is taken out of Spending too, and is there again when that is undone", async () => {
    const { id, payments: [first = "", second = ""] } = await paid(40, 60);
    await run("invoices.spending.set.v1", { id, payment: first }); await run("invoices.spending.set.v1", { id, payment: second });
    const r = await run("invoices.payment.remove.v1", { id, payment: first });
    expect(r).toMatchObject({ message: "Removed €40 from 2026-001.", detail: "It is taken out of Spending too." });
    expect(await there.rows()).toEqual(["2026-12-06 Acorn, invoice 2026-001 60"]);
    expect((await back(r)).message).toBe("Undone. It is in Spending again too.");
    expect(await there.rows()).toHaveLength(2);
    expect((await state(id)).payments).toEqual([first, second]);
  });
  it("goes with the undo of “paid” as well", async () => {
    const { id } = await paid(), r = await run("invoices.paid.v1", { id });
    await run("invoices.spending.set.v1", { id });
    expect((await back(r)).message).toBe("Undone. It is taken out of Spending too.");
    expect(await there.rows()).toEqual([]);
  });
  it("stays there when the person changed it, and says so", async () => {
    const { id, payments: [p = ""] } = await paid(40);
    await run("invoices.spending.set.v1", { id });
    const [row] = await there.income();
    await there.run("spending.income.update.v1", { id: row?.id, amount: 45 });
    expect((await run("invoices.payment.remove.v1", { id, payment: p })).detail).toBe("It stays in Spending, because you changed it there.");
    expect(await there.rows()).toEqual(["2026-12-05 Acorn, invoice 2026-001 45"]);
  });
  it("says that Spending still has it when Spending is away, and asks nothing for a payment that was never added", async () => {
    const { id, payments: [first = "", second = ""] } = await paid(40, 60);
    await run("invoices.spending.set.v1", { id, payment: first });
    there.app.on = false;
    expect((await run("invoices.payment.remove.v1", { id, payment: first })).detail).toBe("Spending still has it. Spending is not installed here, or it is turned off.");
    there.app.asked.length = 0;
    const r = await run("invoices.payment.remove.v1", { id, payment: second });
    expect(r.detail).toBeUndefined();
    expect(Object.keys(r.undo.input)).toEqual(["change"]);
    expect(there.app.asked).toEqual([]);
  });
  it("stays when the whole invoice is deleted, and says so", async () => {
    const { id } = await paid(40);
    await run("invoices.spending.set.v1", { id });
    const r = await run("invoices.delete.v1", { id });
    expect(r.detail).toBe("Its number stays used. The next invoice is 2026-002. What was paid on it stays in Spending.");
    expect((await back(r)).message).toBe("Undone.");
    expect(await there.rows()).toHaveLength(1);
    expect((await state(id)).payments).toHaveLength(1);
  });
});
