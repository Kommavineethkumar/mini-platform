import { describe, expect, it } from "vitest";
import {
  type Bill, type BillInput, cancelBill, cancelBy, changeBill, hasCardNumber, isCancelled, keepBill, newBill, nextPayment, parseAmount, parseRhythm, payBill, paymentsIn, prices, type PriceInput, readBill, resumeBill, toPay,
} from "../src/core";
import { addDays, dateText, daysBetween, isDay, localDay, monthsOn, whenText } from "../src/days";
import { guessKind } from "../src/kinds";
import { type Cash, plainMoney, readMoney } from "@mini/sdk/money";
import { asText, billOut, billPage, costs, decisions, groups, overview, type Say, stillToCome, year } from "../src/outlook";

const INR: Cash = { code: "INR", scale: 2 }, JPY: Cash = { code: "JPY", scale: 0 };
const TODAY = "2026-12-24";
const make = (i: BillInput = {}, today = TODAY, cash = INR) => newBill("b1", { name: "Music", amount: 119, howOften: "1 month", next: "2026-12-27", ...i }, cash, today);
const edit = (b: Bill, i: BillInput & PriceInput, today = TODAY) => changeBill(b, i, INR, today);
const dates = (b: Bill, from: string, to: string) => paymentsIn(b, from, to).map((p) => p.date);
const amounts = (b: Bill, from: string, to: string) => paymentsIn(b, from, to).map((p) => p.amount / 100);
const priced = (b: Bill, priceFrom: string, amount: number) => edit(b, { amount, priceFrom });
const row = (b: Bill, today = TODAY) => billOut(b, INR, today);
const say: Say = (n, about) => `${about ? "about " : ""}${plainMoney(Math.round(n * 100), INR)}`;

describe("days", () => {
  it("keeps to the calendar over month ends, leap days and clock changes", () => {
    expect(monthsOn("2027-01-31", 1)).toBe("2027-02-28");
    expect(monthsOn("2028-02-29", 12)).toBe("2029-02-28");
    expect(monthsOn("2026-11-30", 3)).toBe("2027-02-28");
    expect(monthsOn("2027-03-15", -4)).toBe("2026-11-15");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
    expect(isDay("2027-02-29")).toBe(false);
    expect(localDay(new Date(2026, 0, 1, 0, 5).getTime())).toBe("2026-01-01");
  });
  it("says when in words", () => {
    expect(whenText(TODAY, TODAY)).toBe("today");
    expect(whenText("2026-12-25", TODAY)).toBe("tomorrow, 25 Dec");
    expect(whenText("2026-12-27", TODAY)).toBe("in 3 days, 27 Dec");
    expect(whenText("2027-01-27", TODAY)).toBe("27 Jan");
    expect(dateText("2027-11-27", TODAY)).toBe("27 Nov 2027");
  });
});

describe("payment dates", () => {
  it("never drift from the 31st", () => {
    const b = make({ next: "2026-12-31" });
    expect(dates(b, TODAY, "2027-05-31")).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(nextPayment(b, "2027-03-01")?.date).toBe("2027-03-31");
  });
  it("keep the 31st when only the rhythm changes in a short month", () => {
    const b = edit(make({ next: "2026-12-31" }), { howOften: "3 months" }, "2027-02-10");
    expect(dates(b, "2027-02-10", "2027-09-01")).toEqual(["2027-02-28", "2027-05-31", "2027-08-31"]);
  });
  it("keep the day of the next payment when a weekly one becomes monthly", () => {
    const b = edit(make({ howOften: "1 week", next: "2026-10-31" }, "2026-10-28"), { howOften: "1 month" });
    expect(dates(b, TODAY, "2027-03-31")).toEqual(["2026-12-26", "2027-01-26", "2027-02-26", "2027-03-26"]);
    expect(row(b).lastDayOfMonth).toBe(false);
  });
  it("can mean the last day of the month from a short one on", () => {
    const b = make({ next: "2027-02-28", lastDayOfMonth: true });
    expect(dates(b, TODAY, "2027-04-30")).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(row(b).lastDayOfMonth).toBe(true);
    expect(dates(make({ next: "2027-02-15", lastDayOfMonth: true }), TODAY, "2027-03-31")).toEqual(["2027-02-15", "2027-03-15"]);
    expect(dates(edit(b, { lastDayOfMonth: false }), TODAY, "2027-03-31")).toEqual(["2027-02-28", "2027-03-28"]);
  });
  it("come back to 29 February in a leap year", () => {
    expect(dates(make({ howOften: "1 year", next: "2028-02-29" }), "2028-01-01", "2032-12-31")).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });
  it("move on by themselves, and only for a day has it passed", () => {
    const b = make();
    expect(nextPayment(b, "2026-12-27")?.date).toBe("2026-12-27");
    expect(nextPayment(b, "2026-12-28")?.date).toBe("2027-01-27");
    expect(row(b, "2026-12-28").when).toBe("27 Jan");
  });
  it("count on from a first payment in the past", () => {
    const b = make({ next: "2026-01-31" });
    expect(nextPayment(b, TODAY)?.date).toBe("2026-12-31");
    expect(billPage(b, INR, TODAY).thisYear).toEqual({ amount: 1309, count: 11, estimated: false, since: "2026-01-31" });
  });
  it("start one time around from today when nobody said when", () => {
    expect(nextPayment(make({ next: undefined }), TODAY)?.date).toBe("2027-01-24");
    expect(dates(make({ next: undefined }, "2027-01-31"), "2027-01-31", "2027-03-31")).toEqual(["2027-02-28", "2027-03-31"]);
  });
  it("stop at the end", () => {
    const b = make({ name: "Car loan", ends: "2027-02-27" });
    expect(dates(b, TODAY, "2028-01-01")).toEqual(["2026-12-27", "2027-01-27", "2027-02-27"]);
    expect(row(b).paymentsLeft).toBe(3);
    expect(row(b, "2027-02-28")).toMatchObject({ group: "over", when: "ended 27 Feb", amount: 119 });
    expect(() => make({ ends: "2026-12-26" })).toThrow("It ends on 26 Dec, before its next payment on 27 Dec.");
  });
});

describe("what a person types", () => {
  it("reads how often", () => {
    expect(parseRhythm("every 2 weeks")).toEqual({ every: 2, unit: "week" });
    expect(parseRhythm("Quarterly")).toEqual({ every: 3, unit: "month" });
    expect(parseRhythm("month")).toEqual({ every: 1, unit: "month" });
    expect(() => parseRhythm("now and then")).toThrow("Say how often it is paid");
    expect(() => parseRhythm("99 years")).toThrow("from 1 to 10 years");
    expect(() => parseRhythm("constructor")).toThrow("Say how often");
  });
  it("reads amounts, with the currency beside them or not", () => {
    for (const t of ["1,200", "₹1,200", "1200 rs", "INR 1200", " 1 200 "]) expect(readMoney(t, INR)).toEqual({ minor: 120_000 });
    expect(readMoney("$12", INR)).toEqual({ help: "Amounts here are in Indian rupees. Type it in ₹, without $." });
    expect(parseAmount("12.50", INR)).toBe(1250);
    expect(() => parseAmount("", INR)).toThrow("Type the amount");
    expect(() => parseAmount("rent", INR)).toThrow("as a number, like 600");
    expect(() => parseAmount(0, INR)).toThrow("above 0");
    expect(() => parseAmount(9.999, INR)).toThrow("at most 2 decimals");
    expect(() => parseAmount(9.5, JPY)).toThrow("whole number");
  });
  it("refuses a whole card number, and nothing else that has digits", () => {
    expect(() => make({ paidWith: "Visa 4242 4242 4242 4242" })).toThrow("looks like a whole card number");
    expect(() => make({ note: "card 4242-4242-4242-4242" })).toThrow("looks like a whole card number");
    expect(hasCardNumber("Customer 1234567890123456")).toBe(false);
    expect(make({ paidWith: "Visa card ending 4242", note: "Customer 1234567890123456" })).toMatchObject({ paidWith: "Visa card ending 4242" });
  });
  it("knows a kind from common words", () => {
    expect(["Rent", "Électricité electricity", "Home insurance", "Wi-Fi", "Car loan", "Gym", "Something new", "School fees"].map(guessKind)).toEqual(["Home", "Home", "Insurance", "Phone and internet", "Loan", "Subscription", "Subscription", "Other"]);
    expect(make({ name: "Rent" }).kind).toBe("Home");
    expect(make({ name: "Rent", kind: "other" }).kind).toBe("Other");
    expect(() => make({ kind: "Fun" })).toThrow("The kind is one of these");
  });
  it("asks for a name in plain words", () => {
    expect(() => make({ name: "  " })).toThrow("Give the bill a name");
    expect(() => make({ name: "x".repeat(61) })).toThrow("up to 60 characters");
  });
});

describe("a bill that comes once", () => {
  const once = (i: BillInput = {}, today = TODAY) => make({ name: "School fee", amount: 20_000, howOften: "once", next: "2027-01-10", ...i }, today);
  it("has one payment, and is over after it", () => {
    const b = once();
    expect(dates(b, "2026-01-01", "2036-01-01")).toEqual(["2027-01-10"]);
    expect(row(b)).toMatchObject({ howOften: "once", group: "later", next: "2027-01-10", perYear: 20_000 });
    expect(row(b, "2027-01-10")).toMatchObject({ group: "soon", when: "today" });
    expect(row(b, "2027-01-11")).toMatchObject({ group: "over", when: "paid 10 Jan", amount: 20_000 });
    expect(row(b, "2029-01-11")).toMatchObject({ group: "over", when: "paid 10 Jan 2027", amount: 20_000 });
    expect(costs([row(b)], INR).total).toBe(20_000);
    expect(readBill(JSON.parse(JSON.stringify(b)), INR)).toEqual(b);
  });
  it("waits when it is paid by hand, also from the past, and says when it was paid", () => {
    const b = once({ payMyself: true, next: "2026-12-20" });
    expect(row(b)).toMatchObject({ group: "to-pay", when: "was due 20 Dec" });
    const paid = payBill(b, {}, INR, TODAY).bill;
    expect(row(paid)).toMatchObject({ group: "over", when: "paid 24 Dec" });
    expect(() => payBill(paid, {}, INR, TODAY)).toThrow("has no payment to mark");
    const early = payBill(once({ payMyself: true }), {}, INR, TODAY).bill;
    expect(row(early)).toMatchObject({ group: "over", when: "paid 24 Dec" });
    expect(row(payBill(paid, { date: "2026-12-20", paid: false }, INR, TODAY).bill).group).toBe("to-pay");
  });
  it("can become one that comes again and again, and back, and changes its day and amount", () => {
    expect(dates(edit(once(), { howOften: "1 month" }), TODAY, "2027-03-01")).toEqual(["2027-01-10", "2027-02-10"]);
    expect(dates(edit(make(), { howOften: "once" }), TODAY, "2027-12-31")).toEqual(["2026-12-27"]);
    const moved = edit(once(), { next: "2027-01-20", amount: 21_000 });
    expect([dates(moved, TODAY, "2030-01-01"), amounts(moved, TODAY, "2030-01-01")]).toEqual([["2027-01-20"], [21_000]]);
    expect(dates(edit(once(), { next: "2027-01-05" }), TODAY, "2030-01-01")).toEqual(["2027-01-05"]);
  });
  it("needs its day", () => {
    expect(parseRhythm("Just once")).toMatchObject({ once: true });
    expect(() => once({ next: undefined })).toThrow("Say on which day it is due.");
  });
});

describe("a price that changes", () => {
  const b = make({ next: "2026-01-05", amount: 499 });
  it("keeps the old one for the payments before", () => {
    const now = edit(b, { amount: 549, priceFrom: "2026-04-01" });
    expect(amounts(now, "2026-02-01", "2026-05-31")).toEqual([499, 499, 549, 549]);
    expect(row(now)).toMatchObject({ amount: 549, was: { amount: 499, until: "March" } });
    expect(billPage(now, INR, TODAY)).toMatchObject({ thisYear: { amount: 3 * 499 + 9 * 549, count: 12 }, prices: [{ amount: 499, from: "2026-01-05" }, { amount: 549, from: "2026-04-01" }] });
  });
  it("counts from the next payment when no day is given, and can be known ahead", () => {
    expect(prices(edit(b, { amount: 549 })).map((p) => p.from)).toEqual(["2026-01-05", "2027-01-05"]);
    const ahead = edit(b, { amount: 549, priceFrom: "2027-03-01" });
    expect(row(ahead)).toMatchObject({ amount: 499, becomes: { amount: 549, from: "1 Mar" } });
    // Another day for the payments does not forget the price to come.
    expect(amounts(edit(ahead, { next: "2027-01-10" }), "2027-02-01", "2027-03-31")).toEqual([499, 549]);
  });
  it("leaves no history when it was only a slip, or is put back", () => {
    expect(prices(edit(b, { amount: 449, correction: true }))).toEqual([{ from: "2026-01-05", amount: 44_900 }]);
    const up = edit(b, { amount: 549, priceFrom: "2026-04-01" });
    expect(edit(up, { amount: 499, priceFrom: "2026-04-01" }).terms).toHaveLength(1);
    expect(prices(edit(up, { amount: 559, correction: true })).map((p) => p.amount)).toEqual([49_900, 55_900]);
  });
  it("is not what one payment came to, when its rhythm or day changes", () => {
    const b = payBill(make(), { amount: 200, date: "2026-12-27" }, INR, TODAY).bill;
    expect(amounts(b, TODAY, "2027-02-28")).toEqual([200, 119, 119]);
    expect(amounts(edit(b, { howOften: "3 months" }), TODAY, "2027-06-30")).toEqual([200, 119, 119]);
    expect(amounts(edit(b, { next: "2026-12-29" }), TODAY, "2027-02-28")).toEqual([200, 119, 119]);
  });
  it("adds up to a year at the price, not at what the next payment alone comes to", () => {
    for (const payMyself of [true, false]) {
      const b = payBill(make({ payMyself }), { amount: 200, date: "2026-12-27", ...(payMyself ? { paid: false } : {}) }, INR, TODAY).bill;
      expect(row(b)).toMatchObject({ amount: 200, perYear: 1428 });
      expect(overview([b], INR, true, TODAY)).toMatchObject({ perYear: 1428, perMonth: 119, toCome: { amount: 200 } });
    }
    const once = payBill(make({ howOften: "once", payMyself: true }), { amount: 200, paid: false, date: "2026-12-27" }, INR, TODAY).bill;
    expect(row(once).perYear).toBe(200);
  });
  it("cannot begin before the bill does", () => {
    expect(() => edit(b, { amount: 1, priceFrom: "2025-12-31" })).toThrow("counted from 5 January 2026");
  });
});

describe("a bill that changes each time", () => {
  const b = make({ name: "Electricity", amount: 1800, changesEachTime: true, next: "2026-10-12" });
  it("takes the last amount as an estimate", () => {
    expect(row(b)).toMatchObject({ amount: 1800, estimated: true });
    const paid = payBill(b, { amount: "2,140", date: "2026-11-12" }, INR, TODAY).bill;
    expect(amounts(paid, "2026-10-01", "2027-01-31")).toEqual([1800, 2140, 2140, 2140]);
    expect(row(paid).amount).toBe(2140);
    expect(prices(paid)).toEqual([]);
    // A new estimate counts from now on, even when it is the one it began with.
    expect(row(edit(paid, { amount: 1800 })).amount).toBe(1800);
  });
  it("without a day, writes down what the latest payment came to", () => {
    expect(payBill(b, { amount: 2000 }, INR, TODAY).dates).toEqual(["2026-12-12"]);
  });
  it("can become the same each time, at its last amount", () => {
    const paid = payBill(b, { amount: 2140 }, INR, TODAY).bill;
    expect(row(edit(paid, { changesEachTime: false }))).toMatchObject({ amount: 2140, estimated: false });
  });
});

describe("a bill paid by hand", () => {
  const b = make({ name: "Rent", amount: 25_000, payMyself: true, next: "2026-12-20" });
  it("waits calmly until it is marked, then stands at the next one", () => {
    expect(row(b)).toMatchObject({ group: "to-pay", when: "was due 20 Dec", waiting: 1, next: "2026-12-20" });
    expect(row(b, "2026-12-20").when).toBe("due today");
    expect(row(b, "2026-12-21").when).toBe("was due yesterday");
    const { bill, dates: done } = payBill(b, {}, INR, TODAY);
    expect(done).toEqual(["2026-12-20"]);
    expect(row(bill)).toMatchObject({ group: "later", when: "20 Jan", waiting: 0 });
    expect(toPay(payBill(bill, { date: "2026-12-20", paid: false }, INR, TODAY).bill, TODAY)).toHaveLength(1);
  });
  it("adds up what waits, and marks all of it or one", () => {
    const later = "2027-02-25";
    expect(row(b, later)).toMatchObject({ waiting: 3, waitingAmount: 75_000, amount: 25_000, when: "was due 20 Dec, and 2 more since", perYear: 300_000 });
    expect(payBill(b, {}, INR, later).dates).toHaveLength(3);
    expect(row(payBill(b, { date: "2026-12-20" }, INR, later).bill, later).when).toBe("was due 20 Jan, and 1 more since");
    expect(() => payBill(b, { amount: 1 }, INR, later)).toThrow("Say which day the amount is for");
  });
  it("can be paid early, once", () => {
    const early = payBill(make({ payMyself: true }), {}, INR, TODAY).bill;
    expect(early.log).toEqual({ "2026-12-27": { paid: TODAY } });
    expect(nextPayment(early, TODAY)?.date).toBe("2027-01-27");
    expect(billPage(early, INR, TODAY).payments).toEqual([{ date: "2026-12-27", amount: 119, estimated: false, paid: true, paidOn: TODAY }]);
  });
  it("only waits for its latest payment when it was added late, and not for days before it was marked by hand", () => {
    expect(toPay(make({ payMyself: true, next: "2026-08-20" }), TODAY).map((p) => p.date)).toEqual(["2026-12-20"]);
    expect(toPay(edit(make({ next: "2026-08-20" }), { payMyself: true }), TODAY)).toEqual([]);
  });
  it("refuses what cannot be marked", () => {
    expect(() => payBill(make(), {}, INR, TODAY)).toThrow("is paid by itself");
    expect(() => payBill(b, { date: "2026-12-21" }, INR, TODAY)).toThrow("has no payment on 21 Dec");
    expect(() => payBill(b, { paid: false }, INR, TODAY)).toThrow("Say which payment is not paid");
  });
  it("forgets only the oldest marks of a very long history", () => {
    let daily = make({ name: "Milk", howOften: "1 day", payMyself: true, next: "2024-01-01" }, "2024-01-01");
    daily = payBill(daily, {}, INR, "2026-12-24").bill;
    expect(Object.keys(daily.log)).toHaveLength(800);
    expect(toPay(daily, "2026-12-24")).toEqual([]);
  });
});

describe("cancelling in time", () => {
  const b = make({ howOften: "1 year", next: "2027-01-05", cancelDaysBefore: 3 });
  it("says the last day while it is within 14 days", () => {
    expect(decisions([b], INR, TODAY)).toEqual([{ id: "b1", name: "Music", by: "2027-01-02", payment: "2027-01-05", amount: 119, estimated: false, freeTrial: false, until: "by 2 Jan", why: "Next payment 5 Jan, every year" }]);
    expect(decisions([b], INR, "2027-01-02")[0]?.until).toBe("today");
    expect(decisions([b], INR, "2026-12-18")).toEqual([]);
    expect(decisions([b], INR, "2027-01-03")).toEqual([]);
    expect(cancelBy(b, "2027-01-03")?.by).toBe("2028-01-02");
  });
  it("is quiet once the person keeps it, until the next time", () => {
    const kept = keepBill(b, TODAY);
    expect(decisions([kept], INR, TODAY)).toEqual([]);
    expect(decisions([kept], INR, "2027-12-25")).toHaveLength(1);
    expect(() => keepBill(make(), TODAY)).toThrow("has no last day to cancel");
  });
  it("counts what is left of a bill that ends within the year, and not a whole year of it", () => {
    const year = (x: Partial<BillInput>, today = TODAY) => billOut(newBill("b", { name: "Sofa", amount: 90, howOften: "1 month", next: "2027-01-05", ...x }, INR, TODAY), INR, today).perYear;
    expect([year({}), year({ ends: "2027-03-05" }), year({ ends: "2027-12-05" }), year({ ends: "2028-06-05" })]).toEqual([1080, 270, 1080, 1080]);
    // As the months go by there is less of it, and a last yearly payment is one.
    expect(year({ ends: "2027-03-05" }, "2027-02-01")).toBe(180); expect(year({ howOften: "1 year", ends: "2027-06-01" })).toBe(90);
    expect(overview([newBill("a", { name: "Sofa", amount: 90, howOften: "1 month", next: "2027-01-05", ends: "2027-03-05" }, INR, TODAY), newBill("b", { name: "Rent", amount: 1000, howOften: "1 month", next: "2027-01-01" }, INR, TODAY)], INR, true, TODAY).perYear).toBe(12270);
  });
  it("warns before a free trial ends, the day before unless said otherwise", () => {
    const trial = make({ freeTrial: true, next: "2027-01-03" });
    expect(decisions([trial], INR, TODAY)).toMatchObject([{ by: "2027-01-02", freeTrial: true, why: "The free trial ends 3 Jan, then it is paid every month" }]);
    expect(row(trial).freeTrial).toBe(true);
    expect(row(trial, "2027-01-03").freeTrial).toBe(false);
    expect(decisions([trial], INR, "2027-01-05")).toEqual([]);
    expect(decisions([edit(trial, { next: "2027-01-06" })], INR, TODAY)[0]?.by).toBe("2027-01-05");
    expect(() => make({ freeTrial: true, next: TODAY })).toThrow("A free trial ends on a day to come");
  });
  it("marks as cancelled and takes up again, without payments for the time between", () => {
    const run = make({ next: "2026-01-27" });
    const off = cancelBill(run, TODAY);
    expect(isCancelled(off)).toBe(true);
    expect(row(off)).toMatchObject({ group: "over", when: "cancelled 24 Dec", perYear: 1428, cancelled: true });
    expect(dates(off, TODAY, "2028-01-01")).toEqual([]);
    expect(dates(resumeBill(off, "2026-12-26"), "2026-12-01", "2027-01-31")).toEqual(["2026-12-27", "2027-01-27"]);
    expect(dates(resumeBill(off, "2027-02-10"), "2026-11-01", "2027-03-31")).toEqual(["2026-11-27", "2027-02-27", "2027-03-27"]);
    expect(() => edit(off, { amount: 1 })).toThrow("Use it again first");
    expect(() => cancelBill(off, TODAY)).toThrow("already");
  });
  it("keeps what was paid early, or on the day itself, when it is cancelled then", () => {
    let b = make({ next: "2026-11-24", payMyself: true }, "2026-11-20");
    b = payBill(b, {}, INR, "2026-11-24").bill;
    // December's on its day, and January's before its day, for 90.
    b = payBill(b, {}, INR, TODAY).bill;
    b = payBill(b, { amount: 90 }, INR, TODAY).bill;
    const off = readBill(JSON.parse(JSON.stringify(cancelBill(b, TODAY))), INR) as Bill;
    expect([dates(off, "2026-11-01", "2028-01-01"), amounts(off, "2026-11-01", "2028-01-01")]).toEqual([["2026-11-24", "2026-12-24", "2027-01-24"], [119, 119, 90]]);
    expect(billPage(off, INR, TODAY).thisYear).toMatchObject({ count: 3, amount: 328 });
    expect([toPay(off, "2027-06-01"), nextPayment(off, "2027-06-01"), stillToCome([off], INR, TODAY).count, row(off).when]).toEqual([[], undefined, 0, "cancelled 24 Dec"]);
    // Taken up again much later: what was paid stays, and what was not in between stays away.
    expect(dates(resumeBill(off, "2027-03-10"), "2026-12-01", "2027-04-30")).toEqual(["2026-12-24", "2027-01-24", "2027-03-24", "2027-04-24"]);
    // Not paid after all: it was cancelled, so it is no payment any more.
    expect(dates(payBill(off, { date: "2027-01-24", paid: false }, INR, TODAY).bill, "2026-12-01", "2028-01-01")).toEqual(["2026-12-24"]);
  });
  it("keeps the last known amount of one that changes each time and was paid early, then cancelled", () => {
    let b = make({ next: "2026-11-24", payMyself: true, changesEachTime: true }, "2026-11-20");
    b = payBill(b, { amount: 150 }, INR, "2026-11-24").bill;
    b = payBill(b, {}, INR, TODAY).bill;
    expect(amounts(cancelBill(b, TODAY), "2026-11-01", "2028-01-01")).toEqual([150, 150]);
  });
  it("is taken up again at the price, the day and the rhythm that were to come when it was cancelled", () => {
    // Said from the next payment on, as the form does, so none of it holds yet on the day it is cancelled.
    const run = make({}, "2026-12-20"), dearer = edit(run, { amount: 149, priceFrom: "2026-12-27" }), yearly = edit(run, { howOften: "1 year", amount: 999 }), twice = priced(dearer, "2027-02-27", 199);
    for (const b of [dearer, yearly, twice]) {
      const off = readBill(JSON.parse(JSON.stringify(cancelBill(b, TODAY))), INR) as Bill;
      expect(row(off)).toMatchObject({ cancelled: true, cancelledOn: TODAY, when: "cancelled 24 Dec", group: "over" });
      expect(dates(off, "2026-01-01", "2030-01-01")).toEqual([]);
      expect(resumeBill(off, "2026-12-25").terms).toEqual(b.terms);
    }
    const back = resumeBill(cancelBill(twice, TODAY), "2027-01-28");
    expect([dates(back, "2026-12-01", "2027-04-01"), amounts(back, "2026-12-01", "2027-04-01")]).toEqual([["2027-02-27", "2027-03-27"], [199, 199]]);
    const late = resumeBill(cancelBill(twice, TODAY), "2027-01-20");
    expect([dates(late, "2026-12-01", "2027-03-01"), amounts(late, "2026-12-01", "2027-03-01")]).toEqual([["2027-01-27", "2027-02-27"], [149, 199]]);
    // Cancelled a second time, and taken up after the last change.
    const again = resumeBill(cancelBill(late, "2027-01-21"), "2027-05-01");
    expect(amounts(again, "2026-12-01", "2027-06-01")).toEqual([199]);
  });
  it("can cancel what was added today and still knows it when read back", () => {
    const off = readBill(JSON.parse(JSON.stringify(cancelBill(make({ next: TODAY }), TODAY))), INR);
    expect(off && row(off)).toMatchObject({ cancelled: true, amount: 119, howOften: "every month" });
    expect(off && dates(resumeBill(off, TODAY), TODAY, "2027-01-31")).toEqual([TODAY, "2027-01-24"]);
  });
});

it("keeps the day a payment was really paid, over a new year too", () => {
  const b = make({ next: "2026-12-05", payMyself: true }, "2026-12-01"), jan = "2027-01-03";
  const paid = payBill(b, { date: "2026-12-05", paidOn: "2026-12-31" }, INR, jan).bill;
  expect(paid.log["2026-12-05"]).toEqual({ paid: "2026-12-31" });
  expect([billPage(paid, INR, jan).thisYear.count, billPage(payBill(b, {}, INR, jan).bill, INR, jan).thisYear.count]).toEqual([0, 1]);
  // Said afterwards, and kept when only the amount is put right.
  const later = payBill(payBill(b, {}, INR, jan).bill, { date: "2026-12-05", paidOn: "2026-12-30" }, INR, jan).bill;
  expect(payBill(later, { date: "2026-12-05", amount: 90 }, INR, jan).bill.log["2026-12-05"]).toEqual({ paid: "2026-12-30", amount: 9000 });
  expect(() => payBill(b, { paidOn: "2027-01-04" }, INR, jan)).toThrow("can not be a day to come");
  expect(() => payBill(b, { paidOn: "2027-02-30" }, INR, jan)).toThrow("must be a real day");
  expect(() => payBill(b, { date: "2026-12-05", paid: false, paidOn: jan }, INR, jan)).toThrow("not paid has no day");
  expect(() => payBill(make({}, TODAY), { amount: 5, paidOn: TODAY }, INR, TODAY)).toThrow("paid by itself");
});
it("counts what was paid by hand in the year it was paid in, once", () => {
  let b = make({ next: "2026-12-05", payMyself: true }, "2026-12-01");
  // December's is paid late, in January; January's was paid early, in December.
  b = payBill(b, { date: "2027-01-05" }, INR, "2026-12-30").bill;
  expect(billPage(b, INR, "2026-12-31").thisYear).toMatchObject({ count: 1, amount: 119 });
  b = payBill(b, { date: "2026-12-05", amount: 150 }, INR, "2027-01-02").bill;
  expect(billPage(b, INR, "2027-01-20").thisYear).toMatchObject({ count: 1, amount: 150, since: "2027-01-01" });
});

describe("whether it changes each time", () => {
  const was = (b: Bill) => amounts(b, "2026-09-01", "2026-12-24");
  it("leaves what was paid before as it was when it is turned on", () => {
    // 119 every month, but 150 once in October.
    let b = make({ next: "2026-09-20" });
    b = payBill(b, { date: "2026-10-20", amount: 150 }, INR, TODAY).bill;
    const on = edit(b, { changesEachTime: true });
    expect([was(b), was(on)]).toEqual([[119, 150, 119, 119], [119, 150, 119, 119]]);
    expect(row(on)).toMatchObject({ amount: 119, estimated: true });
  });
  it("does so for a price that went up and one payment that was different", () => {
    let b = priced(make({ next: "2026-09-20" }), "2026-12-20", 150);
    b = payBill(b, { date: "2026-10-20", amount: 150 }, INR, TODAY).bill;
    expect(was(edit(b, { changesEachTime: true }))).toEqual([119, 150, 119, 150]);
  });
  it("leaves what was paid before as it was when it is turned off", () => {
    let b = make({ next: "2026-09-20", changesEachTime: true });
    b = payBill(b, { date: "2026-10-20", amount: 150 }, INR, TODAY).bill;
    const off = edit(b, { changesEachTime: false });
    expect([was(b), was(off)]).toEqual([[119, 150, 150, 150], [119, 150, 150, 150]]);
    expect(row(off)).toMatchObject({ amount: 150, estimated: false });
  });
});

describe("changing the date", () => {
  it("moves the payments from the next one on, not those before", () => {
    const b = edit(make({ next: "2026-10-27" }), { next: "2027-01-02" });
    expect(dates(b, "2026-10-01", "2027-02-28")).toEqual(["2026-10-27", "2026-11-27", "2027-01-02", "2027-02-02"]);
    expect(edit(b, { next: "2027-01-02", howOften: "1 month" })).toEqual(b);
  });
});

describe("sums", () => {
  const rent = newBill("r", { name: "Rent", amount: 25_000, howOften: "1 month", next: "2026-12-20", payMyself: true }, INR, TODAY);
  const music = newBill("m", { name: "Music", amount: 119, howOften: "1 month", next: "2026-12-27" }, INR, TODAY);
  const car = newBill("c", { name: "Car insurance", amount: 9600, howOften: "1 year", next: "2027-03-14" }, INR, TODAY);
  const power = newBill("p", { name: "Electricity", amount: 2000, howOften: "2 months", next: "2027-01-12", changesEachTime: true }, INR, TODAY);
  const tea = newBill("t", { name: "Tea", amount: 50, howOften: "1 week", next: "2026-12-24" }, INR, TODAY);
  const all = [rent, music, car, power, tea];
  it("says what is still to come this month, with what waits", () => {
    expect(stillToCome(all, INR, TODAY)).toEqual({ amount: 25_000 + 119 + 2 * 50, count: 4, estimated: false });
    expect(stillToCome([payBill(rent, {}, INR, TODAY).bill], INR, TODAY).count).toBe(0);
  });
  it("groups by when", () => {
    const o = overview(all, INR, true, TODAY);
    expect(groups(o.bills).map((g) => [g.title, g.bills.map((b) => b.name)])).toEqual([["To pay", ["Rent"]], ["Next 7 days", ["Tea", "Music"]], ["Next month and after", ["Electricity", "Car insurance"]]]);
    expect(groups(overview([newBill("x", { name: "X", amount: 1, howOften: "1 year", next: "2026-12-28" }, INR, "2026-12-01")], INR, true, "2026-12-01").bills)[0]?.title).toBe("Later this month");
  });
  it("costs a year, largest first and by kind", () => {
    const c = costs(all.map((b) => row(b)), INR);
    expect(c.bills.map((b) => [b.name, b.amount])).toEqual([["Rent", 300_000], ["Electricity", 12_000], ["Car insurance", 9600], ["Tea", 2600], ["Music", 1428]]);
    expect(c.kinds.map((k) => [k.name, k.amount])).toEqual([["Home", 312_000], ["Insurance", 9600], ["Subscription", 4028]]);
    expect(c).toMatchObject({ total: 325_628, estimated: true });
    expect(overview(all, INR, true, TODAY).perMonth).toBe(27_136);
  });
  it("shows twelve months, whole ones, with every payment", () => {
    const months = year(all, INR, TODAY);
    expect(months.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11"]);
    expect(months[0]).toMatchObject({ amount: 25_219, count: 4 });
    expect(months[3]?.bills.map((b) => b.name)).toEqual(["Tea", "Electricity", "Car insurance", "Rent", "Music"]);
    expect(months[3]?.bills[0]).toMatchObject({ times: 4, amount: 200, date: "2027-03-04" });
  });
  it("copies as text", () => {
    expect(asText(overview([rent, music], INR, true, TODAY), say)).toBe("Bills on 24 December 2026\n\n₹25,119 still to come in December. On average ₹25,119 a month, ₹3,01,428 a year.\n\nTo pay\nRent: ₹25,000, was due 20 Dec, every month\n\nNext 7 days\nMusic: ₹119, in 3 days, 27 Dec, every month");
  });
  it("is quick with a full app", () => {
    const many = Array.from({ length: 300 }, (_, n) => newBill(`b${n}`, { name: `Bill ${n}`, amount: n + 1, howOften: n % 3 ? "1 month" : "1 week", next: "2020-01-31", payMyself: n % 2 === 0, changesEachTime: n % 5 === 0 }, INR, TODAY));
    const began = performance.now();
    overview(many, INR, true, TODAY);
    expect(performance.now() - began).toBeLessThan(400);
  });
});

describe("what is stored", () => {
  it("comes back as it was, in a currency with more decimals too", () => {
    const b = make({ ends: "2028-01-01", cancelDaysBefore: 0, note: "One\nTwo" });
    expect(readBill(JSON.parse(JSON.stringify(b)), INR)).toEqual(b);
    expect(readBill(JSON.parse(JSON.stringify(b)), { code: "KWD", scale: 3 })?.terms[0]?.amount).toBe(119_000);
  });
  it("leaves out what is odd, and drops what is not a bill", () => {
    for (const v of [null, 3, "x", [], {}, { id: "a" }, { id: "a", name: "A", terms: [] }, { id: "a", name: "A", terms: [{ from: "nope" }] }]) expect(readBill(v, INR)).toBeNull();
    const b = readBill({ ...make(), kind: "Zoo", ends: "never", cancelDays: -1, log: { soon: { paid: TODAY }, "2026-12-27": { paid: "x", amount: 1.5 } }, manual: 4 }, INR);
    expect(b).toMatchObject({ kind: "Other", log: { "2026-12-27": {} } });
    expect(b).not.toHaveProperty("ends");
    expect(b).not.toHaveProperty("cancelDays");
  });
});
