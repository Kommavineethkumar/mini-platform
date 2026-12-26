import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { boundsOf, leftText, sayDay, stepDay, sumDays, weekdayNames, weeksOf, within } from "../src/calendar";
import { cashOf } from "../src/teamSubs";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

describe("the days of a month", () => {
  it("begin on the person's first day of the week, and stay in the month", () => {
    // 1 December 2026 is a Tuesday.
    expect(weekdayNames(1)[0]).toBe("Monday");
    expect(weekdayNames(7)).toEqual(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
    expect(weekdayNames(6)[0]).toBe("Saturday");
    expect(weeksOf("2026-12", 1)[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(weeksOf("2026-12", 7)[0]?.slice(0, 3)).toEqual([null, null, "2026-12-01"]);
    expect(weeksOf("2026-12", 6)[0]?.slice(2, 4)).toEqual([null, "2026-12-01"]);
  });
  it("are all there once, in a leap February, in months with a clock change, and in the shortest and the longest grid", () => {
    for (const [month, days] of [["2028-02", 29], ["2027-02", 28], ["2026-03", 31], ["2026-10", 31], ["2026-11", 30]] as const) for (const first of [1, 6, 7]) {
      const weeks = weeksOf(month, first), all = weeks.flat().filter(Boolean);
      expect(weeks.every((w) => w.length === 7)).toBe(true);
      expect(all).toEqual(Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`));
    }
    expect(weeksOf("2027-02", 1)).toHaveLength(4); // from a Monday to a Sunday
    expect(weeksOf("2026-08", 1)).toHaveLength(6);
  });
  it("are walked with the arrows, to the ends of the week inside the month, and by months to a day that is there", () => {
    const go = (key: string, day: string, o?: { rtl?: boolean; year?: boolean }) => stepDay(key, day, 1, o);
    expect([go("ArrowRight", "2026-12-31"), go("ArrowLeft", "2026-12-31", { rtl: true }), go("ArrowUp", "2027-01-03"), go("ArrowDown", "2026-10-24")]).toEqual(["2027-01-01", "2027-01-01", "2026-12-27", "2026-10-31"]);
    expect([go("Home", "2026-12-24"), go("End", "2026-12-24"), go("Home", "2026-12-03"), go("End", "2026-12-30")]).toEqual(["2026-12-21", "2026-12-27", "2026-12-01", "2026-12-31"]);
    expect([go("PageDown", "2027-01-31"), go("PageUp", "2028-03-31"), go("PageDown", "2028-02-29", { year: true })]).toEqual(["2027-02-28", "2028-02-29", "2029-02-28"]);
    expect(go("a", "2026-12-24")).toBeNull();
  });
  it("go back as far as something is known and two years ahead", () => {
    expect(boundsOf("2026-09-14", "2026-12-24")).toEqual({ first: "2026-09", last: "2028-12" });
    expect(boundsOf("2027-02-01", "2026-12-24").first).toBe("2026-12");
    expect(within("2026-08-31", boundsOf("2026-09-14", "2026-12-24"))).toBe("2026-09-01");
    expect(within("2029-01-07", boundsOf("2026-09-14", "2026-12-24"))).toBe("2028-12-31");
  });
});

let host: ReturnType<typeof createTestHost>, restore: () => void;
const at = (y: number, m: number, d: number) => host.clock.set(new Date(y, m - 1, d, 10));
beforeEach(async () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); await host.run(worker, "bills.currency.set.v1", { currency: "INR" }); });
afterEach(() => restore());
const add = async (name: string, amount: number, next: string, x: object = {}) => (await host.run<{ bill: { id: string } }>(worker, "bills.add.v1", { name, amount, howOften: "1 month", next, ...x })).bill.id;
type Out = Actions["bills.payments.v1"]["output"];
async function month(from: string, to: string): Promise<Out> {
  const out = await host.run<Out>(worker, "bills.payments.v1", { from, to, byDueDay: true });
  expect(misfit(out, manifest.actions.find((a) => a.id === "bills.payments.v1")?.output as unknown as Schema)).toBeNull();
  return out;
}
const dates = (o: Out) => o.payments.map((p) => p.date);

describe("a month of bills by the day they are due", () => {
  it("has each on its own day, whenever it was paid, with what the day comes to and what is left", async () => {
    const rent = await add("Rent", 25_000, "2026-12-20", { payMyself: true });
    await add("Music", 119, "2026-12-20");
    await add("Phone", 299, "2026-12-24");
    await add("Power", 900, "2026-12-28", { payMyself: true, changesEachTime: true });
    const before = await month("2026-12-01", "2026-12-31");
    expect(before.payments.map((p) => `${p.day} ${p.name} ${p.state} ${p.payMyself}`)).toEqual(["2026-12-20 Music paid false", "2026-12-20 Rent waiting true", "2026-12-24 Phone coming false", "2026-12-28 Power coming true"]);
    expect(before.days).toEqual([{ day: "2026-12-20", count: 2, amount: 25_119, left: 25_000, estimated: false }, { day: "2026-12-24", count: 1, amount: 299, left: 299, estimated: false }, { day: "2026-12-28", count: 1, amount: 900, left: 900, estimated: true }]);
    // What is left is what the app has on top as still to come.
    const top = await host.run<{ toCome: { amount: number } }>(worker, "bills.list.v1", {});
    expect(sumDays(before.days ?? [], cashOf("INR")).left).toBe(top.toCome.amount);
    const r = await host.run<{ undo: { action: string; input: Record<string, unknown> } }>(worker, "bills.paid.v1", { id: rent, date: "2026-12-20" });
    const after = await month("2026-12-01", "2026-12-31");
    expect(after.payments[1]).toMatchObject({ name: "Rent", day: "2026-12-20", state: "paid", paidOn: "2026-12-24" });
    expect([after.paid, after.waiting, after.coming, after.days?.[0]?.left]).toEqual([25_119, 0, 1199, 0]);
    // One occurrence is marked, not the bill: the next one still comes.
    expect((await month("2027-01-01", "2027-01-31")).payments.find((p) => p.name === "Rent")?.state).toBe("coming");
    await host.run(worker, r.undo.action, r.undo.input);
    expect((await month("2026-12-01", "2026-12-31")).days?.[0]?.left).toBe(25_000);
  });
  it("keeps the 31st in short months, and follows weeks, months and years, and an end", async () => {
    at(2027, 12, 20);
    await add("Loan", 500, "2027-12-31");
    await add("Cleaner", 40, "2028-01-03", { howOften: "2 weeks" });
    await add("Insurance", 9000, "2028-02-29", { howOften: "1 year", dayOfMonth: 29 });
    await add("Course", 70, "2028-01-10", { ends: "2028-02-10" });
    expect(dates(await month("2028-02-01", "2028-02-29"))).toEqual(["2028-02-10", "2028-02-14", "2028-02-28", "2028-02-29", "2028-02-29"]);
    expect(dates(await month("2028-03-01", "2028-03-31"))).toEqual(["2028-03-13", "2028-03-27", "2028-03-31"]);
    expect(dates(await month("2028-04-01", "2028-04-30"))).toContain("2028-04-30");
    expect((await month("2029-02-01", "2029-02-28")).payments.map((p) => p.name)).toContain("Insurance");
  });
  it("names the end of a free trial and the last days to cancel, but none that is decided or over", async () => {
    await add("Films", 499, "2027-01-05", { freeTrial: true });
    const gym = await add("Gym", 1500, "2027-01-20", { cancelDaysBefore: 10 }), marks = async (from: string, to: string) => (await month(from, to)).marks?.map((m) => `${m.day} ${m.kind} ${m.name}`);
    expect(await marks("2027-01-01", "2027-01-31")).toEqual(["2027-01-04 last-day-to-cancel Films", "2027-01-05 trial-ends Films", "2027-01-10 last-day-to-cancel Gym"]);
    expect(await marks("2027-02-01", "2027-02-28")).toEqual(["2027-02-10 last-day-to-cancel Gym"]);
    await host.run(worker, "bills.keep.v1", { id: gym });
    expect(await marks("2027-01-06", "2027-01-31")).toEqual([]);
    await host.run(worker, "bills.cancel.v1", { id: gym });
    expect(await marks("2027-02-01", "2027-02-28")).toEqual([]);
  });
  it("marks only the next last day of a bill that is paid every week", async () => {
    await add("Box", 300, "2026-12-30", { howOften: "1 week", cancelDaysBefore: 2 });
    expect((await month("2026-12-01", "2026-12-31")).marks?.map((m) => m.day)).toEqual(["2026-12-28"]);
    expect((await month("2027-01-01", "2027-01-31")).marks).toEqual([]);
  });
  it("says what waits from before, beside the sums and only for now, and how far back it goes", async () => {
    at(2026, 10, 20);
    await add("Power", 900, "2026-10-20", { payMyself: true });
    at(2026, 12, 24);
    const now = await month("2026-12-01", "2026-12-31");
    expect(now.earlier).toEqual({ count: 2, amount: 1800, estimated: false, first: "2026-10-20" });
    expect([now.waiting, now.since]).toEqual([900, "2026-10-20"]);
    expect((await month("2026-11-01", "2026-11-30")).earlier).toBeUndefined();
    expect((await month("2026-11-01", "2026-11-30")).waiting).toBe(900);
  });
  it("answers a month without bills, and leaves out what a cancelled bill no longer asks for", async () => {
    expect(await month("2026-12-01", "2026-12-31")).toMatchObject({ payments: [], days: [], marks: [], paid: 0, since: "2026-12-24" });
    const id = await add("Gym", 1500, "2026-12-10", { payMyself: true });
    await host.run(worker, "bills.cancel.v1", { id });
    expect((await month("2026-12-01", "2027-01-31")).payments).toEqual([]);
  });
});

describe("a day in words", () => {
  const say = (n: number, about?: boolean) => `${about ? "about " : ""}₹${n.toLocaleString("en-IN")}`, today = "2026-12-24";
  const pay = (state: "paid" | "waiting" | "coming", date: string, x = {}) => ({ id: "a", name: "Rent", date, day: date, amount: 1, estimated: false, state, payMyself: true, ...x });
  it("says the day, the bills, what they come to and what is to be paid", () => {
    const sum = { amount: 1299, left: 1299, count: 2, estimated: false };
    expect(sayDay("2026-12-04", [pay("paid", "2026-12-04"), pay("waiting", "2026-12-04")], [], sum, today, say)).toBe("Friday 4 December, 2 bills, ₹1,299, 1 late");
    expect(sayDay("2026-12-28", [pay("coming", "2026-12-28"), pay("coming", "2026-12-28", { payMyself: false })], [], { ...sum, estimated: true }, today, say)).toBe("Monday 28 December, 2 bills, about ₹1,299, 1 to pay");
    expect(sayDay("2026-12-04", [pay("paid", "2026-12-04")], [], { ...sum, count: 1 }, today, say)).toBe("Friday 4 December, 1 bill, ₹1,299, paid");
    expect(sayDay("2027-01-04", [], [{ day: "2027-01-04", kind: "last-day-to-cancel", id: "g", name: "Gym", payment: "2027-01-14" }], { ...sum, count: 0 }, today, say)).toBe("Monday 4 January 2027, last day to cancel Gym");
    expect(sayDay(today, [], [], { ...sum, count: 0 }, today, say)).toBe("Today, Thursday 24 December, nothing due");
  });
  it("says what is left, and that it is late once the days are over", () => {
    expect(leftText({ amount: 10, left: 4, count: 2, estimated: false }, false, say)).toBe("₹4 left to pay");
    expect(leftText({ amount: 10, left: 4, count: 2, estimated: false }, true, say)).toBe("₹4 not marked as paid");
    expect(leftText({ amount: 10, left: 10, count: 2, estimated: true }, false, say)).toBe("All of it still to pay");
    expect(leftText({ amount: 10, left: 0, count: 2, estimated: true }, false, say)).toBe("All of it is paid");
  });
  it("adds up a week exactly, also with decimals", () => {
    const d = (amount: number, left = 0) => ({ day: "2026-12-01", count: 1, amount, left, estimated: false });
    expect(sumDays([d(0.1, 0.1), d(0.2, 0.2)], cashOf("USD"))).toEqual({ amount: 0.3, left: 0.3, count: 2, estimated: false });
  });
});
