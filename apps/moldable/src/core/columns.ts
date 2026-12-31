// What each column of a list of records holds, a row each: how full it is, its range, its usual value, its total. The first thing
// to know about a file someone sent. Pure; `views.ts` draws it as the "Columns" view.
import { numberInFull } from "./lineScale";
import { writtenDays } from "./writtenDays";

/** With fewer rows than this the table itself says it all. */
export const COLUMNS_FROM = 5;
const COLUMNS_MAX = 100;
export const COLUMN_HEADS = ["Column", "Holds", "Filled", "Lowest", "Typical", "Highest", "Total"] as const;

export interface ColumnRow { cells: string[]; value: unknown[] }
interface Words { isWhen(x: unknown): boolean; whenKey(x: unknown): string; whenSaid(x: unknown): string; said(x: unknown): string }

const empty = (x: unknown) => x === undefined || x === null || x === "" || (typeof x === "number" && Number.isNaN(x));
export const isId = (name: string) => /^id$|[_-]id$|Id$/.test(name);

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
      : ["Numbers", numberInFull(sorted[0]), numberInFull(median(sorted)), numberInFull(sorted[sorted.length - 1]), numberInFull(total)];
  }
  const written = writtenDays(held);
  if (written || held.every((x) => w.isWhen(x))) {
    const key = written ?? w.whenKey;
    let first = held[0], last = held[0];
    for (const x of held) { if (key(x) < key(first)) first = x; if (key(x) > key(last)) last = x; }
    return ["Dates", w.whenSaid(first), "", w.whenSaid(last), ""];
  }
  const kinds = new Set(held.map((x) => typeof x));
  const usual = commonest(held.map((x) => w.said(x)));
  const typical = usual.value === null ? "" : `${usual.value} (${usual.n})`;
  if (kinds.size === 1 && kinds.has("boolean")) return ["Yes or no", "", typical, "", ""];
  if (kinds.size === 1 && kinds.has("string")) return [usual.different === held.length ? "Words, all different" : usual.different === 1 ? "Words, all the same" : `Words, ${usual.different.toLocaleString("en-US")} different`, "", typical, "", ""];
  return [kinds.size === 1 && kinds.has("object") ? "Lists or records" : "A mix", ...blank];
}

/**
 * The names the records have between them, in the order they are met: a field of the last one only is a column too. An object holds
 * names that are whole numbers before all others, so the years of "Region, 2024, 2025" are put back behind the words.
 */
export function fieldsOf(records: readonly Record<string, unknown>[]): string[] {
  const names = new Set<string>();
  for (const r of records) {
    if (names.size >= COLUMNS_MAX) break;
    for (const k of Object.keys(r)) names.add(k);
  }
  const all = [...names], digits = (k: string) => /^(?:0|[1-9]\d*)$/.test(k);
  return [...all.filter((k) => !digits(k)), ...all.filter(digits)].slice(0, COLUMNS_MAX);
}

/** What a record holds under a name. One without a field "constructor" does not lend what every object has by that name. */
export const fieldOf = (r: Record<string, unknown>, name: string): unknown => (Object.hasOwn(r, name) ? r[name] : undefined);

export function columnRows(records: readonly Record<string, unknown>[], words: Words): ColumnRow[] {
  return fieldsOf(records).map((name) => {
    const value = records.map((r) => fieldOf(r, name)), held = value.filter((x) => !empty(x));
    const [holds = "", ...rest] = describe(name, held, words);
    return { value: held, cells: [name, holds, held.length === value.length ? "All" : `${held.length.toLocaleString("en-US")} of ${value.length.toLocaleString("en-US")}`, ...rest] };
  });
}
