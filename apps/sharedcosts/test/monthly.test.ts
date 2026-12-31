import { describe, expect, it } from "vitest";
import { type Cost, readEntry } from "../src/group";
import { comesOn, comingUp, nextOf } from "../src/monthly";

const cost = (date: string, more: Partial<Cost> = {}): Cost => ({ id: "g_1.rent", date, at: 5, what: "Rent", amount: 90_000, paid: [["me", 90_000]], split: "equally", of: [["me", 1], ["p", 1]], monthly: Number(date.slice(8)), ...more });
/** The costs that follow, one from the other. */
const chain = (first: Cost, n: number): Cost[] => { const out = [first]; for (let i = 0; i < n; i++) out.push({ ...nextOf(out[i] as Cost, []), at: 5 } as Cost); return out; };

describe("the next of a monthly cost", () => {
  it("comes on the same day, and on the last one of a shorter month without moving for good", () => {
    expect(chain(cost("2026-11-01"), 3).map((c) => c.date)).toEqual(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
    expect(chain(cost("2026-12-31"), 4).map((c) => c.date)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect([comesOn("2027-02-28", 31), comesOn("2027-02-27", 31), comesOn("2027-02-28")]).toEqual([31, 27, 28]);
  });
  it("is the same cost whoever makes it, without what belongs to the last one", () => {
    const said = { by: { id: "u1", name: "Asha" }, question: { by: "u2" }, spent: { amount: 1, date: "2026-11-01", what: "Rent" } };
    expect(nextOf(cost("2026-11-01", said), [])).toEqual({ ...cost("2026-12-01"), id: "g_1.rent-202612", monthly: 1, at: 5 });
    expect(nextOf(cost("2026-11-01", { monthly: undefined }), [])).toBeNull();
  });
  it("follows the month a cost stands for, also when it was paid a little early or late", () => {
    const early = { ...(chain(cost("2026-11-01"), 1)[1] as Cost), date: "2026-11-29", monthly: 29 };
    expect(nextOf(early, [])).toMatchObject({ id: "g_1.rent-202701", date: "2027-01-29" });
  });
  it("is due only after the last of its kind, and not at all once that one says so", () => {
    const [a, b, c] = chain(cost("2026-10-01"), 2) as [Cost, Cost, Cost], other = cost("2026-12-05", { id: "g_1.net" });
    expect([...comingUp([c, other, b, a])]).toEqual([["g_1.rent-202612", "2027-01-01"], ["g_1.net", "2027-01-05"]]);
    // One left out in between stays left out.
    expect([...comingUp([c, a])]).toEqual([["g_1.rent-202612", "2027-01-01"]]);
    expect([...comingUp([{ ...c, monthly: undefined }, b, a])]).toEqual([]);
  });
});

it("is read with care", () => {
  const people = [{ id: "me", name: "Me" }, { id: "p", name: "Ana" }], read = (monthly: unknown) => (readEntry({ ...cost("2026-11-01"), monthly }, people) as Cost).monthly;
  expect([31, 0, 32, 1.5, "1", undefined].map(read)).toEqual([31, undefined, undefined, undefined, undefined, undefined]);
});
