// What each column of a list of records holds, a row each: how full it is, its range, its usual value, its total. The first thing
// to know about a file someone sent. Pure; `views.ts` draws it as the "Columns" view.
import { numberInFull } from "./lineScale";

/** With fewer rows than this the table itself says it all. */
export const COLUMNS_FROM = 5;
/** The most columns that are drawn. A sheet can hold more; which ones to show is then the script's to say. */
const COLUMNS_MAX = 200;
export const COLUMN_HEADS = ["Column", "Holds", "Filled", "Lowest", "Typical", "Highest", "Total"] as const;

export interface ColumnRow { cells: string[]; value: unknown[] }
interface Words { isWhen(x: unknown): boolean; whenSaid(x: unknown): string; said(x: unknown): string }

const empty = (x: unknown) => x === undefined || x === null || x === "" || (typeof x === "number" && Number.isNaN(x));
export const isId = (name: string) => /^id$|[_-]id$|Id$/.test(name);

/**
 * The names of the fields in all of the records, one that only a late record has too, words first: a record gives the names that are
 * whole numbers before its others, so a sheet of "Region, 2023, 2024" would begin with the years.
 */
export function fieldsOf(records: readonly Record<string, unknown>[]): string[] {
  const names = new Set<string>();
  for (const r of records) for (const k of Object.keys(r)) names.add(k);
  const isNumber = (k: string) => /^(?:0|[1-9]\d*)$/.test(k), all = [...names];
  return [...all.filter((k) => !isNumber(k)), ...all.filter(isNumber)].slice(0, COLUMNS_MAX);
}
/** What a record holds under a name. One without the field "constructor" does not lend what every object has by that name. */
export const fieldOf = (r: unknown, name: string): unknown => (r !== null && typeof r === "object" && Object.hasOwn(r, name) ? (r as Record<string, unknown>)[name] : undefined);

export function median(sorted: readonly number[]): number {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The value met most, when it is met more than once and by nothing else as often. */
export function commonest(values: readonly string[]): { value: string; n: number; different: number } | { value: null; different: number } {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let value: string | null = null, n = 1, tie = false;
  for (const [v, c] of counts) { if (c > n) { value = v; n = c; tie = false; } else if (c === n && value !== null) tie = true; }
  return value === null || tie ? { value: null, different: counts.size } : { value, n, different: counts.size };
}

function describe(name: string, held: readonly unknown[], w: Words): string[] {
  const blank = ["", "", "", ""];
  if (!held.length) return ["Nothing", ...blank];
  if (held.every((x) => typeof x === "number" || typeof x === "bigint")) {
    const sorted = held.map(Number).sort((a, b) => a - b);
    const total = sorted.reduce((a, b) => a + b, 0);
    // An id is a name written in digits: its middle and its sum mean nothing.
    return isId(name) ? ["Ids", String(sorted[0]), "", String(sorted[sorted.length - 1]), ""]
      : ["Numbers", ...[sorted[0], median(sorted), sorted[sorted.length - 1], total].map(numberInFull)];
  }
  if (held.every((x) => w.isWhen(x))) {
    const said = held.map((x) => w.whenSaid(x)).sort();
    return ["Dates", said[0], "", said[said.length - 1], ""];
  }
  const kinds = new Set(held.map((x) => typeof x));
  const usual = commonest(held.map((x) => w.said(x)));
  const typical = usual.value === null ? "" : `${usual.value} (${usual.n})`;
  if (kinds.size === 1 && kinds.has("boolean")) return ["Yes or no", "", typical, "", ""];
  if (kinds.size === 1 && kinds.has("string")) return [usual.different === held.length ? "Words, all different" : usual.different === 1 ? "Words, all the same" : `Words, ${usual.different.toLocaleString("en-US")} different`, "", typical, "", ""];
  return [kinds.size === 1 && kinds.has("object") ? "Lists or records" : "A mix", ...blank];
}

export function columnRows(records: readonly Record<string, unknown>[], words: Words): ColumnRow[] {
  return fieldsOf(records).map((name) => {
    const value = records.map((r) => fieldOf(r, name)), held = value.filter((x) => !empty(x));
    const [holds = "", ...rest] = describe(name, held, words);
    return { value: held, cells: [name, holds, held.length === value.length ? "All" : `${held.length.toLocaleString("en-US")} of ${value.length.toLocaleString("en-US")}`, ...rest] };
  });
}
