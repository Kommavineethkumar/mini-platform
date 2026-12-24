// A receipt as suggested entries (core/receipt.ts, core/receipt-save.ts): what goes where, what is marked, a receipt that is in
// already, and that no card number gets through. The receipts are made up.
import { describe, expect, it } from "vitest";
import { alike, nextPayment, receiptInputSafe, receiptKey, reviewText, rhythmOf, sameReceipt, withoutCard, type AppsNow } from "../src/core/receipt";
import { receiptReview } from "../src/core/receipt-apps";
import { receiptState, rowCall, rowProblems, saveReceipt, undoReceipt } from "../src/core/receipt-save";
import { MemoryKv } from "../src/core/store";
import type { InvokeResponse } from "../src/core/types";

const TODAY = "2026-12-24";
const IKEA = { shop: "IKEA Berlin", date: "2026-12-12", total: 248.99, currency: "EUR", number: "0042-118", lines: [199, 49.99], category: "Home", belongings: [{ name: "Billy bookcase", price: 199, warrantyMonths: 24, returnDays: 365 }] };
const SPOTLESS = { shop: "Cloudbox", date: "2026-12-20", total: 9.99, currency: "EUR", bill: { name: "Cloudbox storage", howOften: "monthly" } };

/** Three small apps that keep what is added, as the real ones do. */
function apps(o: { currency?: string; without?: string[]; entries?: NonNullable<AppsNow["spending"]>["entries"]; things?: NonNullable<AppsNow["belongings"]>["things"]; bills?: { name: string; group: string }[]; fail?: (action: string, n: number) => string | undefined } = {}) {
  const currency = o.currency ?? "EUR", kv = new MemoryKv(), calls: { action: string; input: Record<string, unknown> }[] = [];
  const entries = [...(o.entries ?? [])] as (Record<string, unknown> & { date: string })[], things = [...(o.things ?? [])] as Record<string, unknown>[], bills = [...(o.bills ?? [])] as Record<string, unknown>[];
  let n = 0, ids = 0;
  const run = (action: string, input: Record<string, unknown>): unknown => {
    calls.push({ action, input });
    if (o.without?.includes(action.split(".")[0]!)) throw Object.assign(new Error("No such action."), { code: "not_found" });
    const why = o.fail?.(action, n++);
    if (why) throw new Error(why);
    switch (action) {
      case "spending.setup.v1": return { currency: { code: currency }, categories: [{ name: "Home", hidden: false }, { name: "Food", hidden: false }, { name: "Old", hidden: true }] };
      case "spending.month.v1": return { entries: entries.filter((e) => e.date.startsWith(String(input.month))) };
      case "belongings.search.v1": return { currency, things };
      case "bills.list.v1": return { currency: { code: currency }, bills };
      case "spending.add.v1": {
        const there = entries.find((e) => e.key === input.key);
        if (there) return { entry: there, already: true };
        const entry = { id: `e${++ids}`, moneyBack: false, ...input, category: "Shopping", date: String(input.date) };
        entries.push(entry);
        return { entry, undo: { action: "spending.delete.v1", input: { id: entry.id } } };
      }
      case "spending.update.v1": return Object.assign(entries.find((e) => e.id === input.id)!, input);
      case "spending.delete.v1": return entries.splice(entries.findIndex((e) => e.id === input.id), 1);
      case "belongings.add.v1": { const thing = { id: `t${++ids}`, ...input }; things.push(thing); return { thing, undo: { action: "belongings.delete.v1", input: { id: thing.id } } }; }
      case "belongings.delete.v1": return things.splice(things.findIndex((t) => t.id === input.id), 1);
      case "bills.add.v1": { const bill = { id: `b${++ids}`, group: "soon", ...input }; bills.push(bill); return { bill, undo: { action: "bills.delete.v1", input: { id: bill.id } } }; }
      case "bills.delete.v1": return bills.splice(bills.findIndex((b) => b.id === input.id), 1);
      default: throw new Error(`unknown ${action}`);
    }
  };
  const p = { store: kv, listTools: async () => [], invoke: async (action: string, input: unknown): Promise<InvokeResponse> => ({ status: "ok", output: run(action, input as Record<string, unknown>), invocation: "i" }) };
  let made = 0;
  const review = (input: unknown) => receiptReview(input, { read: async (a, i) => run(a, i as Record<string, unknown>) as never, kv, today: TODAY, newId: () => `receipt_${++made}` });
  return { p, kv, calls, entries, things, bills, review, writes: () => calls.filter((c) => !/\.(setup|month|search|list)\./.test(c.action)) };
}
const now = () => Date.UTC(2026, 11, 24, 10);

describe("what a receipt becomes", () => {
  it("suggests a cost and a belonging with its warranty, and saves nothing", async () => {
    const a = apps(), { review, message } = await a.review(IKEA);
    expect(review.rows).toEqual([
      { id: "cost", app: "spending", on: true, fields: { what: "IKEA Berlin", amount: 248.99, date: "2026-12-12", category: "Home" } },
      { id: "thing-1", app: "belongings", on: true, fields: { name: "Billy bookcase", price: 199, bought: "2026-12-12", from: "IKEA Berlin", warrantyMonths: 24, returnDays: 365 } },
    ]);
    expect(a.writes()).toEqual([]);
    expect(message).toMatch(/2 entries to check. Nothing is saved/);
  });

  it("suggests a repeating bill with its next payment, marked as worked out", async () => {
    const { review } = await apps().review(SPOTLESS), bill = review.rows[1]!;
    expect(bill).toMatchObject({ app: "bills", fields: { name: "Cloudbox storage", amount: 9.99, howOften: "1 month", next: "2027-01-20" }, doubts: { next: "Worked out from the receipt's date" } });
    const silent = await apps().review({ ...SPOTLESS, bill: { name: "Cloudbox storage" } });
    expect(silent.review.rows[1]!.doubts).toMatchObject({ howOften: "The receipt does not say how often" });
  });

  it("marks what the model was unsure of, a total that does not add up and a day that can't be right", async () => {
    const a = apps();
    const { review: one, message } = await a.review({ ...IKEA, lines: [199, 39.99], unsure: ["date"], belongings: [{ name: "Shelf", warrantyMonths: 24, unsure: ["warrantyMonths"] }] });
    expect(one.rows.map((r) => r.doubts)).toEqual([{ amount: "The lines add up to 238.99" }, { warrantyMonths: "Hard to read" }]);
    // The day is asked once, for the whole receipt.
    expect(one.dateDoubt).toBe("Hard to read");
    expect(message).toMatch(/3 values are marked/);
    const doubt = async (date?: string) => (await a.review({ shop: "Kiosk", total: 3, date })).review;
    expect(await doubt()).toMatchObject({ dateDoubt: "No date found, so this is today", date: TODAY, rows: [{ fields: { date: TODAY } }] });
    expect((await doubt("2027-01-02")).dateDoubt).toMatch(/still to come/);
    expect((await doubt("2024-01-02")).dateDoubt).toMatch(/More than a year ago/);
    expect((await doubt("2026-02-31")).dateDoubt).toMatch(/No date found/);
    expect((await doubt("2026-12-23")).dateDoubt).toBeUndefined();
  });

  it("leaves the amount empty when the app counts in another currency", async () => {
    const { review } = await apps({ currency: "INR" }).review(IKEA);
    expect(review.rows[0]!.fields.amount).toBeUndefined();
    expect(review.rows[0]!.doubts!.amount).toBe("The receipt says 248.99 EUR. Spending counts in INR");
    expect(review.rows[1]!.fields.price).toBeUndefined();
    expect(rowProblems(review.rows[0]!)).toEqual({ amount: "Type the amount" });
    expect(rowProblems(review.rows[1]!)).toEqual({});
  });

  it("leaves out an app that is not installed and says so", async () => {
    const { review, message } = await apps({ without: ["belongings"] }).review(IKEA);
    expect(review.rows.map((r) => r.app)).toEqual(["spending"]);
    expect(review.missing).toEqual(["belongings"]);
    expect(message).toMatch(/Not installed, so left out: Belongings/);
  });

  it("refuses a call that holds nothing to suggest, and survives nonsense", async () => {
    await expect(apps().review({ shop: "IKEA" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(apps().review("nope")).rejects.toMatchObject({ code: "invalid_input" });
    const { review } = await apps().review({ total: 5, currency: 12, lines: ["a", null], belongings: [null, { name: 4 }, { name: "Mug", price: -1, warrantyMonths: 1.5 }], bill: "x", unsure: 3 });
    expect(review.rows.map((r) => r.fields)).toEqual([{ what: "Receipt", amount: 5, date: TODAY }, { name: "Mug", bought: TODAY }]);
  });
});

describe("a receipt that is in already", () => {
  it("notices a cost, a belonging and a bill that are there", async () => {
    const a = apps({ entries: [{ date: "2026-12-11", amount: 248.99, what: "Ikea shelves" }], things: [{ name: "Bookcase", bought: "2026-12-12" }], bills: [{ name: "Cloudbox", group: "soon" }] });
    const { review, message } = await a.review({ ...IKEA, bill: { name: "Cloudbox storage", howOften: "1 month" } });
    expect(review.rows.map((r) => [r.on, r.there])).toEqual([[false, "Ikea shelves, 2026-12-11"], [false, "Bookcase, bought 2026-12-12"], [false, "Cloudbox"]]);
    expect(message).toMatch(/Already in Spending: Ikea shelves/);
  });

  it("only points at another cost of the same amount, and lets a cancelled bill come back", async () => {
    const a = apps({ entries: [{ date: "2026-12-20", amount: 9.99, what: "Pizza" }], bills: [{ name: "Cloudbox", group: "over" }] });
    const [cost, bill] = (await a.review(SPOTLESS)).review.rows;
    expect(cost).toMatchObject({ on: true, doubts: { amount: "“Pizza” cost the same that day" } });
    expect(bill).toMatchObject({ on: true });
  });

  it("knows a receipt it saved, however the shop was read the second time", async () => {
    const a = apps(), first = (await a.review(IKEA)).review;
    await saveReceipt(a.p, first, first.rows, { now });
    // Even when the person renamed or removed the entries since.
    a.entries.length = 0; a.things.length = 0;
    const again = await a.review({ ...IKEA, shop: "Ikea", number: undefined });
    expect(again.review.savedBefore).toBe(now());
    expect(again.review.rows.every((r) => !r.on)).toBe(true);
    expect(again.message).toMatch(/saved before/);
    // Another receipt with the same day and total is another one.
    expect((await a.review({ ...IKEA, shop: "Hornbach", number: "9" })).review.savedBefore).toBeUndefined();
    expect((await a.review({ ...IKEA, number: "0042-119" })).review.savedBefore).toBeUndefined();
  });
});

describe("saving", () => {
  it("saves the ticked rows through each app, with the category that was on the card", async () => {
    const a = apps(), { review } = await a.review({ ...IKEA, bill: { name: "Cloudbox", amount: 9.99, howOften: "1 year", next: "2027-12-12" } });
    const done = await saveReceipt(a.p, review, review.rows, { now });
    expect(done).toMatchObject({ failed: [], saved: [{ row: "cost", app: "spending" }, { row: "thing-1", app: "belongings" }, { row: "bill", app: "bills" }] });
    expect(a.entries).toMatchObject([{ amount: 248.99, category: "Home", currency: "EUR" }]);
    expect(a.things).toMatchObject([{ name: "Billy bookcase", warrantyMonths: 24 }]);
    expect(a.bills).toMatchObject([{ name: "Cloudbox", howOften: "1 year", next: "2027-12-12" }]);
  });

  it("goes on after a row that fails, and a second press saves only that one", async () => {
    let down = true;
    const a = apps({ fail: (action) => (down && action === "belongings.add.v1" ? "Belongings is busy." : undefined) }), { review } = await a.review(IKEA);
    const one = await saveReceipt(a.p, review, review.rows, { now });
    expect(one).toMatchObject({ saved: [{ row: "cost" }], failed: [{ row: "thing-1", why: "Belongings is busy." }] });
    down = false;
    const two = await saveReceipt(a.p, review, review.rows, { now });
    expect(two).toMatchObject({ failed: [], saved: [{ row: "cost" }, { row: "thing-1" }] });
    expect([a.entries.length, a.things.length]).toEqual([1, 1]);
  });

  it("does not save a receipt twice from two cards, unless the person says so", async () => {
    const a = apps(), x = (await a.review(IKEA)).review, y = (await a.review(IKEA)).review;
    await saveReceipt(a.p, x, x.rows, { now });
    expect(await saveReceipt(a.p, y, y.rows, { now })).toEqual({ saved: [], failed: [], elsewhere: now() });
    expect(a.entries.length).toBe(1);
    expect((await saveReceipt(a.p, y, y.rows, { now, again: true })).saved.length).toBe(2);
    expect(a.entries.length).toBe(2);
  });

  it("adds nothing twice when the window closed before the save was written down", async () => {
    const a = apps(), { review } = await a.review(IKEA), cost = review.rows.slice(0, 1);
    await saveReceipt(a.p, review, cost, { now });
    await a.kv.set(review.key!, undefined);
    expect((await saveReceipt(a.p, review, cost, { now })).saved.length).toBe(1);
    expect(a.entries.length).toBe(1);
  });

  it("takes back what it saved, and the receipt can be saved again", async () => {
    const a = apps(), { review } = await a.review(IKEA);
    await saveReceipt(a.p, review, review.rows, { now });
    expect(await undoReceipt(a.p, review, { now })).toEqual({ saved: [], failed: [] });
    expect([a.entries.length, a.things.length]).toEqual([0, 0]);
    expect(await receiptState(a.p, review)).toEqual({ saved: [] });
    expect((await a.review(IKEA)).review.savedBefore).toBeUndefined();
  });

  it("keeps a receipt with no total by its card", async () => {
    const a = apps(), { review } = await a.review({ shop: "IKEA", date: "2026-12-12", belongings: [{ name: "Lamp" }] });
    expect(review.key).toBeUndefined();
    await saveReceipt(a.p, review, review.rows, { now });
    expect((await receiptState(a.p, review)).saved).toMatchObject([{ title: "Lamp" }]);
  });

  it("says a denied or waiting call beside its row", async () => {
    const a = apps(), { review } = await a.review(IKEA);
    const denied = { ...a.p, invoke: async (): Promise<InvokeResponse> => ({ status: "denied", invocation: "", error: { code: "denied_by_rule", message: "A rule of your organization says no." } }) };
    expect((await saveReceipt(denied, review, review.rows.slice(0, 1), { now })).failed).toEqual([{ row: "cost", why: "A rule of your organization says no." }]);
  });
});

describe("card numbers", () => {
  const PRINTED = ["VISA ************4242", "Visa ending in 4242", "XXXX XXXX XXXX 4242", "•••• 4242", "Debit card 4242", "MASTERCARD 4242", "Card no. 4242", "Paid with 4242 4242 4242 4242", "4242-4242-4242-4242", "4111111111111111", "last four digits: 4242", "4242 4242 4242 4241", "3714 496353 14242"];
  it.each(PRINTED)("takes it out of “%s”", (t) => expect(withoutCard(`Shoes, ${t}`)).not.toMatch(/4242|1111/));
  it.each(["Bosch WAN28281GB", "Billy bookcase 80x28x202 cm", "Order 118-4242", "iPhone 15 128 GB", "Invoice 2026-0042", "LEGO 10281", "Gift card 25"])("leaves “%s” alone", (t) => expect(withoutCard(t)).toBe(t));

  it("never reaches the card, the apps or what is kept", async () => {
    const a = apps(), dirty = { ...IKEA, shop: "IKEA VISA ****4242", what: "Shelf, card 4242 4242 4242 4242", number: "4242424242424242", belongings: [{ name: "Shelf 4111 1111 1111 1111", serial: "4242424242424242", model: "Visa 4242" }], bill: { name: "Club, Visa ending in 4242", howOften: "1 month" } };
    const { review, message } = await a.review(dirty);
    await saveReceipt(a.p, review, review.rows, { now });
    expect(JSON.stringify([review, message, a.writes(), await a.kv.get(review.key!)])).not.toMatch(/4242|1111/);
    expect(JSON.stringify(receiptInputSafe(dirty))).not.toMatch(/4242|1111/);
    expect(receiptInputSafe({ total: 248.99, lines: [4242424242424242, 3], on: true, x: null })).toEqual({ total: 248.99, lines: [undefined, 3], on: true, x: null });
  });
});

describe("small rules", () => {
  it("counts the next payment on from the receipt's day", () => {
    expect(nextPayment("2026-12-20", 1, "month", TODAY)).toBe("2027-01-20");
    expect(nextPayment("2026-01-31", 1, "month", "2026-02-10")).toBe("2026-02-28");
    expect(nextPayment("2024-02-29", 1, "year", "2024-06-01")).toBe("2025-02-28");
    expect(nextPayment("2026-01-01", 1, "month", TODAY)).toBe("2027-01-01");
    expect(nextPayment("2026-12-20", 2, "week", TODAY)).toBe("2027-01-03");
    expect(nextPayment("2020-01-01", 1, "day", TODAY)).toBe(TODAY);
  });
  it("reads how often", () => {
    expect(["monthly", "every 3 months", "1 year", "Annually", "2 weeks"].map((t) => rhythmOf(t)?.text)).toEqual(["1 month", "3 months", "1 year", "1 year", "2 weeks"]);
    expect([rhythmOf("sometimes"), rhythmOf(3), rhythmOf("0 months")]).toEqual([undefined, undefined, undefined]);
  });
  it("tells shops and receipts apart", () => {
    expect([alike("IKEA Berlin", "Ikea"), alike("Café Größe", "cafe grosse"), alike("The Shop Ltd", "Another Shop Ltd")]).toEqual([true, true, false]);
    expect(sameReceipt({ shop: "Aldi", number: "1" }, { shop: "Aldi", number: "2" })).toBe(false);
    expect(receiptKey("2026-12-12", 248.99)).toBe("receipt:2026-12-12:248990");
  });
  it("gives a second save of the same receipt a key of its own", async () => {
    const { review } = await apps().review(IKEA), cost = review.rows[0]!;
    expect(rowCall(review, cost, false).input.key).toBe("receipt:2026-12-12:248990:0042-118");
    expect(rowCall(review, cost, true).input.key).toBe("receipt:receipt_1");
    expect(reviewText({ ...review, rows: [] })).toBe("There is nothing to save.");
  });
});
