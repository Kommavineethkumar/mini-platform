// What the team pays in each coming month.
import { describe, expect, it } from "vitest";
import { ahead, currenciesOf, paidOn, worthLooking } from "../src/ahead";
import { type Entry, rowsOf, type Sub, type Value } from "../src/teamSubs";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" };
const sub = (over: Partial<Sub>): Sub => ({ kind: "sub", name: "Hosting", amount: 1_800_000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: asha, ...over });
const rows = (...all: Value[]) => rowsOf(all.map((value, i): Entry => ({ id: `s:${i}`, value, seq: i + 1, by: "u1", at: 0 })), TODAY);
const only = (s: Sub) => rows(s)[0] as ReturnType<typeof rows>[number];

describe("the days one is paid on", () => {
  it("follows its rhythm, and a shorter month takes its last day", () => {
    expect(paidOn(only(sub({ unit: "month", start: "2026-10-31" })), TODAY, "2027-03-31")).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(paidOn(only(sub({ unit: "week", every: 2, start: "2026-12-24" })), TODAY, "2027-01-31")).toEqual(["2026-12-24", "2027-01-07", "2027-01-21"]);
  });
  it("starts with the first payment, not before it", () => {
    expect(paidOn(only(sub({ unit: "month", start: "2027-02-05" })), TODAY, "2027-03-31")).toEqual(["2027-02-05", "2027-03-05"]);
  });
  it("ends with the renewal it is cancelled for, and has none once it is over", () => {
    expect(paidOn(only(sub({ unit: "month", start: "2026-12-28", cancelDays: 10, plan: { say: "cancel", for: "2027-01-28", name: "Asha" } })), TODAY, "2027-06-30")).toEqual(["2026-12-28"]);
    expect(paidOn(only(sub({ over: "2026-12-01" })), TODAY, "2027-12-31")).toEqual([]);
  });
});

describe("the coming months", () => {
  const all = rows(sub({}), sub({ name: "Mailbox", amount: 49_950, unit: "month", start: "2026-12-05" }), sub({ name: "Fonts", amount: 1_250, currency: "USD", unit: "week", start: "2026-12-28", varies: true }), sub({ name: "Old", over: "2026-11-01" }));
  it("are this one, from today, and the eleven after it, each with what is paid in it", () => {
    const months = ahead(all, "INR", TODAY);
    expect(months.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11"]);
    expect(months[0]).toEqual({ month: "2026-12", amount: 0, count: 0, estimated: false, bills: [] });
    expect(months[1]).toEqual({ month: "2027-01", amount: 18_499.5, count: 2, estimated: false, bills: [
      { id: "s:1", name: "Mailbox", amount: 499.5, estimated: false, times: 1, date: "2027-01-05" }, { id: "s:0", name: "Hosting", amount: 18_000, estimated: false, times: 1, date: "2027-01-10" }] });
    expect(months.slice(2).every((m) => m.amount === 499.5)).toBe(true);
  });
  it("count one currency at a time, the one of most subscriptions first", () => {
    expect(currenciesOf(all)).toEqual(["INR", "USD"]);
    expect(ahead(all, "USD", TODAY)[1]).toEqual({ month: "2027-01", amount: 50, count: 4, estimated: true, bills: [{ id: "s:2", name: "Fonts", amount: 50, estimated: true, times: 4, date: "2027-01-04" }] });
  });
  it("are worth a look with more than one that runs", () => {
    expect(worthLooking(all)).toBe(true);
    expect(worthLooking(rows(sub({}), sub({ over: "2026-11-01" })))).toBe(false);
  });
});
