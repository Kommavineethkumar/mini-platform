// A group's budget: how it is kept, what is left for each day, where it is going, and the actions that set it and take it back.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import { type Budget, budgetOf, daysLeft, monthFor, paceOf, readKept, toKeep } from "../src/budget";
import { budgetFrom, heldBudget } from "../src/budgetChange";
import { budgetFigures, budgetNews } from "../src/budgetWords";
import { plainMoney } from "../src/money";
import type { Actions, Undo } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const TODAY = "2026-12-20", say = (n: number, code: string): string => plainMoney(n, code);
const trip = { from: "2026-12-18", to: "2026-12-23" };

describe("a budget as it is kept", () => {
  const all: Budget[] = [
    { amount: 500, each: false }, { amount: 500, each: true }, { amount: 500, each: false, ...trip }, { amount: 500, each: true, ...trip }, { amount: 500, each: false, since: "2026-12" }, { amount: 500, each: true, since: "2026-12" },
  ];
  it("reads back as it was written, and an older Mini sees only the kind it knows", () => {
    for (const b of all) { const k = toKeep(b); expect(budgetOf(readKept(k.budget, k.plan))).toEqual(b); expect(k.budget).toBe(b.each || b.since ? undefined : 500); }
    expect([toKeep(null), budgetOf({})]).toEqual([{}, null]);
  });
  it("lets the amount an older Mini set count, and leaves out what cannot be read", () => {
    expect(readKept(900, { amount: 500, month: "2026-12" })).toEqual({ budget: 900 });
    expect(readKept(undefined, trip)).toEqual({});
    for (const plan of [{ amount: -1 }, { amount: 5, month: "soon" }, "x", null, []]) expect(readKept(undefined, plan)).toEqual({});
    expect(readKept(900, { from: "2026-12-23", to: "2026-12-18" })).toEqual({ budget: 900 });
    expect(readKept(undefined, { amount: 5, each: "yes", from: "2026-02-30", to: "2026-03-01" })).toEqual({ plan: { amount: 5 } });
  });
  it("looks at this month, or at an earlier one that had a budget by then", () => {
    const b: Budget = { amount: 5, each: false, since: "2026-11" };
    expect([monthFor(b, TODAY), monthFor(b, TODAY, "2026-11"), monthFor(b, TODAY, "2026-10"), monthFor({ amount: 5, each: false }, TODAY)]).toEqual(["2026-12", "2026-11", "2026-12", undefined]);
  });
});

describe("the days", () => {
  it("count today among the ones left, over the ends of months and in a leap year", () => {
    expect(daysLeft(trip, "2026-12-01")).toEqual({ days: 6, day: 0, left: 6 });
    expect(daysLeft(trip, "2026-12-18")).toEqual({ days: 6, day: 1, left: 6 });
    expect(daysLeft(trip, TODAY)).toEqual({ days: 6, day: 3, left: 4 });
    expect(daysLeft(trip, "2026-12-23")).toEqual({ days: 6, day: 6, left: 1 });
    expect(daysLeft(trip, "2026-12-24")).toEqual({ days: 6, day: 6, left: 0 });
    expect(daysLeft({ from: "2028-02-27", to: "2028-03-02" }, "2028-02-29")).toEqual({ days: 5, day: 3, left: 3 });
  });
  it("say what is left for each of them, and not on the last one or once nothing is left", () => {
    const at = (today: string, spent: number, b: Budget = { amount: 5_000_000, each: false, ...trip }): string => budgetFigures(b, 4, spent, monthFor(b, today), "INR", today, say).text;
    expect(at(TODAY, 4_140_000)).toBe("₹41,400 of the ₹50,000 budget spent, ₹8,600 left, about ₹2,200 a day for the 4 days left");
    expect(at("2026-12-01", 0)).toBe("The budget is ₹50,000, about ₹8,300 a day for the 6 days");
    expect(at("2026-12-23", 4_140_000)).toBe("₹41,400 of the ₹50,000 budget spent, ₹8,600 left");
    expect(at(TODAY, 5_200_000)).toBe("₹2,000 over the ₹50,000 budget");
    expect(at(TODAY, 1_200_000, { amount: 500_000, each: true })).toBe("₹12,000 of the ₹20,000 budget spent, ₹8,000 left");
    expect(at(TODAY, 1_200_000, { amount: 2_000_000, each: false, since: "2026-12" })).toBe("₹12,000 of the ₹20,000 budget for December spent, ₹8,000 left, about ₹670 a day for the 12 days left");
  });
});

describe("the pace", () => {
  const cost = (date: string, value: number) => ({ date, value }), at = (today: string, ...costs: { date: string; value: number }[]) => paceOf(costs, 50_000, trip, today);
  const hotel = cost("2026-12-05", 24_000), daily = [cost("2026-12-18", 3000), cost("2026-12-19", 3000)];
  it("is not judged before the trip or in its first days, whatever was paid by then", () => {
    expect(at("2026-12-10", hotel)).toEqual({ state: "before", once: 24_000 });
    expect(at("2026-12-18", hotel, cost("2026-12-18", 4000))).toEqual({ state: "early", once: 24_000 });
    expect(at("2026-12-19", hotel, cost("2026-12-18", 9000)).state).toBe("early");
  });
  it("counts a hotel paid before the trip once, and goes on from the everyday costs", () => {
    expect(at(TODAY, hotel, ...daily)).toEqual({ state: "within", expected: 42_000, once: 24_000 });
    // The same hotel, paid on the first day: one large cost says nothing of the next days.
    expect(at(TODAY, { ...hotel, date: "2026-12-18" }, ...daily)).toEqual({ state: "within", expected: 42_000, once: 24_000 });
    // A cost dated ahead is known already, and is no rate.
    expect(at(TODAY, hotel, ...daily, cost("2026-12-22", 4000))).toMatchObject({ state: "within", expected: 46_000 });
  });
  it("says that it ends above the budget, or about at it, and lets a dear day today count for today only", () => {
    expect(at(TODAY, hotel, cost("2026-12-18", 6000), cost("2026-12-19", 6000))).toMatchObject({ state: "above", expected: 60_000 });
    expect(at(TODAY, hotel, cost("2026-12-18", 4200), cost("2026-12-19", 4200))).toMatchObject({ state: "about" });
    expect(at(TODAY, hotel, ...daily, cost(TODAY, 1000))).toMatchObject({ expected: 42_000 });
    expect(at(TODAY, hotel, ...daily, cost(TODAY, 5000))).toMatchObject({ expected: 44_000 });
  });
  it("has nothing to look ahead to on the last day and after it", () => {
    expect(at("2026-12-23", hotel, ...daily).state).toBe("early");
    expect(at("2026-12-24", hotel, ...daily)).toEqual({ state: "over", once: 24_000 });
  });
});

describe("the word after a cost", () => {
  const of = (spent: number, today = TODAY) => budgetFigures({ amount: 100_000, each: false }, 2, spent, undefined, "INR", today, say), news = (was: number, now: number): string => budgetNews(of(was), of(now), "INR", say, TODAY);
  it("comes once when the budget is nearly used, once when it is all spent and once when it is over", () => {
    expect([news(50_000, 80_000), news(80_000, 92_000), news(92_000, 95_000), news(95_000, 100_000), news(100_000, 105_000), news(105_000, 110_000), news(110_000, 95_000)]).toEqual([
      "", "Only ₹80 of the ₹1,000 budget is left.", "", "All of the ₹1,000 budget is spent.", "That is ₹50 over the ₹1,000 budget.", "", "",
    ]);
    expect(budgetNews(undefined, undefined, "INR", say, TODAY)).toBe("");
  });
});

describe("a change to it", () => {
  const read = (given: Parameters<typeof budgetFrom>[0], was: Budget | null = null) => budgetFrom(given, was, "INR", TODAY);
  it("keeps what was not named, and what is held puts it back", () => {
    const was: Budget = { amount: 100, each: true, ...trip };
    expect(read({}, was)).toBeUndefined();
    expect(read({ budget: 5 }, was)).toEqual({ ...was, amount: 500 });
    expect(read({ budgetEach: false }, was)).toEqual({ ...was, each: false });
    expect(read({ budgetFrom: "", budgetTo: "" }, was)).toEqual({ amount: 100, each: true });
    for (const b of [null, was, { amount: 100, each: false, since: "2026-10" }]) expect(read(heldBudget(b, "INR"), { amount: 7, each: false })).toEqual(b);
  });
  it("counts from this month once a monthly one is changed, and stays as it was when it is not", () => {
    const was: Budget = { amount: 100, each: false, since: "2026-10" };
    expect(read({ budget: 1, budgetMonthly: true }, was)).toEqual(was);
    expect(read({ budget: 2 }, was)).toEqual({ amount: 200, each: false, since: "2026-12" });
    expect(read({ budget: 2, budgetMonthly: true })).toEqual({ amount: 200, each: false, since: "2026-12" });
  });
  it("says what to change", () => {
    expect(read({ budgetEach: true })).toMatch(/^Give the budget too/);
    expect(read({ budget: 5, budgetFrom: "2026-12-18" })).toMatch(/both the first and the last day/);
    expect(read({ budget: 5, budgetFrom: "2026-12-19", budgetTo: "2026-12-18" })).toMatch(/after the last/);
    expect(read({ budget: 5, budgetMonthly: true, budgetFrom: trip.from, budgetTo: trip.to })).toMatch(/each month has no first/);
  });
});

describe("the actions", () => {
  let host: TestHost, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); });
  afterEach(() => restore());
  async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
    host.clock.advance(1000);
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  const back = (undo: Undo): Promise<unknown> => run(undo.action as "sharedcosts.group.update.v1", undo.input as { group: string });
  const row = async () => (await run("sharedcosts.groups.list.v1", {})).groups[0]?.budget;
  const goa = async (): Promise<string> => (await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana", "Ben", "Cara"], currency: "INR" })).group.id;

  it("set one for each person with days, follow who is in the group, and take each step back", async () => {
    const group = await goa();
    const set = await run("sharedcosts.group.update.v1", { group, budget: 10_000, budgetEach: true, budgetFrom: trip.from, budgetTo: trip.to });
    expect(set.message).toBe("A budget of ₹10,000 for each person: Goa.");
    expect(set.group.budget).toMatchObject({ amount: 40_000, each: 10_000, days: 6, daysLeft: 4, perDay: 10_000 });
    const dan = await run("sharedcosts.person.save.v1", { group, name: "Dan" });
    expect(dan.group.budget).toMatchObject({ amount: 50_000 });
    await back(dan.undo);
    const more = await run("sharedcosts.group.update.v1", { group, budget: 90_000, budgetEach: false, budgetFrom: "", budgetTo: "" });
    expect(more.group.budget).toEqual({ amount: 90_000, spent: 0, left: 90_000, text: "The budget is ₹90,000" });
    await back(more.undo);
    expect(await row()).toMatchObject({ amount: 40_000, each: 10_000, from: trip.from, to: trip.to });
    // Somebody who left the trip halfway has their costs in it, so the budget for all of it stays. In a month that runs, it is for those still in.
    const monthly = await run("sharedcosts.group.update.v1", { group, budget: 10_000, budgetEach: true, budgetMonthly: true });
    const gone = await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Ben", hasLeft: true });
    expect(gone.group.budget).toMatchObject({ amount: 30_000, each: 10_000 });
    expect([(await row())?.amount, (await run("sharedcosts.insights.v1", { group })).budget?.amount, (await run("sharedcosts.balances.v1", { group })).budget?.amount]).toEqual([30_000, 30_000, 30_000]);
    await back(gone.undo);
    expect(await row()).toMatchObject({ amount: 40_000 });
    await back(monthly.undo);
    const halfway = await run("sharedcosts.person.save.v1", { group, person: "Ben", name: "Ben", hasLeft: true });
    expect([halfway.group.budget?.amount, (await run("sharedcosts.insights.v1", { group })).budget?.amount]).toEqual([40_000, 40_000]);
    await back(halfway.undo);
    // Changed again since: an older undo leaves it alone.
    await expect(back(set.undo).then(async () => { await run("sharedcosts.group.update.v1", { group, budget: 5 }); return back(set.undo); })).rejects.toThrow(/changed again since/);
  });

  it("answer the pace in the insights, with the person's own part, and in a text to share", async () => {
    const group = await goa();
    await run("sharedcosts.group.update.v1", { group, budget: 10_000, budgetEach: true, budgetFrom: trip.from, budgetTo: trip.to });
    await run("sharedcosts.cost.add.v1", { group, what: "Hotel", amount: 20_000, date: "2026-12-01" });
    for (const date of ["2026-12-18", "2026-12-19"]) await run("sharedcosts.cost.add.v1", { group, what: "Dinner", amount: 2000, date });
    const out = await run("sharedcosts.insights.v1", { group });
    expect(out.budget).toMatchObject({ amount: 40_000, spent: 24_000, left: 16_000, day: 3, daysLeft: 4, perDay: 4000, pace: "within", expected: 32_000, once: 20_000, myPart: 6000 });
    expect(out.text).toContain("₹24,000 of the ₹40,000 budget spent, ₹16,000 left. Day 3 of 6, 18 to 23 December. About ₹4,000 a day for the 4 days left. Going on like this, it comes to about ₹32,000, inside the budget. ₹20,000 is counted once in that and not for each day: large costs, or ones paid outside these days. Your share is ₹6,000 of your ₹10,000.");
    const text = async (input: object): Promise<string> => (await run("sharedcosts.summary.v1", { group, ...input })).text;
    expect(await text({ totals: true })).toContain("\n₹24,000 of the ₹40,000 budget spent, ₹16,000 left.\n");
    expect(await text({ totals: true, from: "2026-12-18", to: "2026-12-19" })).toContain("In all, ₹24,000 of the ₹40,000 budget spent");
    expect(await text({})).not.toContain("budget");
  });

  it("keep a month apart from the next, and count a monthly one from the month it was set in", async () => {
    const group = await goa();
    await run("sharedcosts.cost.add.v1", { group, what: "Rent", amount: 9000, date: "2026-11-02" });
    await run("sharedcosts.cost.add.v1", { group, what: "Rent", amount: 9000, date: "2026-12-02" });
    const set = await run("sharedcosts.group.update.v1", { group, budget: 12_000, budgetMonthly: true });
    expect(set.message).toBe("A budget of ₹12,000 a month: Goa.");
    expect(set.group.budget).toMatchObject({ amount: 12_000, spent: 9000, month: "2026-12", daysLeft: 12, perDay: 250 });
    const near = await run("sharedcosts.cost.add.v1", { group, what: "Groceries", amount: 2500 });
    expect(near.message).toContain("Only ₹500 of the ₹12,000 budget for December is left.");
    // November had none yet, so it says how this month stands.
    expect((await run("sharedcosts.insights.v1", { group, period: "last-month" })).budget?.month).toBe("2026-12");
    host.clock.advance(15 * 24 * 3_600_000);
    expect(await row()).toMatchObject({ month: "2027-01", spent: 0, left: 12_000 });
    expect((await run("sharedcosts.insights.v1", { group, period: "last-month" })).budget).toMatchObject({ month: "2026-12", spent: 11_500, pace: "over" });
    const more = await run("sharedcosts.group.update.v1", { group, budget: 15_000 });
    expect((await run("sharedcosts.insights.v1", { group, period: "last-month" })).budget?.month).toBe("2027-01");
    await back(more.undo);
    expect((await run("sharedcosts.insights.v1", { group, period: "last-month" })).budget).toMatchObject({ month: "2026-12", amount: 12_000 });
    await back((await run("sharedcosts.group.update.v1", { group, budget: 0 })).undo);
    expect(await row()).toMatchObject({ month: "2027-01", amount: 12_000 });
  });

  it("go with the currency they were in, and come back with it", async () => {
    const group = await goa();
    await run("sharedcosts.group.update.v1", { group, budget: 100, budgetEach: true });
    const other = await run("sharedcosts.group.update.v1", { group, currency: "JPY" });
    expect(other.group.budget).toBeUndefined();
    expect(other.message).toContain("The budget was in the old currency");
    await back(other.undo);
    expect(await row()).toMatchObject({ each: 100, amount: 400 });
  });
});
