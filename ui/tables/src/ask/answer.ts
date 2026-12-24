// Working out an answer. Only code ever does this: a sentence goes in, and figures come out with the rows they came from.
import type { Answer, Group, Measure, Question, Sheet } from "../types";
import { EMPTY, type Keys, keysOf, NUMBER, wordsOf } from "./cells";
import { byPlace, orderOf, split } from "./groups";
import { keep } from "./rows";
import { showCount, showDate, showNumber } from "./show";

/**
 * The sum of a column's numbers over some rows. Added as whole numbers of the smallest digit found in the column, so that 0.1
 * and 0.2 make 0.3, and past what a double can hold, in whole numbers of any size. Numbers no decimal writes (1/3, from a
 * formula) are added with the lost part carried along and given to 15 digits, as a spreadsheet does.
 */
function sumOf({ key, state, digits }: Keys, rows: readonly number[]): { sum: number; count: number; average: number } {
  let count = 0;
  if (digits !== null) {
    const scale = 10 ** digits;
    let part = 0, big = 0n;
    for (const r of rows) {
      if (state[r] !== NUMBER) continue;
      const n = Math.round(key[r] * scale);
      if (Math.abs(part) + Math.abs(n) > Number.MAX_SAFE_INTEGER) { big += BigInt(part); part = 0; }
      part += n;
      count++;
    }
    if (big === 0n) return { sum: part / scale, count, average: part / (scale * count) };
    const sum = Number(`${big + BigInt(part)}e-${digits}`);
    return { sum, count, average: sum / count };
  }
  let sum = 0, lost = 0;
  for (const r of rows) {
    if (state[r] !== NUMBER) continue;
    const n = key[r], next = sum + n;
    lost += Math.abs(sum) >= Math.abs(n) ? sum - next + n : n - next + sum;
    sum = next;
    count++;
  }
  const total = Number.isFinite(sum) ? Number((sum + lost).toPrecision(15)) : sum;
  return { sum: total, count, average: total / count };
}

/** One figure from some rows, or null when they give nothing to work with. No rows at all still add up to nothing: 0. */
export function figure(sheet: Sheet, measure: Measure, rows: readonly number[]): number | null {
  if (measure.of === "rows") return rows.length;
  const column = sheet.columns[measure.column];
  if (!column) return null;
  const seen = new Set<number>();
  if (measure.of === "different") {
    const { code } = wordsOf(sheet, measure.column);
    if (column.kind === "text") { for (const r of rows) if (code[r]) seen.add(code[r]); return seen.size; }
    // "5" and "5.0" are one number, and what is no number at all is still something different.
    const { key, state } = keysOf(sheet, measure.column), odd = new Set<number>();
    for (const r of rows) if (state[r] === NUMBER) seen.add(key[r]); else if (state[r] !== EMPTY) odd.add(code[r]);
    return seen.size + odd.size;
  }
  if (column.kind === "text") return null;
  const keys = keysOf(sheet, measure.column), { key, state } = keys;
  if (measure.of === "sum" || measure.of === "average") {
    const { sum, count, average } = sumOf(keys, rows);
    if (measure.of === "average") return count ? average : null;
    return count || !rows.length ? sum : null;
  }
  if (measure.of === "middle") {
    const found: number[] = [];
    for (const r of rows) if (state[r] === NUMBER) found.push(key[r]);
    if (!found.length) return null;
    const sorted = Float64Array.from(found).sort(), half = sorted.length >> 1;
    if (sorted.length % 2) return sorted[half];
    if (keys.digits === null) return (sorted[half - 1] + sorted[half]) / 2;
    const scale = 10 ** keys.digits;
    return (Math.round(sorted[half - 1] * scale) + Math.round(sorted[half] * scale)) / (2 * scale);
  }
  let best: number | null = null;
  for (const r of rows) if (state[r] === NUMBER && (best === null || (measure.of === "lowest" ? key[r] < best : key[r] > best))) best = key[r];
  return best;
}

/** A figure as a person reads it, in the look of its column. */
function shown(sheet: Sheet, measure: Measure, value: number | null): string {
  if (value === null) return "–";
  if (measure.of === "rows" || measure.of === "different") return showCount(value);
  const column = sheet.columns[measure.column];
  if (column.kind === "date") return showDate(value, undefined, column.timed);
  if (column.kind === "yesno") return showCount(value);
  return showNumber(column, value, measure.of === "average" || measure.of === "middle");
}

export function answer(sheet: Sheet, question: Question): Answer {
  const { measure, by, top } = question, rows = keep(sheet, question.only);
  const group = (label: string, of: readonly number[], rest?: boolean): Group => {
    const value = figure(sheet, measure, of);
    return { label, value, shown: shown(sheet, measure, value), rows: of, ...(rest ? { rest } : {}) };
  };
  const left = { empty: 0, other: 0 };
  if (measure.of !== "rows" && sheet.columns[measure.column]) {
    const words = measure.of === "different" || sheet.columns[measure.column].kind === "text";
    if (words) { const { code } = wordsOf(sheet, measure.column); for (const r of rows) if (!code[r]) left.empty++; else if (measure.of !== "different") left.other++; }
    else { const { state } = keysOf(sheet, measure.column); for (const r of rows) if (state[r] === EMPTY) left.empty++; else if (state[r] !== NUMBER) left.other++; }
  }
  const all = group(question.only.length ? "All of these rows" : "All rows", rows);
  if (!by || !sheet.columns[by.column]) return { question, all, groups: [], rows, left };

  const sorted = orderOf(sheet, question);
  // A month in which nothing happened is a nought on the chart, not a month that is left out. An average of nothing is no figure.
  const quiet = sorted === "own" && (measure.of === "rows" || measure.of === "sum" || measure.of === "different");
  const parts = split(sheet, by, rows, quiet), held: number[][] = parts.labels.map(() => []);
  for (let i = 0; i < rows.length; i++) held[parts.at[i]].push(rows[i]);
  const own = byPlace(parts), list = held.map((of, i) => ({ i, group: group(parts.labels[i], of) }));
  list.sort((a, b) => {
    if (sorted === "own") return own(a.i, b.i);
    const x = a.group.value, y = b.group.value;
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || own(a.i, b.i);
    return (sorted === "most" ? y - x : x - y) || own(a.i, b.i);
  });
  const groups = list.map((g) => g.group);
  if (!top || top < 1 || groups.length <= top) return { question, all, groups, rows, left };

  // Worked out from the rows themselves: averages do not average, and two groups may share a customer.
  const first = new Set(list.slice(0, top).map((g) => g.i)), rest: number[] = [];
  for (let i = 0; i < rows.length; i++) if (!first.has(parts.at[i])) rest.push(rows[i]);
  return { question, all, groups: [...groups.slice(0, top), group("Everything else", rest, true)], rows, left };
}
