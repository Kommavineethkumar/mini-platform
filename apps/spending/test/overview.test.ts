// One answer from three apps. Bills and Shared costs are the real ones, so what they write here carries the keys they really give.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { threeApps } from "./neighbours";
import { mismatch } from "./schema";

let m: ReturnType<typeof threeApps>;
const start = (money?: Parameters<typeof threeApps>[0]): void => { m?.restore(); m = threeApps(money); };
beforeEach(() => start());
afterEach(() => m.restore());

async function overview(month?: string) {
  const out = await m.spend("spending.overview.v1", month ? { month } : {});
  expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === "spending.overview.v1")?.output)).toBeNull();
  // The parts always add up to the sum, in every currency.
  for (const o of [out, ...out.otherCurrencies]) expect(o.inSpending + o.paidBills.total + o.sharedParts.total - o.countedOnce.total).toBeCloseTo(o.spent, 6);
  if (out.limit !== null) expect(out.limit - out.spent - out.billsToCome.total).toBeCloseTo(out.left ?? Number.NaN, 6);
  return out;
}
const write = (text: string) => m.spend("spending.add.v1", { text });
const bill = async (name: string, amount: number, next: string, x: object = {}) => (await m.bill("bills.add.v1", { name, amount, howOften: "1 month", next, ...x })).bill.id;
const byHand = { payMyself: true };
const flat = async (currency = "INR", people = ["Ana", "Ben", "Carla"], name = "Flat") => (await m.share("sharedcosts.group.add.v1", { name, people, currency })).group.id;
const cost = async (group: string, what: string, amount: number, x: object = {}) => (await m.share("sharedcosts.cost.add.v1", { group, what, amount, date: "2026-12-10", ...x })).entry.id;

describe("what is left", () => {
  it("adds what is written down, bills that are only in Bills and my parts, and takes off what still comes", async () => {
    await m.spend("spending.limit.set.v1", { limit: 20_000 });
    await write("1500 groceries 2026-12-05");
    await bill("Music", 119, "2026-12-15");
    await bill("Insurance", 2400, "2026-12-28");
    await cost(await flat(), "Dinner", 800, { paidBy: "Ana" });
    const o = await overview();
    expect(o).toMatchObject({ month: "2026-12", limit: 20_000, inSpending: 1500, paidBills: { total: 119, items: [{ what: "Music", amount: 119 }] }, sharedParts: { total: 200 }, spent: 1819, billsToCome: { total: 2400 }, left: 15_781, notIncluded: [] });
    expect(o.owed).toEqual({ lines: ["Flat: You pay Ana ₹200", "Flat: Ben pays Ana ₹200", "Flat: Carla pays Ana ₹200"], balances: [{ currency: "INR", youOwe: 200, owedToYou: 0 }] });
    expect(o.text).toBe([
      "₹15,781 left of ₹20,000 in December, with the bills still to come taken off.",
      "How it adds up:\n- In Spending: ₹1,500, in 1 entry\n- Paid bills that are not in Spending: ₹119 (Music ₹119)\n- Your part of shared costs that are not in Spending: ₹200 (Dinner ₹200)\n- Spent in all: ₹1,819\n- Bills still to come: ₹2,400 (Insurance ₹2,400)\n- ₹20,000 less ₹1,819 less ₹2,400 is ₹15,781",
      "Who owes what now, in Shared costs. It changes nothing above, where only your own part counts:\n- Flat: You pay Ana ₹200\n- Flat: Ben pays Ana ₹200\n- Flat: Carla pays Ana ₹200",
    ].join("\n\n"));
  });
  it("says when there is no limit to say it of, and when the limit is passed", async () => {
    await write("1500 groceries");
    expect((await overview()).text).toMatch(/^₹1,500 spent in December\. There is no monthly budget in Spending/);
    await m.spend("spending.limit.set.v1", { limit: 1000 });
    expect(await overview()).toMatchObject({ left: -500, text: expect.stringMatching(/^₹500 over ₹1,000 in December\./) });
  });
  it("for a month that is over leaves out what is to come, and for the next one says it", async () => {
    await bill("Rent", 25_000, "2026-11-28");
    expect(await overview("2026-11")).toMatchObject({ spent: 25_000, billsToCome: { total: 0 } });
    expect(await overview()).toMatchObject({ spent: 0, billsToCome: { total: 25_000 } });
    expect(await overview("2027-01")).toMatchObject({ spent: 0, billsToCome: { total: 25_000 } });
    await expect(m.spend("spending.overview.v1", { month: "January" })).rejects.toThrow("month must be written like 2026-12.");
  });
});

describe("a bill that is in Spending too", () => {
  it("counts once when Bills wrote it, also after the person changed it here", async () => {
    const id = await bill("Rent", 25_000, "2026-12-01", byHand);
    await m.bill("bills.paid.v1", { id });
    expect((await overview())).toMatchObject({ spent: 25_000, inSpending: 0 });
    await m.bill("bills.spending.set.v1", { id });
    expect(await overview()).toMatchObject({ spent: 25_000, inSpending: 25_000, paidBills: { total: 0 }, countedOnce: { total: 0 } });
    const [e] = (await m.spend("spending.month.v1", {})).entries;
    await m.spend("spending.update.v1", { id: e?.id ?? "", amount: 24_000, what: "home", date: "2026-08-01" });
    expect(await overview()).toMatchObject({ spent: 0 });
    expect(await overview("2026-08")).toMatchObject({ spent: 24_000 });
  });
  it("counts once when the person typed it, and says what it was taken for", async () => {
    const id = await bill("Electricity", 1840, "2026-12-08", { ...byHand, changesEachTime: true });
    await write("1910 electric bill 2026-12-11");
    // Still marked as to pay in Bills, and an estimate there: what was written down is what was paid.
    expect(await overview()).toMatchObject({ spent: 1910, billsToCome: { total: 0 }, countedOnce: { total: 0, items: [{ text: "Electricity: the same payment as “electric bill”" }] } });
    await m.bill("bills.paid.v1", { id });
    expect(await overview()).toMatchObject({ spent: 1910 });
  });
  it("counts once across the edge of a month", async () => {
    await bill("Rent", 25_000, "2026-11-30");
    await write("25000 rent 2026-12-01");
    expect([(await overview("2026-11")).spent, (await overview()).spent]).toEqual([0, 25_000]);
  });
  it("pairs one entry with one payment", async () => {
    await bill("Yoga", 300, "2026-12-01", { howOften: "1 week" });
    await write("300 yoga 2026-12-08");
    await write("300 yoga 2026-12-15");
    expect(await overview()).toMatchObject({ inSpending: 600, paidBills: { total: 300 }, spent: 900, billsToCome: { total: 600 } });
  });
  it("only tells of two that share nothing but the amount, and counts both", async () => {
    await bill("Gym", 1500, "2026-12-10");
    await write("1500 shoes 2026-12-11");
    await write("1500 hat 2026-12-16");
    const o = await overview();
    expect(o).toMatchObject({ spent: 4500, maybeSame: [{ text: "Gym in Bills and “shoes” in Spending", amount: 1500 }] });
    expect(o.text).toContain("Perhaps the same, and counted as two:\n- Gym in Bills and “shoes” in Spending, ₹1,500");
  });
});

describe("a shared cost", () => {
  it("counts with my part once, whether Shared costs wrote it, I typed my part, or neither", async () => {
    const group = await flat(), id = await cost(group, "Dinner", 800);
    expect(await overview()).toMatchObject({ spent: 200, sharedParts: { total: 200 } });
    await m.share("sharedcosts.spending.set.v1", { id } as never);
    expect(await overview()).toMatchObject({ spent: 200, inSpending: 200, sharedParts: { total: 0 } });
    await cost(group, "Taxi", 400, { paidBy: "Ben" });
    await write("100 taxi 2026-12-11");
    expect(await overview()).toMatchObject({ spent: 300, inSpending: 300 });
  });
  it("I paid and wrote down whole counts with my part, and not a second time when that part is there too", async () => {
    const id = await cost(await flat(), "Dinner", 800);
    await write("800 dinner 2026-12-10");
    const o = await overview();
    expect(o).toMatchObject({ inSpending: 800, countedOnce: { total: 600, items: [{ text: "Dinner: “dinner” in Spending is the whole cost, and ₹600 of it is the others' part", amount: 600 }] }, spent: 200 });
    await m.share("sharedcosts.spending.set.v1", { id } as never);
    expect(await overview()).toMatchObject({ inSpending: 1000, countedOnce: { total: 800 }, spent: 200 });
  });
  it("that is also a bill counts once in all three places", async () => {
    const id = await bill("Rent", 40_000, "2026-12-10", byHand);
    await m.bill("bills.paid.v1", { id });
    await cost(await flat(), "December rent", 40_000);
    expect(await overview()).toMatchObject({ spent: 10_000, paidBills: { total: 0 }, sharedParts: { total: 10_000 } });
    m.hosts.bills.clock.set(new Date(2026, 11, 12, 10));
    await m.bill("bills.spending.set.v1", { id });
    expect(await overview()).toMatchObject({ inSpending: 40_000, countedOnce: { total: 30_000 }, spent: 10_000 });
  });
  it("is not spent again when I settle up, nor earned when the others do", async () => {
    const group = await flat();
    await cost(group, "Dinner", 800, { paidBy: "Ana" });
    await m.share("sharedcosts.payment.add.v1", { group, from: "Me", to: "Ana", amount: 200, date: "2026-12-12" });
    await write("200 to Ana 2026-12-12");
    expect(await overview()).toMatchObject({ spent: 200, countedOnce: { total: 200 } });
    await cost(group, "Boat", 1200);
    await write("1200 boat 2026-12-10");
    await m.share("sharedcosts.payment.add.v1", { group, from: "Ben", to: "Me", amount: 300, date: "2026-12-14" });
    await write("300 refund from Ben 2026-12-14");
    expect(await overview()).toMatchObject({ spent: 500 });
  });
});

describe("currencies and what is missing", () => {
  it("never adds one currency to another", async () => {
    start({ bills: "EUR" });
    await m.spend("spending.limit.set.v1", { limit: 1000 });
    await write("100 tea");
    await bill("Films", 12.5, "2026-12-02");
    await cost(await flat("USD", ["Ana"], "New York"), "Museum", 50);
    await cost(await flat("EUR", ["Ana"], "Rome"), "Pizza", 30);
    const o = await overview();
    expect(o).toMatchObject({ currency: "INR", spent: 100, left: 900, notIncluded: [] });
    expect(o.otherCurrencies.map((x) => [x.currency, x.spent]).sort()).toEqual([["EUR", 27.5], ["USD", 25]]);
    expect(o.text).toContain("In euros, not in the sums above and not converted:\n- Paid bills that are not in Spending: €12.50 (Films €12.50)");
    expect(o.owed.balances).toEqual(expect.arrayContaining([{ currency: "USD", youOwe: 0, owedToYou: 25 }, { currency: "EUR", youOwe: 0, owedToYou: 15 }]));
  });
  it("writes a currency with the same sign by its code", async () => {
    start({ spending: "USD" });
    await write("5 tea");
    await cost(await flat("AUD", ["Ana"], "Perth"), "Boat", 90);
    expect((await overview()).text).toMatch(/shared costs that are not in Spending: (AUD|A\$) ?45/);
  });
  it("takes the currency the money is in when Spending was never used", async () => {
    start({ spending: "", bills: "EUR" });
    await bill("Films", 12.5, "2026-12-02");
    expect(await overview()).toMatchObject({ currency: "EUR", spent: 12.5, limit: null, otherCurrencies: [] });
    expect(m.hosts.spending.kv.size).toBe(0);
  });
  it("says what it could not read, and still answers", async () => {
    await write("100 tea");
    m.off.add("bills");
    m.off.add("shared:no");
    const o = await overview();
    expect(o).toMatchObject({ spent: 100, notIncluded: ["Bills: it is not installed here, turned off, or needs an update.", "Shared costs: Spending may not read it. Allow that under Spending in the Library."] });
    expect(o.text).toContain("Not in these sums:\n- Bills:");
  });
  it("changes nothing in any of the three", async () => {
    await bill("Rent", 25_000, "2026-12-01");
    await cost(await flat(), "Dinner", 800);
    await write("800 dinner 2026-12-10");
    const all = () => JSON.stringify(Object.values(m.hosts).map((h) => [...h.kv]));
    const before = all();
    await overview();
    expect(all()).toBe(before);
  });
});
