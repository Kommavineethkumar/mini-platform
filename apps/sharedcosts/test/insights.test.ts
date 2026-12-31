// What the insights work out: periods and what they are held against, the bars, the kinds, and that every balance is made of exactly
// what the group page shows, for groups of any size, split any way, in other currencies too.
import { describe, expect, it } from "vitest";
import { explain, groupOut } from "../src/answers";
import { type CostFields, costFrom } from "../src/costs";
import { addDays } from "../src/days";
import { balancesOf, type Cost, type Entry, type Group, newestFirst, NO_SUMS, type Split, sumsOf } from "../src/group";
import { bucketsOf, earlierThan, insightsOf, periodsFor, rangeFrom, rangeOf } from "../src/insights";
import { insightsOut } from "../src/insightsOut";
import { chosenIn, guessKind, kindOf } from "../src/kinds";
import { toShare, rowsFor, fromRoom } from "../src/team";

const TODAY = "2026-12-20";
const group = (names = ["Ana", "Ben"], currency = "INR"): Group => ({ id: "g_1", name: "Goa", currency, months: [], changed: 0, sums: NO_SUMS, people: [{ id: "me", name: "Me", me: true }, ...names.map((name) => ({ id: name.toLowerCase(), name }))] });
const G = group();
let made = 0;
const cost = (date: string, amount: number, f: CostFields = {}, g = G): Cost => { const r = costFrom({ what: "Thing", amount, date, ...f }, g, TODAY, { id: `c${++made}`, at: made }); if ("help" in r) throw new Error(r.help); return r.ok; };
const look = (entries: Entry[], asked: Parameters<typeof insightsOf>[2] = { period: "all" }, today = TODAY, g = G) => insightsOf(g, [...entries].sort(newestFirst), asked, today);
const span = (from: string, to: string) => ({ from, to });
const labels = (r: ReturnType<typeof bucketsOf>): string[] => r.buckets.map((b) => `${b.label}${b.open ? "*" : ""}`);

function dice(seed: number): (below: number) => number {
  let s = seed;
  return (below) => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((s / 2_147_483_648) * below); };
}
/** A group with costs split every way, some of them paid by several and some in another currency, and payments between them. */
function anyGroup(seed: number): { g: Group; entries: Entry[] } {
  const roll = dice(seed), currency = ["INR", "JPY", "KWD", "EUR"][seed % 4] ?? "INR", g = group(Array.from({ length: 1 + roll(19) }, (_, i) => `P${i}`), currency), ids = g.people.map((p) => p.id), unit = { INR: 100, EUR: 100, KWD: 1000, JPY: 1 }[currency] ?? 100;
  const entries = Array.from({ length: 1 + roll(40) }, (_, n): Entry => {
    const date = addDays(TODAY, -roll(500)), minor = 1 + roll(99_999), amount = minor / unit, from = roll(ids.length);
    if (roll(4) === 0) return { id: `p${n}`, date, at: n, amount: minor, from: ids[from] ?? "", to: ids[(from + 1 + roll(ids.length - 1)) % ids.length] ?? "" };
    const split = (["equally", "parts", "percent", "amounts"] as Split[])[roll(4)], some = ids.filter(() => roll(3) > 0), of = some.length ? some : ids;
    const shares = split === "parts" ? of.map((person) => ({ person, value: 1 + roll(4) })) : split === "percent" ? of.map((person, i) => ({ person, value: i ? 1 : 101 - of.length })) : [{ person: of[0] ?? "", value: amount }];
    const two = minor > 1 && roll(3) === 0 ? { paid: [{ person: ids[0] ?? "", amount: 1 / unit }, { person: ids[1] ?? "", amount: (minor - 1) / unit }] } : { paidBy: ids[from] };
    const other = roll(4) === 0 && currency !== "EUR" ? { currency: "EUR", rate: 90.123, amount: 12.34, paidBy: ids[from], paid: undefined, ...(split === "amounts" ? { split: "equally" as const, shares: undefined } : {}) } : {};
    return { ...cost(date, amount, { ...two, ...(split === "equally" ? { for: of } : { split, shares }), ...other }, g), id: `c${n}`, at: n };
  });
  return { g, entries: entries.sort(newestFirst) };
}

describe("what a balance is made of", () => {
  it("comes from zero to exactly the balance the group page shows, whatever the group", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { g, entries } = anyGroup(seed), balances = balancesOf(g, entries), page = groupOut(g, entries), i = insightsOf(g, entries, { period: "all" }, TODAY), out = insightsOut(g, i, "In all", false);
      expect(i.made.map((m) => m.balance), `seed ${seed}`).toEqual(balances);
      expect(i.made.map((m) => m.paid - m.part + m.gave - m.got)).toEqual(balances);
      expect(out.balances.map((b) => [b.balance, b.state])).toEqual(page.people.map((p) => [p.balance, p.state]));
      const person = g.people[seed % g.people.length] ?? g.people[0], e = person && explain(g, entries, person), minor = (n: number): number => Math.round(n * 1000);
      let run = 0;
      for (const l of e?.lines ?? []) { run += minor(l.change); expect(minor(l.balance)).toBe(run); }
      expect(run).toBe(minor(page.people.find((p) => p.id === person?.id)?.balance ?? NaN));
      expect(minor(e?.made.paid ?? 0) - minor(e?.made.part ?? 0) + minor(e?.made.gave ?? 0) - minor(e?.made.got ?? 0)).toBe(run);
    }
  });
  it("adds up the same way over time, by kind and by person", () => {
    for (let seed = 200; seed <= 260; seed++) {
      const { g, entries } = anyGroup(seed), { total } = sumsOf(g, entries), add = (all: { total: number }[]): number => all.reduce((n, x) => n + x.total, 0);
      for (const asked of [{ period: "all" as const }, { period: "this-year" as const }, { period: "this-month" as const }, span("2026-03-05", "2026-09-17")]) {
        const i = insightsOf(g, entries, asked, TODAY);
        if ("period" in asked && asked.period === "all") expect(i.total).toBe(total);
        expect([add(i.over), add(i.kinds), i.people.reduce((n, p) => n + p.paid, 0), i.people.reduce((n, p) => n + p.part, 0)], `seed ${seed}`).toEqual([i.total, i.total, i.total, i.total]);
        expect(i.over.flatMap((b) => b.ids).sort()).toEqual([...i.ids].sort());
        if (i.total) expect(i.kinds.reduce((n, k) => n + k.percent, 0)).toBe(100);
      }
    }
  });
  it("does not count a payment as spending, and says that there was one", () => {
    const i = look([cost("2026-12-10", 300), { id: "p", date: "2026-12-12", at: 1, amount: 5000, from: "ana", to: "me" }]);
    expect(i.total).toBe(30000);
    expect(i.payments).toEqual({ total: 5000, ids: ["p"] });
  });
});

describe("a period", () => {
  it("is offered only where it says something of its own", () => {
    const on = (...dates: string[]): string[] => periodsFor(dates.map((date) => ({ date })), TODAY);
    expect(on("2026-12-01", "2026-12-18")).toEqual(["all"]);
    expect(on("2026-11-30", "2026-12-18")).toEqual(["all", "this-month", "last-month"]);
    expect(on("2025-12-31", "2026-03-18")).toEqual(["all", "this-year", "last-year"]);
    expect(on("2024-03-18")).toEqual(["all"]);
  });
  it("covers whole months, in a leap year and over a year's end", () => {
    expect(rangeOf("last-month", null, "2028-03-31")).toEqual(span("2028-02-01", "2028-02-29"));
    expect(rangeOf("last-month", null, "2027-01-01")).toEqual(span("2026-12-01", "2026-12-31"));
    expect(rangeOf("this-year", null, TODAY)).toEqual(span("2026-01-01", "2026-12-31"));
    expect(rangeOf("last-year", null, "2027-01-01")).toEqual(span("2026-01-01", "2026-12-31"));
  });
  it("is held against the same days before it, never against more or fewer", () => {
    const old = span("2024-01-01", TODAY), against = (period: Parameters<typeof earlierThan>[0], today: string, s = old, r = rangeOf(period ?? "all", s, today)) => { const e = earlierThan(period, r, s, today); return e && [e.range.from, e.range.to, e.called]; };
    expect(against("this-month", TODAY)).toEqual(["2026-11-01", "2026-11-20", "the same days of November"]);
    expect(against("this-month", "2026-03-30")).toEqual(["2026-02-01", "2026-02-28", "the same days of February"]);
    expect(against("this-month", "2026-02-28")).toEqual(["2026-01-01", "2026-01-31", "January"]);
    expect(against("last-month", TODAY)).toEqual(["2026-10-01", "2026-10-31", "October"]);
    expect(against("this-year", "2028-02-29", span("2024-01-01", "2028-02-29"))).toEqual(["2027-01-01", "2027-02-28", "the same days of 2027"]);
    expect(against("last-year", "2027-01-01", span("2025-01-01", "2027-01-01"))).toEqual(["2025-01-01", "2025-12-31", "2025"]);
    expect(against("last-year", "2027-01-01", span("2025-06-01", "2027-01-01"))).toBeNull();
    expect(against(null, TODAY, old, span("2026-12-01", "2026-12-10"))).toEqual(["2026-11-21", "2026-11-30", "the 10 days before"]);
    expect(against("all", TODAY)).toBeNull();
    // The group began in the middle of that month, or after it: half a month is no fair measure.
    expect(against("this-month", TODAY, span("2026-11-12", TODAY))).toBeNull();
    expect(against("this-month", TODAY, span("2026-11-04", TODAY))).not.toBeNull();
    expect(against("this-month", TODAY, span("2026-12-02", TODAY))).toBeNull();
  });
  it("chosen by two days needs both, in order", () => {
    expect(rangeFrom("2026-12-01", "2026-12-01")).toEqual(span("2026-12-01", "2026-12-01"));
    expect(rangeFrom("2026-12-02", "2026-12-01")).toBe("from is after to.");
    expect(rangeFrom("2026-02-30", "2026-12-01")).toMatch(/^from and to are days/);
  });
});

describe("the bars", () => {
  it("are days for a short trip, weeks for a longer one, months for a flat", () => {
    expect(labels(bucketsOf(span("2026-12-11", "2026-12-13"), span("2026-12-11", "2026-12-13"), TODAY, true))).toEqual(["11 December", "12 December", "13 December"]);
    expect(labels(bucketsOf(span("2026-11-25", TODAY), span("2026-11-25", TODAY), TODAY, true))).toEqual(["25 to 29 November", "30 November to 6 December", "7 to 13 December", "14 to 20 December*"]);
    expect(labels(bucketsOf(span("2026-09-10", "2026-12-05"), span("2026-09-10", "2026-12-05"), TODAY, true))).toEqual(["September", "October", "November", "December*"]);
    expect(labels(bucketsOf(span("2025-11-10", "2026-02-05"), span("2025-11-10", "2026-02-05"), TODAY, true))).toEqual(["November 2025", "December 2025", "January", "February"]);
  });
  it("start a week where the person does", () => {
    expect(labels(bucketsOf(span("2026-11-25", TODAY), span("2026-11-25", TODAY), TODAY, true, 7))).toEqual(["25 to 28 November", "29 November to 5 December", "6 to 12 December", "13 to 19 December", "20 to 26 December*"]);
  });
  it("stop today in a period that goes on, begin with the first cost, and say where a chosen one cuts a month", () => {
    const old = span("2026-03-10", TODAY);
    expect(labels(bucketsOf(rangeOf("this-month", old, TODAY), old, TODAY, false))).toEqual(["1 to 6 December", "7 to 13 December", "14 to 20 December*"]);
    expect(labels(bucketsOf(rangeOf("this-year", old, TODAY), old, TODAY, false)).slice(0, 2)).toEqual(["March", "April"]);
    expect(labels(bucketsOf(span("2026-05-20", "2026-08-10"), old, TODAY, false))).toEqual(["20 to 31 May", "June", "July", "1 to 10 August"]);
  });
  it("show a month without a cost, and a cost that is written down for a day to come", () => {
    const i = look([cost("2026-08-01", 10), cost("2026-12-02", 20)]);
    expect(i.over.map((b) => b.total)).toEqual([1000, 0, 0, 0, 2000]);
    const ahead = look([cost("2026-12-18", 10), cost("2026-12-22", 20)]);
    expect(ahead.over.map((b) => [b.from.slice(8), b.total, !!b.open])).toEqual([["18", 1000, false], ["19", 0, false], ["20", 0, true], ["21", 0, false], ["22", 2000, false]]);
  });
});

describe("a usual month or day", () => {
  it("is the middle one of the months that are over, and an average day of a trip", () => {
    const flat = [cost("2026-08-01", 100), cost("2026-09-01", 100), cost("2026-10-01", 900), cost("2026-12-01", 5000)];
    expect(look(flat).usual).toEqual({ unit: "month", amount: 10000, of: 4 });
    expect(look([cost("2026-10-01", 300), cost("2026-10-04", 100)]).usual).toEqual({ unit: "day", amount: 10000, of: 4 });
    expect(look([cost("2026-10-01", 300)]).usual).toBeUndefined();
  });
});

describe("the kind of a cost", () => {
  it("follows from whole words, and is Other where they could mean two things", () => {
    expect(["Dinner", "Taxis to the airport", "Hôtel, 2 nights", "Groceries", "Rent for May", "Museum", "Food from the supermarket"].map(guessKind)).toEqual(["food", "transport", "stay", "groceries", "home", "fun", "groceries"]);
    expect(["Taxi to dinner", "Gift for Sam", "Business", "Barbara", "", "2026"].map(guessKind)).toEqual(["other", "other", "other", "other", "other", "other"]);
  });
  it("is what the person chose, also for other costs of the same name, and one from a later version counts as none", () => {
    const chosen = chosenIn([{ what: "Diesel's place", category: "food" }, { what: "diesels PLACE", category: "fun" }]);
    expect(kindOf({ what: "Diesel’s place" }, chosen)).toBe("food");
    expect(kindOf({ what: "Diesel's place", category: "stay" }, chosen)).toBe("stay");
    expect(kindOf({ what: "Dinner", category: "pets" }, chosen)).toBe("food");
  });
  it("goes to the team with its cost, and comes back", () => {
    const e = cost("2026-12-10", 30, { what: "Thing", category: "fun" }), self = { id: "u1", name: "Asha" }, id = "g_1", whole = toShare({ group: G, entries: [{ ...e, id: `${id}.a` }] }, self, "p_a");
    const back = fromRoom(id, rowsFor(whole, self).map((r) => ({ ...r, at: 1 })), { scope: "w:1", project: "", place: "HQ", by: self, self: "u1" });
    expect(back?.entries[0]).toMatchObject({ category: "fun" });
  });
});

it("knows people who are in no cost, and nobody's own part where the group does not know the person", () => {
  const g = { ...G, people: G.people.map(({ me: _me, ...p }) => p) }, i = insightsOf(g, [cost("2026-12-10", 30, { paidBy: "ana", for: ["ana"] })], { period: "all" }, TODAY);
  expect(i.mine).toBeUndefined();
  expect(i.people.map((p) => [p.person.name, p.paid, p.part, p.ids.length])).toEqual([["Me", 0, 0, 0], ["Ana", 3000, 3000, 1], ["Ben", 0, 0, 0]]);
});
it("says nothing went out in a group without a cost", () => {
  expect(look([])).toMatchObject({ total: 0, ids: [], over: [], kinds: [] });
});
