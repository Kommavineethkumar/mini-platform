// The actions of quotes on a stand-in host: numbers, answers, the one invoice a quote becomes, and that no sum of invoices ever holds one.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
let host: TestHost, restore: () => void;
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
});
afterEach(() => restore());
const on = (y: number, m: number, d: number): void => { restore(); host.clock.set(new Date(y, m - 1, d, 10)); restore = host.clock.install(); };

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
async function refusal<K extends keyof Actions & string>(action: K, input: unknown): Promise<string> {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
}
const LINE = [{ what: "Poster", price: 100 }];
const create = async (client = "Lindgren", more: Actions["invoices.quote.create.v1"]["input"] = {}) => (await run("invoices.quote.create.v1", { client, lines: LINE, ...more })).quote;
const mark = (id: string, status: "sent" | "accepted" | "declined" | "draft", more: { date?: string; reason?: string } = {}) => run("invoices.quote.status.v1", { id, status, ...more });
const sent = async (client?: string, more?: Actions["invoices.quote.create.v1"]["input"]) => (await mark((await create(client, more)).id, "sent")).quote;
const quotes = async (): Promise<string[]> => (await run("invoices.quote.list.v1", {})).quotes.map((q) => `${q.number} ${q.state}`);
const invoices = async (): Promise<string[]> => (await run("invoices.list.v1", {})).invoices.map((i) => `${i.number} ${i.state}`);
const undo = (d: { undo: { input: { change: string } } | null }) => run("invoices.undo.v1", d.undo?.input ?? { change: "" });

describe("writing a quote", () => {
  it("makes a draft that holds 30 days, with the sums of an invoice and nothing owed on it", async () => {
    const r = await run("invoices.quote.create.v1", { client: "Lindgren", lines: [{ what: "Logo", price: "1.250,50" }], taxes: [{ name: "VAT", rate: 25 }], discountPercent: 10, opening: "Thank you for asking" });
    expect(r).toMatchObject({ message: "Saved Q-0001 for Lindgren as a draft.", quote: { number: "Q-0001", date: "2026-12-20", until: "2027-01-19", state: "draft", discount: 125.05, total: 1406.81, opening: "Thank you for asking", from: { title: "Quote" } } });
    expect(r.quote.text).toContain("Holds until: 19 January 2027");
    expect(r.quote).not.toHaveProperty("due");
  });
  it("remembers how long the last one held and its terms, but not what an assistant wrote on one", async () => {
    await create("A", { until: "2027-01-03", terms: "Half first", showHowToPay: true });
    expect(await create("B")).toMatchObject({ until: "2027-01-03", terms: "Half first", showHowToPay: true });
    await worker["invoices.quote.create.v1"]({ client: "C", lines: LINE, until: "2026-12-21", terms: "Other" }, host.ctxFor(AGENT));
    expect((await run("invoices.setup.v1", {})).quotes).toMatchObject({ count: 3, holdDays: 14, terms: "Half first", showHowToPay: true });
  });
  it("forgets the days and terms of a quote that was taken back, unless another one has them since", async () => {
    const usual = async () => { const { holdDays, terms } = (await run("invoices.setup.v1", {})).quotes; return [holdDays, terms]; };
    const wrong = await run("invoices.quote.create.v1", { client: "A", lines: LINE, until: "2026-12-21", terms: "Hafl first" });
    expect(await usual()).toEqual([1, "Hafl first"]);
    await undo(wrong);
    expect(await usual()).toEqual([30, ""]);
    const first = await run("invoices.quote.create.v1", { client: "A", lines: LINE, terms: "Half first" });
    await create("B", { until: "2027-01-03", terms: "All first" });
    await undo(first);
    expect(await usual()).toEqual([14, "All first"]);
  });
  it("shares the clients with invoices, and drops one again that was only on a quote taken back", async () => {
    const made = await run("invoices.quote.create.v1", { client: "Tern Films", clientAddress: "1 Quay", currency: "USD", lines: LINE });
    expect((await run("invoices.create.v1", { client: "tern films" })).invoice).toMatchObject({ client: "Tern Films", clientAddress: "1 Quay", currency: "USD" });
    const other = await run("invoices.quote.create.v1", { client: "Once", lines: LINE });
    await undo(other); await undo(made);
    expect((await run("invoices.setup.v1", {})).clients.map((c) => c.name)).toEqual(["Tern Films"]);
    expect(await quotes()).toEqual([]);
  });
  it.each([
    [{ until: "2026-12-19" }, "The day it holds until is before the day of the quote. Choose a later one."],
    [{ until: "soon" }, "until must be a real day written like 2026-12-03."],
    [{ number: " " }, "Give the quote a number, like Q-0001."],
    [{ lines: Array(201).fill({ what: "a", price: 1 }) }, "A quote can have up to 200 lines."],
    [{ terms: "x".repeat(1001) }, "The terms can be up to 1000 characters."],
  ])("refuses %j with a sentence", async (input, message) => { expect(await refusal("invoices.quote.create.v1", input)).toBe(message); });
  it("makes the same draft once when an assistant asks twice", async () => {
    const ask = (): Promise<unknown> => worker["invoices.quote.create.v1"]({ client: "Lindgren", lines: LINE }, host.ctxFor(AGENT)) as Promise<unknown>;
    await ask();
    expect(await ask()).toMatchObject({ already: true, undo: null, message: "Q-0001 for Lindgren is there already, as a draft." });
    expect(await quotes()).toEqual(["Q-0001 draft"]);
  });
});

describe("numbers of quotes", () => {
  it("count by themselves, never with those of invoices", async () => {
    await create(); await run("invoices.create.v1", { client: "A", lines: LINE }); await create();
    expect([await quotes(), await invoices()]).toEqual([["Q-0002 draft", "Q-0001 draft"], ["2026-001 draft"]]);
    expect((await create("X", { number: "2026-001" })).number).toBe("2026-001");
    expect((await run("invoices.setup.v1", {})).nextNumber).toBe("2026-002");
    expect(await refusal("invoices.quote.create.v1", { number: "q-0001" })).toBe("q-0001 is used already. Type a number that no quote had before.");
  });
  it("go on from the first one the person typed, and from one set in the details, which can be taken back", async () => {
    await create("A", { number: "EST-07" });
    expect((await create()).number).toBe("EST-08");
    const r = await run("invoices.setup.save.v1", { nextQuoteNumber: "2026/01" });
    expect(r.setup.quotes.nextNumber).toBe("2026/01");
    expect(await refusal("invoices.setup.save.v1", { nextQuoteNumber: "EST-07" })).toContain("is used already");
    on(2027, 1, 4);
    expect((await run("invoices.setup.v1", {})).quotes.nextNumber).toBe("2027/01");
    await undo(r);
    expect((await run("invoices.setup.v1", {})).quotes.nextNumber).toBe("EST-09");
  });
  it("say the number that really comes next, all through the new year", async () => {
    await create("A", { number: "2026/01" });
    on(2027, 1, 4);
    const [one, two] = [await create("B"), await create("C")];
    expect([one.number, two.number, (await run("invoices.setup.v1", {})).quotes.nextNumber]).toEqual(["2027/01", "2027/02", "2027/03"]);
    expect((await run("invoices.quote.delete.v1", { id: two.id })).detail).toBe("The next quote gets 2027/02.");
  });
  it("are given again for an untouched draft, and never for one that went out or was printed", async () => {
    expect((await run("invoices.quote.delete.v1", { id: (await create()).id })).detail).toBe("The next quote gets Q-0001.");
    const q = await create();
    await run("invoices.handed.v1", { id: q.id });
    const gone = await run("invoices.quote.delete.v1", { id: q.id });
    expect(gone.detail).toBe("Its number stays used. The next quote is Q-0002.");
    await undo(gone);
    expect(await quotes()).toEqual(["Q-0001 draft"]);
    expect((await create()).number).toBe("Q-0002");
  });
  it("are not taken twice by two writers at the same moment", async () => {
    const both = await Promise.all(["A", "B"].map((client) => host.run(worker, "invoices.quote.create.v1", { client }))) as { quote: { number: string } }[];
    expect(both.map((r) => r.quote.number).sort()).toEqual(["Q-0001", "Q-0002"]);
  });
});

describe("sent and answered", () => {
  it("expires by the day without being written, and may still be accepted, which is said", async () => {
    const q = await sent("Lindgren", { until: "2026-12-31" }), kept = JSON.stringify([...host.kv]);
    on(2026, 12, 31); expect(await quotes()).toEqual(["Q-0001 sent"]);
    on(2027, 1, 4); expect(await run("invoices.quote.list.v1", {})).toMatchObject({ waiting: [], quotes: [{ state: "expired", stands: "Expired 4 days ago" }] });
    expect(JSON.stringify([...host.kv])).toBe(kept);
    const yes = await mark(q.id, "accepted", { reason: "Finally" });
    expect(yes).toMatchObject({ detail: "It held until 31 Dec 2026, so this came 4 days late.", quote: { state: "accepted", daysLate: 4, reason: "Finally", stands: "Accepted 4 Jan, 4 days late" } });
    await undo(yes);
    expect(await quotes()).toEqual(["Q-0001 expired"]);
  });
  it("takes a day and a reason, changes its mind, and goes back step by step", async () => {
    const q = await create("Lindgren", { date: "2026-12-10" }), out = await mark(q.id, "sent", { date: "2026-12-11" }), no = await mark(q.id, "declined", { date: "2026-12-15", reason: "Too expensive" });
    expect(no.quote).toMatchObject({ state: "declined", sentOn: "2026-12-11", answeredOn: "2026-12-15", reason: "Too expensive" });
    expect(await refusal("invoices.quote.status.v1", { id: q.id, status: "accepted", date: "2026-12-10" })).toBe("It was sent on 11 Dec. Choose that day or a later one.");
    expect(await refusal("invoices.quote.status.v1", { id: q.id, status: "accepted", date: "2026-12-21" })).toBe("Choose today or an earlier day.");
    expect(await refusal("invoices.quote.status.v1", { id: q.id, status: "declined" })).toBe("Q-0001 was marked as declined on 15 Dec already.");
    const yes = await mark(q.id, "accepted");
    expect(yes.quote).not.toHaveProperty("reason");
    await undo(yes); expect((await run("invoices.quote.get.v1", { id: q.id })).reason).toBe("Too expensive");
    await undo(no); await undo(out);
    expect(await quotes()).toEqual(["Q-0001 draft"]);
    expect(await refusal("invoices.quote.status.v1", { id: q.id, status: "maybe" })).toBe("status must be one of sent, accepted, declined, draft.");
  });
  it("accepts a draft as sent on its day, needs a client and a line, and can be a draft again", async () => {
    const q = await create("Lindgren", { date: "2026-12-15" });
    expect((await mark(q.id, "accepted")).quote).toMatchObject({ state: "accepted", sentOn: "2026-12-15" });
    expect((await mark(q.id, "sent")).quote).toMatchObject({ state: "sent", sentOn: "2026-12-15" });
    expect((await mark(q.id, "draft")).quote).not.toHaveProperty("sentOn");
    expect(await refusal("invoices.quote.status.v1", { id: (await run("invoices.quote.create.v1", { client: "A" })).quote.id, status: "sent" })).toBe("Add a line with what the quote is for first.");
  });
  it("is not changed in silence once it was sent, and a corrected copy takes its place", async () => {
    await run("invoices.setup.save.v1", { name: "Rowan" });
    const q = await sent();
    await run("invoices.setup.save.v1", { name: "Reed" });
    expect((await run("invoices.quote.get.v1", { id: q.id })).from.name).toBe("Rowan");
    expect(await refusal("invoices.quote.update.v1", { id: q.id, set: { note: "x" } })).toContain("Q-0001 was sent, so the client has it as it is.");
    expect((await run("invoices.quote.update.v1", { id: q.id, set: { until: "2027-03-01" }, changeSent: true })).quote).toMatchObject({ until: "2027-03-01", state: "sent" });
    const copy = await run("invoices.quote.copy.v1", { id: q.id, corrected: true }), out = await mark(copy.quote.id, "sent");
    expect(out.detail).toBe("Q-0001 no longer counts.");
    expect(await quotes()).toEqual(["Q-0002 sent", "Q-0001 replaced"]);
    expect((await run("invoices.quote.list.v1", {})).waiting).toEqual([{ currency: "EUR", total: 100, count: 1 }]);
    expect(await refusal("invoices.quote.invoice.v1", { id: q.id })).toBe("Q-0001 was replaced by Q-0002. Make the invoice from that one.");
    await undo(out);
    expect((await quotes()).sort()).toEqual(["Q-0001 sent", "Q-0002 draft"]);
  });
});

describe("the invoice a quote becomes", () => {
  it("is a draft with everything on it, its own number and days, and links both ways", async () => {
    const q = await sent("Lindgren", { date: "2026-12-01", taxes: [{ name: "VAT", rate: 25 }], discountAmount: 10, note: "Order 7", opening: "Hello", terms: "Half first", currency: "USD" }), made = await run("invoices.quote.invoice.v1", { number: "Q-0001" });
    expect(made).toMatchObject({ message: "Made invoice 2026-001 from Q-0001.", detail: "Q-0001 is marked as accepted. It is a draft, due 3 Jan 2027.", quote: { state: "accepted", invoice: { number: "2026-001" } }, invoice: { number: "2026-001", state: "draft", date: "2026-12-20", due: "2027-01-03", currency: "USD", total: 112.5, note: "Order 7", quote: { id: q.id, number: "Q-0001" } } });
    expect(made.invoice.text).not.toContain("Half first");
    expect(made.invoice.from.title).toBe("Invoice");
  });
  it("is made once: a second press answers the same one, and so do two at the same moment", async () => {
    const q = await sent(), both = await Promise.all([1, 2].map(() => host.run(worker, "invoices.quote.invoice.v1", { id: q.id }))) as { already?: true; invoice: { id: string } }[];
    expect(both.filter((r) => r.already)).toHaveLength(1);
    expect(new Set(both.map((r) => r.invoice.id)).size).toBe(1);
    expect(await run("invoices.quote.invoice.v1", { id: q.id })).toMatchObject({ already: true, undo: null, message: "Q-0001 became invoice 2026-001 already." });
    expect(await invoices()).toEqual(["2026-001 draft"]);
  });
  it("goes away with undo, which frees the quote and its number", async () => {
    const q = await sent(), made = await run("invoices.quote.invoice.v1", { id: q.id });
    await undo(made);
    expect([await invoices(), await quotes(), (await run("invoices.setup.v1", {})).nextNumber]).toEqual([[], ["Q-0001 sent"], "2026-001"]);
    expect((await run("invoices.setup.v1", {})).clients.map((c) => c.name)).toEqual(["Lindgren"]);
    expect((await run("invoices.quote.get.v1", { id: q.id }))).not.toHaveProperty("invoiceDeleted");
    expect((await run("invoices.quote.invoice.v1", { id: q.id })).invoice.number).toBe("2026-001");
  });
  it("is not taken back over what came after it", async () => {
    const q = await sent(), made = await run("invoices.quote.invoice.v1", { id: q.id });
    await run("invoices.update.v1", { id: made.invoice.id, set: { note: "Mine" } });
    expect(await refusal("invoices.undo.v1", made.undo?.input)).toBe("2026-001 was changed since, so this can no longer be taken back.");
  });
  it("when it was deleted the quote says so and makes another, and the first cannot come back beside it", async () => {
    const q = await sent(), first = (await run("invoices.quote.invoice.v1", { id: q.id })).invoice;
    await run("invoices.sent.v1", { id: first.id });
    const gone = await run("invoices.delete.v1", { id: first.id });
    expect((await run("invoices.quote.list.v1", {}))).toMatchObject({ toInvoice: 1, quotes: [{ state: "accepted", invoiceDeleted: "2026-001" }] });
    const second = await run("invoices.quote.invoice.v1", { id: q.id });
    expect(second.invoice.number).toBe("2026-002");
    expect(await refusal("invoices.undo.v1", gone.undo.input)).toBe("Q-0001 became invoice 2026-002 meanwhile. Delete that one first, then this can come back.");
    await undo(second); await undo(gone);
    expect((await run("invoices.quote.get.v1", { id: q.id })).invoice).toEqual({ id: first.id, number: "2026-001" });
  });
  it("is still the one after it was corrected, and holds the quote as it is", async () => {
    const q = await sent(), first = (await run("invoices.quote.invoice.v1", { id: q.id })).invoice;
    await run("invoices.sent.v1", { id: first.id });
    const copy = (await run("invoices.copy.v1", { id: first.id, corrected: true })).invoice;
    await run("invoices.sent.v1", { id: copy.id });
    expect(copy.quote).toEqual({ id: q.id, number: "Q-0001" });
    expect((await run("invoices.quote.invoice.v1", { id: q.id })).invoice.number).toBe("2026-002");
    expect((await run("invoices.copy.v1", { id: first.id })).invoice).not.toHaveProperty("quote");
    expect(await refusal("invoices.quote.status.v1", { id: q.id, status: "declined" })).toBe("Q-0001 became invoice 2026-002, so it stays as it is. Copy it for a new quote, or delete that invoice first.");
    expect((await run("invoices.quote.delete.v1", { id: q.id })).detail).toBe("Invoice 2026-002 stays. Its number stays used. The next quote is Q-0002.");
    expect(await invoices()).toHaveLength(3);
  });
  it("is said to be cancelled once it is", async () => {
    const q = await sent(), { invoice } = await run("invoices.quote.invoice.v1", { id: q.id });
    await run("invoices.sent.v1", { id: invoice.id });
    expect(await run("invoices.quote.get.v1", { id: q.id })).not.toHaveProperty("invoiceCancelled");
    const off = await run("invoices.cancel.v1", { id: invoice.id });
    expect(await run("invoices.quote.list.v1", {})).toMatchObject({ toInvoice: 0, quotes: [{ invoice: { number: "2026-001" }, invoiceCancelled: true }] });
    expect(await run("invoices.quote.invoice.v1", { id: q.id })).toMatchObject({ already: true, message: "Q-0001 became invoice 2026-001 already, which was cancelled. Copy that one for a new invoice." });
    await undo(off);
    expect(await run("invoices.quote.get.v1", { id: q.id })).not.toHaveProperty("invoiceCancelled");
  });
  it("is refused from a draft and a declined one, with what to do", async () => {
    const q = await create();
    expect(await refusal("invoices.quote.invoice.v1", { id: q.id })).toBe("Q-0001 is still a draft. Mark it as sent or accepted first.");
    await mark(q.id, "declined");
    expect(await refusal("invoices.quote.invoice.v1", { id: q.id })).toBe("Q-0001 was declined. If the client changed their mind, mark it as accepted first.");
    expect(await refusal("invoices.quote.invoice.v1", { number: "Q-9" })).toBe("No quote has the number Q-9.");
    expect(await refusal("invoices.quote.invoice.v1", {})).toBe("Say which quote: give its id or its number, like Q-0001.");
  });
});

it("is in no sum, list, file, widget or search of the invoices", async () => {
  await sent("Quoted Co"); await mark((await sent("Agreed Co")).id, "accepted");
  const words = JSON.stringify([
    await run("invoices.list.v1", {}), await run("invoices.list.v1", { query: "co" }), await run("invoices.year.v1", { file: true }), await run("invoices.year.v1", { by: "paid", file: true }), await run("invoices.widget.waiting.v1", {}), await run("invoices.launcher.find.v1", {}),
    await host.run(worker, "invoices.linked.items.v1", { query: "co" }, { actor: { kind: "app", appId: "dev.mini.platform" } as never }),
  ]);
  for (const word of ["Quoted", "Agreed", "Q-000"]) expect(words).not.toContain(word);
  expect((await run("invoices.list.v1", {})).waiting).toEqual([]);
  expect((await run("invoices.setup.v1", {})).invoices).toBe(0);
  expect([...host.kv.keys()].filter((k) => /^(inv|year):/.test(k))).toEqual([]);
});

it("lists by state and words, says how many are in each, and counts what waits whatever was asked for", async () => {
  await sent("Tern", { until: "2026-12-24" }); await sent("Lindgren", { currency: "USD", until: "2027-02-01" }); await create("Tern Films");
  expect(await run("invoices.quote.list.v1", { query: "tern", state: "draft" })).toMatchObject({ count: 1, expiringSoon: 1, toInvoice: 0, waiting: [{ currency: "EUR", total: 100 }, { currency: "USD", total: 100 }], states: [{ state: "draft", count: 1 }, { state: "sent", count: 1 }] });
  expect(await refusal("invoices.quote.list.v1", { state: "open" })).toBe("state must be one of draft, sent, accepted, declined, expired, replaced.");
});

it("leaves quotes it cannot read as they are, says so, and still opens the invoices", async () => {
  host.kv.set("quotes:2026", { v: 2, byId: {} });
  expect(await refusal("invoices.quote.create.v1", { client: "A" })).toContain("Your list of quotes for 2026 could not be read.");
  expect((await run("invoices.setup.v1", {})).quotes.count).toBe(0);
  const made = await run("invoices.create.v1", { client: "A", lines: LINE });
  await undo(made);
  expect(host.kv.get("quotes:2026")).toEqual({ v: 2, byId: {} });
  host.kv.delete("quotes:2026");
  const q = await create(), key = `quote:${q.id}`;
  host.kv.set(key, { ...(host.kv.get(key) as object), project: "Harbour" });
  await mark(q.id, "sent");
  expect(host.kv.get(key)).toMatchObject({ project: "Harbour", sent: "2026-12-20" });
});
