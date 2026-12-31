import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen } from "@mini/types/launcher";
import { redactWidgetOutput } from "@mini/types/redaction";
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

/** Runs an action and holds its answer to the manifest's schema. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
/** What it says when it refuses; nothing may have been written. */
async function refusal<K extends keyof Actions & string>(action: K, input: unknown): Promise<string> {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
}
const LINE = [{ what: "Poster", price: 100 }];
const create = async (client = "Lindgren", more: Actions["invoices.create.v1"]["input"] = {}) => (await run("invoices.create.v1", { client, lines: LINE, ...more })).invoice;
const sent = async (client?: string, more?: Actions["invoices.create.v1"]["input"]) => { const o = await create(client, more); return (await run("invoices.sent.v1", { id: o.id, date: o.date })).invoice; };
const numbers = async (): Promise<string[]> => (await run("invoices.list.v1", {})).invoices.map((i) => `${i.number} ${i.state}`);
const undo = (d: { undo: { input: { change: string } } | null }) => run("invoices.undo.v1", d.undo?.input ?? { change: "" });

it("declares exactly the actions it has, and none that looks may change something", () => {
  expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
  for (const a of manifest.actions) expect("preview" in a, a.id).toBe(a.sideEffect !== "none");
});

describe("what is kept but cannot be read", () => {
  it.each([
    ["clients", { v: 2, byId: { a: { name: "Tern Films" } } }, "Your clients"],
    ["book", { v: 2, sender: { name: "Ana" } }, "Your details"],
    ["year:2026", { v: 2, byId: { a: { number: "2026-001" } } }, "Your list of invoices for 2026"],
  ])("leaves %s as it is, and says so", async (key, value, what) => {
    host.kv.set(key, value);
    expect(await refusal("invoices.create.v1", { client: "Lindgren", lines: LINE })).toBe(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.`);
    expect(await refusal("invoices.setup.v1", {})).toContain("could not be read");
    expect(host.kv.get(key)).toEqual(value);
  });
  it("takes along one invoice, client or detail it cannot read, and never gives its number again", async () => {
    await create("Tern Films");
    const row = { id: "i_odd", number: "2026-002", currency: { code: "EUR" }, total: 5000 }, client = { id: "c_odd", company: "Alder" }, tax = { label: "VAT", rate: 2500 };
    const put = (key: string, field: string, odd: unknown) => { const v = host.kv.get(key) as Record<string, unknown[] | undefined>; host.kv.set(key, { ...v, [field]: [...(v[field] ?? []), odd] }); };
    put("year:2026", "rows", row); put("clients", "list", client); put("book", "taxes", tax);
    host.kv.set("book", { ...(host.kv.get("book") as object), next: "2026-002", iban: "in the safe" });
    expect((await create("Lindgren", { taxes: [] })).number).toBe("2026-003");
    expect((host.kv.get("year:2026") as { rows: unknown[] }).rows).toContainEqual(row);
    expect((host.kv.get("clients") as { list: unknown[] }).list).toContainEqual(client);
    expect(host.kv.get("book")).toMatchObject({ iban: "in the safe" });
    for (const { id } of (await run("invoices.list.v1", {})).invoices) await run("invoices.delete.v1", { id });
    expect((host.kv.get("year:2026") as { rows: unknown[] }).rows).toEqual([row]);
  });
  it("keeps what a newer version wrote about a client or a payment when another invoice is written or another payment comes in", async () => {
    const { id } = await sent("Tern Films", { lines: [{ what: "Film", price: 1000 }] }), key = `inv:${id}`;
    await run("invoices.paid.v1", { id, amount: 10 });
    const clients = host.kv.get("clients") as { list: object[] }, invoice = host.kv.get(key) as { payments: object[] };
    host.kv.set("clients", { ...clients, list: clients.list.map((c) => ({ ...c, email: "bills@tern.example" })) });
    host.kv.set(key, { ...invoice, payments: invoice.payments.map((p) => ({ ...p, reference: "RF18" })) });
    await run("invoices.paid.v1", { id, amount: 20 });
    expect(host.kv.get(key)).toMatchObject({ payments: [{ amount: 1000, reference: "RF18" }, { amount: 2000 }] });
    await create("Lindgren");
    expect((host.kv.get("clients") as { list: object[] }).list).toContainEqual(expect.objectContaining({ name: "Tern Films", email: "bills@tern.example" }));
  });
  it("leaves an invoice whose lines or payments it cannot read as it is, and takes one odd payment along", async () => {
    const { id } = await sent("Tern Films", { lines: [{ what: "Film", price: 1000 }] }), key = `inv:${id}`, whole = host.kv.get(key) as object;
    host.kv.set(key, { ...whole, lines: { 1: "Film" } });
    expect(await refusal("invoices.paid.v1", { id })).toBe("Invoice 2026-001 could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.");
    host.kv.set(key, { ...whole, payments: "[{\"id\"" });
    expect(await refusal("invoices.paid.v1", { id, amount: 10 })).toContain("Invoice 2026-001 could not be read.");
    const odd = { id: "p_odd", on: "2026-12-01", minor: 5000 };
    host.kv.set(key, { ...whole, payments: [odd], project: "Harbour" });
    await run("invoices.paid.v1", { id, amount: 10 });
    expect(host.kv.get(key)).toMatchObject({ project: "Harbour", payments: [{ amount: 1000 }, odd] });
  });
});

describe("writing an invoice", () => {
  it("makes a draft with a number, a due day and exact sums before anything is set up", async () => {
    host.kv.clear();
    await run("invoices.setup.save.v1", { currency: "eur" });
    const r = await run("invoices.create.v1", { client: " Lindgren  Studio ", lines: [{ what: "Logo", price: "1.250,50" }, { what: "Hours", quantity: 1.5, price: 72.5 }], taxes: [{ name: "VAT", rate: "25" }], discountPercent: 10 });
    expect(r.message).toBe("Saved 2026-001 for Lindgren Studio as a draft.");
    expect(r.invoice).toMatchObject({ number: "2026-001", client: "Lindgren Studio", date: "2026-12-20", due: "2027-01-03", state: "draft", subtotal: 1359.25, discount: 135.93, beforeTax: 1223.32, taxes: [{ name: "VAT", rate: 25, amount: 305.83 }], total: 1529.15 });
    expect(r.invoice.text).toContain("Total: €1,529.15");
  });
  it("keeps the client, their currency and taxes for next time, and the last taxes for a new client", async () => {
    await create("Tern Films", { clientAddress: "1 Quay\nBergen", currency: "USD", taxes: [] });
    await create("Lindgren", { taxes: [{ name: "VAT", rate: 25 }] });
    expect(await create("tern films")).toMatchObject({ client: "Tern Films", clientAddress: "1 Quay\nBergen", currency: "USD", taxes: [] });
    expect((await create("Somebody new")).taxes).toMatchObject([{ name: "VAT", rate: 25, amount: 25 }]);
    expect((await run("invoices.setup.v1", {})).clients.map((c) => c.name)).toEqual(["Somebody new", "Tern Films", "Lindgren"]);
  });
  it.each([
    [{ lines: [{ what: "a", price: 1.234 }] }, "Line 1, price: give at most 2 decimals."],
    [{ lines: [{ what: "a", price: "lots" }] }, "Line 1, price: Type the amount as a number, like 12.50."],
    [{ lines: [{ what: "a" }] }, "Line 1, price: give a number, 0 or above."],
    [{ lines: [{ what: "a", price: 5, quantity: -1 }] }, "Line 1, quantity: give a number, 0 or above."],
    [{ lines: "a" }, "lines must be a list, each with what and price."],
    [{ lines: Array(201).fill({ what: "a", price: 1 }) }, "An invoice can have up to 200 lines."],
    [{ lines: [{ what: "a", price: 9e9, quantity: 9 }] }, "The total is too large to keep. It has to stay below 10 billion."],
    [{ taxes: [{ name: " ", rate: 5 }] }, "Give tax 1 the name it has on your invoices, like VAT."],
    [{ taxes: [{ name: "VAT", rate: 101 }] }, "VAT: Type a percentage up to 100."],
    [{ taxes: Array(3).fill({ name: "a", rate: 1 }) }, "An invoice can have up to 2 taxes."],
    [{ lines: LINE, discountAmount: 101 }, "The discount is more than the lines come to."],
    [{ lines: LINE, discountAmount: 1, discountPercent: 1 }, "Give the discount as a percentage or as an amount, not both."],
    [{ date: "2026-02-30" }, "date must be a real day written like 2026-12-03."],
    [{ date: "2026-12-10", due: "2026-12-09" }, "It is due before the day of the invoice. Choose a later due date."],
    [{ currency: "ABC" }, "currency must be a three-letter code in use today, like EUR, INR or USD."],
    [{ client: 5 }, "The client's name must be text."],
    [{ note: "x".repeat(1001) }, "The note can be up to 1000 characters."],
    [{ number: " " }, "Give the invoice a number, like 2026-001."],
  ])("refuses %j with a sentence", async (input, message) => { expect(await refusal("invoices.create.v1", input)).toBe(message); });
  it("keeps yen without and dinars with three decimals", async () => {
    expect(await create("A", { currency: "JPY", lines: [{ what: "a", price: 1250, quantity: 0.333 }] })).toMatchObject({ total: 416 });
    expect(await create("B", { currency: "KWD", lines: [{ what: "a", price: 1.255 }], taxes: [{ name: "T", rate: 5 }] })).toMatchObject({ total: 1.318 });
  });
  it("changes the currency only where the amounts fit it", async () => {
    const o = await create("A", { lines: [{ what: "a", price: 12.5 }] });
    expect(await refusal("invoices.update.v1", { id: o.id, set: { currency: "JPY" } })).toBe("Give the lines again with prices in Japanese yen: €12.50 does not fit.");
    expect((await run("invoices.update.v1", { id: o.id, set: { currency: "KWD" } })).invoice).toMatchObject({ currency: "KWD", total: 12.5 });
  });
});

describe("numbers", () => {
  it("never gives one twice, and goes on from one the person typed", async () => {
    await create("A", { number: "INV-012" });
    expect((await create()).number).toBe("INV-013");
    expect(await refusal("invoices.create.v1", { client: "B", number: "inv-012" })).toBe("inv-012 is used already. Type a number that no invoice had before.");
    await create("C", { number: "INV-015" });
    await create("D", { number: "INV-014" });
    expect((await create()).number).toBe("INV-016");
  });
  it("moves on with the year, not with a date ahead of it", async () => {
    expect((await create("A", { date: "2027-01-02" })).number).toBe("2026-001");
    restore();
    host.clock.set(new Date(2027, 0, 4, 9));
    restore = host.clock.install();
    expect((await run("invoices.setup.v1", {})).nextNumber).toBe("2027-001");
    expect((await create()).number).toBe("2027-001");
    expect((await create()).number).toBe("2027-002");
  });
  it("says the number that really comes next, all through the new year", async () => {
    await create();
    restore();
    host.clock.set(new Date(2027, 0, 4, 9));
    restore = host.clock.install();
    const [first, second] = [await create(), await create()];
    expect((await run("invoices.setup.v1", {})).nextNumber).toBe("2027-003");
    expect((await run("invoices.delete.v1", { id: second.id })).detail).toBe("The next invoice gets 2027-002.");
    await create();
    expect((await run("invoices.delete.v1", { id: first.id })).detail).toBe("No invoice has 2027-001 now. You can type it on another one.");
    expect((await create()).number).toBe("2027-003");
    const out = await sent();
    expect((await run("invoices.delete.v1", { id: out.id })).detail).toBe("Its number stays used. The next invoice is 2027-005.");
  });
  it("offers a new year's first number when nothing has it yet, and says that when one that went out is deleted", async () => {
    const out = await sent();
    restore();
    host.clock.set(new Date(2027, 0, 4, 9));
    restore = host.clock.install();
    await create("Typed", { number: "2027-001" });
    expect((await run("invoices.setup.v1", {})).nextNumber).toBe("2027-002");
    expect((await run("invoices.delete.v1", { id: out.id })).detail).toBe("Its number stays used. The next invoice is 2027-002.");
  });
  it("keeps a year that goes over two until it ends, and then starts again", async () => {
    const on = (y: number, m: number, d: number): void => { restore(); host.clock.set(new Date(y, m - 1, d, 9)); restore = host.clock.install(); };
    await create("A", { number: "INV/2026-27/041" });
    on(2027, 1, 4);
    expect((await run("invoices.setup.v1", {})).nextNumber).toBe("INV/2026-27/042");
    expect((await create()).number).toBe("INV/2026-27/042");
    on(2027, 3, 31);
    expect((await create()).number).toBe("INV/2026-27/043");
    on(2027, 4, 1);
    expect([(await create()).number, (await create()).number]).toEqual(["INV/2027-28/001", "INV/2027-28/002"]);
    on(2029, 2, 1);
    expect((await create()).number).toBe("INV/2028-29/001");
  });
  it("gives the number of an untouched draft again, and that of one that went out never", async () => {
    await create();
    const draft = await create();
    expect(await run("invoices.delete.v1", { id: draft.id })).toMatchObject({ message: "Deleted 2026-002 for Lindgren.", detail: "The next invoice gets 2026-002." });
    const out = await sent();
    expect(out.number).toBe("2026-002");
    expect((await run("invoices.delete.v1", { id: out.id })).detail).toBe("Its number stays used. The next invoice is 2026-003.");
    expect(await refusal("invoices.create.v1", { number: "2026-002" })).toContain("is used already");
    expect((await create()).number).toBe("2026-003");
  });
  it("counts a printed or copied draft as gone out", async () => {
    const o = await create();
    await run("invoices.handed.v1", { id: o.id });
    expect((await run("invoices.delete.v1", { id: o.id })).detail).toBe("Its number stays used. The next invoice is 2026-002.");
  });
  it("says so when a draft in the middle leaves a gap", async () => {
    const first = await create();
    await create();
    expect((await run("invoices.delete.v1", { id: first.id })).detail).toBe("No invoice has 2026-001 now. You can type it on another one.");
    expect((await create("X", { number: "2026-001" })).number).toBe("2026-001");
    expect((await create()).number).toBe("2026-003");
  });
  it("brings a deleted one back under its number, or says which one it has now", async () => {
    const d = await run("invoices.delete.v1", { id: (await create("Old")).id });
    await create("New");
    expect((await undo(d)).message).toBe("2026-001 is in use now, so it came back as 2026-002.");
    expect((await numbers()).sort()).toEqual(["2026-001 draft", "2026-002 draft"]);
    const e = await run("invoices.delete.v1", { id: (await sent("Other")).id });
    expect((await undo(e)).message).toBe("Undone.");
    expect(await numbers()).toContain("2026-003 waiting");
    expect((await create()).number).toBe("2026-004");
  });
  it("keeps two writers from taking the same number", async () => {
    const [a, b] = await Promise.all([host.run(worker, "invoices.create.v1", { client: "A" }), host.run(worker, "invoices.create.v1", { client: "B" })]) as [{ invoice: { number: string } }, { invoice: { number: string } }];
    expect([a.invoice.number, b.invoice.number].sort()).toEqual(["2026-001", "2026-002"]);
  });
});

describe("sent, paid, corrected, cancelled", () => {
  it("does not change a sent invoice in silence, and keeps what was on it", async () => {
    await run("invoices.setup.save.v1", { name: "Rowan", address: "Old street" });
    const o = await sent();
    await run("invoices.setup.save.v1", { address: "New street" });
    expect((await run("invoices.get.v1", { id: o.id })).from.address).toBe("Old street");
    expect(await refusal("invoices.update.v1", { id: o.id, set: { note: "x" } })).toBe("2026-001 was sent, so the client has it as it is. Make a corrected copy, or ask the person first and then give changeSent.");
    expect((await run("invoices.update.v1", { id: o.id, set: { note: "x" }, changeSent: true })).invoice).toMatchObject({ note: "x", state: "waiting", number: "2026-001" });
  });
  it("needs a client and a line before it goes out, and only sends once", async () => {
    const o = (await run("invoices.create.v1", { client: "A" })).invoice;
    expect(await refusal("invoices.sent.v1", { id: o.id })).toBe("Add a line with what the invoice is for first.");
    expect(await refusal("invoices.sent.v1", { id: (await run("invoices.create.v1", { lines: LINE })).invoice.id })).toBe("Say who the invoice is for first.");
    const s = await sent();
    expect(await refusal("invoices.sent.v1", { id: s.id })).toBe("2026-003 was marked as sent on 20 Dec already.");
    expect(await refusal("invoices.sent.v1", { id: o.id, date: "2027-01-01" })).toContain("line");
    expect((await run("invoices.sent.v1", { id: s.id, sent: false })).invoice.state).toBe("draft");
  });
  it("writes down parts, then the rest, and takes them back", async () => {
    const o = await sent("Lindgren", { date: "2026-12-01" });
    expect(o).toMatchObject({ state: "overdue", stands: "Overdue 5 days" });
    const part = await run("invoices.paid.v1", { id: o.id, amount: "40", date: "2026-12-18" });
    expect(part).toMatchObject({ message: "Wrote down €40 paid on 2026-001.", detail: "€60 is still to pay.", invoice: { state: "overdue", paid: 40, left: 60 } });
    expect(await refusal("invoices.paid.v1", { id: o.id, amount: 61 })).toBe("Only €60 is left to pay on 2026-001.");
    expect(await refusal("invoices.paid.v1", { id: o.id, amount: 0 })).toBe("Type an amount above 0.");
    expect(await refusal("invoices.paid.v1", { id: o.id, date: "2026-12-21" })).toBe("Choose today or an earlier day.");
    const rest = await run("invoices.paid.v1", { number: "2026-001" });
    expect(rest).toMatchObject({ message: "Marked 2026-001 as paid.", invoice: { state: "paid", left: 0, paidOn: "2026-12-20" } });
    expect(await refusal("invoices.update.v1", { id: o.id, changeSent: true, set: { lines: [{ what: "a", price: 5 }] } })).toBe("€100 is paid on it already, so it cannot come to less than that.");
    await undo(rest);
    expect(await numbers()).toEqual(["2026-001 overdue"]);
    const [p] = (await run("invoices.get.v1", { id: o.id })).payments;
    expect((await run("invoices.payment.remove.v1", { id: o.id, payment: p?.id ?? "" })).invoice.payments).toEqual([]);
  });
  it("refuses to take back what was changed since", async () => {
    const o = await sent(), first = await run("invoices.paid.v1", { id: o.id, amount: 10 });
    await run("invoices.paid.v1", { id: o.id, amount: 20 });
    expect(await refusal("invoices.undo.v1", first.undo.input)).toBe("2026-001 was changed since, so this can no longer be taken back.");
    expect(await refusal("invoices.undo.v1", { token: "nope" })).toBe("That can no longer be taken back.");
  });
  it("lets a corrected copy take the place of the old one once it is sent, with what was paid", async () => {
    const o = await sent();
    await run("invoices.paid.v1", { id: o.id, amount: 30 });
    const copy = await run("invoices.copy.v1", { id: o.id, corrected: true });
    expect(copy.invoice).toMatchObject({ number: "2026-002", state: "draft", corrects: { number: "2026-001" } });
    expect((await run("invoices.list.v1", {})).waiting).toMatchObject([{ total: 70, count: 1 }]);
    const done = await run("invoices.sent.v1", { id: copy.invoice.id });
    expect(done.detail).toBe("2026-001 no longer counts. Its payments moved here.");
    expect((await numbers()).sort()).toEqual(["2026-001 replaced", "2026-002 partly"]);
    expect((await run("invoices.list.v1", {})).waiting).toMatchObject([{ total: 70, count: 1 }]);
    expect((await run("invoices.year.v1", { by: "paid" })).totals).toMatchObject([{ total: 30 }]);
    await undo(done);
    expect((await numbers()).sort()).toEqual(["2026-001 partly", "2026-002 draft"]);
  });
  it("counts the money once when a corrected copy is paid before it was marked as sent", async () => {
    const o = await sent();
    await run("invoices.paid.v1", { id: o.id, amount: 30 });
    const copy = (await run("invoices.copy.v1", { id: o.id, corrected: true })).invoice, done = await run("invoices.paid.v1", { id: copy.id });
    expect((await numbers()).sort()).toEqual(["2026-001 replaced", "2026-002 paid"]);
    expect(done).toMatchObject({ detail: "€70, 20 Dec. 2026-001 no longer counts. Its payments moved here.", invoice: { paid: 100, left: 0 } });
    expect((await run("invoices.list.v1", {})).waiting).toEqual([]);
    expect((await run("invoices.year.v1", { by: "paid" })).totals).toMatchObject([{ total: 100 }]);
    await undo(done);
    expect((await numbers()).sort()).toEqual(["2026-001 partly", "2026-002 draft"]);
  });
  it("never counts what was paid in one currency as another", async () => {
    const o = await sent("Lindgren", { currency: "JPY", lines: [{ what: "Poster", price: 50_000 }] });
    const paid = await run("invoices.paid.v1", { id: o.id, amount: 20_000 });
    const copy = (await run("invoices.copy.v1", { id: o.id, corrected: true })).invoice;
    await run("invoices.update.v1", { id: copy.id, set: { currency: "USD", lines: [{ what: "Poster", price: 350 }] } });
    expect(await refusal("invoices.sent.v1", { id: copy.id })).toBe("¥20,000 is paid on 2026-001, and 2026-002 is in another currency. Remove what was paid from 2026-001, then write it down on 2026-002 in US dollars.");
    await run("invoices.payment.remove.v1", { id: o.id, payment: paid.invoice.payments[0]?.id ?? "" });
    expect((await run("invoices.sent.v1", { id: copy.id })).invoice).toMatchObject({ total: 350, paid: 0, left: 350 });
  });
  it("never loses sight of money when the corrected copy comes to less than was paid", async () => {
    const o = await sent();
    await run("invoices.paid.v1", { id: o.id, amount: 90 });
    const copy = (await run("invoices.copy.v1", { id: o.id, corrected: true })).invoice, less = (price: number) => run("invoices.update.v1", { id: copy.id, set: { lines: [{ what: "Poster", price }] } });
    await less(60);
    const said = "€90 is paid on 2026-001, and 2026-002 comes to only €60. Delete 2026-002 and make a credit note for 2026-001 instead: it says what is to be given back.";
    expect(await refusal("invoices.sent.v1", { id: copy.id })).toBe(said);
    expect(await refusal("invoices.paid.v1", { id: copy.id })).toBe(said);
    await less(90);
    expect((await run("invoices.sent.v1", { id: copy.id })).invoice).toMatchObject({ state: "paid", paid: 90, left: 0 });
  });
  it("puts the old one back when its corrected copy is deleted", async () => {
    const o = await sent(), copy = (await run("invoices.copy.v1", { id: o.id, corrected: true })).invoice;
    await run("invoices.sent.v1", { id: copy.id });
    await run("invoices.delete.v1", { id: copy.id });
    expect(await numbers()).toEqual(["2026-001 waiting"]);
  });
  it("cancels one that was sent, keeps it, and brings it back", async () => {
    const o = await sent(), c = await run("invoices.cancel.v1", { id: o.id });
    expect(await run("invoices.list.v1", {})).toMatchObject({ waiting: [], invoices: [{ state: "cancelled", number: "2026-001" }] });
    expect(await refusal("invoices.paid.v1", { id: o.id })).toBe("2026-001 is cancelled, so nothing is paid on it.");
    expect(await refusal("invoices.update.v1", { id: o.id, set: {}, changeSent: true })).toContain("is cancelled, so it stays as it is");
    await undo(c);
    expect(await numbers()).toEqual(["2026-001 waiting"]);
    expect(await refusal("invoices.cancel.v1", { id: (await create()).id })).toBe("2026-002 is still a draft. Delete it instead.");
  });
  it("copies one for next time with today's date and a new number", async () => {
    const o = await sent("Lindgren", { date: "2026-10-01", note: "Rent" });
    expect((await run("invoices.copy.v1", { id: o.id })).invoice).toMatchObject({ number: "2026-002", date: "2026-12-20", due: "2027-01-03", note: "Rent", state: "draft", client: "Lindgren" });
  });
});

describe("finding and adding up", () => {
  it("finds one by number or by a client that fits only one, and says which when several do", async () => {
    await create("Tern Films"); await create("Lindgren"); await create("Lindgren");
    expect((await run("invoices.get.v1", { number: "tern" })).number).toBe("2026-001");
    expect(await refusal("invoices.get.v1", { number: "lindgren" })).toBe("Several invoices fit “lindgren”. Say which one: 2026-002 for Lindgren, 2026-003 for Lindgren.");
    expect(await refusal("invoices.get.v1", { number: "9" })).toBe("No invoice has the number 9.");
    expect(await refusal("invoices.get.v1", {})).toBe("Say which invoice: give its id or its number, like 2026-001.");
    expect(await refusal("invoices.get.v1", { id: "x" })).toBe("That invoice is not here any more.");
    expect(await run("invoices.list.v1", { query: "lind 003" })).toMatchObject({ count: 1 });
    expect(await run("invoices.list.v1", { state: "draft", limit: 2 })).toMatchObject({ count: 3, more: 1 });
    expect(await refusal("invoices.list.v1", { state: "late" })).toBe("state must be one of open, overdue, draft, paid, credited, cancelled.");
  });
  it("adds up a year and hands out its file", async () => {
    const o = await sent("Lindgren", { taxes: [{ name: "VAT", rate: 25 }] });
    await run("invoices.paid.v1", { id: o.id });
    const y = await run("invoices.year.v1", { file: true });
    expect(y).toMatchObject({ year: 2026, count: 1, totals: [{ currency: "EUR", beforeTax: 100, tax: 25, total: 125 }], file: { name: "invoices-2026.csv" } });
    expect((await run("invoices.year.v1", { by: "paid", file: true })).file?.name).toBe("invoices-2026-paid.csv");
    expect(await run("invoices.year.v1", { quarter: 4, file: true })).toMatchObject({ quarter: 4, count: 1, totals: [{ total: 125 }], file: { name: "invoices-2026-q4.csv" } });
    expect(await run("invoices.year.v1", { quarter: 3 })).toMatchObject({ quarter: 3, count: 0, totals: [], years: [2026] });
    for (const quarter of [0, 5, 1.5, "1"]) expect(await refusal("invoices.year.v1", { quarter })).toBe("quarter must be 1, 2, 3 or 4. Leave it out for the whole year.");
    expect(await refusal("invoices.year.v1", { year: 1.5 })).toBe("year must be a number like 2026.");
  });
  it("stays quick with ten years of invoices", async () => {
    for (let y = 2017; y <= 2026; y++) host.kv.set(`year:${y}`, { v: 1, rows: Array.from({ length: 300 }, (_, i) => ({ id: `i${y}-${i}`, number: `${y}-${i}`, client: `Client ${i % 40}`, currency: "EUR", date: `${y}-05-01`, due: `${y}-05-15`, beforeTax: 100, taxes: [], total: 100, payments: i % 9 ? [{ date: `${y}-05-10`, amount: 100 }] : [], sent: `${y}-05-01` })) });
    const from = performance.now(), w = await run("invoices.widget.waiting.v1", {});
    expect(performance.now() - from).toBeLessThan(600);
    expect(w).toMatchObject({ value: 340 });
  });
});

describe("the person's details", () => {
  it("saves only what is given, and takes it back", async () => {
    await run("invoices.setup.save.v1", { name: "Rowan", howToPay: "Bank" });
    const r = await run("invoices.setup.save.v1", { name: "Reed", dueDays: 30, nextNumber: "R-7", currency: "inr" });
    expect(r.setup).toMatchObject({ details: { name: "Reed", howToPay: "Bank", title: "Invoice" }, dueDays: 30, nextNumber: "R-7", currency: { code: "INR", decided: true } });
    await undo(r);
    expect(await run("invoices.setup.v1", {})).toMatchObject({ details: { name: "Rowan" }, dueDays: 14, nextNumber: "2026-001", currency: { code: "EUR" } });
  });
  it("keeps a logo by itself, so a sent invoice keeps its own", async () => {
    const image = "data:image/png;base64,AAAA";
    const { setup } = await run("invoices.setup.save.v1", { logo: image }), o = await sent();
    await run("invoices.setup.save.v1", { logo: null });
    expect(o.from.logo).toBe(setup.details.logo);
    expect(await run("invoices.logo.v1", { logo: o.from.logo ?? "" })).toEqual({ image });
    expect(await refusal("invoices.setup.save.v1", { logo: "data:image/svg+xml,<svg/>" })).toBe("logo must be a small PNG or JPEG as a data: address, up to 200 KB.");
  });
  it.each([[{ dueDays: -1 }, "dueDays must be a whole number from 0 to 365."], [{ nextNumber: "INV" }, "Type a number the app can count on from, like 2026-001 or INV-012."], [{ currency: "nope" }, "currency must be a three-letter code in use today, like EUR, INR or USD."]])("refuses %j", async (input, message) => {
    expect(await refusal("invoices.setup.save.v1", input)).toBe(message);
  });
  it("refuses a next number that is used, and forgets a client with a way back", async () => {
    await create();
    expect(await refusal("invoices.setup.save.v1", { nextNumber: "2026-001" })).toContain("is used already");
    const f = await run("invoices.client.forget.v1", { client: "lindgren" });
    expect((await run("invoices.setup.v1", {})).clients).toEqual([]);
    await undo(f);
    expect((await run("invoices.setup.v1", {})).clients).toMatchObject([{ name: "Lindgren" }]);
    expect(await refusal("invoices.client.forget.v1", { client: "x" })).toBe("That client is not kept here.");
  });
  it("brings a forgotten client back once, also when an invoice kept them again meanwhile", async () => {
    await run("invoices.create.v1", { client: "Lindgren", clientAddress: "1 Quay", lines: [{ what: "Logo", price: 100 }] });
    const f = await run("invoices.client.forget.v1", { client: "Lindgren" });
    await run("invoices.create.v1", { client: "lindgren", clientAddress: "2 Quay", lines: [{ what: "Logo", price: 100 }] });
    await undo(f);
    expect((await run("invoices.setup.v1", {})).clients).toMatchObject([{ name: "lindgren", address: "2 Quay" }]);
  });
  it("takes back what an invoice left for the next one: the client's details and the usual tax, unless they changed since", async () => {
    const LOGO_LINE = [{ what: "Logo", price: 100 }], VAT = [{ name: "VAT", rate: 25 }], kept = async () => { const { clients: [c], taxes } = await run("invoices.setup.v1", {}); return [c?.address, c?.currency, c?.taxes.length, taxes.length]; };
    await run("invoices.create.v1", { client: "Lindgren", clientAddress: "1 Quay", lines: LOGO_LINE });
    const wrong = await run("invoices.create.v1", { client: "Lindgren", clientAddress: "9 Wrong Street", currency: "USD", lines: LOGO_LINE, taxes: VAT });
    expect(await kept()).toEqual(["9 Wrong Street", "USD", 1, 1]);
    await undo(wrong);
    expect(await kept()).toEqual(["1 Quay", "EUR", 0, 0]);
    const quote = await run("invoices.quote.create.v1", { client: "Lindgren", clientAddress: "9 Wrong Street", lines: LOGO_LINE });
    await run("invoices.client.save.v1", { client: "Lindgren", address: "2 Quay" });
    await undo(quote);
    expect(await kept()).toEqual(["2 Quay", "EUR", 0, 0]);
  });
  it("keeps the last twelve changes to take back, no more", async () => {
    for (let i = 0; i < 15; i++) await create(`Client ${i}`);
    expect([...host.kv.keys()].filter((k) => k.startsWith("undo:"))).toHaveLength(12);
  });
});

describe("the widget and the launcher", () => {
  const redacted = (data: unknown) => JSON.stringify(redactWidgetOutput(data as never, "private", { presenting: true }));
  it("shows who has to pay, and no name or amount on a shared screen", async () => {
    expect(await run("invoices.widget.waiting.v1", {})).toMatchObject({ kind: "empty" });
    await sent("Tern Films", { date: "2026-12-01" }); await sent("Lindgren", { lines: [{ what: "a", price: 777 }] }); await create("Draft Co");
    const w = await run("invoices.widget.waiting.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ subtitle: "to pay, 1 late", glance: { text: "1 overdue" }, footer: { text: "€877 in all" }, items: [{ title: "Tern Films", subtitle: "Overdue 5 days · €100" }, { title: "Lindgren", subtitle: "Due 3 Jan 2027 · €777" }] });
    expect(w.subtitle?.length).toBeLessThan(16);
    for (const word of ["Tern", "Lindgren", "777", "877"]) expect(redacted(w)).not.toContain(word);
  });
  it("marks one as paid from its row, and takes that back", async () => {
    const o = await sent(), w = await run("invoices.widget.waiting.v1", {}), action = w.items?.[0]?.action;
    expect(action?.input).toEqual({ id: o.id });
    await undo(await run("invoices.paid.v1", action?.input as { id: string }));
    expect(await numbers()).toEqual(["2026-001 waiting"]);
  });
  it("has a preview that can be drawn", () => { for (const w of manifest.widgets) expect(checkWidgetData(w.preview as never)).toBeNull(); });
  it("lists and finds invoices in the launcher, opening first", async () => {
    expect(checkLauncherScreen(await run("invoices.launcher.find.v1", {}))).toBeNull();
    await sent("Tern Films"); await create();
    const s = await run("invoices.launcher.find.v1", { query: "tern" }) as unknown as { items: { title: string; actions: { do: string }[] }[] };
    expect(checkLauncherScreen(s)).toBeNull();
    expect(s.items.map((i) => i.title)).toEqual(["2026-001 · Tern Films"]);
    expect(s.items[0]?.actions.map((a) => a.do)).toEqual(["open", "run"]);
    expect(checkLauncherScreen(await run("invoices.launcher.find.v1", { query: "zzz" }))).toBeNull();
  });
});

it("makes the same draft once when an assistant asks twice, and twice when a person does", async () => {
  const input = { client: "Lindgren", lines: LINE }, ask = (): Promise<unknown> => worker["invoices.create.v1"](input, host.ctxFor(AGENT)) as Promise<unknown>;
  const first = await ask() as { invoice: { id: string } };
  expect(await ask()).toMatchObject({ invoice: { id: first.invoice.id }, message: "2026-001 for Lindgren is there already, as a draft.", already: true, undo: null });
  expect(await numbers()).toEqual(["2026-001 draft"]);
  await run("invoices.sent.v1", { id: first.invoice.id });
  expect(await ask()).not.toHaveProperty("already");
  await run("invoices.create.v1", input);
  expect(await numbers()).toHaveLength(3);
});

it("gives an invoice of the old year a number of that year when it is written in the new one", async () => {
  const on = async (y: number, m: number, d: number): Promise<void> => { restore(); host = createTestHost({ manifest, now: new Date(y, m - 1, d, 10), kv: Object.fromEntries(host.kv) }); restore = host.clock.install(); };
  const next = async (date?: string): Promise<string> => (await run("invoices.setup.v1", date ? { date } : {})).nextNumber;
  await create(); await create();
  await on(2027, 1, 2);
  await create();
  expect([await next(), await next("2026-12-31")]).toEqual(["2027-002", "2026-003"]);
  const late = await run("invoices.create.v1", { client: "Lindgren", lines: LINE, date: "2026-12-31" });
  expect([late.invoice.number, (await create()).number, (await create("Tern", { date: "2026-12-30" })).number, await next()]).toEqual(["2026-003", "2027-002", "2026-004", "2027-003"]);
  await undo(late);
  expect([await next(), await next("2026-12-31"), await next("2025-12-31")]).toEqual(["2027-003", "2026-005", "2027-003"]);
  expect(await refusal("invoices.setup.v1", { date: "2026-02-30" })).toContain("date must be a real day");
});

it("never writes two currencies with one sign alike", async () => {
  await run("invoices.setup.save.v1", { currency: "CAD" });
  await sent("Lindgren", { currency: "CAD" }); await sent("Tern Films", { currency: "USD", lines: [{ what: "Film", price: 700 }] }); await sent("Alder", { currency: "EUR" });
  const w = await run("invoices.widget.waiting.v1", {}), s = await run("invoices.launcher.find.v1", {}) as unknown as { items: { tags: { text: string }[] }[] };
  expect(w.footer?.text).toBe("$100, €100 and USD 700 in all");
  expect(s.items.map((i) => i.tags[0]?.text).sort()).toEqual(["$100", "USD 700", "€100"]);
});

it("takes several changes to one invoice back, the last one first", async () => {
  const made = await run("invoices.create.v1", { client: "Lindgren", lines: LINE }), id = made.invoice.id;
  const steps = [made, await run("invoices.update.v1", { id, set: { note: "Thanks" } }), await run("invoices.sent.v1", { id }), await run("invoices.paid.v1", { id, amount: 40 }), await run("invoices.paid.v1", { id })];
  for (const s of steps.reverse()) await undo(s);
  expect(await numbers()).toEqual([]);
  expect((await run("invoices.setup.v1", {})).nextNumber).toBe("2026-001");
});

describe("invoices.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["invoices.linked.items.v1"]["input"], actor: object = PERSON) => host.run<Actions["invoices.linked.items.v1"]["output"]>(worker, "invoices.linked.items.v1", input, { actor: actor as never });
  it("names one by its key, its number or its client, and says nothing of what it comes to", async () => {
    const { id } = await create("Lindgren");
    await create("Tern Films");
    const row = { key: `mine:${id}`, title: "2026-001", kind: "Invoice", detail: "Lindgren", state: { label: "Draft", tone: "neutral" } };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "lindgren" }, AGENT)).toEqual({ items: [row] });
    await run("invoices.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("says how it stands and when it is due, never how much", async () => {
    const { id } = await create("Lindgren"), stands = async () => { const row = (await ask({ keys: [`mine:${id}`] })).items[0]; return [row?.state, row?.facts]; };
    await run("invoices.sent.v1", { id });
    expect(await stands()).toEqual([{ label: "Waiting to be paid", tone: "progress" }, [{ label: "Due", value: expect.any(String) }]]);
    host.clock.advance(200 * 86_400_000);
    expect((await stands())[0]).toEqual({ label: "Overdue", tone: "warn" });
  });
  it("refuses another app", async () => { await expect(ask({ query: "2026" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});
