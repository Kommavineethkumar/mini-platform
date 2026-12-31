// The insights as the Agent and the view ask for them, on the real worker: the answer, its words, what is refused, and a cost's kind.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10) }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
  return out;
}
const no = (input: unknown): Promise<string> => host.run(worker, "sharedcosts.insights.v1", input as never).then(() => "it went through", (e: Error) => e.message);
const goa = async (): Promise<string> => (await run("sharedcosts.group.add.v1", { name: "Goa", people: ["Ana", "Ben"], currency: "INR" })).group.id;
async function spent(): Promise<string> {
  const id = await goa();
  await run("sharedcosts.cost.add.v1", { what: "Hotel", amount: 900, paidBy: "Ana", date: "2026-11-10" });
  await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 300, date: "2026-12-02" });
  await run("sharedcosts.cost.add.v1", { what: "Taxi", amount: 5, currency: "EUR", rate: 90, for: ["Me", "Ben"], date: "2026-12-18" });
  await run("sharedcosts.payment.add.v1", { from: "Ben", to: "Ana", amount: 100, date: "2026-12-19" });
  return id;
}

describe("sharedcosts.insights.v1", () => {
  it("answers all of it, in the group's one currency, with a payment apart", async () => {
    await spent();
    const r = await run("sharedcosts.insights.v1", { group: "goa" });
    expect(r).toMatchObject({ name: "Goa", currency: "INR", from: "2026-11-10", to: "2026-12-18", label: "In all", total: 1650, costs: 3, myPart: 625, by: "week", payments: { total: 100, costs: 1 } });
    expect(r.text).toBe("In all: ₹1,650 for 3 costs. About ₹42 a day.");
    expect(r.kinds.map((k) => [k.name, k.total, k.percent])).toEqual([["Places to stay", 900, 55], ["Getting around", 450, 27], ["Food and drinks", 300, 18]]);
    expect(r.people.map((p) => [p.name, p.paid, p.part, p.difference])).toEqual([["Me", 750, 625, 125], ["Ana", 900, 400, 500], ["Ben", 0, 625, -625]]);
    expect(r.balances.map((b) => [b.gave, b.got, b.balance, b.state])).toEqual([[0, 0, 125, "You get back ₹125"], [0, 100, 400, "Ana gets back ₹400"], [100, 0, -525, "Ben owes ₹525"]]);
    expect((await run("sharedcosts.balances.v1", {})).people.map((p) => p.balance)).toEqual([125, 400, -525]);
    expect(JSON.stringify(r)).not.toContain('"ids"');
  });
  it("answers one period, held against the same days before it, with the costs behind each figure when asked", async () => {
    await spent();
    const { entries } = await run("sharedcosts.costs.list.v1", {}), id = (what: string): string | undefined => entries.find((e) => e.what === what)?.id;
    const r = await run("sharedcosts.insights.v1", { period: "last-month", costs: true });
    expect(r).toMatchObject({ label: "November", total: 900, people: [{ ids: [id("Hotel")] }, {}, {}], kinds: [{ kind: "stay", ids: [id("Hotel")], percent: 100 }] });
    expect(r.before).toBeUndefined();
    await run("sharedcosts.cost.add.v1", { what: "Rent", amount: 100, date: "2026-10-01" });
    expect((await run("sharedcosts.insights.v1", { period: "last-month" })).before).toEqual({ from: "2026-10-01", to: "2026-10-31", called: "October", total: 100, change: 800 });
    const now = await run("sharedcosts.insights.v1", { period: "this-month" });
    expect(now.before).toMatchObject({ to: "2026-11-20", total: 900, change: -150 });
    expect(now.text).toBe("December: ₹750 for 2 costs. About ₹38 a day. ₹150 less than in the same days of November.");
    expect(await run("sharedcosts.insights.v1", { from: "2026-12-01", to: "2026-12-10" })).toMatchObject({ label: "1 to 10 December", total: 300, by: "day" });
  });
  it("answers the year that ended, month by month, once the next one has costs", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Hotel", amount: 900, date: "2025-06-10" });
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 300, date: "2025-12-31" });
    await run("sharedcosts.cost.add.v1", { what: "Tea", amount: 30, date: "2026-01-01" });
    expect(await run("sharedcosts.insights.v1", { period: "last-year" })).toMatchObject({ label: "2025", from: "2025-01-01", to: "2025-12-31", total: 1200, costs: 2, by: "month" });
  });
  it("says nothing of a usual month when most have no cost, and nothing twice", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Hotel", amount: 900, date: "2026-06-10" });
    await run("sharedcosts.cost.add.v1", { what: "Dinner", amount: 300, date: "2026-12-02" });
    expect((await run("sharedcosts.insights.v1", {})).text).toBe("In all: ₹1,200 for 2 costs.");
    expect((await run("sharedcosts.insights.v1", { period: "last-month" })).text).toBe("November: no costs.");
    expect((await run("sharedcosts.insights.v1", { period: "this-month" })).text).toMatch(/Nothing was spent in the same days of November\.$/);
  });
  it("says that there is nothing yet, and refuses what it cannot answer", async () => {
    expect(await no({})).toMatch(/group/i);
    await goa();
    expect((await run("sharedcosts.insights.v1", {})).text).toBe("In all: no costs.");
    expect(await no({ group: "Rome" })).toMatch(/Rome/);
    expect(await no({ period: "week" })).toBe("period is one of: all, this-month, last-month, this-year, last-year. For other days give from and to.");
    expect(await no({ from: "2026-12-01" })).toBe("from and to are days written like 2026-12-03. Give both.");
    expect(await no({ from: "2026-12-05", to: "2026-12-01" })).toBe("from is after to.");
    expect(await no({ period: "all", from: "2026-12-01", to: "2026-12-02" })).toBe("Give period alone, or from and to.");
  });
  it("puts what was spent into the summary to copy, under the person's name, for a period", async () => {
    await spent();
    const { text } = await run("sharedcosts.summary.v1", { totals: true, period: "this-month", costs: true, myName: "Sam" });
    expect(text.split("\n")).toEqual(["Goa", "", "December: ₹750 for 2 costs.", "About ₹38 a day.", "", "Getting around: ₹450", "Food and drinks: ₹300", "", "Sam paid ₹750, share ₹325", "Ana paid ₹0, share ₹100", "Ben paid ₹0, share ₹325",
      "", "To settle now:", "Ben pays Ana ₹400", "Ben pays Sam ₹125", "", "Costs, ₹750 in all:", expect.stringMatching(/^2 December: Dinner/), expect.stringMatching(/^18 December: Taxi/), expect.stringMatching(/^19 December: Ben paid Ana/)]);
    expect((await run("sharedcosts.summary.v1", {})).text).toBe("Goa\n\nBen pays Ana ₹400\nBen pays Me ₹125");
  });
});

describe("a cost's kind", () => {
  it("is chosen, used for the next cost of the same name, and taken back by the undo", async () => {
    await goa();
    const kinds = async (): Promise<string[]> => (await run("sharedcosts.insights.v1", {})).kinds.map((k) => k.kind);
    const { entry } = await run("sharedcosts.cost.add.v1", { what: "Zuma", amount: 10 });
    await run("sharedcosts.cost.add.v1", { what: "zuma", amount: 20 });
    expect(await kinds()).toEqual(["other"]);
    const r = await run("sharedcosts.cost.update.v1", { id: entry.id, category: "food" });
    expect(r.entry.category).toBe("food");
    expect(await kinds()).toEqual(["food"]);
    // Another change leaves it.
    expect((await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 15 })).entry.category).toBe("food");
    await host.run(worker, r.undo.action, r.undo.input);
    expect(await kinds()).toEqual(["other"]);
    await expect(run("sharedcosts.cost.update.v1", { id: entry.id, category: "pets" })).rejects.toThrow("category is one of: food, groceries");
  });
  it("comes back from the file the app saved", async () => {
    await goa();
    await run("sharedcosts.cost.add.v1", { what: "Zuma", amount: 10, category: "food" });
    const { csv } = await run("sharedcosts.export.v1", {});
    await run("sharedcosts.group.delete.v1", { group: "Goa" });
    await run("sharedcosts.import.v1", { text: csv, name: "copy.csv", me: 0 });
    expect((await run("sharedcosts.costs.list.v1", {})).entries[0]).toMatchObject({ what: "Zuma", category: "food" });
  });
  it("of a later version is kept through another change", async () => {
    const id = await goa(), { entry } = await run("sharedcosts.cost.add.v1", { what: "Vet", amount: 10 }), key = `costs:${id}:2026-12`;
    const month = structuredClone(host.kv.get(key)) as { entries: Record<string, unknown>[] };
    host.kv.set(key, { ...month, entries: month.entries.map((e) => ({ ...e, category: "pets" })) });
    await run("sharedcosts.cost.update.v1", { id: entry.id, amount: 12 });
    expect((host.kv.get(key) as typeof month).entries[0]).toMatchObject({ category: "pets", amount: 1200 });
  });
});
