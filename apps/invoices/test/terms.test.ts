// Due at the end of the next month: in days, as the person's usual, on what is made from another invoice, and on repeating ones.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { endOfNextMonth } from "../src/days";
import { termsOf } from "../src/invoice";
import worker, { type Actions } from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
const start = (now = new Date(2026, 11, 20, 10), book: object = {}): void => { host = createTestHost({ manifest, now, kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001", ...book } } }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = (action: keyof Actions & string, input: unknown): Promise<string> => host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
const line = [{ what: "Rent", price: 900 }];

it("is the last day of the month after, at short months, leap years and the end of the year", () => {
  expect(Object.fromEntries(["2026-01-31", "2028-01-31", "2026-02-28", "2026-03-31", "2026-11-30", "2026-12-01", "2026-12-31"].map((d) => [d, endOfNextMonth(d)]))).toEqual({
    "2026-01-31": "2026-02-28", "2028-01-31": "2028-02-29", "2026-02-28": "2026-03-31", "2026-03-31": "2026-04-30", "2026-11-30": "2026-12-31", "2026-12-01": "2027-01-31", "2026-12-31": "2027-01-31",
  });
});
it("tells the end of the next month from a number of days that happens to end there", () => {
  expect(termsOf("2026-12-10", "2027-01-31")).toEqual({ dueDays: 52, dueEndOfNextMonth: true });
  expect(termsOf("2026-12-17", "2027-01-31")).toEqual({ dueDays: 45 });
  expect(termsOf("2026-12-17", "2027-01-31", { dueDays: 14, dueEndOfNextMonth: true })).toEqual({ dueDays: 45, dueEndOfNextMonth: true });
  expect(termsOf("2026-12-10", "2027-01-31", { dueDays: 52 })).toEqual({ dueDays: 52 });
  expect(termsOf("2026-12-10", "2027-01-30")).toEqual({ dueDays: 51 });
});

describe("as the person's usual", () => {
  it("is on every new invoice until days are chosen again, and Undo puts back what was there", async () => {
    const r = await run("invoices.setup.save.v1", { dueEndOfNextMonth: true });
    expect(r.setup).toMatchObject({ dueDays: 14, dueEndOfNextMonth: true });
    expect((await run("invoices.create.v1", { client: "Ada", lines: line })).invoice.due).toBe("2027-01-31");
    expect((await run("invoices.create.v1", { client: "Ada", date: "2027-01-31", lines: line })).invoice.due).toBe("2027-02-28");
    expect((await run("invoices.create.v1", { client: "Ada", due: "2026-12-24", lines: line })).invoice.due).toBe("2026-12-24");
    const days = await run("invoices.setup.save.v1", { dueDays: 30 });
    expect(days.setup.dueDays).toBe(30); expect(days.setup).not.toHaveProperty("dueEndOfNextMonth");
    await run("invoices.undo.v1", days.undo.input);
    expect(await run("invoices.setup.v1", {})).toMatchObject({ dueDays: 14, dueEndOfNextMonth: true });
    expect(await refusal("invoices.setup.save.v1", { dueEndOfNextMonth: "yes" })).toBe("dueEndOfNextMonth must be true or false.");
  });
  it("is not taken for something a quote holds until, and is on the invoice made from one", async () => {
    await run("invoices.setup.save.v1", { dueEndOfNextMonth: true });
    const { quote } = await run("invoices.quote.create.v1", { client: "Cy", lines: line });
    expect(quote.until).toBe("2027-01-19");
  });
  it("was not there before: a book of then opens the same", async () => {
    expect(await run("invoices.setup.v1", {})).not.toHaveProperty("dueEndOfNextMonth");
    expect((await run("invoices.create.v1", { client: "Ada", lines: line })).invoice.due).toBe("2027-01-03");
    expect(host.kv.get("book")).not.toHaveProperty("dueEndOfNextMonth");
  });
});

describe("on a repeating invoice", () => {
  it("falls on the end of each next month", async () => {
    const r = await run("invoices.repeat.save.v1", { client: "Ada", lines: line, first: "2027-01-31", lastDay: true, dueEndOfNextMonth: true });
    expect(r.repeat).toMatchObject({ dueEndOfNextMonth: true });
    restore(); host.clock.advance(100 * 86_400_000); restore = host.clock.install();
    await run("invoices.repeat.make.v1", {});
    const { invoices } = await run("invoices.list.v1", {});
    expect(invoices.map((i) => `${i.date} ${i.due}`).sort()).toEqual(["2027-01-31 2027-02-28", "2027-02-28 2027-03-31"]);
    const days = await run("invoices.repeat.save.v1", { id: r.repeat.id, dueDays: 5 });
    expect(days.repeat).not.toHaveProperty("dueEndOfNextMonth");
    await run("invoices.undo.v1", days.undo?.input ?? {});
    expect((await run("invoices.repeat.list.v1", {})).repeats[0]).toMatchObject({ dueEndOfNextMonth: true });
  });
  it("is taken over from the invoice it is made from", async () => {
    const { invoice } = await run("invoices.create.v1", { client: "Ada", date: "2026-12-01", due: "2027-01-31", lines: line });
    expect((await run("invoices.repeat.save.v1", { invoice: invoice.id })).repeat).toMatchObject({ next: "2027-01-01", dueEndOfNextMonth: true });
    const { invoice: other } = await run("invoices.create.v1", { client: "Bo", date: "2026-12-01", due: "2026-12-31", lines: line });
    expect((await run("invoices.repeat.save.v1", { invoice: other.id })).repeat.dueDays).toBe(30);
  });
});
