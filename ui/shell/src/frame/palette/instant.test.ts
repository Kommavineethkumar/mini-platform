import { describe, expect, it } from "vitest";
import { calculate, type CalcResult } from "../../state/calc";
import { withAnswer, numberBefore, pruneAnswers, type PastAnswer } from "../../state/calcHistory";
import { asksForAnswers, awake, cityTimes, fractionOf, monthOf, moreAnswers, weekdaysIn, weekOf } from "./instant";

const now = new Date("2026-12-26T14:00:00Z"), zone = "Asia/Kolkata", at = { now, zone, locale: "en-GB" };
const ask = (q: string, before?: number): CalcResult => { const c = calculate(q, { ...at, before }); if (!c) throw new Error(`no answer for ${q}`); return c; };
const more = (q: string) => moreAnswers(ask(q), at).map((m) => `${m.label}: ${m.display}`);
const utc = (s: string) => Date.parse(`${s}T00:00:00Z`);

describe("more units", () => {
  it("converts volume, speed, area and energy", () => {
    expect(ask("2 cups to ml").copy).toBe("473.176473 ml");
    expect(ask("60 mph to km/h").display).toBe("96.56064 km/h");
    expect(ask("100 km/h in mph").display).toBe("62.13711922 mph");
    expect(ask("50 square metres in sq ft").display).toBe("538.1955208 ft²");
    expect(ask("12 fl oz to ml").display).toBe("354.8823547 ml");
    expect(ask("2 weeks in hours").display).toBe("336 h");
    expect(ask("250 kcal in kj").display).toBe("1,046 kJ");
    expect(calculate("3 kids to school", at)).toBeNull();
    expect(calculate("5 l to km", at)).toBeNull();
  });
});

describe("what more an answer says", () => {
  it("says feet and inches, and hours and minutes, before the other units", () => {
    expect(more("178 cm in ft")[0]).toBe("Feet and inches: 5 ft 10 in");
    expect(more("178 cm")[0]).toBe("Feet and inches: 5 ft 10 in");
    expect(more("200 min in hours")[0]).toBe("Hours and minutes: 3 h 20 min");
    for (const q of ["120 min in h", "5 km to mi", "5 ft 10 in", "20 cm in ft"]) expect(more(q).join(), q).not.toMatch(/ and (?:inches|minutes)/);
  });
  it("gives a length in the other units, nearest in kind and size first", () => {
    const l = more("5 km to mi");
    expect(l[1]).toBe("Feet: 16,404 ft");
    expect(l).toContain("Metres: 5,000 m");
    expect(l).toContain("Yards: 5,468 yd");
    expect(l.some((x) => x.startsWith("Miles"))).toBe(false);
    expect(more("180 c to f")).toEqual(["Kelvin: 453.15 K"]);
  });
  it("gives a number to two places, as a fraction, doubled and in words", () => {
    expect(more("(1420 * 1.18) / 3").slice(0, 2)).toEqual(["To two places: 558.53", "Rounded: 559"]);
    expect(more("3 / 8")).toEqual(expect.arrayContaining(["As a fraction: 3/8", "As a percentage: 37.5%"]));
    expect(more("1200000 * 3")[0]).toBe("In words: 3.6 million");
    expect(fractionOf(-1.75)).toBe("-1 3/4");
    expect(fractionOf(Math.PI)).toBeNull();
  });
  it("counts weeks, weekdays and months for a stretch of days", () => {
    expect(more("days until 14 march")).toEqual(["In weeks: 11 weeks, 1 day", "Weekdays: 55 weekdays", "In months: 2 months, 16 days", "Weekend days: 23 days", "In hours: 1,872 hours"]);
    expect(weekdaysIn(utc("2026-12-25"), utc("2026-12-28"))).toBe(1);
    expect([weekOf(utc("2026-12-31")), weekOf(utc("2027-01-01")), weekOf(utc("2027-01-04"))]).toEqual([53, 53, 1]);
  });
  it("says a day in full, for a form, and its week", () => {
    expect(more("3 weeks from friday")).toEqual(expect.arrayContaining(["In full: Friday, 22 January 2027", "For a file or a form: 2027-01-22", "Week of the year: Week 3"]));
  });
  it("tries the tip, the split and the discount at other numbers", () => {
    expect(more("18% tip on $64")).toEqual(expect.arrayContaining(["With the tip: $75.52", "20% tip: $12.80", "Split 2 ways, with tip: $37.76 each"]));
    expect(more("64 split 3 ways")[0]).toBe("Split 2 ways: 32 each");
    expect(more("64 with 18% tip")).toContain("With 20% tip: 76.80");
    expect(more("20% off 80")).toContain("25% off: 60");
  });
  it("shows the same moment in other cities, and the day where it is another", () => {
    const l = cityTimes(ask("3pm pst in ist"), "Asia/Kolkata", "en-GB");
    expect(l.map((t) => t.label)).not.toContain("India");
    expect(l.find((t) => t.label === "New York")).toMatchObject({ time: "6:00 PM", day: "Sat" });
    expect(l.find((t) => t.label === "Tokyo")).toMatchObject({ time: "8:00 AM", day: "" });
    expect([awake(10), awake(20), awake(2)]).toEqual(["work", "day", "night"]);
  });
  it("draws the month of the day, with the days up to it", () => {
    const m = monthOf([utc("2026-12-26"), utc("2027-01-02")], utc("2026-12-26"));
    expect(m.weeks[0].slice(0, 5)).toEqual([null, null, null, null, expect.objectContaining({ n: 1, within: true })]);
    expect(m.weeks.flat().filter((d) => d?.on).map((d) => d?.n)).toEqual([2]);
    expect(m.weeks.every((w) => w.length === 7)).toBe(true);
  });
});

describe("the answers before", () => {
  it("lets a sum go on from the last one, but not a number or a folder", () => {
    expect(ask("* 2", 21).copy).toBe("42");
    expect(ask("+ 18%", 100).detail).toBe("100 + 18%");
    expect(ask("sqrt ans", 16).copy).toBe("4");
    expect(ask("ans km to mi", 5).detail).toBe("5 km in mi");
    for (const q of ["-5", "/plans", "answers"]) expect(calculate(q, { ...at, before: 9 }), q).toBeNull();
    expect(calculate("* 2", at)).toBeNull();
  });
  it("keeps each question once, and the finished one in place of its beginning", () => {
    let l: PastAnswer[] = withAnswer([], "120 + 4", ask("120 + 4"), 1000);
    l = withAnswer(l, "120 + 45 =", ask("120 + 45"), 2000);
    l = withAnswer(l, "5 km to mi", ask("5 km to mi"), 90_000);
    l = withAnswer(l, "120 + 45", ask("120 + 45"), 180_000);
    expect(l.map((a) => a.q)).toEqual(["120 + 45", "5 km to mi"]);
    expect(numberBefore(l, 200_000)).toBe(165);
    expect(numberBefore(l, 180_000 + 3_600_001)).toBeUndefined();
    expect(pruneAnswers([...l, { q: 1 }, null], 180_000 + 8 * 86_400_000)).toEqual([]);
  });
  it("is asked for with = or in words", () => {
    expect(["=", " = ", "answers", "recent sums"].map(asksForAnswers)).toEqual([true, true, true, true]);
    expect(["= 2", "answer Sam", "sums it up"].map(asksForAnswers)).toEqual([false, false, false]);
  });
});
