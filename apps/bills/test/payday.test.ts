// When the person is paid and what is due before then: the days, with short months, weekends and the turn of a year, and the sums.
import { describe, expect, it } from "vitest";
import { beforeText, paydayOut } from "../src/beforePayday";
import { type Bill, type BillInput, newBill, payBill } from "../src/core";
import { changePayday, lastPayday, nextPayday, oftenPaid, type Payday, paydaysIn, readPayday, storePayday } from "../src/payday";

const cash = { code: "INR", scale: 2 }, today = "2026-12-24";
const pay = (i: Parameters<typeof changePayday>[1]): Payday => changePayday(null, i, cash);
const say = (n: number, about?: boolean) => `${about ? "about " : ""}₹${n}`;
let n = 0;
const bill = (name: string, amount: number, next: string, x: BillInput = {}): Bill => newBill(`b${++n}`, { name, amount, next, howOften: "1 month", ...x }, cash, today);

describe("the days one is paid", () => {
  it("keeps the 31st to the last day of a short month, in a leap year too", () => {
    expect(paydaysIn(pay({ every: "month", day: 31 }), "2027-01-01", "2027-05-01")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(paydaysIn(pay({ every: "month", day: 30 }), "2028-02-01", "2028-03-31")).toEqual(["2028-02-29", "2028-03-30"]);
  });
  it("moves one on a weekend to the working day before, also into the month before", () => {
    const p = pay({ every: "month", day: 1, workingDayBefore: true });
    expect(paydaysIn(p, "2026-10-15", "2026-11-30")).toEqual(["2026-10-30"]); // 1 November is a Sunday
    expect(paydaysIn(pay({ every: "month", day: 31, workingDayBefore: true }), "2027-01-01", "2027-02-28")).toEqual(["2027-01-29", "2027-02-26"]);
    expect(paydaysIn(pay({ every: "month", day: 1, workingDayBefore: true, weekend: [5, 6] }), "2026-12-25", "2027-01-02")).toEqual(["2026-12-31"]); // Friday and Saturday off
  });
  it("counts weeks both ways from any payday, over a new year", () => {
    const p = pay({ every: "2 weeks", from: "2027-01-08" });
    expect(paydaysIn(p, "2026-12-01", "2027-01-31")).toEqual(["2026-12-11", "2026-12-25", "2027-01-08", "2027-01-22"]);
    expect(nextPayday(p, today)).toBe("2026-12-25");
    expect(lastPayday(p, today)).toBe("2026-12-11");
  });
  it("is paid once where two days meet in February", () => {
    expect(paydaysIn(pay({ every: "twice a month", day: 31, secondDay: 29 }), "2027-02-01", "2027-03-31")).toEqual(["2027-02-28", "2027-03-29", "2027-03-31"]);
  });
  it("goes on to the next one on a payday itself", () => {
    const p = pay({ every: "month", day: 24 });
    expect(nextPayday(p, today)).toBe("2027-01-24");
    expect(lastPayday(p, today)).toBe(today);
  });
  it("says it in words", () => {
    expect(oftenPaid(pay({ every: "month", day: 31, workingDayBefore: true }))).toBe("On the last working day of every month");
    expect(oftenPaid(pay({ every: "twice a month", day: 31, secondDay: 15 }))).toBe("On the 15th and the last day of every month");
    expect(oftenPaid(pay({ every: "4 weeks", from: "2027-01-01", workingDayBefore: true }))).toBe("Every 4 weeks on Friday, or the working day before");
    expect([1, 2, 3, 11, 22, 23, 30].map((day) => oftenPaid(pay({ every: "month", day })).split(" ")[2])).toEqual(["1st", "2nd", "3rd", "11th", "22nd", "23rd", "30th"]);
  });
  it("refuses what makes no payday", () => {
    for (const i of [{}, { every: "month" }, { every: "month", day: 32 }, { every: "week" }, { every: "week", from: "2027-02-30" }, { every: "twice a month", day: 5 }, { every: "twice a month", day: 5, secondDay: 5 }, { every: "year" }, { every: "month", day: 1, weekend: [1, 2, 3, 4, 5, 6, 7] }]) expect(() => pay(i as never), JSON.stringify(i)).toThrow();
  });
  it("is kept with its amount in another currency's decimals, and what is not known stays or is refused", () => {
    const p = pay({ every: "month", day: 1, setAside: 25000 }), kept = storePayday({ colour: "red", secondDay: 3 }, p, cash);
    expect(kept).toEqual({ colour: "red", v: 1, every: "month", day: 1, before: false, weekend: [6, 7], aside: 2500000, scale: 2 });
    expect(readPayday(kept, { code: "BHD", scale: 3 })?.aside).toBe(25_000_000);
    expect(readPayday(undefined, cash)).toBeNull();
    for (const bad of ["{\"v\":1", { v: 2, every: "month" }, { v: 1, every: "month", day: 0 }, { v: 1, every: "week" }]) expect(() => readPayday(bad, cash)).toThrow("could not be read");
  });
});

describe("what is due before then", () => {
  const first = pay({ every: "month", day: 1 });
  const bills = [
    bill("Rent", 20000, "2026-12-20", { payMyself: true }), bill("Power", 900, "2026-12-24", { payMyself: true, changesEachTime: true }), bill("Music", 100, "2026-12-24"),
    bill("Gym", 500, "2027-01-01"), bill("Papers", 50, "2026-12-26", { howOften: "1 week" }),
  ];
  const out = (all = bills, p: Payday | null = first, day = today) => paydayOut(all, p, cash, day, say);

  it("adds what is late, due today and coming, and says what is late", () => {
    const { before, summary } = out();
    expect(before).toMatchObject({ since: "2026-12-01", payday: "2027-01-01", amount: 21050, count: 4, bills: 4, estimated: true, late: { amount: 20000, count: 1, bills: 1 } });
    expect(before?.payments.map((p) => [p.name, p.state, p.payMyself])).toEqual([["Rent", "waiting", true], ["Music", "coming", false], ["Power", "waiting", true], ["Papers", "coming", false]]);
    expect(summary).toMatch(/^About ₹21050 in 4 bills before you are paid on Friday 1 January\. ₹20000 of it is late\. After that, about ₹\d+ in 5 bills until you are paid again on Monday 1 February\./);
  });
  it("leaves out what is paid, also early, and what is cancelled", () => {
    const paid = bills.map((b) => (b.name === "Rent" ? payBill(b, { date: "2026-12-20" }, cash, today).bill : b));
    expect(out(paid).before).toMatchObject({ amount: 1050 });
    expect(out(paid).before?.late).toBeUndefined();
  });
  it("puts what is due on the payday into the period that begins then", () => {
    expect(out(bills, pay({ every: "month", day: 24 })).before).toMatchObject({ since: today, payday: "2027-01-24" });
    const r = out();
    expect(r.periods).toHaveLength(6);
    expect(r.periods?.[0]).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
    expect(r.periods?.[0]?.bills.find((b) => b.name === "Gym")?.date).toBe("2027-01-01");
    expect(r.periods?.[0]?.bills.find((b) => b.name === "Papers")?.times).toBe(5);
    expect(r.periods?.at(-1)).toMatchObject({ from: "2027-06-01", to: "2027-06-30" });
  });
  it("finds the heaviest of the next six and why, or says that they are alike", () => {
    const r = out([...bills, bill("Car insurance", 30000, "2027-03-12", { howOften: "1 year" })]);
    expect(r.heaviest).toEqual({ from: "2027-03-01", because: "Car insurance" });
    expect(r.summary).toContain("Of the next six pay periods, 1 Mar to 31 Mar costs the most");
    expect(out([bill("Gym", 500, "2027-01-05")])).not.toHaveProperty("heaviest");
    expect(out([bill("Gym", 500, "2027-01-05")]).summary).toContain("The next six pay periods cost about the same.");
  });
  it("leaves as much of what is set aside once a payment is marked as paid, before its day or after it", () => {
    const aside = { ...first, aside: 100000 }, left = (b: Bill, day: string) => paydayOut([b], aside, cash, day, say).before?.left;
    // Paid on 2 January: on its day, the 5th, nothing changes either.
    const rent = bill("Rent", 900, "2027-01-05", { payMyself: true }), early = payBill(rent, {}, cash, "2027-01-02").bill;
    expect([left(rent, "2027-01-02"), left(early, "2027-01-02"), left(early, "2027-01-06")]).toEqual([100, 100, 100]);
    // Late from before the payday, and paid from the new pay, beside the one of this month.
    const late = bill("Loan", 400, "2026-12-28", { payMyself: true });
    expect([left(late, "2027-01-02"), left(payBill(late, {}, cash, "2027-01-02").bill, "2027-01-02")]).toEqual([200, 200]);
    // Paid from the pay before: it is no part of this one.
    expect(left(payBill(rent, {}, cash, "2026-12-30").bill, "2027-01-02")).toBe(1000);
    // One that pays itself counts from its day on.
    const music = bill("Music", 50, "2027-01-02");
    expect(["2027-01-01", "2027-01-02", "2027-01-03"].map((d) => left(music, d))).toEqual([950, 950, 950]);
  });
  it("says what is left or short of what is set aside, with what was paid since the last payday", () => {
    const aside = { ...first, aside: 50000 }, gym = bill("Gym", 300, "2026-12-26", { payMyself: true });
    expect(out([gym], aside).before?.left).toBe(200);
    expect(out([payBill(gym, { date: "2026-12-26" }, cash, today).bill], aside).before).toMatchObject({ count: 0 });
    const r = out([gym, bill("Rent", 400, "2027-01-02")], aside);
    expect(r.periods?.map((p) => p.left)).toEqual([-200, -200, -200, -200, -200, -200]);
    expect(r.summary).toContain("₹200 left of the ₹500 you set aside.");
  });
  it("has words for nothing at all", () => {
    const r = out([]);
    expect(r.before && beforeText(r.before, say)).toBe("Nothing to pay before you are paid on Friday 1 January");
    expect(r.summary).toContain("Nothing is due in the next six pay periods.");
    expect(out([], null)).toMatchObject({ set: false });
    expect(out([], null)).not.toHaveProperty("before");
  });
});
