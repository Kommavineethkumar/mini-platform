// Make a table from these files (Labs): what a careful bookkeeper looks at over the whole table: the same invoice twice, sums that do not
// come out, a number missing in a sender's row of them, a date far from the others. It points; it never changes a cell. Pure.
import { cents } from "./amounts";
import { dayNumber } from "./days";
import { nameKey } from "./parties";
import type { ColumnId, RowValues } from "./table";

export interface CheckRow { path: string; name: string; values: RowValues; /** Net and tax ought to make the total. */ adds?: boolean; print?: string }
export interface Note { id: string; kind: "twice" | "sums" | "gap" | "far" | "early"; text: string; /** The rows it is about, and the cell to look at. */ paths: string[]; column: ColumnId; /** The row to leave out, for the same invoice twice. */ spare?: string }
export interface Words { amount: (v: string, currency: string) => string; day: (v: string) => string }

const named = (rows: readonly CheckRow[]) => rows.map((r) => `“${r.name}”`).join(" and ");
const of = (row: CheckRow, id: ColumnId) => row.values[id]?.v ?? "";
const bare = (code: string) => code.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/^0+/, "");

function twice(rows: readonly CheckRow[]): Note[] {
  const groups = new Map<string, CheckRow[]>(), had = new Set<string>(), out: Note[] = [];
  const add = (key: string, row: CheckRow) => { groups.set(key, [...(groups.get(key) ?? []), row]); };
  for (const row of rows) {
    const from = nameKey(of(row, "from")), number = bare(of(row, "number")), total = of(row, "total"), day = of(row, "day");
    if (row.print) add(`p ${row.print}`, row);
    if (from && number) add(`n ${from}\n${number}`, row);
    else if (from && total && day) add(`s ${from}\n${total}\n${day}`, row);
  }
  for (const [key, all] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
    const left = all.filter((r) => !had.has(r.path)), [first, second] = left;
    if (!first || !second) continue;
    for (const r of left) had.add(r.path);
    // The one with "(1)" or "copy" in its name is the spare one.
    const spare = [...left].sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name)).at(-1), same = key.startsWith("p "), equal = new Set(left.map((r) => of(r, "total"))).size === 1;
    out.push({ id: `twice:${left.map((r) => r.path).sort().join("|")}`, kind: "twice", paths: left.map((r) => r.path), column: "number", ...(spare && equal ? { spare: spare.path } : {}),
      text: left.length > 2 ? `The same ${same ? "paper" : "number"} is here ${left.length} times: ${named(left.slice(0, 3))}${left.length > 3 ? " and more" : ""}.` : same ? `${named(left)} say the same.` : equal ? `${named(left)} are the same invoice.` : `${named(left)} have the same number and different totals.` });
  }
  return out;
}

function sums(rows: readonly CheckRow[], words: Words): Note[] {
  return rows.flatMap((row) => {
    const net = of(row, "net"), tax = of(row, "tax"), total = of(row, "total"), currency = of(row, "currency");
    if (!row.adds || !net || !tax || !total || Math.abs(cents(Number(net)) + cents(Number(tax)) - cents(Number(total))) <= 2) return [];
    return [{ id: `sums:${row.path}:${net}:${tax}:${total}`, kind: "sums" as const, paths: [row.path], column: "total" as const,
      text: `In “${row.name}” net ${words.amount(net, "")} and tax ${words.amount(tax, "")} make ${words.amount(((cents(Number(net)) + cents(Number(tax))) / 100).toFixed(2), currency)}, but the total says ${words.amount(total, currency)}.` }];
  });
}

/** The number at the end of a code, and what stands before it. */
const tail = (code: string) => { const m = /^(.*?)(\d{1,9})$/.exec(code.trim()); return m ? { head: m[1] ?? "", n: Number(m[2]), width: (m[2] ?? "").length } : undefined; };
function gaps(rows: readonly CheckRow[]): Note[] {
  const groups = new Map<string, { row: CheckRow; n: number; width: number; head: string }[]>();
  for (const row of rows) {
    const from = nameKey(of(row, "from")), t = tail(of(row, "number"));
    if (!from || !t) continue;
    const key = `${from}\n${t.head.toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), { row, ...t }]);
  }
  return [...groups.values()].flatMap((all) => {
    const ns = [...new Set(all.map((a) => a.n))].sort((a, b) => a - b), first = ns[0] ?? 0, last = ns.at(-1) ?? 0, missing: number[] = [];
    // Only a sender whose numbers follow each other: most number the papers of all their customers in one row.
    if (ns.length < 3 || last - first + 1 - ns.length > Math.max(1, Math.floor(ns.length / 4)) || last - first + 1 === ns.length) return [];
    for (let n = first; n < last; n++) if (!ns.includes(n)) missing.push(n);
    const one = all.find((a) => a.n > (missing[0] ?? 0)) ?? all[0];
    if (!one) return [];
    const codes = missing.map((n) => `${one.head}${String(n).padStart(one.width, "0")}`);
    return [{ id: `gap:${codes.join("|")}`, kind: "gap" as const, paths: all.map((a) => a.row.path), column: "number" as const, text: `${codes.join(" and ")} from ${of(one.row, "from")} ${codes.length === 1 ? "is" : "are"} not here, though the numbers before and after ${codes.length === 1 ? "it" : "them"} are.` }];
  });
}

function far(rows: readonly CheckRow[], today: string, words: Words): Note[] {
  const dated = rows.flatMap((row) => { const v = of(row, "day"); return v ? [{ row, v, n: dayNumber(v) }] : []; }), out: Note[] = [], now = dayNumber(today);
  const ns = dated.map((d) => d.n).sort((a, b) => a - b), middle = ns[Math.floor(ns.length / 2)] ?? 0, off = ns.map((n) => Math.abs(n - middle)).sort((a, b) => a - b), usual = off[Math.floor(off.length * 0.75)] ?? 0, limit = Math.max(180, usual * 4);
  for (const { row, v, n } of dated) {
    const due = of(row, "due");
    if (due && dayNumber(due) < n) out.push({ id: `early:${row.path}:${v}:${due}`, kind: "early", paths: [row.path], column: "due", text: `“${row.name}” is due on ${words.day(due)}, before its own date, ${words.day(v)}.` });
    else if (n > now + 7) out.push({ id: `far:${row.path}:${v}`, kind: "far", paths: [row.path], column: "day", text: `The date of “${row.name}”, ${words.day(v)}, has not come yet.` });
    else if (ns.length > 4 && Math.abs(n - middle) > limit) out.push({ id: `far:${row.path}:${v}`, kind: "far", paths: [row.path], column: "day", text: `The date of “${row.name}”, ${words.day(v)}, is far from the others.` });
  }
  return out;
}

/** What is worth a look, the costliest slip first. */
export function checkAll(rows: readonly CheckRow[], today: string, words: Words): Note[] {
  return [...twice(rows), ...sums(rows, words), ...far(rows, today, words), ...gaps(rows)];
}

/** One sum for each currency, in the order they come. Cells that are not certain are in it and counted. */
export function totals(rows: readonly CheckRow[], column: ColumnId): { currency: string; sum: number; n: number }[] {
  const out = new Map<string, { sum: number; n: number }>();
  for (const row of rows) {
    const v = of(row, column);
    if (!v || !Number.isFinite(Number(v))) continue;
    const key = of(row, "currency"), had = out.get(key) ?? { sum: 0, n: 0 };
    had.sum += cents(Number(v)); had.n++;
    out.set(key, had);
  }
  return [...out].map(([currency, { sum, n }]) => ({ currency, sum: sum / 100, n })).sort((a, b) => b.n - a.n || a.currency.localeCompare(b.currency));
}
