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
