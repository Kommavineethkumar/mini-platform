// A year for the tax return: what was invoiced in it, or what was paid in it, for each currency by itself, and the same as a CSV
// file. Which of the two a tax office wants is for the person to know. Cancelled and replaced invoices and drafts do not count. Pure.
import { yearOf } from "./days";
import { byNumber, type Row } from "./invoice";
import { digitsOf, share, thousandths, toDecimal } from "./money";

export type YearBy = "invoiced" | "paid";
/** One counted invoice, or one payment with its share of the tax. */
interface Entry { row: Row; date: string; beforeTax: number; taxes: Row["taxes"]; total: number }
export interface YearSum { currency: string; count: number; beforeTax: number; taxes: Row["taxes"]; tax: number; total: number }

const counts = (r: Row): boolean => !!r.sent && !r.over;

/**
 * The payments of an invoice with the tax in each. The shares are worked out on what was paid up to and with each payment, so
 * those of an invoice paid in parts add up to exactly the tax on it. What was paid beyond the total holds no tax.
 */
function payments(row: Row): Entry[] {
  let before = 0;
  const part = (amount: number, paid: number): number => (row.total ? share(amount, Math.min(paid, row.total), row.total) : 0);
  return [...row.payments].sort((a, b) => a.date.localeCompare(b.date)).map((p) => {
    const paid = before + p.amount, taxes = row.taxes.map((t) => ({ ...t, amount: part(t.amount, paid) - part(t.amount, before) }));
    before = paid;
    return { row, date: p.date, taxes, total: p.amount, beforeTax: p.amount - taxes.reduce((n, t) => n + t.amount, 0) };
  });
}

export function entriesOf(rows: readonly Row[], year: number, by: YearBy): Entry[] {
  const all = rows.filter(counts).flatMap((row) => (by === "paid" ? payments(row) : [{ row, date: row.date, beforeTax: row.beforeTax, taxes: row.taxes, total: row.total }]));
  return all.filter((e) => yearOf(e.date) === year).sort((a, b) => a.date.localeCompare(b.date) || byNumber(a.row, b.row));
}

const taxKey = (t: { name: string; rate: number }): string => `${t.name.toLowerCase()} ${t.rate}`;

export function yearSums(entries: readonly Entry[]): YearSum[] {
  const all = new Map<string, YearSum>();
  for (const e of entries) {
    const s = all.get(e.row.currency) ?? { currency: e.row.currency, count: 0, beforeTax: 0, taxes: [], tax: 0, total: 0 };
    s.count++; s.beforeTax += e.beforeTax; s.total += e.total;
    for (const t of e.taxes) {
      const same = s.taxes.find((x) => taxKey(x) === taxKey(t));
      if (same) same.amount += t.amount; else s.taxes.push({ ...t });
      s.tax += t.amount;
    }
    all.set(e.row.currency, s);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

/** The years that have something in them, newest first, and always the one of `today`. */
export const yearsOf = (rows: readonly Row[], today: string): number[] =>
  [...new Set([yearOf(today), ...rows.filter(counts).flatMap((r) => [yearOf(r.date), ...r.payments.map((p) => yearOf(p.date))])])].sort((a, b) => b - a);

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^'*[=+\-@\t\r]/;
const cell = (text: string): string => `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;

/** The entries as a table a spreadsheet opens: one row each, one column for each tax there is. */
export function yearCsv(entries: readonly Entry[], by: YearBy): string {
  const taxes = [...new Map(entries.flatMap((e) => e.taxes).map((t) => [taxKey(t), t])).values()];
  const head = [by === "paid" ? "Paid on" : "Date", "Number", "Client", "Currency", "Before tax", ...taxes.map((t) => `${t.name} ${thousandths(t.rate)}%`), "Total", ...(by === "paid" ? ["Invoice date"] : [])].map(cell);
  const rows = entries.map((e) => {
    const money = (n: number): string => toDecimal(n, e.row.currency).toFixed(digitsOf(e.row.currency));
    return [e.date, cell(e.row.number), cell(e.row.client), e.row.currency, money(e.beforeTax), ...taxes.map((t) => { const mine = e.taxes.filter((x) => taxKey(x) === taxKey(t)); return mine.length ? money(mine.reduce((n, x) => n + x.amount, 0)) : ""; }), money(e.total), ...(by === "paid" ? [e.row.date] : [])].join(",");
  });
  // A byte-order mark, so a spreadsheet reads accents as they are.
  return `\uFEFF${[head.join(","), ...rows].join("\r\n")}\r\n`;
}
