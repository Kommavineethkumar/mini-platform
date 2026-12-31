import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import { newlyAside } from "../src/aside";
import { addDays, dayOf } from "../src/days";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
const start = (now = new Date(2026, 11, 20, 10), kv: Record<string, unknown> = { book: { v: 1, currency: "INR", scale: 2 } }): void => {
  host = createTestHost({ manifest, now, kv });
  restore = host.clock.install();
};
beforeEach(() => start());
afterEach(() => restore());

/** Runs an action and holds its answer to the manifest's schema. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const refusal = async <K extends keyof Actions & string>(action: K, input: unknown): Promise<string> => {
  const before = JSON.stringify([...host.kv]);
  const message = await host.run(worker, action, input as Actions[K]["input"]).then(() => "it went through", (e: Error) => e.message);
  expect(JSON.stringify([...host.kv])).toBe(before);
  return message;
};
const add = async (text: string): Promise<string> => (await run("spending.add.v1", { text })).entry.id;
const whats = async (month?: string): Promise<string[]> => (await run("spending.month.v1", month ? { month } : {})).entries.map((e) => e.what);

it("declares exactly the actions it has, and none that looks may change something", () => {
  expect(manifest.actions.map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
  for (const a of manifest.actions) expect("preview" in a, a.id).toBe(a.sideEffect !== "none");
});

describe("adding", () => {
  it("takes a typed line and says how it was understood", async () => {
    const r = await run("spending.add.v1", { text: "₹120 auto yesterday" });
    expect(r.entry).toMatchObject({ amount: 120, currency: "INR", what: "auto", category: "Transport", date: "2026-12-19", moneyBack: false });
    expect(r.message).toBe("Added ₹120 for auto to Transport, yesterday.");
    expect(host.kv.get("month:2026-12")).toMatchObject({ v: 1, scale: 2, entries: [{ amount: 12000, what: "auto" }] });
  });
  it("takes fields, and lets a field win over the text", async () => {
    expect((await run("spending.add.v1", { amount: 12.5, what: "Shirt returned", category: "shopping", date: "2026-11-30", moneyBack: true, note: "too small" })).message).toBe("Added ₹12.50 back for Shirt returned to Shopping, 30 November.");
    expect((await run("spending.add.v1", { text: "40 lunch yesterday", category: "Gifts", date: "2026-12-01" })).entry).toMatchObject({ amount: 40, what: "lunch", category: "Gifts", date: "2026-12-01" });
    expect((await run("spending.add.v1", { amount: 5 })).message).toBe("Added ₹5 to Other.");
    expect((await run("spending.month.v1", { month: "2026-11" })).total).toBe(-12.5);
  });
  it("writes money that came back as such, unless it is said to be none", async () => {
    expect((await run("spending.add.v1", { text: "500 refund shoes" })).message).toBe("Added ₹500 back for refund shoes to Shopping.");
    expect((await run("spending.add.v1", { text: "40 refund fee", moneyBack: false })).entry.moneyBack).toBe(false);
    expect((await run("spending.month.v1", {})).total).toBe(-460);
  });
  it("never cuts an emoji in half, so a long name from a file is known when the file comes again", async () => {
    const file = { name: "x.csv", text: `Date,Description,Amount\n2026-12-01,${"b".repeat(119)}😀 more,5\n` };
    await run("spending.import.v1", file);
    const [e] = (await run("spending.month.v1", {})).entries;
    expect(e?.what).toBe("b".repeat(119));
    expect(await run("spending.import.v1", file)).toMatchObject({ added: 0, alreadyHere: 1 });
  });
  it("learns the category from the person's own entries", async () => {
    const id = await add("80 lunch");
    await run("spending.update.v1", { id, category: "Fun" });
    expect((await run("spending.add.v1", { text: "90 Lunch" })).entry.category).toBe("Fun");
  });
  it("is taken back by its undo", async () => {
    const r = await run("spending.add.v1", { text: "120 auto" });
    expect(r.undo?.action).toBe("spending.delete.v1");
    await run("spending.delete.v1", r.undo?.input as { id: string });
    expect((await run("spending.month.v1", {})).count).toBe(0);
    expect(host.kv.has("month:2026-12")).toBe(false);
  });
  it("starts in the currency of the computer's time zone, and remembers it", async () => {
    restore();
    start(new Date(2026, 11, 20, 10), {});
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Asia/Tokyo" } as Intl.ResolvedDateTimeFormatOptions);
    try { expect((await run("spending.add.v1", { text: "1200 lunch" })).entry.currency).toBe("JPY"); } finally { zone.mockRestore(); }
    expect((await run("spending.setup.v1", {})).currency).toMatchObject({ code: "JPY", decimals: 0, decided: true });
  });
  it.each([
    [{}, "Give text like “12.50 lunch”, or an amount."],
    [{ text: "lunch" }, "Start with the amount, like 600 lunch."],
    [{ text: 5 }, "text must be text, like “12.50 lunch”."],
    [{ amount: -5 }, "amount must be a number above 0, like 12.5. For a refund, keep it above 0 and set moneyBack."],
    [{ amount: "5" }, "amount must be a number above 0, like 12.5. For a refund, keep it above 0 and set moneyBack."],
    [{ amount: 1.234 }, "amount has more decimals than Indian rupees have (2)."],
    [{ amount: 1e12 }, "That amount is too large to keep. Give one below 10 billion."],
    [{ amount: 5, date: "2026-02-30" }, "date must be a real day written like 2026-12-03."],
    [{ amount: 5, category: "Pets" }, "There is no category “Pets”. Use one of these: Food, Transport, Home, Bills, Health, Fun, Shopping, Travel, Gifts, Other."],
    [{ amount: 5, what: "x".repeat(121) }, "what can be up to 120 characters."],
    [{ amount: 5, note: 7 }, "note must be text."],
  ])("refuses %j", async (input, message) => { expect(await refusal("spending.add.v1", input)).toBe(message); });
});

describe("a month", () => {
  it("adds up, compares with the same day last month, and lists the newest first", async () => {
    for (const t of ["1500 rent 2026-11-10", "900 shoes 2026-11-25", "300 groceries 2026-12-02", "40 bus"]) await add(t);
    const m = await run("spending.month.v1", {});
    expect(m).toMatchObject({ month: "2026-12", total: 340, count: 2, comparison: "₹1,160 less than by this day in November", compared: { now: 340, before: 1500 }, limit: null, limitNote: null, more: 0 });
    expect(m.byCategory).toEqual([{ name: "Food", total: 300, count: 1, limit: null }, { name: "Transport", total: 40, count: 1, limit: null }]);
    expect(m.entries.map((e) => e.what)).toEqual(["bus", "groceries"]);
    expect((await run("spending.month.v1", { limit: 1 })).more).toBe(1);
    // In words, for a note: never what a single entry was for.
    expect(m.text).toBe("₹340 in December, in 2 entries. ₹1,160 less than by this day in November.\n\n- Food: ₹300\n- Transport: ₹40");
    expect((await run("spending.month.v1", { month: "2026-08" })).text).toBe("");
    expect(await run("spending.month.v1", { month: "2026-11" })).toMatchObject({ total: 2400, comparison: null });
    expect(await refusal("spending.month.v1", { month: "December" })).toBe("month must be written like 2026-12.");
  });
  it("starts a new one at midnight", async () => {
    restore();
    start(new Date(2026, 11, 31, 23, 59, 30));
    await add("40 taxi");
    host.clock.set(new Date(2027, 0, 1, 0, 0, 30));
    expect(await run("spending.month.v1", {})).toMatchObject({ month: "2027-01", total: 0, count: 0, comparison: null });
    await add("60 taxi");
    // Nothing was spent by the 1st of December: a comparison would only say the total again.
    expect(await run("spending.month.v1", {})).toMatchObject({ comparison: null, compared: null });
    host.clock.set(new Date(2027, 0, 31, 9));
    expect((await run("spending.month.v1", {})).comparison).toBe("₹20 more than by this day in December 2026");
  });
  it("reads damaged values as nothing, and writes over them", async () => {
    restore();
    start(new Date(2026, 11, 20, 10), { book: 7, "month:2026-12": ["?"], "month:nope": 1, trash: { items: [null, 4] }, imports: "x" });
    expect((await run("spending.setup.v1", {})).months).toEqual(["2026-12"]);
    expect((await run("spending.month.v1", {})).count).toBe(0);
    await run("spending.currency.set.v1", { currency: "eur" });
    await add("3 tea");
    expect(await whats()).toEqual(["tea"]);
  });
});

it("puts aside what it cannot read before writing over it", async () => {
  const book = { v: 2, money: "INR", sections: ["Food", "Boat"] }, month = { v: 2, days: { "2026-12-01": "40 rope" } };
  restore();
  start(new Date(2026, 11, 20, 10), { "month:2026-12": structuredClone(month), book: structuredClone(book) });
  await add("3 tea");
  await add("4 tea");
  expect([...host.kv].filter(([k]) => k.startsWith("aside:")).map(([k, v]) => [k.replace(/:\d+$/, ""), v]).sort()).toEqual([["aside:book", book], ["aside:month:2026-12", month]]);
  expect((await run("spending.setup.v1", {})).months).toEqual(["2026-12"]);
  // The person hears of it once.
  const cap = <T>(c: string, op: string, args: unknown): Promise<T> => host.ctx.cap<T>(c, op, args);
  expect([await newlyAside(cap), await newlyAside(cap)]).toEqual([true, false]);
});

describe("changing and deleting", () => {
  it("puts back only what a change changed, so a later change to something else stays", async () => {
    const { id } = (await run("spending.add.v1", { amount: 12, what: "Tea" })).entry;
    const first = await run("spending.update.v1", { id, amount: 14 });
    await run("spending.update.v1", { id, what: "Tea and cake" });
    expect((await run("spending.update.v1", first.undo?.input as { id: string })).entry).toMatchObject({ amount: 12, what: "Tea and cake" });
    expect((await run("spending.update.v1", { id, amount: 12 })).undo).toBeNull();
  });
  it("changes the fields given, moves between months, and can be put back", async () => {
    const id = await add("300 groceries 2026-12-02");
    const r = await run("spending.update.v1", { id, amount: 310.5, date: "2026-11-30", note: "with Ana" });
    expect(r.entry).toMatchObject({ id, amount: 310.5, what: "groceries", category: "Food", date: "2026-11-30", note: "with Ana" });
    expect([await whats("2026-12"), await whats("2026-11")]).toEqual([[], ["groceries"]]);
    const back = await run("spending.update.v1", r.undo?.input as { id: string });
    expect(back.entry).toMatchObject({ amount: 300, date: "2026-12-02" });
    expect(back.entry.note).toBeUndefined();
    expect(await whats("2026-11")).toEqual([]);
  });
  it("deletes, and brings back exactly what was there", async () => {
    const id = await add("300 groceries 2026-11-02");
    await run("spending.update.v1", { id, note: "with Ana", moneyBack: true });
    const kept = host.kv.get("month:2026-11");
    const r = await run("spending.delete.v1", { id });
    expect(r.message).toBe("Deleted ₹300 back for groceries in Food, 2 November.");
    expect((await run("spending.restore.v1", r.undo.input as { id: string })).entry.id).toBe(id);
    expect(host.kv.get("month:2026-11")).toEqual(kept);
    expect(await refusal("spending.restore.v1", { id })).toBe("That entry can no longer be brought back.");
  });
  it("brings an entry back in the currency the app has by then", async () => {
    const id = await add("300.50 groceries");
    await run("spending.delete.v1", { id });
    await run("spending.currency.set.v1", { currency: "KWD" });
    expect((await run("spending.restore.v1", { id })).entry).toMatchObject({ amount: 300.5, currency: "KWD" });
  });
  it("says so when the entry is gone", async () => {
    expect(await refusal("spending.update.v1", { id: "e_nope", amount: 4 })).toBe("That entry is not here any more.");
    expect(await refusal("spending.delete.v1", {})).toContain("id is needed");
  });
  it("starts again when something else wrote in between, and loses neither change", async () => {
    await add("1 tea");
    const cap = host.ctx.cap.bind(host.ctx);
    let meddled = false;
    host.ctx.cap = async <T,>(c: string, op: string, args?: unknown): Promise<T> => {
      if (op === "compareExchangeMany" && !meddled) {
        meddled = true;
        await worker["spending.add.v1"]({ text: "2 milk" }, { ...host.ctx, cap });
      }
      return cap<T>(c, op, args);
    };
    await worker["spending.add.v1"]({ text: "3 bread" }, host.ctx);
    expect((await whats()).sort()).toEqual(["bread", "milk", "tea"]);
  });
});

describe("search", () => {
  it("looks through all months, newest first, and adds up what it found", async () => {
    for (const t of ["100 coffee beans 2025-03-02", "4.50 coffee 2026-11-02", "5 Coffee", "9 tea"]) await add(t);
    expect(await run("spending.search.v1", { query: "coffee" })).toMatchObject({ count: 3, total: 109.5, currency: "INR", more: 0, entries: [{ what: "Coffee" }, { what: "coffee" }, { what: "coffee beans" }] });
    expect(await run("spending.search.v1", { query: "coffee", limit: 1 })).toMatchObject({ count: 3, more: 2 });
    expect((await run("spending.search.v1", { query: "4.50" })).count).toBe(1);
    expect(await refusal("spending.search.v1", { query: "  " })).toBe("query needs a word to look for, like coffee.");
  });
});

describe("the currency, limits and categories", () => {
  it("sets and clears budgets, for everything and for a category", async () => {
    await add("300 groceries");
    expect((await run("spending.limit.set.v1", { limit: 1000 })).message).toBe("A budget of ₹1,000 a month.");
    expect((await run("spending.limit.set.v1", { limit: 200, category: "food" })).message).toBe("A budget of ₹200 a month for Food.");
    const m = await run("spending.month.v1", {});
    expect(m.limitNote).toBe("₹700 left of ₹1,000, about ₹58 a day");
    expect(m.byCategory[0]).toMatchObject({ name: "Food", limit: 200 });
    // Each says how to go back to the budget there was.
    expect((await run("spending.limit.set.v1", { limit: 50, category: "Food" })).undo).toEqual({ action: "spending.limit.set.v1", input: { limit: 200, category: "Food", expected: { limit: 50 } }, title: "Put back the budget for Food" });
    expect((await run("spending.limit.set.v1", { limit: null })).undo).toMatchObject({ input: { limit: 1000 } });
    await run("spending.limit.set.v1", { limit: null, category: "Food" });
    expect(await run("spending.month.v1", {})).toMatchObject({ limit: null, byCategory: [{ limit: null }] });
    expect(await refusal("spending.limit.set.v1", {})).toContain("null to have no budget");
    expect(await refusal("spending.limit.set.v1", { limit: 0 })).toContain("above 0");
  });
  it("keeps the numbers when the currency changes", async () => {
    await add("300.50 groceries");
    await run("spending.limit.set.v1", { limit: 1000 });
    for (const [currency, shown] of [["KWD", 300.5], ["JPY", 300.5], ["INR", 300.5]] as const) {
      await run("spending.currency.set.v1", { currency });
      const m = await run("spending.month.v1", {});
      expect([m.currency.code, m.total, m.limit]).toEqual([currency, shown, 1000]);
      // What the view reads back can be saved again unchanged.
      const [e] = m.entries;
      await run("spending.update.v1", { id: e?.id ?? "", amount: e?.amount ?? 0 });
    }
    const { undo } = await run("spending.currency.set.v1", { currency: "JPY" });
    expect((await run("spending.currency.set.v1", undo?.input as never)).currency.code).toBe("INR");
    expect((await run("spending.currency.set.v1", { currency: "INR" })).undo).toBeNull();
    expect(await refusal("spending.currency.set.v1", { currency: "Rupees" })).toContain("three-letter code");
  });
  it("takes back only what a change did to a category or the currency, and only while it is still so", async () => {
    await run("spending.category.save.v1", { name: "Pets" });
    const named = await run("spending.category.save.v1", { category: "Pets", name: "Dog" });
    await run("spending.category.save.v1", { category: "Dog", hidden: true });
    // Hidden since: the name goes back, and it stays hidden.
    expect((await run("spending.category.save.v1", named.undo?.input as never)).category).toMatchObject({ name: "Pets", hidden: true });
    const shown = await run("spending.category.save.v1", { category: "Pets", hidden: false });
    await run("spending.category.save.v1", { category: "Pets", hidden: true });
    expect(await refusal("spending.category.save.v1", shown.undo?.input as never)).toBe("“Pets” was changed again since, so it was left as it is.");
    const euro = await run("spending.currency.set.v1", { currency: "EUR" });
    await run("spending.currency.set.v1", { currency: "JPY" });
    expect(await refusal("spending.currency.set.v1", euro.undo?.input as never)).toBe("The currency was changed again since, so it was left as it is.");
  });
  it("adds, renames, hides and shows a category", async () => {
    expect(await refusal("spending.category.save.v1", { category: null, name: "Pets" })).toBe("category must be the name of a category. Leave it out for a new one.");
    expect((await run("spending.category.save.v1", { name: "Pets" })).category).toEqual({ id: "c_pets", name: "Pets", hidden: false, limit: null });
    await run("spending.add.v1", { amount: 20, what: "vet", category: "pets" });
    const named = await run("spending.category.save.v1", { category: "Pets", name: "Dog" });
    expect((await run("spending.category.save.v1", named.undo?.input as never)).category).toMatchObject({ id: "c_pets", name: "Pets", hidden: false });
    await run("spending.category.save.v1", { category: "Pets", name: "Dog" });
    await run("spending.category.save.v1", { category: "Dog", hidden: true });
    expect((await run("spending.month.v1", {})).byCategory).toMatchObject([{ name: "Dog", total: 20 }]);
    expect(await refusal("spending.add.v1", { amount: 5, category: "Dog" })).toContain("There is no category “Dog”");
    const [e] = (await run("spending.month.v1", {})).entries;
    expect((await run("spending.update.v1", { id: e?.id ?? "", category: "Dog", note: "x" })).entry.category).toBe("Dog");
    await run("spending.category.save.v1", { category: "Dog", hidden: false });
    expect((await run("spending.setup.v1", {})).categories.map((c) => c.name).slice(-2)).toEqual(["Dog", "Other"]);
  });
  it("puts an entry back into a category hidden since", async () => {
    const id = await add("20 cinema");
    await run("spending.category.save.v1", { category: "Fun", hidden: true });
    const moved = await run("spending.update.v1", { id, category: "Food" });
    expect((await run("spending.update.v1", moved.undo?.input as { id: string })).entry.category).toBe("Fun");
    const s = await run("spending.launcher.month.v1", {}), items = "sections" in s ? s.sections.flatMap((x): LauncherItem[] => x.items) : [];
    const again = items.find((i) => i.title === "cinema")?.actions?.find((a) => a.title === "Add the same today");
    expect((await run("spending.add.v1", (again?.do === "run" ? again.input : {}) as { amount: number })).entry).toMatchObject({ what: "cinema", amount: 20 });
  });
  it("refuses a second one of the same name, an empty name, and hiding Other", async () => {
    await run("spending.category.save.v1", { category: "Fun", hidden: true });
    expect(await refusal("spending.category.save.v1", { name: "food" })).toBe("“Food” is there already.");
    expect(await refusal("spending.category.save.v1", { name: "fun" })).toBe("“Fun” is there already, but hidden. Show it instead.");
    expect(await refusal("spending.category.save.v1", { name: "  " })).toBe("Give the category a name.");
    expect(await refusal("spending.category.save.v1", {})).toBe("Give the new category a name.");
    expect(await refusal("spending.category.save.v1", { category: "Other", hidden: true })).toContain("cannot be hidden");
    expect(await refusal("spending.category.save.v1", { category: "Nope", name: "x" })).toBe("There is no category “Nope”.");
  });
});

describe("files", () => {
  const bank = "Date,Description,Amount\n28/11/2026,TESCO,-12.40\n29/11/2026,SALARY,2000\n01/12/2026,BUS,-3\n01/12/2026,BUS,-3\n";
  it("shows what a file would add, adds it once, and takes it back", async () => {
    await add("5 tea");
    const p = await run("spending.import.preview.v1", { text: bank });
    expect(p).toMatchObject({ adds: 3, message: "3 entries to add, from 28 November to 1 December, ₹18.40 in all.", alreadyHere: 0, leftOut: 1, leftReasons: ["1 row is money coming in."], leftRows: [{ line: 3, reason: "is money coming in.", text: "SALARY" }], signsMixed: true, dayExample: null });
    expect(p.sample[0]).toMatchObject({ what: "TESCO", amount: 12.4, category: "Food" });
    const r = await run("spending.import.v1", { text: bank, name: "bank.csv" });
    expect(r).toMatchObject({ added: 3, leftOut: 1, months: ["2026-11", "2026-12"], message: "Added 3 entries from bank.csv." });
    expect((await run("spending.import.preview.v1", { text: bank })).adds).toBe(0);
    expect((await run("spending.import.v1", { text: bank })).message).toBe("Nothing was added. 3 rows are already here, so they are not added again.");
    expect((await run("spending.setup.v1", {})).lastImport).toMatchObject({ id: r.id, name: "bank.csv", count: 3 });
    expect((await run("spending.import.undo.v1", { id: r.id })).message).toBe("Took back 3 entries from bank.csv.");
    expect([await whats("2026-11"), await whats()]).toEqual([[], ["tea"]]);
    expect(await refusal("spending.import.undo.v1", { id: r.id })).toBe("That import can no longer be taken back.");
  });
  it("knows a row again after the person moved it over the end of the year, though the file has no day of that month", async () => {
    const text = "Date,Description,Debit,Credit\n2026-12-31,Rent,900,\n2026-12-31,Pay,,2000\n2026-12-30,Tea,5,\n";
    await run("spending.import.v1", { text, moneyIn: true });
    const rent = (await run("spending.month.v1", {})).entries.find((e) => e.what === "Rent"), [pay] = (await run("spending.income.list.v1", {})).entries;
    await run("spending.update.v1", { id: rent?.id ?? "", date: "2027-01-01" });
    await run("spending.income.update.v1", { id: pay?.id ?? "", date: "2027-01-01" });
    const more = `${text}2026-12-29,Bus,3,\n`;
    expect(await run("spending.import.preview.v1", { text: more })).toMatchObject({ adds: 1, alreadyHere: 2, moneyIn: { adds: 0, alreadyHere: 1 } });
    expect(await run("spending.import.v1", { text: more })).toMatchObject({ added: 1, alreadyHere: 2 });
    expect([(await run("spending.month.v1", {})).total, (await run("spending.month.v1", { month: "2027-01" })).total]).toEqual([8, 900]);
  });
  it("knows a row again after the person edited it, and leaves the edited one when the import is taken back", async () => {
    const r = await run("spending.import.v1", { text: bank, name: "bank.csv" });
    const [e] = (await run("spending.month.v1", { month: "2026-11" })).entries;
    await run("spending.update.v1", { id: e?.id ?? "", what: "Weekly shop", amount: 12 });
    await run("spending.update.v1", { id: e?.id ?? "", what: "Big shop" });
    expect((await run("spending.import.preview.v1", { text: bank })).adds).toBe(0);
    expect((await run("spending.import.undo.v1", { id: r.id })).message).toBe("Took back 2 entries from bank.csv. 1 you changed or deleted since was left as it is.");
    expect(await whats("2026-11")).toEqual(["Big shop"]);
  });
  it("exports a month or everything, and brings an export into an empty app whole", async () => {
    await run("spending.category.save.v1", { name: "Pets" });
    await run("spending.add.v1", { amount: 20, what: "=vet", category: "Pets", date: "2026-10-02", note: "Rex" });
    await run("spending.add.v1", { amount: 7.25, what: "jar back", category: "Home", moneyBack: true });
    const month = await run("spending.export.v1", { month: "2026-12" });
    expect([month.name, month.rows]).toEqual(["spending-2026-12.csv", 1]);
    const all = await run("spending.export.v1", {});
    expect([all.name, all.rows, all.csv.split("\r\n")[1]]).toEqual(["spending.csv", 2, '2026-10-02,"\'=vet","Pets",20.00,INR,"Rex"']);
    expect((await run("spending.import.preview.v1", { text: all.csv })).adds).toBe(0);
    restore();
    start();
    expect((await run("spending.import.preview.v1", { text: all.csv })).newCategories).toEqual(["Pets"]);
    await run("spending.import.v1", { text: all.csv, name: all.name });
    expect((await run("spending.export.v1", {})).csv).toBe(all.csv);
  });
  it("takes several files at once, adds what they share once, and takes them back together", async () => {
    const a = "Date,Description,Amount\n2026-11-28,TESCO,-12.40\n2026-12-01,BUS,-3\n", b = "Date,Description,Amount\n2026-12-01,BUS,-3\n2026-12-02,TAXI,-9\n";
    const files = [{ name: "nov.csv", text: a }, { name: "dec.csv", text: b }];
    const p = await run("spending.import.preview.v1", { files });
    expect(p).toMatchObject({ adds: 3, alreadyHere: 1, hasTheirCategories: false, files: [{ name: "nov.csv", rows: 2 }, { name: "dec.csv", rows: 2 }] });
    const r = await run("spending.import.v1", { files });
    expect(r).toMatchObject({ added: 3, alreadyHere: 1, message: "Added 3 entries from 2 files. 1 row is already here, so it is not added again." });
    expect((await run("spending.import.undo.v1", { id: r.id })).message).toBe("Took back 3 entries from 2 files.");
    expect(await refusal("spending.import.v1", { files: [files[0], { name: "odd.csv", text: "hello" }] })).toMatch(/^odd\.csv: No columns/);
    const us = [{ name: "a.csv", text: "Date,Description,Amount\n03/04/2026,A,-1\n" }, { name: "b.csv", text: "Date,Description,Amount\n03/25/2026,B,-1\n" }];
    expect((await run("spending.import.preview.v1", { files: us })).files[0]).toMatchObject({ dayFirst: false, dayExample: { date: "2026-03-04" } });
    expect((await run("spending.import.preview.v1", { files: us.map((f) => ({ ...f, dayFirst: true })) })).files[0]).toMatchObject({ dayFirst: true, dayExample: { date: "2026-04-03" } });
    for (const bad of [[], "x", Array.from({ length: 25 }, () => files[0]), [null], [{ text: 5 }]]) expect(await refusal("spending.import.v1", { files: bad })).not.toBe("it went through");
  });
  it("brings another app's categories only when asked, and takes back the ones nothing uses", async () => {
    const text = "Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n2026-10-03,Vet,Pets,A,X,,-30,\n2026-11-03,Gin,Bars,A,X,,-9,\n2026-12-03,Book,Hobby,A,X,,-9,\n";
    const names = async (): Promise<string[]> => (await run("spending.setup.v1", {})).categories.map((c) => c.name).slice(9);
    expect(await run("spending.import.preview.v1", { text, theirCategories: false })).toMatchObject({ newCategories: [], hasTheirCategories: true, files: [{ from: "Monarch" }] });
    expect((await run("spending.import.preview.v1", { text })).newCategories).toEqual(["Pets", "Bars", "Hobby"]);
    const r = await run("spending.import.v1", { text, name: "monarch.csv" });
    expect(await names()).toEqual(["Pets", "Bars", "Hobby", "Other"]);
    await run("spending.add.v1", { amount: 5, what: "Leash", category: "Pets" });
    await run("spending.limit.set.v1", { limit: 40, category: "Bars" });
    expect((await run("spending.import.undo.v1", { id: r.id })).message).toBe("Took back 3 entries from monarch.csv. A category it brought went too.");
    expect(await names()).toEqual(["Pets", "Bars", "Other"]);
  });
  it("says what is wrong with a file, and changes nothing", async () => {
    expect(await refusal("spending.import.v1", { text: "hello" })).toContain("No columns for a date and an amount");
    expect(await refusal("spending.import.preview.v1", {})).toBe("text must be the content of the file.");
    const many = `date,what,amount\n${Array.from({ length: 2600 }, (_, i) => `2026-12-02,shop ${i},1\n`).join("")}`;
    expect(await refusal("spending.import.v1", { text: many })).toBe("December 2026 would have more than 2500 entries, the most a month holds. Nothing was added.");
  });
});

describe("five years at 200 entries a month", () => {
  const years = (): Record<string, unknown> => {
    const kv: Record<string, unknown> = { book: { v: 1, currency: "INR", scale: 2 } };
    for (let m = 0; m < 60; m++) {
      const month = `${2022 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
      kv[`month:${month}`] = { v: 1, scale: 2, entries: Array.from({ length: 200 }, (_, i) => ({ id: `e_${m}_${i}`, date: `${month}-${String((i % 28) + 1).padStart(2, "0")}`, amount: 1000 + i, what: `thing ${i % 40}`, cat: "food", at: m * 1000 + i })) };
    }
    return kv;
  };
  const read = (): number => new Set(host.calls.flatMap((c) => (c.op === "getMany" ? (c.args as { keys: string[] }).keys.filter((k) => k.startsWith("month:")) : []))).size;

  it("opens by reading only the latest months, and the widget reads two", async () => {
    restore();
    start(new Date(2026, 11, 20, 10), years());
    expect((await run("spending.setup.v1", {})).months).toHaveLength(60);
    await run("spending.month.v1", { limit: 2500 });
    expect(read()).toBe(6);
    host.calls.length = 0;
    // This month, and the one before to compare it with.
    await run("spending.widget.month.v1", {});
    expect(read()).toBe(2);
    expect((await run("spending.search.v1", { query: "thing 7" })).count).toBe(60 * 20);
    expect((await run("spending.export.v1", {})).rows).toBe(12_000);
  });
  it("imports years in steps that each fit in storage, and takes them back", async () => {
    restore();
    start();
    const rows = Array.from({ length: 9000 }, (_, i) => `${addDays("2020-01-01", Math.floor(i / 4))},shop ${i},${i + 1}\n`);
    const r = await run("spending.import.v1", { text: `date,what,amount\n${rows.join("")}`, name: "years.csv" });
    expect(r.added).toBe(9000);
    for (const c of host.calls) if (c.op === "compareExchangeMany") expect(JSON.stringify(c.args).length).toBeLessThan(4 * 1024 * 1024);
    expect((await run("spending.import.undo.v1", { id: r.id })).removed).toBe(9000);
    expect([...host.kv.keys()].filter((k) => k.startsWith("month:"))).toEqual([]);
  });
});

describe("entries another app writes", () => {
  const bills = { actor: { kind: "app" as const, appId: "dev.mini.bills" } }, other = { actor: { kind: "app" as const, appId: "com.example.till" } };
  /** Runs an action as another app, and holds its answer to the manifest's schema. */
  async function as<K extends keyof Actions & string>(who: typeof bills, action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await host.run(worker, action, input, who) as Awaited<Actions[K]["output"]>;
    host.clock.advance(1000);
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  const rent = { key: "b1:2026-12-01", amount: 12000, currency: "INR", what: "Rent", category: "Bills", date: "2026-12-01" };

  it("say who wrote them, and are written once for each key", async () => {
    const first = await as(bills, "spending.add.v1", rent);
    expect(first.entry).toMatchObject({ what: "Rent", category: "Bills", date: "2026-12-01", addedBy: "Bills" });
    expect(first.already).toBeUndefined();
    // The same payment again, by now with another day and amount: nothing is added, and there is nothing to take back.
    const again = await as(bills, "spending.add.v1", { ...rent, amount: 1, date: "2026-11-01" });
    expect(again).toEqual({ entry: first.entry, message: "Rent is in Spending already.", already: true });
    expect(await whats()).toEqual(["Rent"]);
    // The key belongs to the app that gave it.
    expect((await as(other, "spending.add.v1", rent)).entry.addedBy).toBe("another app");
    expect((await run("spending.month.v1", {})).count).toBe(2);
  });
  it("are found by the app's name, and leave in the CSV file and come back like any other", async () => {
    await as(bills, "spending.add.v1", { ...rent, what: "Flat", category: "Home" });
    expect((await run("spending.search.v1", { query: "from bills" })).entries.map((e) => e.what)).toEqual(["Flat"]);
    const { csv } = await run("spending.export.v1", {});
    expect(csv).toContain('2026-12-01,"Flat","Home",12000.00,INR,""');
    expect(await run("spending.import.preview.v1", { text: csv })).toMatchObject({ adds: 0, alreadyHere: 1 });
  });
  it("go where the person put the same words before, and a category they hid is no reason to refuse", async () => {
    const { entry } = await as(bills, "spending.add.v1", rent);
    await run("spending.update.v1", { id: entry.id, category: "Home" });
    expect((await as(bills, "spending.add.v1", { ...rent, key: "b1:2027-01-01", date: "2027-01-01" })).entry.category).toBe("Home");
    await run("spending.category.save.v1", { category: "Bills", name: "Regular" });
    expect((await as(bills, "spending.add.v1", { ...rent, key: "b2:1", what: "Gas", category: "bills" })).entry.category).toBe("Regular");
    await run("spending.category.save.v1", { category: "Regular", hidden: true });
    expect((await as(bills, "spending.add.v1", { ...rent, key: "b3:1", what: "Zzz", category: "bills" })).entry.category).toBe("Other");
  });
  it("are refused in another currency, and without an app a key means nothing", async () => {
    const refused = (work: Promise<unknown>) => work.then(() => "it went through", (e: Error) => e.message);
    expect(await refused(as(bills, "spending.add.v1", { ...rent, currency: "EUR" }))).toBe("Amounts in Spending are in Indian rupees, so one in another currency cannot be added.");
    expect(await refusal("spending.add.v1", rent)).toBe("Only an app that writes entries here for the person gives a key. Leave it out.");
    expect(await refusal("spending.linked.v1", {})).toContain("This is for an app that writes entries here.");
    expect(await refusal("spending.linked.update.v1", { key: "x" })).toContain("Only an app");
    expect(await refused(as(bills, "spending.add.v1", { ...rent, key: "" }))).toContain("up to 120 characters");
  });
  it("are listed only for the app that wrote them", async () => {
    await add("40 bus");
    const { entry } = await as(bills, "spending.add.v1", rent);
    await as(bills, "spending.add.v1", { ...rent, key: "b2:2026-11-05", date: "2026-11-05", what: "Gas" });
    await as(other, "spending.add.v1", rent);
    expect(await as(bills, "spending.linked.v1", { prefix: "b1:" })).toEqual({ currency: "INR", entries: [{ key: rent.key, id: entry.id, date: "2026-12-01", amount: 12000, what: "Rent", changed: false }] });
    expect((await as(bills, "spending.linked.v1", { prefix: "" })).entries.map((e) => e.what)).toEqual(["Rent", "Gas"]);
    expect(await as(bills, "spending.linked.v1", {})).toEqual({ currency: "INR", entries: [] });
  });
  it("follow their app until the person changes them, and again once that change is undone", async () => {
    const { entry } = await as(bills, "spending.add.v1", rent), at = { key: rent.key };
    await run("spending.update.v1", { id: entry.id, category: "Home", note: "with Ana" }); // no reason to leave it alone
    expect(await as(bills, "spending.linked.update.v1", { ...at, amount: 12500, date: "2026-11-30" })).toEqual({ result: "changed" });
    expect((await run("spending.month.v1", { month: "2026-11" })).entries).toMatchObject([{ id: entry.id, amount: 12500, category: "Home", note: "with Ana", addedBy: "Bills" }]);
    const mine = await run("spending.update.v1", { id: entry.id, amount: 13000 });
    expect((await as(bills, "spending.linked.v1", { prefix: "b1:" })).entries[0]?.changed).toBe(true);
    for (const work of [{ amount: 1 }, { remove: true }]) expect(await as(bills, "spending.linked.update.v1", { ...at, ...work })).toEqual({ result: "kept" });
    expect((await run("spending.month.v1", { month: "2026-11" })).total).toBe(13000);
    await run("spending.update.v1", mine.undo?.input as { id: string });
    expect(await as(bills, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "removed" });
    expect(await as(bills, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "gone" });
    // Out by mistake: it comes back as it was, still the app's.
    expect((await run("spending.restore.v1", { id: entry.id })).entry).toMatchObject({ amount: 12500, addedBy: "Bills" });
    expect(await as(other, "spending.linked.update.v1", { ...at, remove: true })).toEqual({ result: "gone" });
  });
  it("can be written again after the person deleted them, when their app asks, and are not there twice when that is undone", async () => {
    const { entry } = await as(bills, "spending.add.v1", rent);
    const gone = await run("spending.delete.v1", { id: entry.id });
    expect((await as(bills, "spending.linked.v1", { prefix: "" })).entries).toEqual([]);
    const fresh = await as(bills, "spending.add.v1", { ...rent, date: "2026-11-30" });
    expect(fresh.already).toBeUndefined();
    const back = await run("spending.restore.v1", gone.undo.input as { id: string });
    expect(back).toMatchObject({ entry: { id: fresh.entry.id }, message: "Rent is in Spending already." });
    expect((await run("spending.search.v1", { query: "rent" })).count).toBe(1);
  });
});

describe("the launcher and the widget", () => {
  it("finds entries of any month for the launcher's search, newest first, and Return opens one", async () => {
    expect(launcherSearchOf(manifest)?.action).toBe("spending.launcher.find.v1");
    for (const [what, date] of [["Lunch with Sam", "2026-10-03"], ["Lunch", "2026-12-19"], ["Bus", "2026-12-19"]]) await run("spending.add.v1", { amount: 10, what, date });
    const s = await run("spending.launcher.find.v1", { query: "lunch" });
    expect(checkLauncherScreen(s)).toBeNull();
    expect(s).toMatchObject({ search: "app", items: [{ title: "Lunch", actions: [{ do: "open", params: { month: "2026-12" } }, {}, {}] }, { title: "Lunch with Sam", actions: [{ params: { month: "2026-10" } }, {}, {}] }] });
    expect(await run("spending.launcher.find.v1", {})).toMatchObject({ items: [] });
  });
  it("declares its commands", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.title, c.mode, c.action])).toEqual([["Add spending", "run", "spending.add.v1"], ["Add money that came in", "run", "spending.income.add.v1"], ["This month's spending", "screen", "spending.launcher.month.v1"], ["Spending insights", "open", undefined]]);
    expect(launcherCommandsOf(manifest)[3]).toMatchObject({ view: "main", input: { place: "insights" } });
  });
  it("shows the month as a screen Mini can draw, with steps it may offer", async () => {
    expect(checkLauncherScreen(await run("spending.launcher.month.v1", {}))).toBeNull();
    for (let i = 0; i < 70; i++) await add(`${i + 1} ${"long name ".repeat(12)} yesterday`);
    await add("99999999.99 lunch");
    await add("12");
    await run("spending.limit.set.v1", { limit: 999999999 });
    await run("spending.limit.set.v1", { limit: 5, category: "Food" });
    const s = await run("spending.launcher.month.v1", {});
    expect(checkLauncherScreen(s)).toBeNull();
    if (s.screen !== "list" || !("sections" in s)) throw new Error("a list with sections");
    expect(s.sections.map((x) => x.items.length)).toEqual([2, 60]);
    const items: LauncherItem[] = s.sections.flatMap((x) => x.items);
    for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    const again = items.find((i) => i.title === "lunch")?.actions?.find((a) => a.title === "Add the same today");
    if (again?.do !== "run") throw new Error("a step that adds");
    expect((await run("spending.add.v1", again.input as { amount: number })).entry).toMatchObject({ what: "lunch", date: "2026-12-20" });
  });
  it("gives a widget for an empty month, a month, and a month over its limit", async () => {
    const empty = await run("spending.widget.month.v1", {});
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.empty?.text).toBe("Nothing written down in December yet.");
    expect(empty.add).toMatchObject({ field: "text", placeholder: "600 lunch" });
    await host.run(worker, empty.add?.id ?? "", { [empty.add?.field ?? ""]: "12 coffee" });
    const typed = await run("spending.widget.month.v1", {});
    expect(typed).toMatchObject({ value: "₹12", add: { id: "spending.add.v1" }, glance: { text: "1 entry today" } });
    await expect(host.run(worker, empty.add?.id ?? "", { text: "coffee" })).rejects.toThrow("Start with the amount");
    await run("spending.delete.v1", { id: (await run("spending.month.v1", {})).entries[0]?.id ?? "" });
    await add("300 groceries");
    await add("40 bus yesterday");
    expect(await run("spending.widget.month.v1", {})).toMatchObject({ kind: "metric", value: "₹340", caption: "in December", footer: { text: "Food ₹300 · Transport ₹40" }, glance: { text: "1 entry today" } });
    await run("spending.limit.set.v1", { limit: 300 });
    const w = await run("spending.widget.month.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w.caption).toBe("₹40 over ₹300");
  });
  it("shows a bar for each day of the month, and how it compares with the same day of the month before", async () => {
    await add("300 groceries");
    expect(await run("spending.widget.month.v1", {})).not.toHaveProperty("days");
    await add("40 bus yesterday"); await add("1000 rent 1 dec");
    const alone = (await run("spending.widget.month.v1", {})).days;
    expect(alone).toMatchObject({ text: "Most on 1 December: ₹1,000", from: "2026-12-01", today: 19 });
    expect(alone?.bars).toHaveLength(31);
    expect([alone?.bars?.[0], alone?.bars?.[18], alone?.bars?.[19], alone?.bars?.[20]]).toEqual([1000, 40, 300, 0]);
    // The 25th of November is after this day of the month, so it is not held against it.
    await run("spending.add.v1", { amount: 1500, what: "rent", date: "2026-11-02" }); await run("spending.add.v1", { amount: 900, what: "shoes", date: "2026-11-25" });
    const w = await run("spending.widget.month.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w.days?.text).toBe("₹160 less than by this day in November");
    // More back than spent on a day leaves it empty; the total still counts it.
    await run("spending.add.v1", { amount: 100, what: "shoes back", date: "2026-12-05", moneyBack: true });
    expect(await run("spending.widget.month.v1", {})).toMatchObject({ value: "₹1,240", days: { text: "₹260 less than by this day in November" } });
    expect((await run("spending.widget.month.v1", {})).days?.bars?.[4]).toBe(0);
  });
  it("compares the last day of a month with all of a shorter one", async () => {
    restore(); start(new Date(2027, 2, 31, 10));
    for (const [date, amount] of [["2027-02-28", 50], ["2027-03-30", 20], ["2027-03-31", 60]] as const) await run("spending.add.v1", { amount, what: "x", date });
    expect((await run("spending.widget.month.v1", {})).days).toMatchObject({ text: "₹30 more than by this day in February", today: 30 });
  });
  it("shows no amount and no word of the person's where others may look", async () => {
    await add("300 groceries"); await add("40 bus yesterday");
    const w = await run("spending.widget.month.v1", {});
    expect(w.days).toBeDefined();
    const [widget] = manifest.widgets;
    for (const ctx of [{ surface: "topbar" as const }, { surface: "island" as const }, { presenting: true }, { locked: true }, { surface: "team" as const }]) {
      expect(JSON.stringify(redactWidgetOutput(w, widget?.privacy, ctx)), JSON.stringify(ctx)).not.toMatch(/₹|300|groceries|Food|days|bars/);
    }
    expect(checkWidgetData(widget?.preview)).toBeNull();
  });
});

it("uses the computer's own day", () => {
  expect(dayOf(new Date(Date.now()))).toBe("2026-12-20");
});

describe("spending.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
  const ask = (input: Actions["spending.linked.items.v1"]["input"], actor: object = PERSON) => host.run<Actions["spending.linked.items.v1"]["output"]>(worker, "spending.linked.items.v1", input, { actor: actor as never });
  it("names one of any month by its key or by words, with its day and category, and never how much", async () => {
    const { entry } = await run("spending.add.v1", { amount: 499, what: "Shoes", category: "Shopping", date: "2025-03-04" });
    const { entry: plain } = await run("spending.add.v1", { amount: 50, category: "Food", moneyBack: true });
    const shoes = { key: `mine:${entry.id}`, title: "Shoes", kind: "Payment", detail: "Tuesday 4 March 2025, Shopping" };
    expect(await ask({ keys: [`mine:${entry.id}`, entry.id, "mine:gone", `mine:${plain.id}`] })).toEqual({ items: [{ key: `mine:${plain.id}`, title: "Food", kind: "Refund", detail: "Today, Food" }, shoes] });
    expect(await ask({ query: "shoes" }, AGENT)).toEqual({ items: [shoes] });
    await run("spending.delete.v1", { id: entry.id });
    expect(await ask({ keys: [`mine:${entry.id}`] })).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "shoes" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

it("does not add an entry again that the person moved to a month far away, also from a file of thirty years", async () => {
  const text = `Date,Description,Amount\n${Array.from({ length: 360 }, (_x, i) => `${1997 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-05,Shop ${i},${i + 1}`).join("\n")}\n`;
  await run("spending.import.v1", { text, name: "a.csv" });
  const [e] = (await run("spending.month.v1", { month: "1997-02" })).entries;
  await run("spending.update.v1", { id: e?.id ?? "", date: "2026-12-01" });
  expect((await run("spending.import.preview.v1", { text })).adds).toBe(0);
  expect(await run("spending.import.v1", { text, name: "a.csv" })).toMatchObject({ added: 0, alreadyHere: 360 });
});
describe("putting several entries in another category", () => {
  const cats = async (month?: string): Promise<string[]> => (await run("spending.month.v1", month ? { month } : {})).entries.map((e) => `${e.what}: ${e.category}`).sort();
  it("moves them across months in one go, counts only what changed, and is taken back by its undo", async () => {
    const ids = [await add("80 pret"), await add("90 pret 1 dec"), await add("70 pret 20 nov"), await add("60 bus")];
    await run("spending.update.v1", { id: ids[1] ?? "", category: "Fun" });
    const before = [await cats(), await cats("2026-11")];
    const r = await run("spending.categories.set.v1", { entries: ids.slice(0, 3).map((id) => ({ id, category: "food" })) });
    expect(r).toMatchObject({ changed: 3, message: "Moved 3 entries to Food." });
    expect([await cats(), await cats("2026-11")]).toEqual([["bus: Transport", "pret: Food", "pret: Food"], ["pret: Food"]]);
    expect(await run("spending.categories.set.v1", { entries: [{ id: ids[0] ?? "", category: "Food" }, { id: "gone", category: "Food" }] })).toEqual({ changed: 0, message: "Nothing had to change." });
    await run("spending.categories.set.v1", r.undo?.input as Actions["spending.categories.set.v1"]["input"]);
    expect([await cats(), await cats("2026-11")]).toEqual(before);
  });
  it("changes nothing when a category is not there or the list is empty", async () => {
    const id = await add("80 pret");
    expect(await refusal("spending.categories.set.v1", { entries: [{ id, category: "Food" }, { id, category: "Sweets" }] })).toContain("There is no category “Sweets”.");
    expect(await refusal("spending.categories.set.v1", { entries: [] })).toContain("entries must be a list");
  });
  it("leaves them here when their import is taken back, as one entry that was changed", async () => {
    const file = { text: "Date,Description,Amount\n2026-12-01,PRET 22,-4.00\n2026-12-02,PRET 9,-5.00\n2026-12-03,ODD SHOP,-6.00\n", name: "bank.csv" };
    const r = await run("spending.import.v1", file);
    const { entries } = await run("spending.search.v1", { query: "pret" });
    await run("spending.categories.set.v1", { entries: entries.map((e) => ({ id: e.id, category: "Food" })) });
    expect((await run("spending.import.v1", file)).added).toBe(0);
    await run("spending.import.undo.v1", { id: r.id });
    expect(await cats()).toEqual(["PRET 22: Food", "PRET 9: Food"]);
  });
});
