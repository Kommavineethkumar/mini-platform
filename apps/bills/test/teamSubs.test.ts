// What may be in the room, when a subscription renews and what is asked about it.
import { describe, expect, it } from "vitest";
import { changeText, countedFrom, ended, type Entry, entryProblem, isLong, leftOver, needsMe, newPrice, pastAfter, planned, renewalFrom, rowsOf, runsOn, search, stateText, type Sub, tell, type Told, usersText, useText, spareText, yearly } from "../src/teamSubs";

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
  it.each([
    [1, "month", 30, "2027-02-10", "2027-01-30"], [2, "month", 30, "2027-02-10", "2026-12-30"], [1, "year", 29, "2027-02-10", "2024-02-29"], [1, "month", 29, "2027-02-28", "2027-01-29"],
    // The 30th of January is still to come: counted from there it would seem to be paid then.
    [1, "month", 30, "2027-01-20", "2027-02-28"],
  ] as const)("every %i %s on the %ith, next on 28 February, told on %s, counts from %s", (every, unit, day, today, from) => {
    const start = countedFrom({ every, unit, next: "2027-02-28" }, day, today);
    expect(start).toBe(from);
    expect(renewalFrom({ every, unit, start }, today)).toBe("2027-02-28");
  });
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
    expect(rowsOf(entries, TODAY)[0]?.users).toMatchObject([{ id: "u2", name: "Ben", uses: true }]);
    expect(leftOver(entries, "u2")).toEqual(["u:9~u2"]);
  });
  it("says it in a few words", () => {
    const u = (uses: boolean) => ({ id: "x", name: "X", uses, seq: 1, at: 1 });
    expect([usersText([]), usersText([u(true), u(false)]), usersText([u(true), u(true)]), usersText([u(false)])]).toEqual(["", "1 uses it", "2 use it", "1 does not need it"]);
  });
});

describe("how many seats are paid for", () => {
  it("takes a whole number of them, in an entry of its own", () => {
    expect(entryProblem("n:1", { kind: "seats", count: 10 })).toBeNull();
    for (const bad of [{ kind: "seats", count: 0 }, { kind: "seats", count: 2.5 }, { kind: "seats", count: 10, name: "x" }, { kind: "use", count: 10 }]) expect(entryProblem("n:1", bad)).not.toBeNull();
    expect(entryProblem("n:1~u2", { kind: "seats", count: 10 })).not.toBeNull();
    expect(rowsOf([entry("s:1", sub()), entry("n:1", { kind: "seats", count: 10 })], TODAY)[0]?.seats).toBe(10);
    expect(leftOver([entry("n:9", { kind: "seats", count: 3 }, "u2"), entry("n:8", { kind: "seats", count: 3 }, "u1")], "u2")).toEqual(["n:9"]);
  });
  it("says what the answers come to beside them", () => {
    const users = (yes: number, no = 0) => [...Array<boolean>(yes).fill(true), ...Array<boolean>(no).fill(false)].map((uses, i) => ({ id: `u${i}`, name: `P${i}`, uses, seq: 1, at: 1 }));
    expect([useText({ seats: 10, users: users(4) }), useText({ seats: 1, users: [] }), useText({ users: users(1) })]).toEqual(["10 seats, 4 use it", "1 seat", "1 uses it"]);
    expect([spareText({ users: users(4) }), spareText({ seats: 10, users: users(0, 2) })]).toEqual(["", ""]);
    expect(spareText({ seats: 10, users: users(4, 1) })).toBe("As far as people have said, 6 of the 10 seats are not used.");
    expect(spareText({ seats: 5, users: users(4) })).toBe("As far as people have said, 1 of the 5 seats is not used.");
    expect([spareText({ seats: 3, users: users(3) }), spareText({ seats: 1, users: users(1) }), spareText({ seats: 2, users: users(3) }), spareText({ seats: 1, users: users(2) })])
      .toEqual(["All 3 seats are used.", "The one seat is used.", "3 people use it, and 2 seats are paid for.", "2 people use it, and 1 seat is paid for."]);
  });
});

describe("what it cost before", () => {
  const told = (x: Partial<Told> = {}): Told => ({ name: "Hosting", amount: 1800000, currency: "INR", varies: false, every: 1, unit: "year", next: "2027-01-10", last: false, cancelDays: null, about: "", ...x });
  const past = [{ amount: 1500000, currency: "INR", until: "2026-06-01" }], say = (n: number, c: string) => `${c} ${n / 100}`;
  it("takes earlier prices, the newest first, and nothing else", () => {
    expect(entryProblem("p:1", { kind: "prices", past })).toBeNull();
    for (const bad of [[], [{ ...past[0], amount: 0 }], [{ ...past[0], who: "x" }], [{ ...past[0], until: "soon" }], [...past, { ...past[0], until: "2026-07-01" }], Array(11).fill(past[0])]) expect(entryProblem("p:1", { kind: "prices", past: bad })).not.toBeNull();
    expect(entryProblem("p:1", sub())).not.toBeNull();
    expect(entryProblem("s:1", { kind: "prices", past })).not.toBeNull();
  });
  it("keeps the old price, unless it was a mistake or another one each time", () => {
    const r = row(), next = pastAfter(r, told({ amount: 2000000 }), TODAY);
    expect(next).toEqual([{ amount: 1800000, currency: "INR", until: TODAY }]);
    expect(pastAfter(r, told({ name: "Web" }), TODAY)).toBe(r.past);
    expect(pastAfter(r, told({ amount: 2000000, mistake: true }), TODAY)).toBe(r.past);
    expect(pastAfter(row({ varies: true }), told({ amount: 2000000 }), TODAY)).toEqual([]);
    // Changed again the same day: the one in between never held, and back again is no change.
    const now = { sub: sub({ amount: 2000000 }), past: next };
    expect(pastAfter(now, told({ amount: 2200000 }), TODAY)).toBe(next);
    expect(pastAfter(now, told(), TODAY)).toEqual([]);
    expect(pastAfter({ sub: sub(), past: Array(10).fill(past[0]) }, told({ amount: 1 }), TODAY)).toHaveLength(10);
  });
  it("stands with its subscription, and goes with it", () => {
    const entries = [entry("p:1", { kind: "prices", past }), entry("s:1", sub()), entry("p:9", { kind: "prices", past }), entry("p:8", { kind: "prices", past }, "u2")];
    const rows = rowsOf(entries, TODAY);
    expect(rows.map((r) => r.past)).toEqual([past]);
    expect(leftOver(entries, "u1")).toEqual(["p:9"]);
    expect(rows.map((r) => changeText(r, say))).toEqual(["up from INR 15000"]);
    // News for two months, and for a year where it has to be decided about.
    expect([newPrice({ past, where: "running" }, "2026-07-31"), newPrice({ past, where: "running" }, TODAY), newPrice({ past, where: "decide" }, TODAY), newPrice({ past, where: "decide" }, "2027-07-01"), newPrice({ past: [], where: "decide" }, TODAY)]).toEqual([true, false, true, false, false]);
    expect(changeText({ sub: sub({ amount: 100 }), past }, say)).toBe("down from INR 15000");
    expect(changeText({ sub: sub({ currency: "USD" }), past }, say)).toBe("changed from INR 15000");
    expect(changeText(row(), say)).toBe("");
  });
});

it("is found by its name, what is good to know, and the people around it", () => {
  const rows = rowsOf([entry("s:1", sub({ name: "Café bookings" })), entry("s:2", sub({ name: "Mailbox", about: "Cancel under Billing", owner: ben })), entry("u:1~u2", { kind: "use", name: "Ben", uses: false }, "u2")], TODAY);
  const names = (q: string) => search(rows, q).map((r) => r.sub.name);
  expect([names(""), names(" cafe "), names("billing cancel"), names("ben"), names("asha book"), names("asha mail")].map((n) => n.length)).toEqual([2, 1, 1, 2, 1, 0]);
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
