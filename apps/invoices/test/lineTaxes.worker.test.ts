// Lines with taxes of their own, through the whole worker: what is refused, what is answered, and where they go along.
import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const AGENT = { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never;
const VAT = [{ name: "VAT", rate: 20 }], FIVE = [{ name: "VAT", rate: 5 }];
const LINES = [{ what: "Design", quantity: 2, price: 500 }, { what: "Books", price: 500, taxes: FIVE }];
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
const kept = (id: string): { lines: object[] } => host.kv.get(id) as { lines: object[] };
const own = (o: { lines: { taxes?: unknown }[] }): unknown[] => o.lines.map((l) => l.taxes);

it.each([
  [[{ what: "a", price: 1 }, { what: "b", price: 1, taxes: Array(3).fill(VAT[0]) }], "Line 2 can have up to 2 taxes."],
  [[{ what: "a", price: 1, taxes: [{ name: "VAT", rate: 101 }] }], "Line 1, VAT: Type a percentage up to 100."],
  [[{ what: "a", price: 1, taxes: [{ name: " ", rate: 5 }] }], "Line 1: give tax 1 the name it has on your invoices, like VAT."],
  [[{ what: "a", price: 1, taxes: "VAT" }], "Line 1: taxes must be a list, each with name and rate."],
  [[{ what: "a", price: 1, taxes: [{ name: "x".repeat(41), rate: 5 }] }], "Line 1: the name of a tax can be up to 40 characters."],
])("names the line it refuses: %#", async (lines, message) => {
  await expect(host.run(worker, "invoices.create.v1", { client: "A", lines: lines as never })).rejects.toMatchObject({ code: "invalid_input", message });
});

it("answers each line's own taxes and what every tax is on, and keeps nothing on the others", async () => {
  const { invoice } = await run("invoices.create.v1", { client: "Tern", taxes: VAT, discountPercent: 10, lines: LINES });
  expect(invoice).toMatchObject({ subtotal: 1500, discount: 150, beforeTax: 1350, total: 1552.5, usualTaxes: VAT, taxes: [{ name: "VAT", rate: 20, amount: 180, on: 900 }, { name: "VAT", rate: 5, amount: 22.5, on: 450 }] });
  expect(own(invoice)).toEqual([undefined, FIVE]);
  expect(kept(`inv:${invoice.id}`).lines).toEqual([{ what: "Design", quantity: 2000, price: 50_000 }, { what: "Books", quantity: 1000, price: 50_000, taxes: [{ name: "VAT", rate: 5000 }] }]);
  expect(invoice.text).toContain("Design: 2 × €500.00 = €1,000.00, VAT 20%\nBooks: €500.00, VAT 5%\n\nSubtotal: €1,500.00\nDiscount 10%: -€150.00\nVAT 20% on €900.00: €180.00\nVAT 5% on €450.00: €22.50\nTotal: €1,552.50");
  // The usual taxes are what the next one starts with, not those of a line.
  expect((await run("invoices.setup.v1", {})).taxes).toEqual(VAT);
  const back = await run("invoices.update.v1", { id: invoice.id, set: { lines: LINES.map(({ taxes: _taxes, ...l }) => l) } });
  expect(back.invoice).not.toHaveProperty("usualTaxes");
  expect(back.invoice.taxes).toEqual([{ name: "VAT", rate: 20, amount: 270 }]);
  await run("invoices.undo.v1", back.undo.input);
  expect(await run("invoices.get.v1", { id: invoice.id })).toEqual(invoice);
});

it("takes the same draft for the same only with the same taxes on its lines", async () => {
  const one = await run("invoices.create.v1", { client: "Tern", taxes: VAT, lines: LINES }, AGENT);
  expect(await run("invoices.create.v1", { client: "Tern", taxes: VAT, lines: LINES }, AGENT)).toMatchObject({ already: true, invoice: { id: one.invoice.id } });
  expect(await run("invoices.create.v1", { client: "Tern", taxes: VAT, lines: LINES.map((l) => ({ ...l, taxes: VAT })) }, AGENT)).not.toHaveProperty("already");
});

it("goes along with copies, corrected copies, quotes and their invoice, repeating ones and their drafts", async () => {
  const quote = (await run("invoices.quote.create.v1", { client: "Tern", taxes: VAT, lines: LINES })).quote;
  expect([quote.total, quote.usualTaxes, own(quote)]).toEqual([1725, VAT, [undefined, FIVE]]);
  await run("invoices.quote.status.v1", { id: quote.id, status: "accepted" });
  const { invoice } = await run("invoices.quote.invoice.v1", { id: quote.id });
  await run("invoices.sent.v1", { id: invoice.id });
  const copy = (await run("invoices.copy.v1", { id: invoice.id })).invoice, corrected = (await run("invoices.copy.v1", { id: invoice.id, corrected: true })).invoice, again = (await run("invoices.quote.copy.v1", { id: quote.id })).quote;
  for (const o of [invoice, copy, corrected, again]) expect([o.total, own(o)]).toEqual([1725, [undefined, FIVE]]);
  const { repeat } = await run("invoices.repeat.save.v1", { invoice: invoice.id, first: "2026-12-20" });
  expect([repeat.total, repeat.usualTaxes, own(repeat)]).toEqual([1725, VAT, [undefined, FIVE]]);
  const draft = (await run("invoices.list.v1", { state: "draft" })).invoices.find((r) => r.id === repeat.made[0]?.id);
  expect(draft).toMatchObject({ total: 1725, taxes: [{ rate: 20, on: 1000 }, { rate: 5, on: 500 }] });
  expect(own(await run("invoices.get.v1", { id: draft?.id }))).toEqual([undefined, FIVE]);
});

it("says a tax column on the paper only when the lines differ", async () => {
  const { sheetIn } = await import("../src/answers"), { paperHtml } = await import("../src/paper"), { plainWriter } = await import("../src/words");
  const html = async (input: Actions["invoices.create.v1"]["input"]) => paperHtml(sheetIn((await run("invoices.create.v1", { client: "A", ...input })).invoice), plainWriter, null);
  expect(await html({ taxes: VAT, lines: LINES.map((l) => ({ ...l, taxes: FIVE })) })).toBe((await html({ taxes: FIVE, lines: LINES.map(({ taxes: _t, ...l }) => l) })).replace("2026-002", "2026-001"));
  const mixed = await html({ taxes: [{ name: "C<GST", rate: 9 }, { name: "SGST", rate: 9 }], pricesIncludeTax: true, lines: [{ what: "a", price: 118 }, { what: "b", price: 50, taxes: [] }] });
  expect(mixed).toContain('<th scope="col" class="n t wide">Tax</th>');
  expect(mixed).toContain('<td class="n t wide">C&#60;GST 9%<br>SGST 9%</td>');
  expect(mixed).toContain('<td class="n t wide">No tax</td>');
  expect(mixed).toContain("SGST 9% on €100.00</th>");
});

it("reads the amounts of every rate for the year, with what was given back to the last cent when it is paid in parts", async () => {
  const { invoice } = await run("invoices.create.v1", { client: "Tern", taxes: VAT, date: "2026-12-01", lines: [{ what: "a", price: 33.33 }, { what: "b", price: 66.67, taxes: FIVE }] });
  await run("invoices.sent.v1", { id: invoice.id, date: "2026-12-01" });
  for (const amount of [10, 7.77, undefined]) await run("invoices.paid.v1", { id: invoice.id, ...(amount ? { amount } : {}) });
  for (const by of ["invoiced", "paid"] as const) expect((await run("invoices.year.v1", { year: 2026, by })).totals).toEqual([{ currency: "EUR", count: by === "paid" ? 3 : 1, beforeTax: 100, taxes: [{ name: "VAT", rate: 20, amount: 6.67 }, { name: "VAT", rate: 5, amount: 3.33 }], tax: 10, total: 110 }]);
});
