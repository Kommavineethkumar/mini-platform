import { describe, expect, it } from "vitest";
import { calculate, convert, evaluate, formatNumber, looksLikeMath } from "./calc";

describe("evaluate", () => {
  it("does arithmetic with precedence and parentheses", () => {
    expect(evaluate("(1420 * 1.18) / 3")).toBeCloseTo(558.5333333, 6);
    expect(evaluate("2 + 3 * 4")).toBe(14);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("10 / 4")).toBe(2.5);
    expect(evaluate("7 mod 3")).toBe(1);
    expect(evaluate("6 × 7 ÷ 2")).toBe(21);
  });
  it("handles powers, right-associative, and unary minus", () => {
    expect(evaluate("2^10")).toBe(1024);
    expect(evaluate("2**3")).toBe(8);
    expect(evaluate("2^3^2")).toBe(512);
    expect(evaluate("-3^2")).toBe(-9);
    expect(evaluate("-(2+3)")).toBe(-5);
  });
  it("handles percentages", () => {
    expect(evaluate("15%")).toBeCloseTo(0.15);
    expect(evaluate("20% of 150")).toBeCloseTo(30);
    expect(evaluate("1420 + 18%")).toBeCloseTo(1675.6);
    expect(evaluate("200 - 10%")).toBeCloseTo(180);
    expect(evaluate("50 * 10%")).toBeCloseTo(5);
  });
  it("knows functions, constants and grouped thousands", () => {
    expect(evaluate("sqrt(16)")).toBe(4);
    expect(evaluate("sqrt 9 + 1")).toBe(4);
    expect(evaluate("2 * pi")).toBeCloseTo(6.283185, 5);
    expect(evaluate("1,420 * 2")).toBe(2840);
    expect(evaluate("1.5e3 + 1")).toBe(1501);
  });
  it("refuses what is not arithmetic", () => {
    for (const s of ["", "hello", "2 +", "(1", "1)", "alert(1)", "2 3", "1/0", "window.x"]) expect(evaluate(s)).toBeNull();
  });
});

describe("looksLikeMath", () => {
  it("needs a number and an operator", () => {
    expect(looksLikeMath("42")).toBe(false);
    expect(looksLikeMath("-42")).toBe(false);
    expect(looksLikeMath("terminal")).toBe(false);
    expect(looksLikeMath("4*2")).toBe(true);
    expect(looksLikeMath("sqrt 4")).toBe(true);
    expect(looksLikeMath("20% of 5")).toBe(true);
  });
});

describe("formatNumber", () => {
  it("groups, trims float noise and switches to exponents at the edges", () => {
    expect(formatNumber(1234567.5)).toBe("1,234,567.5");
    expect(formatNumber(1234567.5, false)).toBe("1234567.5");
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(-0)).toBe("0");
    expect(formatNumber(1e20)).toBe("1e+20");
  });
  it("keeps every digit of a whole number longer than ten digits", () => {
    expect(formatNumber(12345678901)).toBe("12,345,678,901");
    expect(formatNumber(123456789012345, false)).toBe("123456789012345");
    expect(calculate("12345678901 + 1")?.copy).toBe("12345678902");
    expect(calculate("99999999999 * 3")?.display).toBe("299,999,999,997");
    expect(formatNumber(12345678901.25)).toBe("12,345,678,901");
  });
});

describe("convert and calculate units", () => {
  it("converts length, mass, data, time and temperature", () => {
    expect(convert(5, "km", "mi")).toBeCloseTo(3.10686, 4);
    expect(convert(10, "kg", "lb")).toBeCloseTo(22.0462, 3);
    expect(convert(100, "c", "f")).toBeCloseTo(212);
    expect(convert(32, "f", "c")).toBeCloseTo(0);
    expect(convert(0, "c", "k")).toBeCloseTo(273.15);
    expect(convert(1, "gib", "mb")).toBeCloseTo(1073.741824);
    expect(convert(1500, "mb", "gb")).toBeCloseTo(1.5);
    expect(convert(90, "min", "h")).toBeCloseTo(1.5);
    expect(convert(2500, "ms", "s")).toBeCloseTo(2.5);
  });
  it("refuses mixed dimensions and unknown units", () => {
    expect(convert(1, "km", "kg")).toBeNull();
    expect(convert(1, "parsec", "km")).toBeNull();
  });
  it("reads phrases with to / in, without spaces, and defaults the target", () => {
    expect(calculate("5 km to mi")).toMatchObject({ kind: "unit", display: "3.106855961 mi", copy: "3.106855961 mi" });
    expect(calculate("10kg in lb")?.display).toBe("22.04622622 lb");
    expect(calculate("72 f to c")?.display).toBe("22.22222222°C");
    expect(calculate("512 mb to gib")?.copy).toBe("0.4768371582 GiB");
    expect(calculate("90 minutes to hours")?.display).toBe("1.5 h");
    expect(calculate("5 km")?.display).toMatch(/ mi$/);
    expect(calculate("(2 + 3) km to mi")?.detail).toBe("5 km in mi");
  });
});

describe("calculate", () => {
  it("returns a math row for expressions and nothing for words or bare numbers", () => {
    expect(calculate("(1420 * 1.18) / 3")).toMatchObject({ kind: "math", display: "558.5333333", copy: "558.5333333" });
    expect(calculate("= 2+2")?.display).toBe("4");
    expect(calculate("1000 * 1000")?.display).toBe("1,000,000");
    expect(calculate("1000 * 1000")?.copy).toBe("1000000");
    expect(calculate("42")).toBeNull();
    expect(calculate("open terminal")).toBeNull();
    expect(calculate("abc")).toBeNull();
    expect(calculate("1/0")).toBeNull();
  });
});

describe("calculate: bases, time zones and dates", () => {
  const now = new Date("2026-03-10T15:30:00Z");
  const at = (q: string) => calculate(q, { now, zone: "America/New_York" });

  it("reads hex, octal and binary literals and shows the other bases", () => {
    expect(at("0xff")).toMatchObject({ kind: "base", value: 255, display: "255", copy: "255", detail: "0xFF · 0o377 · 0b11111111" });
    expect(at("0b1010")).toMatchObject({ kind: "base", value: 10, detail: "0xA · 0o12 · 0b1010" });
    expect(at("0o17")).toMatchObject({ kind: "base", value: 15 });
    expect(at("0xff + 1")).toMatchObject({ kind: "base", value: 256, detail: "0xff + 1 = 0x100" });
  });
  it("converts between bases", () => {
    expect(at("255 to hex")).toMatchObject({ kind: "base", display: "0xFF", copy: "0xFF", detail: "255 in hex" });
    expect(at("255 in binary")).toMatchObject({ display: "0b11111111" });
    expect(at("10 to bin")).toMatchObject({ display: "0b1010" });
    expect(at("255 to oct")).toMatchObject({ display: "0o377" });
    expect(at("0xff to dec")).toMatchObject({ kind: "base", display: "255" });
  });
  it("refuses digits that are not in the base", () => {
    expect(at("0b102")).toBeNull();
    expect(at("ff to dec")).toBeNull();
  });
  it("converts a time between zones, saying when the day changes", () => {
    expect(at("3pm PST in IST")).toMatchObject({ kind: "tz", display: "3:30 AM IST, next day", detail: "3:00 PM PST in IST" });
    expect(at("15:00 UTC to JST")).toMatchObject({ display: "12:00 AM JST, next day" });
    expect(at("9am CET to PT")).toMatchObject({ display: "1:00 AM PT" });
    expect(at("3pm EDT to AEST")).toMatchObject({ display: "6:00 AM AEST, next day" });
    expect(at("10:30 SGT in MST")).toMatchObject({ display: "8:30 PM MST, previous day" });
  });
  it("knows cities, IANA names, noon and now", () => {
    expect(at("noon EST in Europe/London")).toMatchObject({ kind: "tz", display: "4:00 PM London" });
    expect(at("now in tokyo")).toMatchObject({ display: "12:30 AM Tokyo, next day", detail: "11:30 AM local in Tokyo" });
    expect(at("now in UTC")).toMatchObject({ display: "3:30 PM UTC", value: now.getTime() });
    expect(at("3pm PST in nowhere")).toBeNull();
  });
  it("answers a time or a sum asked as a question", () => {
    for (const q of ["time in tokyo", "what time is it in Tokyo?", "what's the time in tokyo", "tokyo time", "current time in tokyo"]) expect(at(q)?.display, q).toBe("12:30 AM Tokyo, next day");
    expect(at("what's 15% of 240?")).toMatchObject({ display: "36" });
    expect(at("convert 5 km to miles")?.kind).toBe("unit");
    for (const q of ["time in nowhere", "screen time", "what is this", "convert notes to pdf", "time"]) expect(at(q), q).toBeNull();
  });
  it("adds to and subtracts from today", () => {
    expect(at("today + 45d")).toMatchObject({ kind: "date", display: "Fri, Apr 24, 2026", copy: "2026-04-24", detail: "2026-04-24 · in 45 days" });
    expect(at("today - 2w")).toMatchObject({ copy: "2026-02-24", detail: "2026-02-24 · 14 days ago" });
    expect(at("today + 3 months")).toMatchObject({ copy: "2026-06-10" });
  });
  it("counts the days until and since a date", () => {
    expect(at("days until 2027-01-01")).toMatchObject({ kind: "date", value: 297, display: "297 days", copy: "297", detail: "until Fri, Jan 1, 2027" });
    expect(at("days until dec 25")).toMatchObject({ value: 290, detail: "until Fri, Dec 25, 2026" });
    expect(at("days since 2026-01-01")).toMatchObject({ value: 68, detail: "since Thu, Jan 1, 2026" });
  });
  it("leaves ordinary sums and conversions as they were", () => {
    expect(at("2+2")).toMatchObject({ kind: "math", display: "4" });
    expect(at("5 km to mi")?.kind).toBe("unit");
    expect(at("today")).toBeNull();
  });
});
