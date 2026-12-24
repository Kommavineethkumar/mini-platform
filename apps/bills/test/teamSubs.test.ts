// What may be in the room, when a subscription renews and what is asked about it.
import { describe, expect, it } from "vitest";
import { ended, type Entry, entryProblem, isLong, leftOver, needsMe, planned, renewalFrom, rowsOf, runsOn, stateText, type Sub, tell, type Told, usersText, yearly } from "../src/teamSubs";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const sub = (x: Partial<Sub> = {}): Sub => ({ kind: "sub", name: "Hosting", amount: 1800000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: asha, ...x });
let seq = 0;
const entry = (id: string, value: Entry["value"], by = "u1"): Entry => ({ id, value, seq: ++seq, by, at: seq });
const row = (x: Partial<Sub> = {}, today = TODAY) => { const [r] = rowsOf([entry("s:1", sub(x))], today); if (!r) throw new Error("no row"); return r; };

describe("what may be in the room", () => {
  it("takes a subscription and who uses it", () => {
    expect(entryProblem("s:1", sub())).toBeNull();
    expect(entryProblem("s:1", sub({ varies: true, last: true, cancelDays: 0, about: "Billing page", plan: { say: "keep", for: "2027-01-10", name: "Asha" }, over: "2026-12-01" }))).toBeNull();
    expect(entryProblem("u:1~u2", { kind: "use", name: "Ben", uses: false })).toBeNull();
  });
  it.each([
    ["not a list of its own", "x:1", sub()], ["no name", "s:1", sub({ name: "" })], ["hidden characters", "s:1", sub({ name: "a\u202Eb" })], ["a name with a line in it", "s:1", sub({ name: "a\nb" })],
    ["an amount of nothing", "s:1", sub({ amount: 0 })], ["half a cent", "s:1", sub({ amount: 1.5 })], ["no such currency", "s:1", sub({ currency: "ABC" })], ["no such day", "s:1", sub({ start: "2026-02-30" })],
    ["never", "s:1", sub({ every: 0 })], ["nobody", "s:1", sub({ owner: { id: "", name: "x" } })], ["more than it has", "s:1", { ...sub(), paidWith: "Visa" }], ["a plan of its own", "s:1", sub({ plan: { say: "maybe" as "keep", for: TODAY, name: "x" } })],
    ["a person who is not named", "u:1", { kind: "use", name: "Ben", uses: true }], ["a subscription as a use", "u:1~u2", sub()],
  ])("refuses %s", (_, id, value) => { expect(entryProblem(id, value)).not.toBeNull(); });
});

describe("when it renews", () => {
  it.each([
    [{ every: 1, unit: "month", start: "2026-01-31" }, "2026-02-01", "2026-02-28"],
    [{ every: 1, unit: "month", start: "2026-01-31" }, "2026-03-01", "2026-03-31"],
    [{ every: 1, unit: "month", start: "2026-02-28", last: true }, "2026-03-01", "2026-03-31"],
    [{ every: 3, unit: "month", start: "2026-01-15" }, "2026-12-24", "2027-01-15"],
    [{ every: 1, unit: "year", start: "2024-02-29" }, "2026-12-24", "2027-02-28"],
    [{ every: 2, unit: "week", start: "2026-12-01" }, "2026-12-24", "2026-12-29"],
    [{ every: 10, unit: "day", start: "2026-12-24" }, "2026-12-24", "2026-12-24"],
    [{ every: 1, unit: "month", start: "2027-03-01" }, "2026-12-24", "2027-03-01"],
  ] as const)("%o from %s is %s", (r, from, day) => { expect(renewalFrom(r, from)).toBe(day); });
  it("asks only about what is paid seldom", () => {
    expect([isLong({ every: 1, unit: "month" }), isLong({ every: 2, unit: "month" }), isLong({ every: 1, unit: "year" }), isLong({ every: 8, unit: "week" }), isLong({ every: 90, unit: "day" })]).toEqual([false, true, true, false, true]);
  });
});

describe("what is asked", () => {
  it("asks within thirty days of the last day to cancel, and not before", () => {
    expect(row({ start: "2027-01-10", cancelDays: 7 })).toMatchObject({ where: "decide", renewal: "2027-01-10", by: "2027-01-03" });
    expect(row({ start: "2027-03-10" }).where).toBe("running");
    expect(row({ start: "2027-01-10", every: 1, unit: "month" }).where).toBe("running");
  });
  it("asks about the renewal that can still be avoided", () => {
    // Its last day to cancel for January has passed: the next one is a year on, though it is still paid in January.
    expect(row({ start: "2026-12-28", cancelDays: 14 })).toMatchObject({ where: "running", next: "2026-12-28", renewal: "2027-12-28" });
  });
  it("keeping it is for one renewal, and it is asked again for the next", () => {
    const kept = planned(row(), "keep", ben);
    expect(kept.plan).toEqual({ say: "keep", for: "2027-01-10", name: "Ben" });
    expect(row(kept).where).toBe("running");
    expect(row(kept, "2027-12-20")).toMatchObject({ where: "decide", renewal: "2028-01-10" });
  });
  it("a plan to cancel stays until it is done, also past its last day", () => {
    const plan = planned(row(), "cancel", asha);
    expect(stateText(row(plan), TODAY)).toMatch(/^To be cancelled by .*before it renews/);
    expect(stateText(row(plan, "2027-01-20"), "2027-01-20")).toMatch(/^It was to be cancelled by/);
    const over = ended(plan, TODAY);
    expect(over).toMatchObject({ over: TODAY });
    expect(over.plan).toBeUndefined();
    expect(row(over).where).toBe("over");
    expect(runsOn(over)).toEqual(sub());
  });
  it("counts for whoever looks after it", () => {
    expect(needsMe(row(), { ...asha, manages: false })).toBe(true);
    expect(needsMe(row(), { ...ben, manages: true })).toBe(false);
  });
});

describe("who uses it", () => {
  it("counts only what somebody said about themselves", () => {
    const entries = [entry("s:1", sub()), entry("u:1~u2", { kind: "use", name: "Ben", uses: true }, "u2"), entry("u:1~u3", { kind: "use", name: "Cleo", uses: true }, "u2"), entry("u:9~u2", { kind: "use", name: "Ben", uses: true }, "u2")];
    expect(rowsOf(entries, TODAY)[0]?.users).toEqual([{ id: "u2", name: "Ben", uses: true }]);
    expect(leftOver(entries, "u2")).toEqual(["u:9~u2"]);
  });
  it("says it in a few words", () => {
    const u = (uses: boolean) => ({ id: "x", name: "X", uses });
    expect([usersText([]), usersText([u(true), u(false)]), usersText([u(true), u(true)]), usersText([u(false)])]).toEqual(["", "1 uses it", "2 use it", "1 does not need it"]);
  });
});

describe("what it costs", () => {
  it("adds up each currency by itself, without what is over", () => {
    const rows = rowsOf([entry("s:1", sub()), entry("s:2", sub({ amount: 100, every: 1, unit: "month", varies: true })), entry("s:3", sub({ amount: 24000, currency: "USD" })), entry("s:4", sub({ over: TODAY }))], TODAY);
    expect(yearly(rows)).toEqual([{ currency: "INR", amount: 1801200, about: true }, { currency: "USD", amount: 24000, about: false }]);
  });
});

describe("what was typed", () => {
  const typed: Told = { name: " Hosting  plan ", amount: 1800000, currency: "INR", varies: false, every: 1, unit: "year", next: "2027-01-10", last: false, cancelDays: null, about: "" };
  it("keeps a plan for the same renewal, and drops it when the day moves", () => {
    const was = planned(row(), "keep", asha);
    expect(tell(was, typed, TODAY)).toEqual({ ...was, name: "Hosting plan" });
    expect(tell(was, { ...typed, next: "2027-02-01" }, TODAY).plan).toBeUndefined();
  });
  it("keeps the day of the month it began on", () => {
    const was = sub({ start: "2026-01-31", every: 1, unit: "month" });
    expect(tell(was, { ...typed, every: 1, unit: "month", next: renewalFrom(was, "2027-02-01") }, "2027-02-01").start).toBe("2026-01-31");
  });
});
