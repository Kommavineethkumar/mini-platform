// The same row of numbers every time, and invoices made from it, for the random checks.
import type { Line, Priced, Tax } from "../src/sums";

export function dice(seed: number): (most: number) => number {
  let s = seed;
  return (most) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * (most + 1)); };
}
const NAMES = ["VAT", "CGST", "SGST", "Levy"], RATES = [0, 5000, 7000, 8875, 9000, 19000, 20000, 25500, 100000];
/** `own`: some lines have taxes of their own. */
export function anyInvoice(roll: (most: number) => number, own: boolean): Priced {
  const taxes = (): Tax[] => Array.from({ length: roll(2) }, () => ({ name: NAMES[roll(3)] ?? "", rate: RATES[roll(8)] ?? 0 })), big = [100, 9999, 1_000_000, 90_000_000_000][roll(3)] ?? 1;
  const lines = Array.from({ length: roll(7) }, (): Line => ({ what: "x", quantity: roll(4) ? roll(9) * 1000 : roll(9999), price: roll(big), ...(own && roll(1) ? { taxes: taxes() } : {}) }));
  const off = roll(3);
  return { lines, taxes: taxes(), inclusive: roll(1) === 1, ...(off === 1 ? { discount: { percent: roll(100_000) } } : off === 2 ? { discount: { amount: roll(big * 2) } } : {}) };
}
