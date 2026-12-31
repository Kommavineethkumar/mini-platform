import { describe, expect, it } from "vitest";
import { addDays, dayCount, dayInWords, dayOf, dayTitle, isDay } from "../src/days";
import { convert, fromDecimal, MAX_MINOR, plainMoney, readAmount, readRate, toDecimal } from "../src/money";

const read = (t: string | number, code = "EUR"): number | string => { const r = readAmount(t, code); return "minor" in r ? r.minor : r.help; };

describe("reading an amount", () => {
  it.each([
    ["12.50", 1250], ["12,50", 1250], ["12.5", 1250], ["1,234.50", 123450], ["1.234,50", 123450], ["1.234", 123400], ["1,234", 123400], ["1 234,50", 123450], ["1'234.50", 123450],
    ["€12", 1200], ["12 €", 1200], ["12 EUR", 1200], ["eur 12", 1200], [" 0.05 ", 5], [".5", 50], [12.5, 1250], [0.1 + 0.2, 30],
  ] as const)("reads %j", (t, minor) => { expect(read(t)).toBe(minor); });
  it("knows currencies with no and with three decimals, and Indian grouping", () => {
    expect(read("1,200", "JPY")).toBe(1200);
    expect(read("1200.5", "JPY")).toBe("Type a whole number: Japanese yen have no smaller part.");
    expect(read("12.500", "KWD")).toBe(12500);
    expect(read("0.001", "KWD")).toBe(1);
    expect(read("1,23,456.75", "INR")).toBe(12345675);
    expect(read("Rs. 120", "INR")).toBe(12000);
  });
  it("says what to type instead of guessing", () => {
    expect(read("lunch")).toBe("Type the amount as a number, like 12.50.");
    expect(read("$12")).toBe("Type the amount as a number, like 12.50.");
    expect(read("-5")).toBe("Type the amount as a number, like 12.50.");
    expect(read(-5)).toBe("Type an amount above 0.");
    expect(read(Number.NaN)).toBe("Type the amount as a number, like 12.50.");
    expect(read("0.00")).toBe("Type an amount above 0.");
    expect(read("12.345,678")).toBe("Type at most 2 decimals, as euros have.");
    expect(read(1.234)).toBe("Type at most 2 decimals, as euros have.");
    expect(read("99999999999")).toBe("That amount is too large to keep. The most is €10,000,000,000.");
    expect(read(1e300)).toContain("too large");
    // Rounded to no cents at all, it would be kept as nothing.
    expect(read(0.0000001)).toBe("Type at most 2 decimals, as euros have.");
  });
  it("comes back the same from a decimal", () => {
    for (const code of ["JPY", "EUR", "KWD"]) for (const n of [1, 7, 999, 123_457, MAX_MINOR - 1]) expect(fromDecimal(toDecimal(n, code), code)).toBe(n);
  });
});

it("writes amounts the plain way", () => {
  expect(plainMoney(120000, "INR")).toBe("₹1,200");
  expect(plainMoney(123456750, "INR")).toBe("₹12,34,567.50");
  expect(plainMoney(-5, "EUR")).toBe("-€0.05");
  expect(plainMoney(4000, "AED")).toBe("AED 40");
  expect(plainMoney(1250, "KWD")).toBe("KWD 1.250");
  expect(plainMoney(500, "JPY")).toBe("¥500");
  expect(plainMoney(500, "CAD", true)).toBe("CAD 5");
});

describe("a rate", () => {
  const rate = (t: string | number): string => { const r = readRate(t); return "rate" in r ? r.rate : r.help; };
  it("is kept as it was typed", () => {
    expect(rate("90.5")).toBe("90.5");
    expect(rate("90,5")).toBe("90.5");
    expect(rate("0,250")).toBe("0.250");
    expect(rate("1,234.50")).toBe("1234.50");
    expect(rate("17250")).toBe("17250");
    expect(rate("17250.125")).toBe("17250.125");
    expect(rate(0.0061)).toBe("0.0061");
    expect(rate(100)).toBe("100");
  });
  it("is asked again when it could mean two things, or nothing", () => {
    expect(rate("17,250")).toContain("Write 17250 without a separator");
    for (const t of ["", "0", "0.0", "abc", "-1", "1e5", 0, -2, Number.POSITIVE_INFINITY]) expect(rate(t), String(t)).toBe("Type the rate as a number above 0, like 90.5.");
  });
  it("turns one currency into another, whatever their decimals, to the nearest", () => {
    expect(convert(5000, "EUR", "INR", "90.5", false)).toBe(452500);
    expect(convert(5000, "JPY", "EUR", "163", true)).toBe(3067);
    expect(convert(5000, "JPY", "EUR", "0.0061", false)).toBe(3050);
    expect(convert(1250, "KWD", "USD", "3.25", false)).toBe(406);
    expect(convert(1, "EUR", "EUR", "0.5", false)).toBe(1);
    expect(convert(MAX_MINOR, "EUR", "EUR", "1", false)).toBe(MAX_MINOR);
  });
});

describe("days", () => {
  it("are the computer's own, over month ends, leap days and clock changes", () => {
    expect(dayOf(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(dayCount("2026-03-30") - dayCount("2026-03-28")).toBe(2);
    for (const d of ["2026-02-29", "2026-13-01", "1969-01-01", "2026-1-1", "", null, 5]) expect(isDay(d), String(d)).toBe(false);
  });
  it("have names", () => {
    expect(dayTitle("2026-12-20", "2026-12-20")).toBe("Today");
    expect(dayTitle("2026-12-19", "2026-12-20")).toBe("Yesterday");
    expect(dayTitle("2026-12-17", "2026-12-20")).toBe("Thursday 17 December");
    expect(dayTitle("2025-12-17", "2026-12-20")).toBe("Wednesday 17 December 2025");
    expect(dayInWords("2026-12-19", "2026-12-20")).toBe("yesterday");
  });
});
