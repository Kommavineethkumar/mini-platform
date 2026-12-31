// What was billed before, offered while a description is typed: which texts, which price, and how fast with years of invoices.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { earlierLines, fitting } from "../src/earlier";
import type { Invoice } from "../src/invoice";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = (input: unknown): Promise<unknown> => host.run(worker, "invoices.lines.v1", input as never).then(() => "it went through", (e: Error & { code?: string }) => [e.code, e.message]);
const names = async (input: Actions["invoices.lines.v1"]["input"]): Promise<string[]> => (await run("invoices.lines.v1", input)).lines.map((l) => `${l.what} ${l.price}`);

describe("what was billed before", () => {
  it("gives each text once, with its newest price, from invoices and quotes", async () => {
    await run("invoices.create.v1", { client: "Ada", date: "2026-10-01", lines: [{ what: "Logo design", price: 800 }, { what: "Hours", price: 60, taxes: [{ name: "VAT", rate: 7 }] }] });
    await run("invoices.create.v1", { client: "Bo", date: "2026-12-01", lines: [{ what: "logo  DESIGN", price: 850 }] });
    await run("invoices.quote.create.v1", { client: "Cy", date: "2026-11-01", lines: [{ what: "Website", price: 2400 }] });
    const out = await run("invoices.lines.v1", {});
    expect(out).toEqual({ currency: "EUR", count: 3, lines: [
      { what: "logo DESIGN", price: 850, number: "2026-002", date: "2026-12-01" }, { what: "Website", price: 2400, number: "Q-0001", date: "2026-11-01" },
      { what: "Hours", price: 60, taxes: [{ name: "VAT", rate: 7 }], number: "2026-001", date: "2026-10-01" },
    ] });
    expect(await names({ query: "des lo" })).toEqual(["logo DESIGN 850"]);
    expect(await run("invoices.lines.v1", { limit: 1 })).toMatchObject({ count: 3, lines: [{ price: 850 }] });
  });
  it("has the price in the currency that is asked for, and none where it never had one", async () => {
    await run("invoices.create.v1", { client: "Ada", date: "2026-10-01", currency: "JPY", lines: [{ what: "Talk", price: 50000 }] });
    await run("invoices.create.v1", { client: "Bo", date: "2026-12-01", currency: "KWD", lines: [{ what: "Talk", price: 120.125 }, { what: "Flight", price: 90 }] });
    expect(await names({ currency: "jpy" })).toEqual(["Talk 50000", "Flight null"]);
    expect(await names({ currency: "KWD" })).toEqual(["Talk 120.125", "Flight 90"]);
  });
  it("has the tax of the paper that the price is from, not of a newer one in another currency", async () => {
    await run("invoices.create.v1", { client: "Ada", date: "2026-10-01", currency: "USD", lines: [{ what: "Talk", price: 500 }] });
    await run("invoices.create.v1", { client: "Bo", date: "2026-12-01", currency: "EUR", lines: [{ what: "Talk", price: 450, taxes: [{ name: "VAT", rate: 7 }] }] });
    expect((await run("invoices.lines.v1", { currency: "USD" })).lines).toEqual([{ what: "Talk", price: 500, number: "2026-001", date: "2026-10-01" }]);
  });
  it("leaves out what was cancelled, and names what is wrong", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Ada", lines: [{ what: "Slip", price: 1 }] });
    await run("invoices.sent.v1", { id: invoice.id }); await run("invoices.cancel.v1", { id: invoice.id });
    expect(await names({})).toEqual([]);
    expect(await refusal({ currency: "EURO" })).toEqual(["invalid_input", expect.stringContaining("currency must be")]);
    expect(await refusal({ query: 3 })).toEqual(["invalid_input", "query must be text."]);
    expect(await refusal({ limit: 0 })).toEqual(["invalid_input", expect.stringContaining("limit must be")]);
  });
  it("is quick with 2,000 invoices", async () => {
    const inv = (n: number): Invoice => ({ v: 1, id: `i_${n}`, number: `2025-${String(n).padStart(4, "0")}`, client: { name: "Ada", address: "", taxNumber: "" }, currency: "EUR", lines: Array.from({ length: 5 }, (_, i) => ({ what: `Work ${(n * 7 + i) % 900} for the site`, quantity: 1000, price: 100 + n })), taxes: [], inclusive: false, date: "2025-06-01", due: "2025-06-15", note: "", payments: [], rev: 1 });
    const all = Array.from({ length: 2000 }, (_, n) => inv(n));
    for (const i of all) host.kv.set(`inv:${i.id}`, i);
    host.kv.set("year:2025", { v: 1, rows: all.map((i) => ({ id: i.id, number: i.number, client: "Ada", currency: "EUR", date: i.date, due: i.due, beforeTax: 1, taxes: [], total: 1, payments: [] })) });
    const began = performance.now(), out = await run("invoices.lines.v1", {});
    expect(out.count).toBe(900);
    expect(performance.now() - began).toBeLessThan(3000);
    const lines = earlierLines(all, "EUR"), typing = performance.now();
    for (const t of ["w", "wo", "wor", "work", "work 3", "work 31"]) fitting(lines, t, 5);
    expect(performance.now() - typing).toBeLessThan(300);
  });
});

it("puts what begins like the words first, and reads them without case and accents", () => {
  const lines = ["Site design", "Design system", "Café menu", "Redesign"].map((what) => ({ what }));
  expect(fitting(lines, "desi").map((l) => l.what)).toEqual(["Design system", "Site design", "Redesign"]);
  expect(fitting(lines, "CAFE").map((l) => l.what)).toEqual(["Café menu"]);
});
it("does not take two words for one where a sign after a letter is a vowel or makes it another letter", () => {
  const lines = ["दिन का काम", "दान का काम", "ガス", "カス"].map((what) => ({ what, quantity: 1000, price: 100 }));
  expect(earlierLines([{ number: "1", date: "2026-12-01", currency: "INR", lines }], "INR").map((l) => l.what)).toEqual(["दिन का काम", "दान का काम", "ガス", "カス"]);
  expect(fitting(lines, "दान").map((l) => l.what)).toEqual(["दान का काम"]);
});
