// A list of records summed up by its repeating columns: for each customer, status or yes-or-no, how many rows it has and what its
// numbers come to. What a pivot table is opened for, with nothing to set. Pure; `views.ts` draws it as the "Groups" view.
import { numberSaid } from "./lineScale";

/** With fewer rows than this the table itself says it all. */
export const GROUPS_FROM = 6;
/** A column with more different values than this is a list of its own, not a way to group. */
const VALUES_MAX = 25;
const COLUMNS_MAX = 6;
const NUMBERS_MAX = 3;

export interface GroupRow { group: string; cells: string[]; value: Record<string, unknown>[] }
export interface Groups { columns: string[]; rows: GroupRow[] }

type Rec = Record<string, unknown>;
const empty = (x: unknown) => x === undefined || x === null || x === "";
const isId = (name: string) => /^id$|[_-]id$|Id$/.test(name);
const share = (n: number, of: number) => { const p = (n / of) * 100; return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`; };

/** A day or a time, but not a month or a financial year ("2026-01", "2025-26"): those are kinds. */
const isDay = (x: unknown, isWhen: (x: unknown) => boolean) => isWhen(x) && !(typeof x === "string" && x.length === 7);

/** The columns that sort rows into a few kinds: words or yes-or-no, repeating, and not a day or an id. The fewest kinds first, so the short answers are on top. */
function kinds(records: readonly Rec[], names: readonly string[], isWhen: (x: unknown) => boolean): string[] {
  const found = names.flatMap((k): { k: string; different: number }[] => {
    if (isId(k)) return [];
    const held = records.map((r) => r[k]).filter((x) => !empty(x));
    if (held.length * 2 < records.length || !held.every((x) => typeof x === "string" || typeof x === "boolean") || held.every((x) => isDay(x, isWhen))) return [];
    const different = new Set(held).size;
    return different >= 2 && different <= VALUES_MAX && different * 2 <= held.length ? [{ k, different }] : [];
  });
  return found.sort((a, b) => a.different - b.different).slice(0, COLUMNS_MAX).map((x) => x.k);
}

export function groupsOf(records: readonly Rec[], isWhen: (x: unknown) => boolean): Groups | null {
  if (records.length < GROUPS_FROM) return null;
  const names = [...new Set(records.slice(0, 200).flatMap((r) => Object.keys(r)))];
  const by = kinds(records, names, isWhen);
  if (!by.length) return null;
  const numbers = names.filter((k) => !isId(k) && records.some((r) => typeof r[k] === "number") && records.every((r) => empty(r[k]) || (typeof r[k] === "number" && Number.isFinite(r[k])))).slice(0, NUMBERS_MAX);
  // An average beside each total, while the table stays narrow enough to read.
  const averages = numbers.length < NUMBERS_MAX;
  const columns = ["Value", "Rows", "Share", ...numbers.flatMap((k) => [`Sum of ${k}`, ...(averages ? [`Average ${k}`] : [])])];
  const rows = by.flatMap((k) => {
    const groups = new Map<string, Rec[]>();
    for (const r of records) { const label = empty(r[k]) ? "(empty)" : String(r[k]), had = groups.get(label); if (had) had.push(r); else groups.set(label, [r]); }
    return [...groups].map(([label, value]) => {
      const sums = numbers.map((n) => { const held = value.flatMap((r) => (typeof r[n] === "number" ? [r[n] as number] : [])); return { n: held.length, sum: held.reduce((a, b) => a + b, 0) }; });
      return { group: k, value, first: sums[0]?.sum ?? 0, cells: [label, value.length.toLocaleString("en-US"), share(value.length, records.length), ...sums.flatMap((s) => [numberSaid(s.sum), ...(averages ? [s.n ? numberSaid(Math.round((s.sum / s.n) * 100) / 100) : ""] : [])])] };
    }).sort((a, b) => b.first - a.first || b.value.length - a.value.length || a.cells[0].localeCompare(b.cells[0]))
      .map(({ first: _f, ...row }): GroupRow => row);
  });
  return { columns, rows };
}
