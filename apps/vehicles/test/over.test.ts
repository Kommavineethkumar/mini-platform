import { describe, expect, it } from "vitest";
import { bookOf, economyText, type Fill, readVehicle, type Vehicle, type Work } from "../src/core";
import { comparedWords, entriesIn, EVERY, lineWords, placed, slotWords, spanOf, spanSentence, yearsOf } from "../src/over";
import { costsOut } from "../src/overAnswer";
import { toKept } from "../src/money";

const TODAY = "2026-03-20", car = readVehicle({ id: "car:1", name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR", at: 1 }) as Vehicle;
let n = 0;
const fill = (day: string, odometer: number, amount: number, cost?: number, x: Partial<Fill> = {}): Fill => ({ v: 1, id: `fill:1:${++n}`, day, odometer, amount, full: true, at: n, ...(cost === undefined ? {} : { cost: toKept(cost) }), ...x });
const work = (what: string, day: string, cost?: number, odometer?: number): Work => ({ v: 1, id: `work:1:${++n}`, what, day, at: n, ...(cost === undefined ? {} : { cost: toKept(cost) }), ...(odometer === undefined ? {} : { odometer }) });
const book = (fills: Fill[], works: Work[] = []) => bookOf(car, fills, works, [], TODAY);
const say = (c: number) => `₹${c / 1000}`;

describe("a year", () => {
  const b = book([fill("2025-01-05", 1000, 30, 3000), fill("2025-12-20", 1600, 30, 3000), fill("2026-01-10", 2200, 40, 4000), fill("2026-03-02", 2800, 30, 3300)], [work("Service", "2026-03-04", 5000), work("Tyres", "2025-03-01", 9000)]);
  it("adds up fuel and work by month, and marks the months still to come", () => {
    const s = spanOf(b, "2026", TODAY);
    expect(s.slots).toHaveLength(12);
    expect(s.slots[2]).toEqual({ key: "2026-03", fuel: toKept(3300), work: toKept(5000), fills: 1, works: 1, without: 0 });
    expect(s.slots[1]).toMatchObject({ fuel: 0, work: 0 }); expect(s.slots[1]?.ahead).toBeUndefined(); expect(s.slots[3]?.ahead).toBe(true);
    expect([s.fuel, s.work, s.all]).toEqual([7300, 5000, 12300].map(toKept));
  });
  it("counts the way from the last number before the year, and weighs each full tank by how far it went", () => {
    const s = spanOf(b, "2026", TODAY);
    expect(s.distance).toBe(1200);
    // 600 km on 40 litres and 600 km on 30.
    expect(s.economy).toBeCloseTo(1200 / 70, 1);
    expect(s.price).toBe(toKept(104.29)); expect(s.perDistance).toBe(toKept(10.25));
  });
  it("says the same distance for a litre on the page, in the sentence and over all years", () => {
    const one = book([fill("2026-01-05", 1000, 30), fill("2026-01-20", 1500, 33.008)]), all = spanOf(one, EVERY, TODAY);
    expect(one.summary).toContain("15.1 km/L");
    expect([one.economy, all.economy, one.fills[0]?.economy].map((e) => economyText(e ?? 0, one.vehicle))).toEqual(["15.1 km/L", "15.1 km/L", "15.1 km/L"]);
  });
  it("compares with the same days of the year before, only when both are known whole", () => {
    // By 20 March 2025: 3,000 on fuel and 9,000 on tyres.
    expect(spanOf(b, "2026", TODAY).compared).toEqual({ before: "2025", more: toKept(300), soFar: true });
    expect(spanOf(b, "2025", TODAY).compared).toBeUndefined();
    expect(spanOf(book([fill("2025-02-05", 1000, 30, 3000), fill("2026-01-10", 2200, 40, 4000)]), "2026", TODAY).compared).toBeUndefined();
    expect(spanOf(book([fill("2025-01-05", 1000, 30), fill("2026-01-10", 2200, 40, 4000)]), "2026", TODAY).compared).toBeUndefined();
  });
  it("leaves out what cannot be known", () => {
    const s = spanOf(book([fill("2026-01-10", 2200, 40)]), "2026", TODAY);
    expect([s.distance, s.economy, s.price, s.perDistance]).toEqual([undefined, undefined, undefined, undefined]);
    expect([s.all, s.without]).toEqual([0, 1]);
    // A missing cost would make each km look cheaper than it was.
    expect(spanOf(book([fill("2026-01-10", 2200, 40, 4000), fill("2026-01-20", 2600, 30), fill("2026-02-01", 3000, 30, 3000)]), "2026", TODAY).perDistance).toBeUndefined();
  });
  it("does not count the way from a number long before the year", () => {
    expect(spanOf(book([fill("2025-06-01", 1000, 30), fill("2026-02-01", 5000, 30), fill("2026-03-01", 5400, 30)]), "2026", TODAY).distance).toBe(400);
  });
});

describe("all years", () => {
  it("has a bar for each year, also the one nothing was written in, and leaves long gaps out", () => {
    const b = book([fill("2023-05-01", 100, 10, 1000), fill("2026-01-10", 2200, 40, 4000)]);
    expect(yearsOf(b)).toEqual(["2026", "2023"]);
    expect(spanOf(b, EVERY, TODAY).slots.map((s) => [s.key, s.fuel])).toEqual([["2023", toKept(1000)], ["2024", 0], ["2025", 0], ["2026", toKept(4000)]]);
    expect(spanOf(book([fill("1998-05-01", 100, 10), fill("2026-01-10", 2200, 40)]), EVERY, TODAY).slots.map((s) => s.key)).toEqual(["1998", "2026"]);
  });
  it("is empty without entries", () => { expect(spanOf(book([]), EVERY, TODAY)).toMatchObject({ slots: [], all: 0, economies: [], prices: [] }); });
});

describe("in words", () => {
  const b = book([fill("2026-01-10", 1000, 30, 3000), fill("2026-02-10", 1540, 30, 3300), fill("2026-03-10", 1990, 30, 3150)], [work("Service", "2026-03-04")]);
  it("says a month, a comparison and a line", () => {
    expect(slotWords({ fuel: 3000, work: 5000, without: 1 }, b.vehicle, say)).toBe("₹3 on fuel, ₹5 on work, 1 with no cost");
    expect(comparedWords({ before: "2025", more: -2000, soFar: true }, say)).toBe("₹2 less than by this day in 2025");
    expect(comparedWords({ before: "2024", more: 0, soFar: false }, say)).toBe("The same as in 2024");
    const { prices, economies } = spanOf(b, "2026", TODAY);
    expect(lineWords(prices, TODAY, say)).toBe("₹105 last time. Lowest ₹100 on 10 Jan, highest ₹110 on 10 Feb.");
    expect(lineWords(economies, TODAY, String)).toBeNull();
    expect(lineWords(prices.map((p) => ({ ...p, value: 100000 })), TODAY, say)).toBe("₹100 every time.");
  });
  it("answers in a sentence, for a year with nothing too", () => {
    const s = spanOf(b, "2026", TODAY);
    expect(spanSentence("Swift", s, b.vehicle, say)).toBe("Swift cost ₹9450 in 2026: ₹9450 on fuel, 1 with no cost. It went 16.5 km/L.");
    expect(costsOut(b, 2020, TODAY)).toMatchObject({ answer: "Nothing is written down about Swift in 2020.", total: 0, parts: [], year: 2020, years: [2026] });
    expect(() => costsOut(b, "26", TODAY)).toThrow("four digits");
  });
  it("finds the entries of a month, and places points by their day", () => {
    expect(entriesIn(b, "2026-03")).toMatchObject({ fills: [{ day: "2026-03-10" }], works: [{ what: "Service" }] });
    const at = placed(spanOf(b, "2026", TODAY).prices);
    expect(at.map((p) => p.y)).toEqual([0, 1, 0.5]); expect(at[1]?.x).toBeCloseTo(31 / 59);
    expect(placed([{ id: "a", day: TODAY, value: 1 }])).toEqual([{ id: "a", x: 0.5, y: 0.5 }]);
  });
});
