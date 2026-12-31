// Credit notes through the whole worker: what is refused, what is answered and kept, and what follows for the invoice and every sum.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { dice } from "./dice";
import { mismatch } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
const VAT = [{ name: "VAT", rate: 20 }], FIVE = [{ name: "VAT", rate: 5 }];
let host: TestHost, restore: () => void;
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
});
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], as?: never): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input, as) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
/** What it says when it refuses, with its code; nothing may have been written. */
async function refusal<K extends keyof Actions & string>(action: K, input: unknown, as?: never): Promise<string> {
  const before = JSON.stringify([...host.kv]), said = await host.run(worker, action, input as Actions[K]["input"], as).then(() => "it went through", (e: Error & { code?: string }) => `${e.code}: ${e.message}`);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return said;
}
const undo = (d: { undo: { input: { change: string } } | null }) => run("invoices.undo.v1", d.undo?.input ?? { change: "" });
/** 1,000.00 at 20 % and 2 × 50.00 at 5 %: 1,305.00 with tax. */
const LINES = [{ what: "Design", price: 1000 }, { what: "Books", quantity: 2, price: 50, taxes: FIVE }];
async function sent(more: Actions["invoices.create.v1"]["input"] = {}): Promise<string> {
  const { invoice } = await run("invoices.create.v1", { client: "Lindgren", date: "2026-12-01", taxes: VAT, lines: LINES, ...more });
  await run("invoices.sent.v1", { id: invoice.id, date: invoice.date });
  return invoice.id;
}
const get = (id: string) => run("invoices.get.v1", { id });
/** What is kept, without what can be taken back and the count of changes. */
const kept = (): string => JSON.stringify([...host.kv].filter(([k]) => !k.startsWith("undo:")).map(([k, v]) => [k, k === "book" ? { ...(v as object), rev: 0 } : v]).sort(([a], [b]) => String(a).localeCompare(String(b))));

describe("making one", () => {
  it("says that an invoice of nothing has nothing to take back, and names no credit note", async () => {
    const id = await sent({ discountPercent: 100 });
    expect(await refusal("invoices.credit.v1", { id })).toBe("conflict: 2026-001 comes to nothing, so there is nothing to take back.");
  });
  it("takes back a part, says what is left, and is a paper of its own", async () => {
    const id = await sent(), r = await run("invoices.credit.v1", { number: "2026-001", lines: [{ line: 2, quantity: 1 }], reason: "One came back damaged" });
    expect(r).toMatchObject({ message: "Made credit note CN-001 for 2026-001.", detail: "€52.50. €1,252.50 is still to pay." });
    expect(r.creditNote).toMatchObject({ number: "CN-001", date: "2026-12-20", client: "Lindgren", invoice: { id, number: "2026-001" }, lines: [{ what: "Books", quantity: 1, price: 50, amount: 50, taxes: FIVE }], beforeTax: 50, taxes: [{ name: "VAT", rate: 5, amount: 2.5 }], total: 52.5, reason: "One came back damaged" });
    expect(r.creditNote.text).toBe("Credit note CN-001\nDate: 20 December 2026\nFor invoice: 2026-001\n\nTo: Lindgren\n\nBooks: €50.00\n\nSubtotal: €50.00\nVAT 5%: €2.50\nTotal: €52.50\n\nReason: One came back damaged");
    expect(r.invoice).toMatchObject({ state: "overdue", total: 1305, credited: 52.5, left: 1252.5, stands: "Overdue 5 days, €52.50 credited", creditNotes: [{ number: "CN-001", total: 52.5 }] });
    expect(r.invoice.text).toContain("Total: €1,305.00\nCredit note CN-001, 20 December 2026: -€52.50\nStill to pay: €1,252.50");
    expect([...host.kv.keys()].filter((k) => k.startsWith("inv:"))).toHaveLength(1);
    expect((await run("invoices.list.v1", {})).waiting).toEqual([{ currency: "EUR", total: 1252.5, count: 1, overdue: 1252.5, overdueCount: 1 }]);
    expect((await run("invoices.credit.list.v1", { query: "lind" })).creditNotes).toEqual([{ id: r.creditNote.id, number: "CN-001", date: "2026-12-20", client: "Lindgren", currency: "EUR", total: 52.5, invoice: { id, number: "2026-001" } }]);
    expect(await run("invoices.credit.get.v1", { number: "cn-001" })).toEqual(r.creditNote);
    expect((await run("invoices.list.v1", { query: "CN-001" })).count).toBe(1);
  });
  it("takes back the rest without a cent left, and the invoice waits no longer", async () => {
    const id = await sent({ discountPercent: 7 });
    await run("invoices.credit.v1", { id, lines: [{ line: 2, quantity: 1 }] });
    expect(await run("invoices.credit.preview.v1", { id })).toMatchObject({ nextNumber: "CN-002", lines: [{ line: 1, quantity: 1, left: 1, takes: 1 }, { line: 2, quantity: 2, left: 1, takes: 1 }], toPay: 0, toGiveBack: 0 });
    const r = await run("invoices.credit.v1", { id });
    expect(r.detail).toContain("Nothing is left to pay.");
    expect(r.invoice).toMatchObject({ state: "credited", left: 0, stands: "Credited 20 Dec" });
    expect(r.invoice.credited).toBe(r.invoice.total);
    expect(await run("invoices.list.v1", {})).toMatchObject({ waiting: [], invoices: [{ state: "credited" }] });
    expect((await run("invoices.widget.waiting.v1", {})).kind).toBe("empty");
    expect((await run("invoices.list.v1", { state: "credited" })).count).toBe(1);
    expect((await run("invoices.list.v1", { state: "open" })).count).toBe(0);
    expect(await refusal("invoices.credit.v1", { id })).toBe("conflict: All of 2026-001 is taken back already, with CN-001 and CN-002.");
    expect(await refusal("invoices.paid.v1", { id })).toBe("conflict: Nothing is left to pay on 2026-001.");
  });
  it.each([
    [{ lines: [{ line: 3 }] }, "invalid_input: line must be the place of a line on 2026-001: a whole number from 1 to 2."],
    [{ lines: [{ line: 2, quantity: 3 }] }, "invalid_input: Line 2: only 2 can still be taken back."],
    [{ lines: [{ line: 1 }, { line: 1 }] }, "invalid_input: Line 1 stands there twice."],
    [{ lines: [{ line: 1, quantity: "lots" }] }, "invalid_input: Line 1, quantity: Type a number, like 2 or 1.5."],
    [{ lines: [{ line: 1, quantity: 0 }] }, "invalid_input: Say how much of which line to take back."],
    [{ lines: [] }, "invalid_input: Say how much of which line to take back."],
    [{ lines: "all" }, "invalid_input: lines must be a list, each with line and quantity."],
    [{ date: "2026-12-21" }, "invalid_input: Choose today or an earlier day."],
    [{ date: "2026-11-30" }, "invalid_input: 2026-001 is from 1 Dec. Choose that day or a later one."],
    [{ reason: "x".repeat(201) }, "invalid_input: The reason can be up to 200 characters."],
    [{ number: "2026-009" }, "not_found: No invoice has the number 2026-009."],
  ])("refuses %j with a sentence", async (more, message) => { await sent(); expect(await refusal("invoices.credit.v1", { number: "2026-001", ...more })).toBe(message); });
  it("is for an invoice that was sent and counts", async () => {
    const draft = (await run("invoices.create.v1", { client: "A", lines: LINES })).invoice.id;
    expect(await refusal("invoices.credit.v1", { id: draft })).toBe("conflict: 2026-001 is still a draft. Change it instead.");
    const id = await sent(); await run("invoices.cancel.v1", { id });
    expect(await refusal("invoices.credit.v1", { id })).toBe("conflict: 2026-002 is cancelled, so there is nothing to take back.");
    const free = await sent({ lines: [{ what: "Gift", price: 0 }, { what: "Work", price: 5 }] });
    expect(await refusal("invoices.credit.v1", { id: free, lines: [{ line: 1 }] })).toBe("invalid_input: That comes to nothing. Choose a line that has an amount.");
  });
  it("is made once when an assistant asks twice, and twice when a person does", async () => {
    const id = await sent(), input = { id, lines: [{ line: 2, quantity: 1 }], reason: "Returned" };
    const one = await run("invoices.credit.v1", input, AGENT);
    expect(await run("invoices.credit.v1", input, AGENT)).toMatchObject({ already: true, undo: null, creditNote: { id: one.creditNote.id }, message: "CN-001 takes that back already." });
    expect(await run("invoices.credit.v1", { ...input, reason: "Another" }, AGENT)).not.toHaveProperty("already");
    const all = await run("invoices.credit.v1", { id }, AGENT);
    expect(await run("invoices.credit.v1", { id }, AGENT)).toMatchObject({ already: true, creditNote: { id: all.creditNote.id } });
    const other = await sent();
    for (const n of ["CN-004", "CN-005"]) expect((await run("invoices.credit.v1", { id: other, lines: [{ line: 2, quantity: 1 }] })).creditNote.number).toBe(n);
  });
});

describe("while an invoice has one", () => {
  it("stays as it is, and says which to delete first", async () => {
    const id = await sent(), copy = (await run("invoices.copy.v1", { id, corrected: true })).invoice;
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    const said = "conflict: 2026-001 has credit note CN-001, so it stays as it is. Delete that first.";
    expect(await refusal("invoices.cancel.v1", { id })).toBe(said);
    expect(await refusal("invoices.delete.v1", { id })).toBe(said);
    expect(await refusal("invoices.sent.v1", { id, sent: false })).toBe(said);
    expect(await refusal("invoices.copy.v1", { id, corrected: true })).toBe(said);
    expect(await refusal("invoices.update.v1", { id, set: { note: "x" }, changeSent: true })).toBe(said);
    // A corrected copy that was there before would take its place too.
    expect(await refusal("invoices.sent.v1", { id: copy.id })).toBe(said);
    expect(await refusal("invoices.paid.v1", { id: copy.id })).toBe(said);
    expect((await run("invoices.copy.v1", { id })).invoice).not.toHaveProperty("creditNotes");
    await run("invoices.credit.delete.v1", { number: "CN-001" });
    expect((await run("invoices.cancel.v1", { id })).invoice.state).toBe("cancelled");
  });
  it("can still be paid, up to what is left", async () => {
    const id = await sent();
    await run("invoices.paid.v1", { id, amount: 200 });
    expect((await run("invoices.credit.v1", { id, lines: [{ line: 2 }] })).invoice.stands).toBe("Overdue 5 days, €200 of €1,200 paid, €105 credited");
    expect(await refusal("invoices.paid.v1", { id, amount: 1100 })).toBe("invalid_input: Only €1,000 is left to pay on 2026-001.");
    expect((await run("invoices.paid.v1", { id })).invoice).toMatchObject({ state: "paid", paid: 1200, left: 0, stands: "Paid 20 Dec, €105 credited" });
  });
});

describe("money to give back", () => {
  it("is said, noted on a day without moving any, and taken off again", async () => {
    const id = await sent();
    await run("invoices.paid.v1", { id, date: "2026-12-05" });
    expect(await refusal("invoices.refunded.v1", { id })).toBe("conflict: Nothing is to be given back on 2026-001. Make a credit note for it first.");
    const c = await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    expect(c.detail).toBe("€105 is to be given back to Lindgren.");
    expect(c.invoice).toMatchObject({ state: "paid", toGiveBack: 105, left: 0, stands: "Paid 5 Dec, €105 credited, €105 to give back" });
    expect(await refusal("invoices.refunded.v1", { id, amount: 106 })).toBe("invalid_input: Only €105 is to be given back on 2026-001.");
    expect(await refusal("invoices.refunded.v1", { id, amount: 0 })).toBe("invalid_input: Type an amount above 0.");
    expect(await refusal("invoices.refunded.v1", { id, date: "2026-12-04" })).toBe("invalid_input: The client paid on 5 Dec. Choose that day or a later one.");
    expect(c.invoice.text).toContain("Paid 5 December 2026: -€1,305.00\nCredit note CN-001, 20 December 2026: -€105.00\nTo be given back: €105.00");
    const part = await run("invoices.refunded.v1", { id, amount: 5 });
    expect(part).toMatchObject({ message: "Wrote down €5 given back on 2026-001.", detail: "20 Dec. €100 is still to give back. Mini moved no money itself.", invoice: { toGiveBack: 100, givenBack: 5, refunds: [{ amount: 5 }] } });
    const rest = await run("invoices.refunded.v1", { id });
    expect(rest.invoice).not.toHaveProperty("toGiveBack");
    expect(rest.invoice.text).toContain("Paid 5 December 2026: -€1,305.00\nCredit note CN-001, 20 December 2026: -€105.00\nGiven back 20 December 2026: €5.00\nGiven back 20 December 2026: €100.00\nStill to pay: €0.00");
    // What was given back stands on the credit note and on the payment.
    expect(await refusal("invoices.credit.delete.v1", { number: "CN-001" })).toBe("conflict: €105 was given back on 2026-001. Remove that first.");
    expect(await refusal("invoices.payment.remove.v1", { id, payment: rest.invoice.payments[0]?.id })).toBe("conflict: €105 was given back on 2026-001. Remove that first.");
    for (const { id: refund } of rest.invoice.refunds ?? []) await run("invoices.refund.remove.v1", { id, refund });
    expect(await refusal("invoices.refund.remove.v1", { id, refund: "x" })).toBe("not_found: That is not here any more.");
    expect((await run("invoices.credit.delete.v1", { number: "CN-001" })).invoice).toMatchObject({ state: "paid", left: 0, stands: "Paid 5 Dec" });
  });
  it("is for all of it when all is taken back", async () => {
    const id = await sent();
    await run("invoices.paid.v1", { id, amount: 300 });
    expect((await run("invoices.credit.v1", { id })).invoice).toMatchObject({ state: "credited", toGiveBack: 300, stands: "Credited 20 Dec, €300 to give back" });
    expect((await run("invoices.refunded.v1", { id })).invoice.stands).toBe("Credited 20 Dec");
  });
});

describe("numbers and taking back", () => {
  it("counts on from CN-001 or from what the person sets, and never gives one again that went out", async () => {
    const id = await sent(), credit = async () => (await run("invoices.credit.v1", { id, lines: [{ line: 1, quantity: 0.1 }] })).creditNote;
    expect(await run("invoices.setup.v1", {})).not.toHaveProperty("creditNotes");
    const one = await credit();
    expect((await run("invoices.setup.v1", {})).creditNotes).toEqual({ count: 1, nextNumber: "CN-002" });
    expect(await refusal("invoices.setup.save.v1", { nextCreditNumber: "cn-001" })).toContain("cn-001 is used already.");
    const set = await run("invoices.setup.save.v1", { nextCreditNumber: "KR/2026/07" });
    expect(set.setup.creditNotes).toEqual({ count: 1, nextNumber: "KR/2026/07" });
    const two = await credit();
    expect(two.number).toBe("KR/2026/07");
    expect((await run("invoices.credit.delete.v1", { id: two.id })).detail).toBe("€1,185 is to be paid on 2026-001 again. The next credit note gets KR/2026/07.");
    const again = await credit();
    await run("invoices.handed.v1", { id: again.id });
    expect((await run("invoices.credit.delete.v1", { id: again.id })).detail).toContain("Its number stays used. The next credit note is KR/2026/08.");
    expect((await credit()).number).toBe("KR/2026/08");
    expect(one.number).toBe("CN-001");
  });
  it("puts everything back with Undo, after making one, deleting one and giving money back", async () => {
    const id = await sent(); await run("invoices.paid.v1", { id });
    const before = kept(), made = await run("invoices.credit.v1", { id, lines: [{ line: 2 }] }), after = kept();
    expect((await undo(made)).message).toBe("Undone.");
    expect(kept().replace(',["creditbook",{"v":1,"next":"CN-001","gone":[]}]', "")).toBe(before);
    const again = await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    expect(again.creditNote.number).toBe("CN-001");
    const back = await run("invoices.refunded.v1", { id });
    expect(await refusal("invoices.undo.v1", again.undo?.input)).toBe("conflict: 2026-001 was changed since, so this can no longer be taken back.");
    await undo(back);
    const gone = await run("invoices.credit.delete.v1", { id: again.creditNote.id });
    expect(await refusal("invoices.credit.get.v1", { id: again.creditNote.id })).toBe("not_found: That credit note is not here any more.");
    await undo(gone);
    expect(await run("invoices.credit.get.v1", { number: "CN-001" })).toEqual(again.creditNote);
    expect(after).toContain("CN-001");
  });
  it("comes back under another number when its own was given to the next one", async () => {
    const id = await sent(), one = await run("invoices.credit.v1", { id, lines: [{ line: 1, quantity: 0.5 }] }), gone = await run("invoices.credit.delete.v1", { id: one.creditNote.id });
    const other = await sent(); await run("invoices.credit.v1", { id: other });
    expect((await undo(gone)).message).toBe("CN-001 is in use now, so it came back as CN-002.");
    expect((await get(id)).creditNotes).toMatchObject([{ number: "CN-002" }]);
    expect(await run("invoices.credit.get.v1", { number: "CN-002" })).toMatchObject({ total: 600, invoice: { id } });
    expect((await run("invoices.credit.v1", { id, lines: [{ line: 2 }] })).creditNote.number).toBe("CN-003");
  });
  it("does not take back an older change of the invoice over a credit note", async () => {
    const id = await sent(), paid = await run("invoices.paid.v1", { id, amount: 100 });
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    expect(await refusal("invoices.undo.v1", paid.undo.input)).toBe("conflict: 2026-001 was changed since, so this can no longer be taken back.");
  });
  it("leaves one that it cannot read as it is, and makes no other on a guess", async () => {
    const id = await sent(), { creditNote } = await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    host.kv.set(`credit:${creditNote.id}`, { v: 2, sheet: "?" });
    const said = "conflict: Credit note CN-001 could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.";
    for (const [action, input] of [["invoices.credit.v1", { id }], ["invoices.credit.get.v1", { number: "CN-001" }], ["invoices.credit.delete.v1", { number: "CN-001" }]] as const) expect(await refusal(action, input)).toBe(said);
    expect((await get(id)).left).toBe(1200);
    // Nor is the invoice written again without a credit note on it that a later version wrote otherwise.
    const inv = host.kv.get(`inv:${id}`) as { credits: object[] };
    host.kv.set(`inv:${id}`, { ...inv, credits: [...inv.credits, { id: "n_new", amount: { minor: 5 } }] });
    expect(await refusal("invoices.paid.v1", { id })).toContain("conflict: Invoice 2026-001 could not be read.");
  });
});

describe("what adds up", () => {
  it("takes it off the year on its own day, and what was given back on the day it was", async () => {
    const id = await sent({ date: "2026-11-10" });
    await run("invoices.paid.v1", { id, date: "2026-11-20" });
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }], date: "2026-12-02" });
    const csv = async (by: "invoiced" | "paid") => (await run("invoices.year.v1", { year: 2026, by, file: true })).file?.text.split("\r\n").slice(0, -1);
    expect(await csv("invoiced")).toEqual(['\uFEFF"Date","Number","Client","Currency","Before tax","VAT 20%","VAT 5%","Total","For invoice"', '2026-11-10,"2026-001","Lindgren",EUR,1100.00,200.00,5.00,1305.00,', '2026-12-02,"CN-001","Lindgren",EUR,-100.00,,-5.00,-105.00,"2026-001"']);
    expect((await run("invoices.year.v1", { year: 2026 })).totals).toEqual([{ currency: "EUR", count: 1, takenBack: 1, beforeTax: 1000, taxes: [{ name: "VAT", rate: 20, amount: 200 }, { name: "VAT", rate: 5, amount: 0 }], tax: 200, total: 1200 }]);
    expect((await run("invoices.year.v1", { year: 2026, by: "paid" })).totals).toMatchObject([{ count: 1, total: 1305 }]);
    await run("invoices.refunded.v1", { id, date: "2026-12-10" });
    expect(await csv("paid")).toEqual(['\uFEFF"Paid on","Number","Client","Currency","Before tax","VAT 20%","VAT 5%","Total","Invoice date","For invoice"', '2026-11-20,"2026-001","Lindgren",EUR,1100.00,200.00,5.00,1305.00,2026-11-10,', '2026-12-10,"CN-001","Lindgren",EUR,-100.00,,-5.00,-105.00,2026-11-10,"2026-001"']);
  });
  it("holds the tax of what is left once a credit note settles an invoice that was paid in part", async () => {
    const id = await sent();
    await run("invoices.paid.v1", { id, amount: 1200 });
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }] });
    // All that is left is the design at 20 %, and 1,200.00 was paid for it.
    expect((await run("invoices.year.v1", { year: 2026, by: "paid" })).totals).toEqual([{ currency: "EUR", count: 1, beforeTax: 1000, taxes: [{ name: "VAT", rate: 20, amount: 200 }, { name: "VAT", rate: 5, amount: 0 }], tax: 200, total: 1200 }]);
  });
  it("stands on the client's statement and comes off what was invoiced to them", async () => {
    const id = await sent();
    await run("invoices.paid.v1", { id, date: "2026-12-05" });
    await run("invoices.credit.v1", { id, lines: [{ line: 2 }], date: "2026-12-08" });
    const page = await run("invoices.client.get.v1", { client: "Lindgren", period: "this-year" });
    expect(page.invoiced).toEqual([{ currency: "EUR", thisYear: 1200, inAll: 1200, count: 1 }]);
    expect(page.statement).toMatchObject({ invoiced: 1305, paid: 1305, credited: 105, balance: -105, overdue: 0, entries: [{ kind: "invoice", balance: 1305 }, { kind: "payment", balance: 0 }, { kind: "credit", note: "CN-001", number: "2026-001", amount: -105, balance: -105 }] });
    expect(page.statement?.text).toContain("8 December 2026: Credit note CN-001 for 2026-001: -€105.00, balance -€105.00");
    await run("invoices.refunded.v1", { id });
    const { statement } = await run("invoices.client.get.v1", { client: "Lindgren", period: "this-year" });
    expect(statement).toMatchObject({ givenBack: 105, balance: 0 });
    expect(statement?.text).toContain("Invoiced: €1,305.00\nCredited: €105.00\nPaid: €1,305.00\nGiven back: €105.00\nBalance on 20 December 2026: €0.00");
  });
  it("shows in the command bar and for a link how it stands", async () => {
    const id = await sent(); await run("invoices.credit.v1", { id });
    expect((await run("invoices.linked.items.v1", { query: "lind" }, { actor: { kind: "app", appId: "dev.mini.platform" } } as never)).items).toMatchObject([{ state: { label: "Credited", tone: "neutral" } }]);
    expect(JSON.stringify(await run("invoices.launcher.find.v1", { query: "CN-001" }))).toContain("Credited 20 Dec");
  });
});

describe("in any order", () => {
  it("is never below nothing, and every sum is the sum of its parts", async () => {
    const seen = { credited: 0, given: 0, settled: 0, undone: 0, mixed: 0 };
    const roll = dice(97), cents = (n: number | undefined): number => Math.round((n ?? 0) * 100);
    for (let round = 0; round < 90; round++) {
      host.kv.clear(); host.kv.set("book", { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" });
      const some = Array.from({ length: 1 + roll(3) }, () => ({ what: "x", quantity: 1 + roll(4), price: (1 + roll(9999)) / 100, ...(roll(1) ? { taxes: roll(1) ? FIVE : [] } : {}) }));
      const id = await sent({ lines: some, pricesIncludeTax: !!roll(1), ...(roll(1) ? { discountPercent: roll(40) } : {}) }), total = cents((await get(id)).total);
      const undos: { undo: { input: { change: string } } | null }[] = [];
      for (let k = 0; k < 14; k++) {
        const o = await get(id), day = `2026-12-${String(1 + roll(18)).padStart(2, "0")}`, pickOne = <T,>(all: readonly T[] | undefined): T | undefined => all?.[roll(Math.max(0, all.length - 1))];
        const refund = pickOne(o.refunds), payment = pickOne(o.payments), note = pickOne(o.creditNotes), what = o.toGiveBack && roll(1) ? 3 : roll(7);
        const did = await (what === 0 ? run("invoices.paid.v1", { id, ...(roll(1) ? { amount: (1 + roll(Math.max(0, cents(o.left) - 1))) / 100 } : {}), date: day })
          : what === 1 ? run("invoices.credit.v1", { id, date: day, lines: o.lines.map((l, i) => ({ line: i + 1, quantity: roll(l.quantity) })) })
          : what === 2 ? run("invoices.credit.v1", { id }) : what === 3 ? run("invoices.refunded.v1", { id, ...(roll(1) ? { amount: (1 + roll(Math.max(0, cents(o.toGiveBack) - 1))) / 100 } : {}) })
          : what === 4 && refund ? run("invoices.refund.remove.v1", { id, refund: refund.id }) : what === 5 && payment ? run("invoices.payment.remove.v1", { id, payment: payment.id })
          : what === 6 && note ? run("invoices.credit.delete.v1", { id: note.id }) : undos.length ? undo(undos.pop() ?? { undo: null }).then(() => null) : Promise.resolve(null)).catch((e: { code?: string }) => { expect(["conflict", "invalid_input", "not_found"], String((e as Error).message)).toContain(e.code); return null; });
        if (did) undos.push(did as (typeof undos)[number]);
        const now = await get(id), credited = cents(now.credited), given = cents(now.givenBack), paid = cents(now.paid);
        expect(credited).toBeLessThanOrEqual(total);
        expect(cents(now.left)).toBe(Math.max(0, total - credited - (paid - given)));
        expect(cents(now.toGiveBack)).toBe(credited ? Math.max(0, paid - given - (total - credited)) : 0);
        expect((now.creditNotes ?? []).reduce((n, c) => n + cents(c.total), 0)).toBe(credited);
        expect(credited === total).toBe(now.state === "credited");
        const [by] = (await run("invoices.year.v1", { year: 2026 })).totals, [money] = (await run("invoices.year.v1", { year: 2026, by: "paid" })).totals;
        expect(cents(by?.total)).toBe(total - credited);
        expect(cents(by?.beforeTax) + cents(by?.tax)).toBe(total - credited);
        expect(cents(money?.total)).toBe(paid - given);
        expect(cents(money?.beforeTax) + cents(money?.tax)).toBe(paid - given);
        if (now.state === "credited") seen.credited++;
        if (given) seen.given++;
        if (!did && what === 7) seen.undone++;
        if ((now.creditNotes?.length ?? 0) > 1) seen.mixed++;
        if (credited && money && !now.left && !now.toGiveBack) seen.settled++;
        // Settled: what was paid holds exactly the tax on what is left.
        if (cents(now.left) === 0 && !now.toGiveBack && money) for (const t of by?.taxes ?? []) expect(cents(money.taxes.find((x) => x.rate === t.rate)?.amount), JSON.stringify(now)).toBe(cents(t.amount));
        const page = await run("invoices.client.get.v1", { client: "Lindgren", period: "all" });
        expect(cents(page.statement?.balance)).toBe(cents(now.left) - cents(now.toGiveBack));
      }
    }
    // It went everywhere it was meant to go.
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(5);
  }, 30_000);
});
