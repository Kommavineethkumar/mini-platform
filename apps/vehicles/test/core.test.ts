import { describe, expect, it } from "vitest";
import { bookOf, checkOdometer, dueOf, type Fill, figures, findVehicle, numberText, type Paper, paperRows, rateOf, readAmount, readFill, readNumber, readOdometer, readPaper, readVehicle, readWork, type Vehicle, type Work } from "../src/core";
import { odometerHint } from "../src/known";

const TODAY = "2026-12-24";
const car: Vehicle = { v: 1, id: "car:a", name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR", at: 1 };
let at = 0;
const fill = (odometer: number, amount: number, x: Partial<Fill> = {}): Fill => ({ v: 1, id: `fill:a:${++at}`, day: "2026-12-01", odometer, amount, full: true, at, ...x });
const paper = (x: Partial<Paper>): Paper => ({ v: 1, id: `paper:a:${++at}`, what: "Insurance", at, ...x });
const work = (x: Partial<Work>): Work => ({ v: 1, id: `work:a:${++at}`, what: "Service", day: "2026-12-01", at, ...x });

describe("numbers", () => {
  it("reads what people type", () => {
    expect(["23410", "23,410", "1,23,456", "35.2", "35,2", "35,25", " 1 200 ", "35.125", ".5"].map(readNumber)).toEqual([23410, 23410, 123456, 35.2, 35.2, 35.25, 1200, 35.125, 0.5]);
    expect(["", "abc", "-5", "1,2,3", "12 l", "1.2.3"].map(readNumber)).toEqual([null, null, null, null, null, null]);
  });
  it("reads an odometer and an amount as they are written in other countries", () => {
    expect(["23.410", "1.234.567", "12.345,6", "23,410", "12345.678", "1.500", "900,5", "0.250"].map((t) => readOdometer(t))).toEqual([23410, 1234567, 12345.6, 23410, 12345.678, 1500, 900.5, 0.25]);
    expect(["35,125", "35.125", "1.040,5", "1,040.5", "40,5", ",5"].map((t) => readAmount(t))).toEqual([35.125, 35.125, 1040.5, 1040.5, 40.5, 0.5]);
    expect(["12.34.567,1", "1.23,4.5", "12.", "1,,5", "1..5"].flatMap((t) => [readOdometer(t), readAmount(t)]).filter((n) => n !== null)).toEqual([1234567.1, 1234567.1]);
  });
  it("writes every decimal that was typed, and groups as in India beside rupees", () => {
    expect([numberText(1234567.125), numberText(1234567.5, "INR"), numberText(0), numberText(100000, "INR")]).toEqual(["1,234,567.125", "12,34,567.5", "0", "1,00,000"]);
  });
  it("rounds a rate to the currency's own smallest part", () => {
    expect([rateOf(1_000_000, 3, "INR"), rateOf(1_000_000, 3, "JPY"), rateOf(1_000_000, 3, "KWD")]).toEqual([333_330, 333_000, 333_333]);
  });
});

describe("how far it goes", () => {
  it("is not known from one fill-up, nor from two that were not full", () => {
    expect(figures([], "INR")).toEqual({ each: new Map() });
    expect(figures([fill(1000, 30)], "INR").economy).toBeUndefined();
    expect(figures([fill(1000, 30, { full: false }), fill(1400, 20, { full: false })], "INR").economy).toBeUndefined();
    expect(figures([fill(1000, 30, { full: false }), fill(1400, 20)], "INR").economy).toBeUndefined();
  });
  it("counts what went in after a full tank, up to and with the next", () => {
    const last = fill(1600, 30, { cost: 3_000_000 }), half = fill(1300, 10, { full: false, cost: 1_000_000 });
    const f = figures([last, fill(1000, 99, { cost: 9_000_000 }), half], "INR");
    expect(f.each.get(last.id)).toBe(15);
    expect(f.each.has(half.id)).toBe(false);
    expect([f.economy, f.perDistance]).toEqual([15, 6670]);
  });
  it("weighs stretches by their distance, not one number each", () => {
    expect(figures([fill(0, 5), fill(100, 10), fill(1000, 45)], "INR").economy).toBeCloseTo(1000 / 55);
  });
  it("starts again after a fill-up that was left out, and goes on from there", () => {
    const f = figures([fill(1000, 30), fill(2000, 30, { missed: true }), fill(2300, 20)], "INR");
    expect([f.each.size, f.economy]).toEqual([1, 15]);
  });
  it("says nothing about cost for a stretch with a cost left out", () => {
    const f = figures([fill(0, 5), fill(150, 10), fill(300, 10, { cost: 900_000 })], "INR");
    expect([f.economy, f.perDistance]).toEqual([15, 6000]);
    expect(figures([fill(0, 5), fill(150, 10)], "INR").perDistance).toBeUndefined();
  });
  it("gives no figure for two full tanks at the same number", () => { expect(figures([fill(1000, 30), fill(1000, 2)], "INR").economy).toBeUndefined(); });
  it("free charging costs nothing for each km, which is known", () => { expect(figures([fill(0, 5, { cost: 0 }), fill(60, 10, { cost: 0 })], "INR").perDistance).toBe(0); });
});

describe("the odometer", () => {
  const fills = [fill(1000, 30, { day: "2026-11-01" }), fill(2000, 30, { day: "2026-12-01" })];
  const check = (odometer: number, day: string, works: Work[] = []) => () => checkOdometer({ id: "x", day, odometer }, fills, works, car, TODAY);
  it("only goes up", () => {
    expect(check(1500, "2026-11-15")).not.toThrow();
    expect(check(1900, TODAY)).toThrow("The odometer already showed 2,000 km on 1 Dec. Check the number or the date.");
    expect(check(2500, "2026-11-15")).toThrow("The odometer showed only 2,000 km on 1 Dec.");
    expect(check(1500, "2026-12-01")).not.toThrow();
  });
  it("looks at work done too, and never at the entry being changed", () => {
    expect(check(2100, TODAY, [work({ odometer: 2200 })])).toThrow("2,200 km");
    const [, last] = fills;
    expect(() => checkOdometer({ id: last?.id ?? "", day: "2026-12-01", odometer: 1200 }, fills, [], car, TODAY)).not.toThrow();
  });
});

describe("what runs out", () => {
  const text = (p: Partial<Paper>, odometer?: number) => { const d = dueOf(paper(p), odometer, TODAY, car); return `${d.state}: ${d.text}`; };
  it("says the days left, and when", () => {
    expect(["2027-01-05", "2026-12-25", TODAY, "2026-12-23", "2026-12-21", "2027-01-23", "2027-01-24"].map((until) => text({ until }))).toEqual([
      "soon: 12 days left · 5 Jan", "soon: Tomorrow · 25 Dec", "soon: Today · 24 Dec", "over: Yesterday · 23 Dec", "over: 3 days ago · 21 Dec", "soon: 30 days left · 23 Jan", "later: 31 days left · 24 Jan"]);
  });
  it("counts over a leap day", () => { expect(dueOf(paper({ until: "2028-03-01" }), undefined, "2028-02-28", car).days).toBe(2); });
  it("goes by the odometer, and claims nothing when it is not known", () => {
    expect([text({ atOdometer: 30000 }), text({ atOdometer: 30000 }, 27000), text({ atOdometer: 30000 }, 29500.5), text({ atOdometer: 30000 }, 30000), text({ atOdometer: 30000 }, 30120)]).toEqual([
      "later: at 30,000 km", "later: 3,000 km left · at 30,000 km", "soon: 499.5 km left · at 30,000 km", "over: Reached · at 30,000 km", "over: 120 km ago · at 30,000 km"]);
  });
  it("is due by whichever comes first", () => { expect(text({ until: "2027-10-01", atOdometer: 30000 }, 30001)).toMatch(/^over: 281 days left/); });
  it("says when the odometer is likely to get there, from how far it went in a year", () => {
    const due = (fills: Fill[], p: Partial<Paper>) => bookOf(car, fills, [], [paper(p)], TODAY).papers[0]?.text;
    // 1,000 km in 50 days: 3,000 more take 150 days from the last number, which was on 14 December.
    const driven = [fill(26000, 30, { day: "2026-10-25" }), fill(27000, 30, { day: "2026-12-14" })];
    expect(due(driven, { atOdometer: 30000 })).toBe("3,000 km left · likely in May 2027 · at 30,000 km");
    expect(due(driven, { atOdometer: 27300 })).toBe("300 km left · likely this month · at 27,300 km"); expect(due(driven, { atOdometer: 27100 })).toBe("100 km left · likely by now · at 27,100 km");
    // Its last day comes first, too few days to tell, a number of long ago, years away, and one that was reached.
    expect(due(driven, { atOdometer: 30000, until: "2027-03-01" })).toBe("67 days left · 1 Mar · 3,000 km left · at 30,000 km");
    expect(due([fill(26000, 30, { day: "2026-12-01" }), fill(27000, 30, { day: "2026-12-14" })], { atOdometer: 30000 })).toBe("3,000 km left · at 30,000 km");
    expect(due([fill(2000, 30, { day: "2024-12-01" }), fill(27000, 30, { day: "2026-12-14" })], { atOdometer: 30000 })).toBe("3,000 km left · at 30,000 km");
    expect(due(driven, { atOdometer: 90000 })).toBe("63,000 km left · at 90,000 km"); expect(due(driven, { atOdometer: 26500 })).toBe("500 km ago · at 26,500 km");
  });
  it("puts what is next first", () => {
    const rows = paperRows([paper({ what: "Licence", until: "2030-01-01" }), paper({ what: "Service", atOdometer: 30000 }), paper({ what: "Tax", until: "2027-01-10" }), paper({ what: "Check", until: "2026-12-01" })], 29800, TODAY, car);
    expect(rows.map((r) => r.what)).toEqual(["Check", "Tax", "Service", "Licence"]);
  });
});

describe("one vehicle's answer", () => {
  it("leaves out what is not known", () => {
    const b = bookOf(car, [], [], [], TODAY);
    expect(b).toEqual({ vehicle: { id: "car:a", name: "Swift", kind: "car", distance: "km", fuel: "l", currency: "INR" }, summary: "Swift: nothing worked out yet", fills: [], works: [], papers: [] });
  });
  it("says the figures in one sentence, newest entries first", () => {
    const b = bookOf(car, [fill(1000, 30, { day: "2026-11-01", cost: 3_000_000 }), fill(1450, 25, { cost: 2_600_000 })], [work({ odometer: 1500, cost: 123_456_000 })], [], TODAY);
    expect(b.summary).toBe("Swift: 18 km/L, ₹5.78 per km, odometer at 1,500 km");
    expect(b.fills.map((f) => f.text)).toEqual(["25 L, ₹2,600, at 1,450 km", "30 L, ₹3,000, at 1,000 km"]);
    expect(b.works[0]?.text).toBe("Service, 1 Dec, at 1,500 km, ₹1,23,456");
  });
  it("speaks miles and gallons, or kWh, by choice", () => {
    const f = [fill(1000, 10), fill(1400, 10)];
    expect(bookOf({ ...car, distance: "mi", fuel: "gal", currency: "USD" }, f, [], [], TODAY).summary).toBe("Swift: 40 mi/gal, odometer at 1,400 miles");
    expect(bookOf({ ...car, fuel: "kwh" }, f, [], [], TODAY).summary).toContain("40 km/kWh");
  });
  it("answers for ten years of fill-ups at once", () => {
    const many = Array.from({ length: 1500 }, (_, i) => fill(i * 400, 25, { cost: 2_500_000 })), began = performance.now();
    expect(bookOf(car, many, [], [], TODAY).economy).toBe(16);
    expect(performance.now() - began).toBeLessThan(500);
  });
});

describe("what is stored", () => {
  it("passes over what is not one of ours", () => {
    for (const junk of [null, 5, "x", [], {}, { id: "a" }]) expect([readVehicle(junk), readFill(junk), readWork(junk), readPaper(junk)]).toEqual([null, null, null, null]);
    expect(readFill({ ...fill(1, 1), day: "2027-02-29" })).toBeNull();
    expect(readFill({ ...fill(1, 1), amount: Number.NaN })).toBeNull();
    expect(readPaper(paper({}))).toBeNull();
    expect(readVehicle({ ...car, currency: "XX" })).toBeNull();
  });
});

describe("under the odometer of a new fill-up", () => {
  const hint = (fills: Fill[], at: number, amount: number, x = { full: true, missed: false }) => odometerHint(at, amount, x, bookOf(car, fills, [], [], TODAY));
  const part = [fill(1000, 30, { day: "2026-11-01" }), fill(1200, 10, { day: "2026-11-10", full: false })];
  it("counts what went in between two full tanks, as the list does once it is added", () => {
    expect(hint(part, 1600, 20)).toBe("400 km since last time, 20 km/L");
    expect(bookOf(car, [...part, fill(1600, 20)], [], [], TODAY).fills[0]?.economyText).toBe("20 km/L");
    expect(hint([fill(1000, 30)], 1500, 25)).toBe("500 km since last time, 20 km/L");
  });
  it("claims nothing after a fill-up that was left out, or for one that is not full", () => {
    expect(hint([...part, fill(1300, 10, { full: false, missed: true })], 1600, 20)).toBe("300 km since last time");
    expect(hint(part, 1600, 20, { full: false, missed: false })).toBe("400 km since last time"); expect(hint(part, 1600, 20, { full: true, missed: true })).toBe("400 km since last time");
  });
});

describe("finding a vehicle", () => {
  const two = [car, { ...car, id: "car:b", name: "Activa" }, { ...car, id: "car:c", name: "Activa old" }];
  it("needs no name for the only one, and names them when there are several", () => {
    expect(findVehicle([car], undefined).name).toBe("Swift");
    expect(() => findVehicle(two, undefined)).toThrow("Say which one: Swift, Activa, Activa old.");
    expect(() => findVehicle([], "x")).toThrow("There is no vehicle yet");
  });
  it("takes an id, the whole name, or a part that fits one", () => {
    expect([findVehicle(two, "car:b").name, findVehicle(two, " activa ").name, findVehicle(two, "swi").name]).toEqual(["Activa", "Activa", "Swift"]);
    expect(() => findVehicle(two, "act")).toThrow("Several fit: Activa, Activa old.");
    expect(() => findVehicle(two, "Audi")).toThrow("No vehicle is called “Audi”.");
  });
});
