// A year for the tax return: what was invoiced in it, or what was paid in it, for each currency by itself, and the same as a CSV
// file. Which of the two a tax office wants is for the person to know. Cancelled and replaced invoices and drafts do not count. Pure.
import { yearOf } from "./days";
import { byNumber, type Row } from "./invoice";
import { taxKey } from "./sums";
import { digitsOf, share, thousandths, toDecimal } from "./money";

export type YearBy = "invoiced" | "paid";
/** One counted invoice, or one payment with its share of the tax. `note`: a credit note, or what was given back for one, with everything below 0. */
interface Entry { row: Row; date: string; beforeTax: number; taxes: Row["taxes"]; total: number; note?: string }
export interface YearSum { currency: string; /** Invoices or payments, and credit notes or what was given back. */ count: number; notes?: number; beforeTax: number; taxes: Row["taxes"]; tax: number; total: number }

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

type Kept = Map<string, { name: string; rate: number; amount: number }>;
/** The taxes with those of the same name and rate added up; `less` takes the others off them. */
function gather(taxes: Row["taxes"], less: Row["taxes"] = []): Kept {
  const all: Kept = new Map();
  for (const [list, sign] of [[taxes, 1], [less, -1]] as const) for (const t of list) { const key = taxKey(t), was = all.get(key); all.set(key, { name: was?.name ?? t.name, rate: t.rate, amount: (was?.amount ?? 0) + sign * t.amount }); }
  return all;
}
/**
 * The payments of an invoice with credit notes, and what was given back. The tax that is in the client's money is that of what the
 * invoice still comes to on that day, so once everything is settled the parts add up to exactly the tax on what is left of it. A payment
 * that comes after a credit note for the lines of one tax can hold less of it than nothing: an earlier one held too much.
 */
function settled(row: Row): Entry[] {
  const RANK = { credit: 0, payment: 1, refund: 2 }, credited = row.credited ?? [], last = credited[credited.length - 1]?.number ?? "";
  const events = [
    ...credited.map((c) => ({ kind: "credit" as const, date: c.date, amount: 0, note: c.number, credit: c })), ...row.payments.map((p) => ({ kind: "payment" as const, ...p, note: undefined, credit: null })),
    ...(row.refunded ?? []).map((p) => ({ kind: "refund" as const, date: p.date, amount: -p.amount, note: last, credit: null })),
  ].sort((a, b) => a.date.localeCompare(b.date) || RANK[a.kind] - RANK[b.kind]);
  let due = gather(row.taxes), total = row.total, kept = 0, held: ReadonlyMap<string, number> = new Map();
  return events.flatMap((e): Entry[] => {
    if (e.credit) { due = gather([...due.values()], e.credit.taxes); total -= e.credit.total; }
    const was = held, before = kept, over = kept - total;
    kept += e.amount;
    // Settled by a credit note: what was paid is now for what is left. Else the money that comes or goes next sets it right.
    if (e.credit && kept !== total) return [];
    const now = new Map([...due].map(([key, t]) => {
      const had = was.get(key) ?? 0, all = total > 0 ? t.amount : 0;
      return [key, kept < total ? (total > 0 ? share(t.amount, kept, total) : 0) : kept === total || (before <= total && e.kind === "payment") ? all : e.kind === "refund" ? all + share(had - all, kept - total, over) : had] as const;
    }));
    held = now;
    const taxes = [...due].map(([key, t]) => ({ name: t.name, rate: t.rate, amount: (now.get(key) ?? 0) - (was.get(key) ?? 0) })).filter((t) => t.amount || e.kind === "payment");
    if (e.credit && !taxes.length) return [];
    return [{ row, date: e.date, taxes, total: e.amount, beforeTax: e.amount - taxes.reduce((n, t) => n + t.amount, 0), ...(e.note === undefined ? {} : { note: e.note }) }];
  });
}
const minus = (n: number): number => 0 - n;
/** An invoice, and each of its credit notes on its own day. */
const invoiced = (row: Row): Entry[] => [
  { row, date: row.date, beforeTax: row.beforeTax, taxes: row.taxes, total: row.total },
  ...(row.credited ?? []).map((c) => ({ row, date: c.date, beforeTax: minus(c.beforeTax), taxes: c.taxes.map((t) => ({ name: t.name, rate: t.rate, amount: minus(t.amount) })), total: minus(c.total), note: c.number })),
];

/** The parts of a year that tax is often worked out for. The first is quarter 1. */
export const QUARTERS = ["January to March", "April to June", "July to September", "October to December"] as const;
const quarterOf = (day: string): number => Math.ceil(Number(day.slice(5, 7)) / 3);

/** `quarter`: 1 to 4, for only that part of the year. */
export function entriesOf(rows: readonly Row[], year: number, by: YearBy, quarter?: number): Entry[] {
  const all = rows.filter(counts).flatMap((row) => (by === "invoiced" ? invoiced(row) : row.credited?.length ? settled(row) : payments(row)));
  return all.filter((e) => yearOf(e.date) === year && (quarter === undefined || quarterOf(e.date) === quarter)).sort((a, b) => a.date.localeCompare(b.date) || byNumber(a.row, b.row) || Number(!!a.note) - Number(!!b.note));
}

export function yearSums(entries: readonly Entry[]): YearSum[] {
  const all = new Map<string, YearSum>();
  for (const e of entries) {
    const s = all.get(e.row.currency) ?? { currency: e.row.currency, count: 0, beforeTax: 0, taxes: [], tax: 0, total: 0 };
    if (e.note === undefined) s.count++; else if (e.total) s.notes = (s.notes ?? 0) + 1;
    s.beforeTax += e.beforeTax; s.total += e.total;
    for (const t of e.taxes) {
      const same = s.taxes.find((x) => taxKey(x) === taxKey(t));
      if (same) same.amount += t.amount; else s.taxes.push({ name: t.name, rate: t.rate, amount: t.amount });
      s.tax += t.amount;
    }
    all.set(e.row.currency, s);
  }
  return [...all.values()].sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency));
}

/** The years that have something in them, newest first, and always the one of `today`. */
export const yearsOf = (rows: readonly Row[], today: string): number[] =>
  [...new Set([yearOf(today), ...rows.filter(counts).flatMap((r) => [yearOf(r.date), ...r.payments.map((p) => yearOf(p.date)), ...(r.credited ?? []).map((c) => yearOf(c.date)), ...(r.refunded ?? []).map((p) => yearOf(p.date))])])].sort((a, b) => b - a);

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^'*[=+\-@\t\r]/;
const cell = (text: string): string => `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;

/** The entries as a table a spreadsheet opens: one row each, one column for each tax there is. */
export function yearCsv(entries: readonly Entry[], by: YearBy): string {
  const taxes = [...new Map(entries.flatMap((e) => e.taxes).map((t) => [taxKey(t), t])).values()];
  // A credit note has its own number, so a column says which invoice it is for. Without one the file is as it always was.
  const credits = entries.some((e) => e.note !== undefined), head = [by === "paid" ? "Paid on" : "Date", "Number", "Client", "Currency", "Before tax", ...taxes.map((t) => `${t.name} ${thousandths(t.rate)}%`), "Total", ...(by === "paid" ? ["Invoice date"] : []), ...(credits ? ["For invoice"] : [])].map(cell);
  const rows = entries.map((e) => {
    const money = (n: number): string => toDecimal(n, e.row.currency).toFixed(digitsOf(e.row.currency));
    return [e.date, cell(e.note ?? e.row.number), cell(e.row.client), e.row.currency, money(e.beforeTax), ...taxes.map((t) => { const mine = e.taxes.filter((x) => taxKey(x) === taxKey(t)); return mine.length ? money(mine.reduce((n, x) => n + x.amount, 0)) : ""; }), money(e.total), ...(by === "paid" ? [e.row.date] : []), ...(credits ? [e.note === undefined ? "" : cell(e.row.number)] : [])].join(",");
  });
  // A byte-order mark, so a spreadsheet reads accents as they are.
  return `\uFEFF${[head.join(","), ...rows].join("\r\n")}\r\n`;
}
