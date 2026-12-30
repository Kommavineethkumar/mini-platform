import { describe, expect, it } from "vitest";
import { inField, plainMoney, readAmount, readQuantity, readRate, sameIn, share, wholeParts } from "../src/money";
import { type Priced, sumsOf } from "../src/sums";
import { writerIn } from "../src/viewMoney";

const of = (p: Partial<Priced>) => sumsOf({ lines: [], taxes: [], inclusive: false, ...p });
const line = (quantity: number, price: number) => ({ what: "x", quantity: Math.round(quantity * 1000), price });
const tax = (name: string, percent: number) => ({ name, rate: Math.round(percent * 1000) });

describe("what an invoice comes to", () => {
  it("rounds each line to the smallest part, a half up, and adds those up", () => {
    const s = of({ lines: [line(0.333, 1000), line(1.5, 333), line(3, 1999)] });
    expect(s.lines).toEqual([333, 500, 5997]);
    expect(s.total).toBe(6830);
  });
  it("works out each tax once on the total, not line by line", () => {
    // Line by line, 19 % of 0.13 is 0.02 three times: 0.06. On the total it is 0.07.
    expect(of({ lines: [line(1, 13), line(1, 13), line(1, 13)], taxes: [tax("VAT", 19)] })).toMatchObject({ beforeTax: 39, tax: 7, total: 46 });
  });
  it("gives two equal rates the same amount, with prices without and with tax", () => {
    const taxes = [tax("CGST", 9), tax("SGST", 9)], lines = [line(1, 10_000)];
    expect(of({ lines, taxes })).toMatchObject({ beforeTax: 10_000, taxes: [{ amount: 900 }, { amount: 900 }], total: 11_800 });
    const inside = of({ lines, taxes, inclusive: true });
    expect(inside).toMatchObject({ beforeTax: 8474, taxes: [{ amount: 763 }, { amount: 763 }], total: 10_000 });
    expect(inside.beforeTax + inside.tax).toBe(inside.total);
  });
  it("takes the discount off before tax, and never more than there is", () => {
    expect(of({ lines: [line(1, 9999)], discount: { percent: 12_500 }, taxes: [tax("VAT", 25)] })).toMatchObject({ subtotal: 9999, discount: 1250, beforeTax: 8749, tax: 2187, total: 10_936 });
    expect(of({ lines: [line(1, 500)], discount: { amount: 900 } })).toMatchObject({ discount: 500, total: 0 });
  });
  it("is exact where plain numbers are not", () => {
    expect(share(999_999_999_999, 1_000_000_000, 1000)).toBe(999_999_999_999_000_000);
    expect(share(9_007_199_254_740_991, 3, 3)).toBe(9_007_199_254_740_991);
    expect(of({ lines: [line(999_999.999, 1)], taxes: [tax("T", 8.875)] })).toMatchObject({ subtotal: 1_000_000, tax: 88_750 });
  });
  it("always adds up, whatever the numbers", () => {
    let bad = 0;
    for (let i = 1; i < 800; i++) {
      const s = of({ lines: [line((i % 37) / 8, i * 97), line(i % 5, i * 13 + 1)], ...(i % 3 ? { discount: { percent: (i * 791) % 100_000 } } : {}), taxes: [tax("A", (i % 280) / 10), tax("B", (i % 90) / 8)], inclusive: i % 2 === 0 });
      if (s.beforeTax + s.tax !== s.total || s.subtotal - s.discount !== (i % 2 === 0 ? s.total : s.beforeTax) || s.beforeTax < 0) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe("amounts typed and written", () => {
  it.each([
    ["1,234.50", "EUR", 123_450], ["1.234,50", "EUR", 123_450], ["12,5", "EUR", 1250], ["€80", "EUR", 8000], ["80 EUR", "EUR", 8000], ["1 234,50", "SEK", 123_450], ["1'234.50", "CHF", 123_450],
    ["1,00,000", "INR", 10_000_000], ["₹1,20,000.50", "INR", 12_000_050], ["Rs. 500", "INR", 50_000], ["1200", "JPY", 1200], ["1,200", "JPY", 1200], ["12.500", "KWD", 12_500], ["12,5", "KWD", 12_500], ["1.234", "EUR", 123_400], [".5", "USD", 50], ["0", "USD", 0],
  ])("reads %s in %s", (text, code, value) => { expect(readAmount(text, code)).toEqual({ value }); });
  it.each([
    ["12.5", "JPY", "Type a whole number: Japanese yen have no smaller part."], ["1.2345", "EUR", "Type at most 2 decimals, as euros have."], ["about 5", "EUR", "Type the amount as a number, like 12.50."],
    ["1,2x", "EUR", "Type the amount as a number, like 12.50."], ["$80", "EUR", "Type the amount as a number, like 12.50."], ["-5", "EUR", "Type the amount as a number, like 12.50."], ["", "KWD", "Type the amount as a number, like 12.500."], ["99999999999", "EUR", "That amount is too large. Type one below 10 billion."],
  ])("says what to type for %s in %s", (text, code, help) => { expect(readAmount(text, code)).toEqual({ help }); });
  it("reads quantities and rates with a point or a comma", () => {
    expect([readQuantity("1,5"), readQuantity("0.333"), readQuantity("1,000"), readRate("8,875"), readRate("19 %"), readRate("0")]).toEqual([1500, 333, 1_000_000, 8875, 19_000, 0].map((value) => ({ value })));
    expect([readQuantity("1:30"), readQuantity("2000000"), readRate("120"), readRate("x")].every((r) => "help" in r)).toBe(true);
  });
  it("reads back what it put in a field, in every kind of currency", () => {
    for (const code of ["EUR", "JPY", "KWD"]) for (const n of [0, 1, 999, 1000, 1005, 123_456, 1_234_000]) expect(readAmount(inField(n, code), code)).toEqual({ value: n });
  });
  it("writes amounts the way each currency is written", () => {
    expect([plainMoney(12_000_050, "INR"), plainMoney(10_000_000, "INR"), plainMoney(1250, "EUR"), plainMoney(1200, "JPY"), plainMoney(12_500, "KWD"), plainMoney(-500, "GBP"), plainMoney(5, "USD")]).toEqual(["₹1,20,000.50", "₹1,00,000", "€12.50", "¥1,200", "KWD 12.500", "-£5", "$0.05"]);
    expect(writerIn("en-US").full(10_000_000, "INR")).toBe("₹1,00,000.00");
    expect(writerIn("de-DE").bare(123_450, "EUR")).toBe("1.234,50");
  });
  it("does not lose a cent to how a computer writes 0.1 + 0.2", () => { expect([wholeParts(0.1 + 0.2, 2), wholeParts(1.005, 2), wholeParts(8.29, 2)]).toEqual([30, null, 829]); });
  it("writes an amount again only where another currency would read it as another number", () => {
    const all = [["12.500", "KWD", "EUR", "12.50"], ["1.250", "EUR", "KWD", "1250"], ["1,250", "EUR", "KWD", "1,250"], ["12.500", "KWD", "JPY", "12.5000"], ["12.345", "KWD", "EUR", "12.3450"], ["80", "EUR", "KWD", "80"], ["12.50", "EUR", "USD", "12.50"], ["", "EUR", "KWD", ""], ["about 5", "EUR", "KWD", "about 5"], ["€80", "EUR", "USD", "€80"]] as const;
    for (const [text, from, to, now] of all) expect(sameIn(text, from, to), `${text} ${from} ${to}`).toBe(now);
    // What has more decimals than euros have is asked for, and is what it was in dinars.
    expect(readAmount("12.3450", "EUR")).toHaveProperty("help");
    expect(sameIn("12.3450", "EUR", "KWD")).toBe("12.3450"); expect(readAmount("12.3450", "KWD")).toEqual({ value: 12345 });
  });
});
