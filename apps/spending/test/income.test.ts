// Money that came in: written down, changed, taken back, brought in from files, and never in the way of what was spent.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { IN_MONTH_MAX } from "../src/income";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
const start = (kv: Record<string, unknown> = { book: { v: 1, currency: "INR", scale: 2 } }): void => {
  restore?.();
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv });
  restore = host.clock.install();
};
beforeEach(() => start());
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const kept = (): string => JSON.stringify([...host.kv].filter(([k]) => k.startsWith("income:")).sort());
const refusal = async <K extends keyof Actions & string>(action: K, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]), message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error & { code?: string }) => `${e.code}: ${e.message}`);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const undo = (u: { action: string; input: unknown } | null | undefined): Promise<unknown> => host.run(worker, u?.action as "spending.income.add.v1", u?.input as never);
const BANK = "Date,Description,Debit,Credit\n2026-12-01,ACME PAYROLL,,50000\n2026-12-02,Grocer,1200,\n2026-11-28,Sold bike,,3000\n2026-12-03,Interest,,12.50\n";
/** What everything that looks says about spending. */
async function looks(): Promise<unknown> {
  return {
    month: await run("spending.month.v1", {}), before: await run("spending.month.v1", { month: "2026-11" }), budgets: await run("spending.budgets.v1", {}), overview: await run("spending.overview.v1", {}), insights: await run("spending.insights.v1", {}), days: await run("spending.days.v1", { year: 2026 }),
    search: await run("spending.search.v1", { query: "rent" }), setup: await run("spending.setup.v1", {}), out: await run("spending.export.v1", {}), find: await run("spending.launcher.find.v1", { query: "rent" }), bar: await run("spending.launcher.month.v1", {}), widget: await run("spending.widget.month.v1", {}),
  };
}

describe("writing down", () => {
  it("takes a typed line or fields, apart from the entries, in words that say so", async () => {
    const r = await run("spending.income.add.v1", { text: "50000 salary 1 dec" });
    expect(r.entry).toMatchObject({ amount: 50000, what: "salary", date: "2026-12-01", currency: "INR" });
    expect(r.message).toBe("Added ₹50,000 that came in for salary, 1 December.");
    expect((await run("spending.income.add.v1", { amount: 12.5, what: "Interest" })).message).toBe("Added ₹12.50 that came in for Interest.");
    expect([...host.kv.keys()].sort()).toEqual(["book", "income:2026-12"]);
    expect(await run("spending.income.list.v1", {})).toMatchObject({ month: "2026-12", total: 50012.5, count: 2, spent: 0, more: 50012.5, entries: [{ what: "Interest" }, { what: "salary" }], leftOut: 0 });
  });
  it("is taken back, put back and changed by its undo, each time as it was", async () => {
    const r = await run("spending.income.add.v1", { text: "500 gift" }), first = kept(), { id } = r.entry;
    const moved = await run("spending.income.update.v1", { id, amount: 600, date: "2026-11-30" });
    expect(host.kv.has("income:2026-12")).toBe(false);
    expect(moved.message).toBe("Saved ₹600 that came in for gift, 30 November.");
    await undo(moved.undo); expect(kept()).toBe(first);
    const gone = await run("spending.income.delete.v1", { id });
    expect((await run("spending.income.list.v1", {})).count).toBe(0);
    await undo(gone.undo); expect(kept()).toBe(first);
    expect((await run("spending.income.restore.v1", { id })).message).toBe("gift is in Spending already.");
    await undo(r.undo); expect(kept()).toBe("[]");
    expect((await run("spending.income.restore.v1", { id })).entry.what).toBe("gift");
  });
  it("leaves alone what was changed again since", async () => {
    const { entry: { id } } = await run("spending.income.add.v1", { text: "500 gift" }), one = await run("spending.income.update.v1", { id, amount: 600 });
    await run("spending.income.update.v1", { id, amount: 700 });
    await expect(undo(one.undo)).rejects.toMatchObject({ code: "conflict" });
    expect((await run("spending.income.update.v1", { id, amount: 700 })).undo).toBeNull();
  });
  it("refuses what it cannot keep, by the field's name, and changes nothing", async () => {
    const { entry: { id } } = await run("spending.income.add.v1", { text: "500 gift" });
    expect(await refusal("spending.income.add.v1", {})).toContain("invalid_input: Give text");
    expect(await refusal("spending.income.add.v1", { text: "salary" })).toContain("Start with the amount");
    expect(await refusal("spending.income.add.v1", { text: 5 })).toContain("text must be text");
    expect(await refusal("spending.income.add.v1", { amount: -5 })).toBe("invalid_input: amount must be a number above 0, like 12.5.");
    expect(await refusal("spending.income.add.v1", { amount: 5, date: "2026-02-30" })).toContain("date must be a real day");
    expect(await refusal("spending.income.update.v1", { id, what: 7 })).toContain("what must be text");
    expect(await refusal("spending.income.update.v1", { amount: 7 })).toContain("id is needed: spending.income.list.v1");
    for (const a of ["spending.income.update.v1", "spending.income.delete.v1", "spending.income.restore.v1"] as const) expect(await refusal(a, { id: "nope" })).toContain("not_found: ");
    expect(await refusal("spending.income.list.v1", { month: "2026-13" })).toContain("month must be");
    expect(await refusal("spending.income.list.v1", { month: "2026-12", year: 2026 })).toContain("not both");
    expect(await refusal("spending.income.list.v1", { year: 20.5 })).toContain("year must be");
    expect(await refusal("spending.income.list.v1", { limit: 0 })).toContain("limit must be");
  });
  it("settles the currency with the first thing written down, and follows it to another", async () => {
    start({});
    await run("spending.income.add.v1", { amount: 5, what: "Gift" });
    expect(host.kv.get("book")).toBeDefined();
    start({ book: { v: 1, currency: "JPY", scale: 0 } });
    await run("spending.income.add.v1", { amount: 5000, what: "Pay" });
    await run("spending.currency.set.v1", { currency: "USD" });
    await run("spending.income.add.v1", { amount: 1.25, what: "Interest" });
    expect(await run("spending.income.list.v1", {})).toMatchObject({ currency: "USD", total: 5001.25 });
  });
  it("puts aside what it cannot read before it writes over it, and says so among the copies", async () => {
    start({ book: { v: 1, currency: "INR", scale: 2 }, "income:2026-12": { v: 1, scale: 2, entries: [{ id: "a", date: "2026-12-01", amount: 100, what: "Pay", cat: "other", at: 1 }, { strange: true }] } });
    await run("spending.income.add.v1", { amount: 5 });
    const { copies } = await run("spending.copy.list.v1", {});
    expect(copies).toMatchObject([{ what: "Money in, December 2026", back: 0, says: expect.stringContaining("stayed in Spending") }]);
    expect((await run("spending.income.list.v1", {})).count).toBe(2);
    expect(await run("spending.copy.restore.v1", { id: copies[0]?.id ?? "" })).toMatchObject({ added: 0 });
  });
  it("puts aside a currency and categories it cannot read before it writes over them", async () => {
    const book = { v: 1, currency: "ZZZ", scale: 2, categories: [{ id: "c_kids", name: "Kids" }, { strange: true }] };
    start({ book });
    await run("spending.income.add.v1", { amount: 5 });
    expect([...host.kv].filter(([k]) => k.startsWith("aside:book:")).map(([, v]) => v)).toEqual([book]);
  });
  it("starts again when another window wrote at the same moment", async () => {
    const all = await Promise.all(["1 a", "2 b", "3 c"].map((text) => host.run(worker, "spending.income.add.v1", { text })));
    expect(all).toHaveLength(3);
    expect((await run("spending.income.list.v1", {})).count).toBe(3);
  });
  it("says a year by its months", async () => {
    await run("spending.income.add.v1", { text: "100 pay 1 nov" }); await run("spending.income.add.v1", { text: "200 pay" }); await run("spending.add.v1", { text: "50 lunch" });
    expect(await run("spending.income.list.v1", { year: 2026, limit: 1 })).toMatchObject({ year: 2026, total: 300, spent: 50, more: 250, leftOut: 1, byMonth: [{ month: "2026-12", total: 200, spent: 50 }, { month: "2026-11", total: 100, spent: 0 }], text: "2026: ₹300 came in, ₹250 more than was spent." });
  });
});

describe("beside what was spent", () => {
  const some = async (): Promise<void> => {
    for (const text of ["9000 rent 1 dec", "120 lunch", "8000 rent 1 nov", "300 refund shoes"]) await run("spending.add.v1", { text });
    await run("spending.limit.set.v1", { limit: 20000 });
  };
  it("changes no sum, budget, insight or file of spending, and leaves nothing behind once it is gone", async () => {
    await some();
    const before = await looks() as Record<string, Record<string, unknown>>;
    expect(JSON.stringify(before)).not.toMatch(/moneyIn|Money in|came in/);
    const { undo: back } = await run("spending.income.add.v1", { text: "50000 rent from the flat 1 dec" });
    const now = await looks() as Record<string, Record<string, unknown>>;
    const { moneyIn, text, ...month } = now.month ?? {}, { text: was, ...same } = before.month ?? {};
    expect(month).toEqual(same);
    expect(moneyIn).toEqual({ total: 50000, count: 1, more: 41180 });
    expect(text).toBe(`${String(was)}\n\n₹50,000 came in, ₹41,180 more than was spent.`);
    for (const k of ["before", "budgets", "insights", "days", "widget"]) expect(now[k], k).toEqual(before[k]);
    const { moneyIn: found, ...search } = now.search ?? {};
    expect(search).toEqual(before.search); expect(found).toMatchObject({ count: 1, total: 50000 });
    expect(now.overview).toMatchObject({ spent: before.overview?.spent, left: before.overview?.left, moneyIn: { total: 50000 } });
    expect(String(now.overview?.text)).toContain("₹50,000 came in, ");
    expect(checkLauncherScreen(now.bar)).toBeNull();
    await undo(back);
    host.kv.delete("income-trash");
    expect(await looks()).toEqual(before);
  });
  it("shows a month in which money only came in", async () => {
    await run("spending.income.add.v1", { text: "50000 salary" });
    expect(await run("spending.month.v1", {})).toMatchObject({ count: 0, total: 0, text: "₹50,000 came in, ₹50,000 more than was spent.", moneyIn: { total: 50000 } });
    expect(await run("spending.setup.v1", {})).toMatchObject({ months: [], moneyIn: { months: ["2026-12"], words: ["salary"] } });
    expect(await run("spending.launcher.month.v1", {})).toMatchObject({ items: [{ title: "Money in" }] });
  });
  it("is found by its words alone, not by a category", async () => {
    await run("spending.income.add.v1", { text: "50000 salary" });
    expect((await run("spending.search.v1", { query: "other" })).moneyIn).toBeUndefined();
    expect((await run("spending.search.v1", { query: "sal", category: "Other" })).moneyIn).toBeUndefined();
    expect((await run("spending.search.v1", { query: "sal", to: "2026-12-01" })).moneyIn).toBeUndefined();
    expect((await run("spending.search.v1", { query: "50000" })).moneyIn?.count).toBe(1);
    expect(await run("spending.launcher.find.v1", { query: "sal" })).toMatchObject({ items: [{ title: "salary", subtitle: "Today · Money in" }] });
  });
});

describe("files", () => {
  it("leaves money coming in out of a bank's file, as always, until the person wants it", async () => {
    const p = await run("spending.import.preview.v1", { text: BANK });
    expect(p).toMatchObject({ adds: 1, leftOut: 3, leftReasons: ["3 rows are money coming in."], moneyIn: { adds: 3, total: 53012.5, alreadyHere: 0, taken: false } });
    expect(p.message).not.toContain("came in");
    expect(await run("spending.import.v1", { text: BANK, name: "bank.csv" })).toMatchObject({ added: 1, leftOut: 3, message: "Added 1 entry from bank.csv." });
    expect(kept()).toBe("[]");
    // The same file again, for the rest.
    expect(await run("spending.import.preview.v1", { text: BANK, moneyIn: true })).toMatchObject({ adds: 0, leftOut: 0, leftReasons: [], message: "3 payments that came in, ₹53,012.50 in all, to add too.", moneyIn: { taken: true } });
    const r = await run("spending.import.v1", { text: BANK, name: "bank.csv", moneyIn: true });
    expect(r).toMatchObject({ added: 0, moneyIn: 3, leftOut: 0, months: ["2026-11", "2026-12"], message: "Added 3 payments that came in from bank.csv. 1 row is already here, so it is not added again." });
    // From now on it is what the person does.
    expect(await run("spending.import.preview.v1", { text: BANK })).toMatchObject({ adds: 0, moneyIn: { adds: 0, alreadyHere: 3, taken: true } });
    expect(await run("spending.import.v1", { text: BANK, name: "bank.csv" })).toMatchObject({ added: 0, message: "Nothing was added. 4 rows are already here, so they are not added again." });
    expect((await run("spending.setup.v1", {})).lastImport).toMatchObject({ count: 3 });
    expect(await undo(r.undo)).toMatchObject({ removed: 3, message: "Took back 3 payments that came in from bank.csv." });
    expect(kept()).toBe("[]");
  });
  it("adds both at once and takes both back, but not what the person changed since", async () => {
    const r = await run("spending.import.v1", { text: BANK, name: "bank.csv", moneyIn: true });
    expect(r.message).toBe("Added 1 entry and 3 payments that came in from bank.csv.");
    const [e] = (await run("spending.income.list.v1", {})).entries;
    await run("spending.income.update.v1", { id: e?.id ?? "", what: "Bank interest" });
    expect(await run("spending.import.preview.v1", { text: BANK })).toMatchObject({ adds: 0, moneyIn: { adds: 0, alreadyHere: 3 } });
    expect(await undo(r.undo)).toMatchObject({ removed: 3, message: "Took back 1 entry and 2 payments that came in from bank.csv. 1 you changed or deleted since was left as it is." });
    expect((await run("spending.income.list.v1", {})).entries.map((x) => x.what)).toEqual(["Bank interest"]);
  });
  it("writes it in a column of its own, and brings its own file back whole", async () => {
    await run("spending.add.v1", { text: "120 lunch 2 dec" });
    const plain = (await run("spending.export.v1", {})).csv;
    expect(plain).toBe("\uFEFFDate,Description,Category,Amount spent,Currency,Note\r\n2026-12-02,\"lunch\",\"Food\",120.00,INR,\"\"\r\n");
    await run("spending.income.add.v1", { amount: 50000, what: "=Salary, \"net\"", date: "2026-12-01" }); await run("spending.income.add.v1", { amount: 1.5, what: "", date: "2026-10-05" });
    const f = await run("spending.export.v1", {});
    expect(f).toMatchObject({ rows: 3 });
    expect(f.csv.replace("\uFEFF", "").trimEnd().split("\r\n")).toEqual(["Date,Description,Category,Amount spent,Currency,Note,Money in", '2026-10-05,"",,,INR,"",1.50', '2026-12-01,"\'=Salary, ""net""",,,INR,"",50000.00', '2026-12-02,"lunch","Food",120.00,INR,"",']);
    // Every month has the same columns, so that they can be put together.
    expect((await run("spending.export.v1", { month: "2026-12" })).csv).toContain("Note,Money in"); expect((await run("spending.export.v1", { month: "2026-11" })).csv).toContain("Note,Money in");
    const was = (await run("spending.income.list.v1", { year: 2026 })).entries.map(({ id: _id, ...e }) => e);
    expect(await run("spending.import.v1", { text: f.csv })).toMatchObject({ added: 0, alreadyHere: 1 });
    start();
    expect(await run("spending.import.v1", { text: f.csv, name: "spending.csv" })).toMatchObject({ added: 1, moneyIn: 2, leftOut: 0 });
    expect((await run("spending.income.list.v1", { year: 2026 })).entries.map(({ id: _id, ...e }) => e)).toEqual(was);
  });
  it("reads both amounts of a row the person filled in both columns of the app's own file, and a 0 as nothing", async () => {
    const row = (...cells: string[]): string => ["2026-12-01,Bike", ...cells].join(","), text = ["Date,Description,Category,Amount spent,Currency,Note,Money in", row("Fun", "10.00", "INR", "", "50.00"), row("", "0.00", "INR", "", "7.00"), row("", "", "INR", "", "")].join("\r\n");
    expect(await run("spending.import.preview.v1", { text })).toMatchObject({ adds: 1, moneyIn: { adds: 2, total: 57 }, leftOut: 1, leftReasons: ["1 row has an amount that was not understood."] });
    expect(await run("spending.import.v1", { text })).toMatchObject({ added: 1, moneyIn: 2, leftOut: 1 });
  });
  it("knows a payment that the person moved to another month when a longer file brings it again", async () => {
    const text = `Date,Description,Debit,Credit\n${Array.from({ length: 12 }, (_x, m) => `2026-${String(m + 1).padStart(2, "0")}-01,Pay,,${m + 100}`).join("\n")}\n`;
    await run("spending.import.v1", { text, moneyIn: true });
    const [july] = (await run("spending.income.list.v1", { month: "2026-07" })).entries;
    await run("spending.income.update.v1", { id: july?.id ?? "", date: "2026-06-30" });
    const more = `${text}2026-12-20,Bonus,,5\n2026-12-20,Bonus,,5\n`;
    expect(await run("spending.import.preview.v1", { text: more })).toMatchObject({ moneyIn: { adds: 2, alreadyHere: 12 } });
    expect(await run("spending.import.v1", { text: more })).toMatchObject({ moneyIn: 2 });
    expect(await run("spending.income.list.v1", { year: 2026 })).toMatchObject({ count: 14 });
  });
  it("refuses more than a month holds before anything is added", async () => {
    const text = `Date,Description,Debit,Credit\n2026-12-01,Shop,5,\n${Array.from({ length: IN_MONTH_MAX + 1 }, (_x, i) => `2026-12-02,Sale ${i},,${i + 1}`).join("\n")}\n`;
    expect(await refusal("spending.import.v1", { text, moneyIn: true })).toContain("conflict: December 2026 is full");
    expect(await run("spending.import.v1", { text })).toMatchObject({ added: 1 });
    expect(await refusal("spending.import.v1", { text, moneyIn: "yes" })).toContain("moneyIn must be true or false");
  });
  it("fits as many as a month holds, with the longest words and notes, in one step", async () => {
    const day = (i: number): string => `2026-${String(1 + (i % 6)).padStart(2, "0")}-05`, long = "क".repeat(119);
    const text = `Date,Description,Category,Amount spent,Currency,Note,Money in\n${Array.from({ length: 6 * IN_MONTH_MAX }, (_x, i) => `${day(i)},"${long}","",,INR,"${"ख".repeat(490)}",${i + 1}.00`).join("\n")}\n`;
    const r = await run("spending.import.v1", { text, moneyIn: true });
    expect(r.moneyIn).toBe(6 * IN_MONTH_MAX);
    expect(new TextEncoder().encode(JSON.stringify([...host.kv].filter(([k]) => k.startsWith("income:")))).byteLength).toBeLessThan(2_000_000);
  });
  it("brings in years at once", async () => {
    const text = `Date,Description,Debit,Credit\n${Array.from({ length: 48 }, (_x, m) => Array.from({ length: 200 }, (_y, i) => `${2022 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-05,आय ${"क".repeat(80)} ${i},,${i + 1}`).join("\n")).join("\n")}\n`;
    const r = await run("spending.import.v1", { text, moneyIn: true });
    expect(r).toMatchObject({ added: 0, moneyIn: 9600 });
    expect(await undo(r.undo)).toMatchObject({ removed: 9600 });
  });
});

describe("written by another app", () => {
  const from = (appId: string) => ({ actor: { kind: "app", appId } }) as never, invoices = from("dev.mini.invoices"), other = from("dev.mini.other");
  async function as<K extends keyof Actions & string>(app: never, action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await host.run(worker, action, input, app) as Awaited<Actions[K]["output"]>;
    host.clock.advance(1000);
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  const paid = { key: "payment:p1", currency: "INR", amount: 900, what: "Acorn, invoice 7", date: "2026-12-05" }, at = { key: paid.key, income: true };
  const refused = (work: Promise<unknown>): Promise<string> => work.then(() => "it went through", (e: Error & { code?: string }) => `${e.code}: ${e.message}`);
  it("is there once for each key, also after the person moved it to another month", async () => {
    const { entry, undo: back } = await as(invoices, "spending.income.add.v1", paid);
    expect(back).toBeDefined();
    const twice = await as(invoices, "spending.income.add.v1", paid);
    expect(twice).toEqual({ entry, message: "Acorn, invoice 7 is in Spending already.", already: true });
    await run("spending.income.update.v1", { id: entry.id, date: "2026-10-30" });
    expect(await as(invoices, "spending.income.add.v1", paid)).toMatchObject({ already: true, entry: { id: entry.id, date: "2026-10-30" } });
    expect((await run("spending.income.list.v1", { year: 2026 })).count).toBe(1);
    // Two at the same moment, and the same key from another app.
    await Promise.all([1, 2].map(() => host.run(worker, "spending.income.add.v1", { ...paid, key: "payment:p2" }, invoices)));
    await as(other, "spending.income.add.v1", paid);
    expect((await run("spending.income.list.v1", { year: 2026 })).count).toBe(3);
  });
  it("is refused in another currency, and a key without an app", async () => {
    expect(await refused(as(invoices, "spending.income.add.v1", { ...paid, currency: "EUR" }))).toBe("conflict: Amounts in Spending are in Indian rupees, so one in another currency cannot be added.");
    expect(await refusal("spending.income.add.v1", paid)).toContain("forbidden: Only an app");
    expect(await refusal("spending.linked.update.v1", { ...at, remove: true })).toContain("forbidden: Only an app");
    expect(kept()).toBe("[]");
  });
  it("is seen, changed and taken out only by the app that wrote it, and stays once the person changed it", async () => {
    await run("spending.income.add.v1", { text: "50000 salary" });
    const { entry } = await as(invoices, "spending.income.add.v1", paid);
    expect(await as(invoices, "spending.linked.v1", { income: true, prefix: "payment:" })).toEqual({ currency: "INR", entries: [], income: [{ key: paid.key, id: entry.id, date: "2026-12-05", amount: 900, what: "Acorn, invoice 7", changed: false }] });
    expect(await as(other, "spending.linked.v1", { income: true, prefix: "" })).toMatchObject({ income: [] });
    expect(await as(invoices, "spending.linked.v1", { prefix: "" })).toEqual({ currency: "INR", entries: [] });
    const before = kept();
    expect(await as(other, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "gone" });
    expect(await as(invoices, "spending.linked.update.v1", { key: paid.key, remove: true })).toEqual({ result: "gone" });
    expect(kept()).toBe(before);
    expect(await as(invoices, "spending.linked.update.v1", { ...at, amount: 950, date: "2026-11-30" })).toEqual({ result: "changed" });
    expect((await run("spending.income.list.v1", { month: "2026-11" })).entries).toMatchObject([{ id: entry.id, amount: 950 }]);
    const mine = await run("spending.income.update.v1", { id: entry.id, amount: 1000 });
    expect(await as(invoices, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "kept" });
    await undo(mine.undo);
    expect(await as(invoices, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "removed" });
    expect((await run("spending.income.list.v1", { year: 2026 })).count).toBe(1);
  });
  it("does not come back beside the same one that was written again since", async () => {
    const { entry } = await as(invoices, "spending.income.add.v1", paid), gone = await run("spending.income.delete.v1", { id: entry.id });
    const fresh = await as(invoices, "spending.income.add.v1", { ...paid, date: "2026-11-05" });
    expect(await undo(gone.undo)).toMatchObject({ entry: { id: fresh.entry.id }, message: "Acorn, invoice 7 is in Spending already." });
    expect((await run("spending.income.list.v1", { year: 2026 })).count).toBe(1);
  });
});
