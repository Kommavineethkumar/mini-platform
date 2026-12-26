// Budgets: remembered by month, carried over, and said in words. The sums first, then the actions on a stand-in host.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Book, bookIn, readBook, withCurrency, writeBook } from "../src/book";
import { about, basisWords, crossedWords, paceWords, shortWords, spentWords, type Standing, standing, usualMonths } from "../src/budgets";
import { plainMoney } from "../src/money";
import { carriedInto, type Planned, planIn, scalePlanned, setPlan } from "../src/plans";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { mismatch } from "./schema";

const CASH = { code: "INR", scale: 2 }, say = (n: number): string => plainMoney(n, CASH);
const on = (date: string, amount: number, back = false) => ({ date, amount: amount * 100, ...(back ? { back: true as const } : {}) });

describe("a budget through the months", () => {
  it("keeps what earlier months had, once for a month that is changed twice", () => {
    const first = setPlan({}, 200, false, "2026-10"), second = setPlan(setPlan(first, 300, false, "2026-12"), 400, false, "2026-12");
    expect(second).toEqual({ limit: 400, past: [{ to: "2026-09", limit: null }, { to: "2026-11", limit: 200 }] });
    expect(["2026-09", "2026-10", "2026-11", "2026-12", "2027-05"].map((m) => planIn(second, m).limit)).toEqual([null, 200, 200, 400, 400]);
  });
  it("leaves nothing behind when a change is taken back in the same month, with what it carried", () => {
    const old: Planned = { limit: 500, carry: "2026-10" };
    expect(setPlan(setPlan(old, 700, true, "2026-12"), 500, true, "2026-12")).toEqual(old);
    expect(setPlan(setPlan(old, 500, false, "2026-12"), 500, true, "2026-12")).toEqual(old);
    expect(setPlan(setPlan({}, 500, true, "2026-12"), null, false, "2026-12")).toEqual({ limit: null });
    expect(setPlan(setPlan({ limit: 200 }, null, false, "2027-01"), 200, false, "2027-01")).toEqual({ limit: 200 });
  });
  it("one from before this was kept holds for every month", () => { expect(planIn({ limit: 200 }, "2020-01")).toEqual({ limit: 200 }); });
  it("carries over from the month it is turned on: months without entries, a change midway, refunds and what went over", () => {
    const spent: Record<string, number> = { "2026-08": 5, "2026-09": 250, "2026-11": -40 }, spentIn = (m: string): number => spent[m] ?? 0;
    let p = setPlan({ limit: 200 }, 200, true, "2026-09");
    expect(carriedInto(p, "2026-09", spentIn)).toBe(0);
    expect(carriedInto(p, "2026-10", spentIn)).toBe(-50);
    p = setPlan(p, 300, true, "2026-11");
    // October had 200 and no entries; November 300, with 40 more back than spent.
    expect([carriedInto(p, "2026-11", spentIn), carriedInto(p, "2026-12", spentIn)]).toEqual([150, 490]);
    // Turned off in December: December has nothing more, and November still has what it had.
    p = setPlan(p, 300, false, "2026-12");
    expect([carriedInto(p, "2026-11", spentIn), carriedInto(p, "2026-12", spentIn), carriedInto(p, "2027-02", spentIn)]).toEqual([150, 0, 0]);
    // On again later, it starts from there.
    expect(carriedInto(setPlan(p, 300, true, "2027-01"), "2027-02", spentIn)).toBe(300);
  });
  it("never says that something is spent of less than nothing", () => {
    const s = (carried: number) => ({ limit: 10000, carried: carried * 100, spent: 2000 });
    expect([s(0), s(-50), s(-100), s(-300)].map((x) => spentWords(x, say))).toEqual([`${say(2000)} of ${say(10000)}`, `${say(2000)} of ${say(5000)}`, `${say(2000)} spent`, `${say(2000)} spent`]);
  });
  it("goes with the currency, and back to a scale only when every amount can be written in it", () => {
    const p: Planned = { limit: 200, carry: "2026-10", past: [{ to: "2026-09", limit: null }, { to: "2026-11", limit: 105, carry: "2026-10" }] };
    expect(scalePlanned(p, 10)).toEqual({ limit: 2000, carry: "2026-10", past: [{ to: "2026-09", limit: null }, { to: "2026-11", limit: 1050, carry: "2026-10" }] });
    expect(scalePlanned(p, 0.1)).toBeNull();
    const book = readBook({ currency: "INR", scale: 2, limit: 500, past: [{ to: "2026-11", limit: 300 }], categories: [{ id: "food", name: "Food", ...p }] }, "EUR"), kwd = withCurrency(book, "KWD");
    expect([kwd.limit, kwd.past?.[0]?.limit, kwd.categories[0]?.past?.[1]?.limit]).toEqual([5000, 3000, 1050]);
  });
  it("reads back what was written, and leaves out what cannot be read", () => {
    const kept = { id: "food", name: "Food", limit: 200, carry: "2026-10", past: [{ to: "2026-09", limit: null }] };
    const b = readBook({ v: 1, currency: "INR", scale: 2, limit: 9, past: [{ to: "2026-08", limit: 7 }], categories: [kept] }, "EUR");
    expect(readBook(JSON.parse(JSON.stringify(writeBook(b))), "EUR")).toEqual(b);
    expect(b.categories[0]).toEqual(kept);
    expect(bookIn(b, "2026-08")).toMatchObject({ limit: 7 });
    expect(bookIn(b, "2026-09").categories[0]).not.toHaveProperty("limit");
    const odd = readBook({ currency: "INR", categories: [{ id: "food", name: "Food", carry: "2026-10", past: [5, { to: "x", limit: 1 }, { to: "2026-09", limit: -1 }, { to: "2026-08", limit: 3 }, { to: "2026-07", limit: 4 }] }] }, "EUR") as Book;
    expect(odd.categories[0]).toEqual({ id: "food", name: "Food", past: [{ to: "2026-08", limit: 3 }] });
  });
});

describe("how a budget stands", () => {
  const stand = (entries: ReturnType<typeof on>[], limit: number, today: string, carried = 0, month = "2026-12"): Standing => standing(entries, limit * 100, carried * 100, month, today);
  const words = (s: Standing, month = "2026-12"): string => paceWords(s, month, CASH, say);
  const daily = (days: number, amount: number) => Array.from({ length: days }, (_, i) => on(`2026-12-${String(i + 1).padStart(2, "0")}`, amount));
  it("does not take one rent for a rate", () => {
    const rent = stand([on("2026-12-01", 15000)], 20000, "2026-12-01");
    expect([rent.state, rent.projected]).toEqual(["within", null]);
    // Rent and a few small things: the rent counts once.
    expect(stand([on("2026-12-01", 15000), on("2026-12-03", 200), on("2026-12-06", 200), on("2026-12-09", 200)], 20000, "2026-12-10")).toMatchObject({ state: "pace", projected: 1686000 });
  });
  it("takes several large payments beside many small ones for what they are", () => {
    const month = [on("2026-12-01", 15000), on("2026-12-02", 9000), ...daily(10, 200)];
    expect(stand(month, 32000, "2026-12-10")).toMatchObject({ state: "pace", projected: 3020000 });
    // Money back lowers the rate.
    expect(stand([...daily(10, 200), on("2026-12-09", 1000, true)], 5000, "2026-12-10").projected).toBe(310000);
  });
  it("says ahead only with enough to go by, and what it comes to", () => {
    expect(stand(daily(3, 500), 5000, "2026-12-03").state).toBe("within");
    const s = stand(daily(10, 300), 5000, "2026-12-10");
    expect([s.state, words(s)]).toEqual(["ahead", "Ahead of pace: at this rate about ₹9,300 by the 31st"]);
    expect(words(stand(daily(10, 100), 5000, "2026-12-10"))).toBe("On pace");
    // Two payments on one day, or money back, are no three days.
    expect(stand([on("2026-12-02", 900), on("2026-12-02", 900), on("2026-12-08", 900), on("2026-12-09", 50, true)], 3000, "2026-12-10").projected).toBeNull();
  });
  it("counts what is written down for a later day once", () => {
    expect(stand([...daily(10, 100), on("2026-12-28", 400)], 5000, "2026-12-10").projected).toBe(350000);
  });
  it("is nearly used, used up and over, but not when what is left lasts to the end of the month", () => {
    expect(stand([on("2026-12-05", 950)], 1000, "2026-12-20").state).toBe("nearly");
    expect(stand(daily(30, 31), 1000, "2026-12-30").state).toBe("pace");
    expect(stand([on("2026-12-05", 1000)], 1000, "2026-12-20").state).toBe("used");
    expect(shortWords(stand([on("2026-12-05", 1400)], 1000, "2026-12-20"), say)).toBe("₹400 over");
    expect(shortWords(stand([on("2026-12-05", 950)], 1000, "2026-12-20"), say)).toBe("Nearly used, ₹50 left");
  });
  it("counts what moved in, also when that is more than the budget itself", () => {
    expect(stand([on("2026-12-05", 1100)], 1000, "2026-12-20", 450).state).toBe("within");
    expect(stand([], 1000, "2026-12-20", -1200).state).toBe("over");
    expect(stand([], 1000, "2026-12-20", -1000).state).toBe("used");
  });
  it("says how a month that is over ended, and that one to come is planned", () => {
    expect([stand([on("2026-11-05", 990)], 1000, "2026-12-20", 0, "2026-11").state, stand([on("2026-11-05", 1100)], 1000, "2026-12-20", 0, "2026-11").state]).toEqual(["kept", "over"]);
    expect(words(stand([on("2027-01-05", 300)], 1000, "2026-12-20", 0, "2027-01"), "2027-01")).toBe("Planned, with ₹300 written down already");
    expect(words({ ...stand(daily(9, 300), 2000, "2026-12-09"), state: "ahead" }, "2027-02")).toMatch(/by the 28th$/);
  });
  it("says where the budget comes from", () => {
    const from = (carried: number, month = "2026-12"): string => basisWords(300000, carried * 100, true, month, "2026-12-20", say);
    expect([from(450), from(-200), from(0), from(0, "2027-01")]).toEqual(["₹3,000 a month + ₹450 from November", "₹3,000 a month, less ₹200 that November went over", "₹3,000 a month", "₹3,000 a month, plus what is left in December"]);
  });
  it("speaks up only when an entry takes it further", () => {
    const at = (n: number): Standing => stand([on("2026-12-05", n)], 1000, "2026-12-20");
    expect([crossedWords("Food", at(500), at(800), say), crossedWords("Food", at(500), at(950), say), crossedWords("Food", at(950), at(960), say), crossedWords("Food", at(960), at(1000), say), crossedWords("Food", at(1000), at(1200), say), crossedWords("Food", at(1200), at(1300), say)])
      .toEqual([null, "Food is nearly used, ₹50 left.", null, "Food is used up.", "Food is now ₹200 over.", null]);
  });
  it("suggests from the full months there are", () => {
    expect(usualMonths(["2026-12", "2026-11", "2025-01"], "2026-12-20")).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(usualMonths(["2026-12", "2026-11"], "2026-12-20")).toEqual(["2026-11"]);
    expect(usualMonths([], "2026-12-20")).toEqual([]);
    expect([523417, 1234000, 87400, 130].map((n) => about(n, CASH))).toEqual([520000, 1200000, 87000, 100]);
    expect(about(40, { code: "JPY", scale: 0 })).toBe(40);
  });
});

describe("the actions", () => {
  let host: TestHost, restore: () => void;
  const at = (y: number, m: number, d: number): void => { host.clock.set(new Date(y, m - 1, d, 10)); };
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 9, 5, 10), kv: { book: { v: 1, currency: "INR", scale: 2 } } }); restore = host.clock.install(); });
  afterEach(() => restore());
  async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
    const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
    expect(mismatch(JSON.parse(JSON.stringify(out)), manifest.actions.find((a) => a.id === action)?.output), action).toBeNull();
    return out;
  }
  const no = (action: keyof Actions & string, input: unknown): Promise<string> => host.run(worker, action, input as never).then(() => "it went through", (e: Error) => e.message);
  const book = (): unknown => JSON.parse(JSON.stringify(host.kv.get("book")));

  it("carries over month by month, says so in words, and leaves a past month as it was", async () => {
    expect((await run("spending.limit.set.v1", { category: "Food", limit: 3000, carryOver: true })).message).toBe("A budget of ₹3,000 a month for Food. What is left at the end of a month moves into the next one.");
    await run("spending.add.v1", { text: "2550 groceries" });
    at(2026, 12, 20);
    await run("spending.limit.set.v1", { category: "Food", limit: 4000 });
    await run("spending.add.v1", { text: "500 groceries" });
    const now = await run("spending.budgets.v1", {});
    // October left 450, and November, with nothing written down, all of its 3,000.
    expect(now.budgets).toMatchObject([{ category: "Food", limit: 4000, carried: 3450, spent: 500, left: 6950, carryOver: true, carriesSince: "2026-10", basis: "₹4,000 a month + ₹3,450 from November" }]);
    expect(now.text).toBe("Budgets for December:\n- Food: ₹6,950 left of ₹7,450. On pace. ₹4,000 a month + ₹3,450 from November.");
    expect((await run("spending.budgets.v1", { month: "2026-10" })).budgets).toMatchObject([{ limit: 3000, carried: 0, left: 450, state: "kept" }]);
    expect((await run("spending.budgets.v1", { month: "2026-09" })).budgets).toEqual([]);
    expect(await run("spending.budgets.v1", { month: "2027-01" })).toMatchObject({ when: "future", budgets: [{ carried: 0, state: "planned", basis: "₹4,000 a month, plus what is left in December" }] });
    // The month says the same.
    expect((await run("spending.month.v1", {})).byCategory).toEqual([{ name: "Food", total: 500, count: 1, limit: 4000, carried: 3450, state: "pace" }]);
    expect((await run("spending.month.v1", { month: "2026-10" })).byCategory).toMatchObject([{ limit: 3000, state: "kept" }]);
    expect(await no("spending.budgets.v1", { month: "May" })).toBe("month must be written like 2026-12.");
  });
  it("puts a budget back with what it carried, and not over a later change", async () => {
    await run("spending.limit.set.v1", { category: "Food", limit: 3000, carryOver: true });
    at(2026, 12, 20);
    const before = book();
    for (const input of [{ category: "Food", limit: null }, { category: "Food", limit: 100 }, { category: "Food", carryOver: false }, { category: "Food", limit: 50, carryOver: false }, { limit: 9000 }]) {
      const { undo } = await run("spending.limit.set.v1", input);
      expect(book()).not.toEqual(before);
      await run("spending.limit.set.v1", undo.input as { limit: number });
      expect(book(), JSON.stringify(input)).toEqual(before);
    }
    const { undo } = await run("spending.limit.set.v1", { category: "Food", limit: 100 });
    await run("spending.limit.set.v1", { category: "Food", limit: 200 });
    expect(await no("spending.limit.set.v1", undo.input)).toBe("The budget was changed again since, so it was left as it is.");
  });
  it.each([
    [{}, "limit must be a number above 0, or null to have no budget."],
    [{ limit: 5, carryOver: true }, "Only the budget of a category carries over. Give the category too."],
    [{ limit: null, category: "Food", carryOver: true }, "Without a budget there is nothing to carry over."],
    [{ category: "Food", carryOver: true }, "Food has no budget yet. Give its limit too."],
    [{ category: "Food", limit: 5, carryOver: "yes" }, "carryOver must be true or false."],
  ])("refuses %j", async (input, message) => { expect(await no("spending.limit.set.v1", input)).toBe(message); });
  it("says when a new entry takes a budget further, the category's before the month's", async () => {
    await run("spending.limit.set.v1", { category: "Food", limit: 1000 });
    await run("spending.limit.set.v1", { limit: 1500 });
    expect((await run("spending.add.v1", { text: "500 groceries" })).budget).toBeUndefined();
    expect((await run("spending.add.v1", { text: "450 groceries" })).message).toBe("Added ₹450 for groceries to Food. The Food budget is nearly used, ₹50 left.");
    expect((await run("spending.add.v1", { text: "150 groceries" })).budget).toBe("The Food budget is now ₹100 over.");
    expect((await run("spending.add.v1", { text: "800 shoes" })).budget).toBe("The budget for October is now ₹400 over.");
    expect((await run("spending.add.v1", { text: "800 groceries 2026-09-12" })).budget).toBeUndefined();
  });
  it("suggests what is usually spent, and lists what has no budget", async () => {
    at(2026, 12, 20);
    for (const t of ["900 groceries 2026-09-10", "600 groceries 2026-11-10", "300 shoes 2026-12-02"]) await run("spending.add.v1", { text: t });
    const r = await run("spending.budgets.v1", {});
    expect(r).toMatchObject({ whole: null, budgets: [], usualFrom: 3, usual: 500, text: "There are no budgets for December.", without: [{ category: "Shopping", spent: 300, count: 1, usual: null }, { category: "Food", spent: 0, count: 0, usual: 500 }] });
  });
});
