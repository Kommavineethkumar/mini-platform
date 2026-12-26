import { expect, it } from "vitest";
import { AMOUNT_MAX, isAmount, parseAmount, shown, typedAs } from "../src/core/amounts";

const read = (t: string, l = "en") => { const r = parseAmount(t, l); return "value" in r ? r.value : r.why; };

it("adds up without the surprises of a computer's fractions", () => {
  const [a, b] = [read("0.1"), read("0.2")] as number[];
  expect(shown((a ?? 0) + (b ?? 0), "en")).toBe("0.3");
  let t = 0; for (let i = 0; i < 1000; i++) t += read("0.001") as number;
  expect([shown(t, "en"), shown(t - 1000, "en"), shown(-0, "en")]).toEqual(["1", "0", "0"]);
  expect(shown(1_100 * 3, "en")).toBe("3.3"); // 1.1 * 3 is 3.3000000000000003
});

it("reads what people type, with a minus, a plus, spaces and thousands", () => {
  expect(["12", " 1,250.5 ", "1250.5", "-3", "\u22123,000", "+4", "0", "-0", ".5", "007", "5."].map((t) => read(t))).toEqual([12_000, 1_250_500, 1_250_500, -3_000, -3_000_000, 4_000, 0, 0, 500, 7_000, 5_000]);
  expect(Object.is(read("-0"), 0)).toBe(true);
  expect(["1 000", "1\u00a0000", "1'000", "1\u202f000"].map((t) => read(t))).toEqual([1e6, 1e6, 1e6, 1e6]);
  for (const t of ["", "  ", "twelve", "1e5", "1,2,3", "1.2.3", "--4", "Infinity", "NaN", "12 of 20", "0x10", "1,,000"]) expect(read(t)).toBe("Type a number, like 1,250.5.");
  expect(read("1.2345")).toBe("Use at most 3 decimals.");
  expect(read("1.5000")).toBe(1_500);
});

it("keeps to what can be written out exactly", () => {
  expect(read("1,000,000,000,000")).toBe(AMOUNT_MAX);
  expect(read("-1000000000000")).toBe(-AMOUNT_MAX);
  expect(shown(AMOUNT_MAX - 1, "en")).toBe("999,999,999,999.999");
  for (const t of ["1000000000000.001", "9".repeat(40)]) expect(read(t)).toBe("Keep it to 1,000,000,000,000 at most.");
  expect([1.5, Number.NaN, Infinity, "3", null, AMOUNT_MAX + 1].map(isAmount)).toEqual([false, false, false, false, false, false]);
});

it("speaks the reader's own number format, and reads it back", () => {
  expect(read("1.250,5", "de")).toBe(1_250_500);
  expect(read("1.250", "de")).toBe(1_250_000);
  expect(read("1.250", "en")).toBe(1_250);
  expect(read("12,5", "en")).toBe(12_500); // no thousands look like that
  expect(read("12.5", "de")).toBe(12_500);
  expect(read("12,34,567", "hi")).toBe(1_234_567_000);
  expect(read("\u0661\u0662\u066b\u0665", "ar-EG")).toBe(12_500);
  for (const l of ["en", "de", "fr", "ar-EG", "hi", "de-CH", "pl", "fa", "sv", "he", "pt-PT", "mr"]) for (const n of [0, 500, -500, 12_000, 1_234_000, 1_234_567_891, -98_765_432_100, AMOUNT_MAX]) {
    expect([l, read(shown(n, l), l)]).toEqual([l, n]);
    expect([l, read(typedAs(n, l), l)]).toEqual([l, n]);
  }
});
