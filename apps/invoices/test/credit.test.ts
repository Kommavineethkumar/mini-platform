import { describe, expect, it } from "vitest";
import { type CreditPart, creditSums, leftOfLines, takeBack } from "../src/credit";
import type { Row } from "../src/invoice";
import { type Priced, sumsOf } from "../src/sums";
import { entriesOf, yearsOf, yearSums } from "../src/year";
import { anyInvoice, dice } from "./dice";

type Note = ReturnType<typeof takeBack>;
const vat = (percent: number) => ({ name: "VAT", rate: percent * 1000 });
const line = (quantity: number, price: number, taxes?: { name: string; rate: number }[]) => ({ what: "x", quantity: quantity * 1000, price, ...(taxes ? { taxes } : {}) });

describe("what a credit note comes to", () => {
  it("takes a part of a line back with its part of the discount and the tax", () => {
    // 3 at 100.00 and 1 at 50.00, 10 % off, VAT 20 %: 315.00 before tax and 63.00 tax. One of the three is 90.00 and 18.00.
    const inv: Priced = { lines: [line(3, 10_000), line(1, 5000)], discount: { percent: 10_000 }, taxes: [vat(20)], inclusive: false };
    const one = takeBack(inv, [], [1000, 0]);
    expect(creditSums({ ...one, taxes: inv.taxes })).toEqual({ subtotal: 10_000, discount: 1000, beforeTax: 9000, taxes: [{ name: "VAT", rate: 20_000, amount: 1800 }], tax: 1800, total: 10_800 });
    expect(leftOfLines(inv, [one])).toEqual([2000, 1000]);
    expect(creditSums({ ...takeBack(inv, [one], [2000, 1000]), taxes: inv.taxes }).total).toBe(sumsOf(inv).total - 10_800);
  });
  it("takes back only the taxes of the lines that are on it", () => {
    const inv: Priced = { lines: [line(1, 100_000), line(2, 25_000, [vat(5)])], discount: { amount: 15_000 }, taxes: [vat(20)], inclusive: false };
    expect(creditSums({ ...takeBack(inv, [], [0, 1000]), taxes: inv.taxes })).toEqual({ subtotal: 25_000, discount: 2500, beforeTax: 22_500, taxes: [{ name: "VAT", rate: 5000, amount: 1125 }], tax: 1125, total: 23_625 });
  });
  it("shares a cent that cannot be split so that three thirds are the whole", () => {
    const inv: Priced = { lines: [line(3, 0), { what: "x", quantity: 3000, price: 33 }], taxes: [vat(19)], inclusive: true }, notes: Note[] = [];
    for (let i = 0; i < 3; i++) notes.push(takeBack(inv, notes, [0, 1000]));
    expect(notes.reduce((n, x) => n + creditSums({ ...x, taxes: inv.taxes }).total, 0)).toBe(99);
  });

  it("is never below nothing or more than what is left, and all of them are the invoice to the last cent, whichever were deleted", () => {
    const roll = dice(41);
    let checked = 0;
    for (let i = 0; i < 4000; i++) {
      const inv = anyInvoice(roll, roll(1) === 1), sums = sumsOf(inv), at = JSON.stringify(inv);
      let notes: Note[] = [];
      const all = () => notes.map((n) => creditSums({ ...n, taxes: inv.taxes })), sum = (f: (s: ReturnType<typeof creditSums>) => number): number => all().reduce((n, s) => n + f(s), 0);
      const write = (wanted: number[]): void => {
        const note = takeBack(inv, notes, wanted), s = creditSums({ ...note, taxes: inv.taxes });
        expect([s.subtotal, s.discount, s.beforeTax, s.tax, s.total, ...note.lines.map((l) => l.amount), ...note.parts.flatMap((p: CreditPart) => [...p.amounts, p.off, p.before])].every((n) => Number.isSafeInteger(n) && n >= 0), at).toBe(true);
        expect(s.beforeTax + s.tax, at).toBe(s.total);
        expect(inv.inclusive ? s.total : s.beforeTax, at).toBe(s.subtotal - s.discount);
        notes = [...notes, note];
        expect(sum((x) => x.total) <= sums.total && sum((x) => x.discount) <= sums.discount && sum((x) => x.beforeTax) <= sums.beforeTax && sum((x) => x.tax) <= sums.tax, at).toBe(true);
      };
      for (let k = roll(5); k > 0; k--) {
        if (notes.length && !roll(3)) notes = notes.filter((_n, x) => x !== roll(notes.length - 1));
        else write(leftOfLines(inv, notes).map((n) => (roll(2) ? 0 : roll(3) ? Math.min(n, roll(3) * 1000) : roll(n))));
      }
      write(leftOfLines(inv, notes));
      expect([sum((x) => x.subtotal), sum((x) => x.discount), sum((x) => x.beforeTax), sum((x) => x.tax), sum((x) => x.total)], at).toEqual([sums.subtotal, sums.discount, sums.beforeTax, sums.tax, sums.total]);
      checked++;
    }
    expect(checked).toBe(4000);
  });
});

describe("by the day money came and went", () => {
  it("holds in all exactly the tax on what is left once it is settled, whatever day and year anything is from", () => {
    const roll = dice(59), day = (): string => `202${4 + roll(2)}-0${1 + roll(8)}-1${roll(9)}`;
    let settled = 0;
    for (let i = 0; i < 3000; i++) {
      const inv = anyInvoice(roll, true), sums = sumsOf(inv), notes: Note[] = [];
      for (let k = roll(2); k >= 0; k--) { const note = takeBack(inv, notes, leftOfLines(inv, notes).map((n) => (roll(1) ? 0 : roll(n)))); if (creditSums({ ...note, taxes: inv.taxes }).total) notes.push(note); }
      if (!notes.length) continue;
      const credited = notes.map((n, k) => { const { beforeTax, taxes, total } = creditSums({ ...n, taxes: inv.taxes }); return { id: `n${k}`, number: `CN-${k}`, date: day(), beforeTax, taxes, total }; }), due = sums.total - credited.reduce((n, c) => n + c.total, 0);
      // Paid in three parts, more than is due, and what is too much given back in two.
      const paid = due + roll(sums.total - due), first = roll(paid), second = roll(paid - first), back = paid - due, some = roll(back);
      const row: Row = {
        id: "i", number: "1", client: "A", currency: "EUR", date: day(), due: "2026-12-31", sent: "2024-01-01", beforeTax: sums.beforeTax, taxes: sums.taxes, total: sums.total, credited,
        payments: [first, second, paid - first - second].filter(Boolean).map((amount) => ({ date: day(), amount })), refunded: [some, back - some].filter(Boolean).map((amount) => ({ date: day(), amount })),
      };
      const at = JSON.stringify(row), all = yearsOf([row], "2025-01-01").map((year) => yearSums(entriesOf([row], year, "paid"))[0]), [by] = yearSums(yearsOf([row], "2025-01-01").flatMap((year) => entriesOf([row], year, "invoiced")));
      expect(all.reduce((n, y) => n + (y?.total ?? 0), 0), at).toBe(due);
      expect(by?.total, at).toBe(due);
      for (const t of by?.taxes ?? []) expect(all.reduce((n, y) => n + (y?.taxes.find((x) => x.name.toLowerCase() === t.name.toLowerCase() && x.rate === t.rate)?.amount ?? 0), 0), at).toBe(t.amount);
      expect(all.reduce((n, y) => n + (y?.beforeTax ?? 0), 0), at).toBe(by?.beforeTax);
      settled++;
    }
    expect(settled).toBeGreaterThan(1000);
  });
});
