import { describe, expect, it } from "vitest";
import { readInvoice, readRows, rowOf } from "../src/invoice";
import { readRepeat } from "../src/repeat";
import { type Line, type Priced, shareOut, sumsOf, type Tax } from "../src/sums";
import { entriesOf, yearCsv, yearSums } from "../src/year";
import { sumsOf as before } from "./sumsBefore";

const line = (price: number, taxes?: Tax[], quantity = 1): Line => ({ what: "x", quantity: Math.round(quantity * 1000), price, ...(taxes ? { taxes } : {}) });
const vat = (percent: number): Tax => ({ name: "VAT", rate: Math.round(percent * 1000) });
const of = (p: Partial<Priced>) => sumsOf({ lines: [], taxes: [], inclusive: false, ...p });

/** The same row of numbers every time. */
function dice(seed: number): (most: number) => number {
  let s = seed;
  return (most) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * (most + 1)); };
}
const NAMES = ["VAT", "CGST", "SGST", "Levy"], RATES = [0, 5000, 7000, 8875, 9000, 19000, 20000, 25500, 100000];
function anyInvoice(roll: (most: number) => number, own: boolean): Priced {
  const taxes = (): Tax[] => Array.from({ length: roll(2) }, () => ({ name: NAMES[roll(3)] ?? "", rate: RATES[roll(8)] ?? 0 })), big = [100, 9999, 1_000_000, 90_000_000_000][roll(3)] ?? 1;
  const lines = Array.from({ length: roll(7) }, (): Line => ({ what: "x", quantity: roll(4) ? roll(9) * 1000 : roll(9999), price: roll(big), ...(own && roll(1) ? { taxes: taxes() } : {}) }));
  const off = roll(3);
  return { lines, taxes: taxes(), inclusive: roll(1) === 1, ...(off === 1 ? { discount: { percent: roll(100_000) } } : off === 2 ? { discount: { amount: roll(big * 2) } } : {}) };
}

describe("lines with taxes of their own", () => {
  it("adds up what has none of them exactly as before", () => {
    const roll = dice(7);
    for (let i = 0; i < 6000; i++) { const p = anyInvoice(roll, false); expect(JSON.stringify(sumsOf(p)), JSON.stringify(p)).toBe(JSON.stringify(before(p))); }
  });
  it("is as before when every line has the same ones, whichever way they are given", () => {
    const roll = dice(11);
    for (let i = 0; i < 2000; i++) {
      const p = anyInvoice(roll, false), was = JSON.stringify(before(p));
      if (p.lines.length) expect(JSON.stringify(sumsOf({ ...p, taxes: [vat(3)], lines: p.lines.map((l) => ({ ...l, taxes: [...p.taxes] })) }))).toBe(was);
    }
  });
  it("shares the discount out over them, and works each tax out once in its group", () => {
    // 1,000 at 20 % and 500 at 5 %, 10 % off: 100 and 50 off, so 900 and 450 are left.
    const s = of({ lines: [line(60_000), line(50_000, [vat(5)]), line(40_000)], taxes: [vat(20)], discount: { percent: 10_000 } });
    expect(s).toMatchObject({ subtotal: 150_000, discount: 15_000, beforeTax: 135_000, tax: 20_250, total: 155_250 });
    expect(s.taxes).toEqual([{ name: "VAT", rate: 20_000, amount: 18_000, on: 90_000 }, { name: "VAT", rate: 5000, amount: 2250, on: 45_000 }]);
  });
  it("takes each group's own share out of prices that have the tax in them", () => {
    const s = of({ lines: [line(12_000), line(10_500, [vat(5)])], taxes: [vat(20)], inclusive: true });
    expect(s).toMatchObject({ beforeTax: 20_000, tax: 2500, total: 22_500 });
    expect(s.taxes).toEqual([{ name: "VAT", rate: 20_000, amount: 2000, on: 10_000 }, { name: "VAT", rate: 5000, amount: 500, on: 10_000 }]);
  });
  it("makes one entry of the same tax in several groups, and leaves a line without tax out of all", () => {
    const s = of({ lines: [line(10_000), line(10_000, [vat(20), { name: "City", rate: 1000 }]), line(5000, [])], taxes: [{ name: "vat", rate: 20_000 }] });
    expect(s.taxes.map((t) => [t.rate, t.amount, t.on])).toEqual([[20_000, 4000, 20_000], [1000, 100, 10_000]]);
    expect(s.total).toBe(29_100);
  });
  it("shares an amount out so that the parts are the whole of it, and none is more than it can be", () => {
    expect(shareOut(100, [1, 1, 1])).toHaveLength(3);
    expect(shareOut(1, [1, 1, 1]).reduce((a, b) => a + b)).toBe(1);
    expect(shareOut(5, [0, 0])).toEqual([0, 0]);
    const roll = dice(3);
    for (let i = 0; i < 3000; i++) {
      const sizes = Array.from({ length: 1 + roll(6) }, () => roll([3, 1000, 2e12][roll(2)] ?? 1)), all = sizes.reduce((a, b) => a + b, 0), whole = Math.min(all, roll(all)), parts = shareOut(whole, sizes);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(whole);
      expect(parts.every((p, k) => p >= 0 && p <= (sizes[k] ?? 0))).toBe(true);
    }
  });
  it("always adds up, in any order of the lines", () => {
    const roll = dice(23);
    let mixed = 0;
    for (let i = 0; i < 6000; i++) {
      const p = anyInvoice(roll, true), s = sumsOf(p), at = JSON.stringify(p);
      expect(s.beforeTax + s.tax, at).toBe(s.total);
      expect(p.inclusive ? s.total : s.beforeTax, at).toBe(s.subtotal - s.discount);
      expect(s.taxes.reduce((n, t) => n + t.amount, 0), at).toBe(s.tax);
      expect(s.beforeTax >= 0 && s.taxes.every((t) => t.amount >= 0 && (t.on === undefined || t.on >= 0)), at).toBe(true);
      const turned = sumsOf({ ...p, lines: [...p.lines].reverse() });
      expect([turned.total, turned.tax, turned.beforeTax, turned.taxes.map((t) => t.amount).sort()], at).toEqual([s.total, s.tax, s.beforeTax, s.taxes.map((t) => t.amount).sort()]);
      if (!s.taxes.some((t) => t.on !== undefined)) continue;
      mixed++;
      // With one tax on every line the amounts they are worked out on are all there is before tax.
      const one: Priced = { ...p, taxes: [vat(20)], lines: p.lines.map((l, k) => (k % 2 ? { ...l, taxes: [vat(k % 3 ? 5 : 0)] } : { what: "x", quantity: l.quantity, price: l.price })) }, o = sumsOf(one);
      if (one.lines.length > 1) expect(o.taxes.reduce((n, t) => n + (t.on ?? 0), 0), JSON.stringify(one)).toBe(o.beforeTax);
    }
    expect(mixed).toBeGreaterThan(1000);
  });
});

describe("kept and added up over a year", () => {
  const stored = (lines: unknown, more: object = {}) => ({ v: 1, id: "i", number: "2026-001", client: { name: "A" }, currency: "EUR", date: "2026-03-01", due: "2026-03-15", lines, taxes: [vat(20)], inclusive: false, payments: [], sent: "2026-03-01", rev: 1, ...more });
  const mixed = stored([line(60_001), line(33_333, [vat(5)]), line(1000, [])], { payments: [{ id: "a", date: "2026-04-01", amount: 10_007 }, { id: "b", date: "2026-05-01", amount: 1 }, { id: "c", date: "2026-06-01", amount: 97_991 }] });
  it("reads a line's own taxes back, none of them as none, and nothing where there is nothing", () => {
    const inv = readInvoice(mixed);
    expect(inv?.lines.map((l) => l.taxes)).toEqual([undefined, [vat(5)], []]);
    expect(Object.keys(inv?.lines[0] ?? {})).toEqual(["what", "quantity", "price"]);
    const row = inv && rowOf(inv);
    expect(row?.taxes).toEqual([{ name: "VAT", rate: 20_000, amount: 12_000, on: 60_001 }, { name: "VAT", rate: 5000, amount: 1667, on: 33_333 }]);
    expect(readRows({ rows: [row] })).toEqual([row]);
  });
  it("has a column for each rate, and the parts that were paid hold all of each tax", () => {
    const inv = readInvoice(mixed), rows = inv ? [rowOf(inv)] : [];
    expect(yearSums(entriesOf(rows, 2026, "invoiced"))).toEqual([{ currency: "EUR", count: 1, beforeTax: 94_334, taxes: [{ name: "VAT", rate: 20_000, amount: 12_000 }, { name: "VAT", rate: 5000, amount: 1667 }], tax: 13_667, total: 108_001 }]);
    expect(yearCsv(entriesOf(rows, 2026, "invoiced"), "invoiced")).toBe("\uFEFF\"Date\",\"Number\",\"Client\",\"Currency\",\"Before tax\",\"VAT 20%\",\"VAT 5%\",\"Total\"\r\n2026-03-01,\"2026-001\",\"A\",EUR,943.34,120.00,16.67,1080.01\r\n");
    const paid = entriesOf(rows, 2026, "paid");
    expect(paid).toHaveLength(3);
    expect(paid.every((e) => e.beforeTax + e.taxes.reduce((n, t) => n + t.amount, 0) === e.total)).toBe(true);
    // 2 of 1,080.01 are still to pay, so nearly all of the tax is in.
    expect(yearSums(paid)[0]).toMatchObject({ total: 107_999, taxes: [{ amount: 12_000 }, { amount: 1667 }] });
  });
  it("makes nothing from a repeating invoice whose line has a tax it cannot read", () => {
    const r = { v: 1, id: "r", every: 1, unit: "month", first: "2026-01-01", day: 1, at: 0, made: [], template: { client: { name: "A" }, currency: "EUR", lines: [line(100, [vat(5)])], taxes: [], inclusive: false, note: "" } };
    expect(readRepeat(r)?.template.lines[0]?.taxes).toEqual([vat(5)]);
    expect(readRepeat({ ...r, template: { ...r.template, lines: [{ ...line(100), taxes: [{ label: "VAT", rate: 5000 }] }] } })).toBeNull();
    expect(readRepeat({ ...r, template: { ...r.template, lines: [{ ...line(100), taxes: "VAT" }] } })).toBeNull();
  });
});
