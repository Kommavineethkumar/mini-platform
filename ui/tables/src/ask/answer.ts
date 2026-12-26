// Working out an answer. Only code ever does this: a sentence goes in, and figures come out with the rows they came from.
import type { Answer, Change, Column, Group, Measure, Question, Sheet } from "../types";
import { EMPTY, fold, type Keys, keysOf, NUMBER, once, wordsOf } from "./cells";
import { mended } from "./fits";
import { byPlace, isKind, orderOf, split } from "./groups";
import { keep, pickRows } from "./rows";
import { showCount, showDate, showNumber, showPart, showPeriod } from "./show";

/** Which figure of `n` each of the rows goes into, in the order of the rows; left out: all go into the one. -1 for none. */
type Into = Int32Array | null;

/**
 * The sums of a column's numbers over some rows. Added as whole numbers of the smallest digit found in the column, so that 0.1
 * and 0.2 make 0.3, and past what a double can hold, in whole numbers of any size. Numbers no decimal writes (1/3, from a
 * formula) are added with the lost part carried along and given to 15 digits, as a spreadsheet does.
 */
function sumsOf({ key, state, digits }: Keys, rows: readonly number[], at: Into, n: number): { sum: Float64Array; count: Float64Array; average: Float64Array } {
  const sum = new Float64Array(n), count = new Float64Array(n), average = new Float64Array(n);
  if (digits !== null) {
    const scale = 10 ** digits, part = new Float64Array(n), big = new Map<number, bigint>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], g = at ? at[i] : 0;
      if (g < 0 || state[r] !== NUMBER) continue;
      const v = Math.round(key[r] * scale);
      if (Math.abs(part[g]) + Math.abs(v) > Number.MAX_SAFE_INTEGER) { big.set(g, (big.get(g) ?? 0n) + BigInt(part[g])); part[g] = 0; }
      part[g] += v;
      count[g]++;
    }
    for (let g = 0; g < n; g++) {
      const more = big.get(g) ?? 0n;
      if (more === 0n) { sum[g] = part[g] / scale; average[g] = part[g] / (scale * count[g]); }
      else { sum[g] = Number(`${more + BigInt(part[g])}e-${digits}`); average[g] = sum[g] / count[g]; }
    }
    return { sum, count, average };
  }
  const lost = new Float64Array(n);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], g = at ? at[i] : 0;
    if (g < 0 || state[r] !== NUMBER) continue;
    const v = key[r], was = sum[g], next = was + v;
    lost[g] += Math.abs(was) >= Math.abs(v) ? was - next + v : v - next + was;
    sum[g] = next;
    count[g]++;
  }
  for (let g = 0; g < n; g++) { if (Number.isFinite(sum[g])) sum[g] = Number((sum[g] + lost[g]).toPrecision(15)); average[g] = sum[g] / count[g]; }
  return { sum, count, average };
}

/** The places in `rows` of each figure's own, one figure after the other: figure g has `list` from `from[g]` up to `from[g + 1]`. */
function apart(rows: readonly number[], at: Into, n: number): { from: Int32Array; list: Int32Array } {
  const from = new Int32Array(n + 1);
  for (let i = 0; i < rows.length; i++) { const g = at ? at[i] : 0; if (g >= 0) from[g + 1]++; }
  for (let g = 0; g < n; g++) from[g + 1] += from[g];
  const next = from.slice(0, n), list = new Int32Array(from[n]);
  for (let i = 0; i < rows.length; i++) { const g = at ? at[i] : 0; if (g >= 0) list[next[g]++] = rows[i]; }
  return { from, list };
}
/** What each row of a column says, as a number: 0 for nothing. "5" and "5.0" are one number, and what is no number at all is still something different. */
const saysOf = (sheet: Sheet, col: number): { says: Int32Array; most: number } => once(sheet, `says:${col}`, () => {
  const { code, folds } = wordsOf(sheet, col);
  if (sheet.columns[col].kind === "text") return { says: code, most: folds.length };
  const { key, state } = keysOf(sheet, col), says = new Int32Array(sheet.rows), known = new Map<number, number>();
  let most = folds.length;
  for (let r = 0; r < sheet.rows; r++) {
    if (state[r] === EMPTY) continue;
    if (state[r] !== NUMBER) { says[r] = code[r]; continue; }
    let k = known.get(key[r]);
    if (k === undefined) { k = most++; known.set(key[r], k); }
    says[r] = k;
  }
  return { says, most };
});

/**
 * Many figures from one going over of the rows: `at` says into which of the `n` each row goes. Null where they give nothing to work
 * with. No rows at all still add up to nothing: 0. Every figure anyone sees of a table comes from here, one or many.
 */
export function figures(sheet: Sheet, measure: Measure, rows: readonly number[], at: Into, n: number): (number | null)[] {
  const out = new Array<number | null>(n).fill(null), held = new Float64Array(n);
  for (let i = 0; i < rows.length; i++) { const g = at ? at[i] : 0; if (g >= 0) held[g]++; }
  if (measure.of === "rows") return Array.from(held);
  const column = sheet.columns[measure.column];
  if (!column) return out;
  if (measure.of === "different") {
    const { says, most } = saysOf(sheet, measure.column), { from, list } = apart(rows, at, n), last = new Int32Array(most).fill(-1);
    return out.map((_, g) => { let k = 0; for (let i = from[g]; i < from[g + 1]; i++) { const s = says[list[i]]; if (s && last[s] !== g) { last[s] = g; k++; } } return k; });
  }
  if (column.kind === "text") return out;
  const keys = keysOf(sheet, measure.column), { key, state } = keys;
  if (measure.of === "sum" || measure.of === "average") {
    const { sum, count, average } = sumsOf(keys, rows, at, n), mean = measure.of === "average";
    return out.map((_, g) => (mean ? (count[g] ? average[g] : null) : count[g] || !held[g] ? sum[g] : null));
  }
  if (measure.of === "middle") {
    const { from, list } = apart(rows, at, n), scale = keys.digits === null ? 0 : 10 ** keys.digits;
    return out.map((_, g) => {
      const found: number[] = [];
      for (let i = from[g]; i < from[g + 1]; i++) if (state[list[i]] === NUMBER) found.push(key[list[i]]);
      if (!found.length) return null;
      const sorted = Float64Array.from(found).sort(), half = sorted.length >> 1;
      if (sorted.length % 2) return sorted[half];
      return scale ? (Math.round(sorted[half - 1] * scale) + Math.round(sorted[half] * scale)) / (2 * scale) : (sorted[half - 1] + sorted[half]) / 2;
    });
  }
  const low = measure.of === "lowest";
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], g = at ? at[i] : 0;
    if (g < 0 || state[r] !== NUMBER) continue;
    const best = out[g], k = key[r];
    if (best === null || (low ? k < best : k > best)) out[g] = k;
  }
  return out;
}
/** One figure from some rows. */
export const figure = (sheet: Sheet, measure: Measure, rows: readonly number[]): number | null => figures(sheet, measure, rows, null, 1)[0];

/** A figure as a person reads it, in the look of its column. `fine`: with the digits an average needs. */
export function shown(sheet: Sheet, measure: Measure, value: number | null, fine = measure.of === "average" || measure.of === "middle"): string {
  if (value === null) return "–";
  const column = measure.of === "rows" || measure.of === "different" ? undefined : sheet.columns[measure.column];
  if (!column || column.kind === "yesno") return fine ? showNumber(COUNT, value, true) : showCount(value);
  return column.kind === "date" ? showDate(value, undefined, column.timed) : showNumber(column, value, fine);
}
/** A count, where it has to be written like a number of a column. */
const COUNT: Column = { name: "", kind: "number", adds: true, look: { prefix: "", suffix: "", decimals: 0, percent: false } };

/** What was left out of the figures, and why. */
export function leftOf(sheet: Sheet, measure: Measure, rows: readonly number[]): Answer["left"] {
  const left = { empty: 0, other: 0 };
  if (measure.of === "rows" || !sheet.columns[measure.column]) return left;
  if (measure.of === "different" || sheet.columns[measure.column].kind === "text") { const { code } = wordsOf(sheet, measure.column); for (const r of rows) if (!code[r]) left.empty++; else if (measure.of !== "different") left.other++; }
  else { const { state } = keysOf(sheet, measure.column); for (const r of rows) if (state[r] === EMPTY) left.empty++; else if (state[r] !== NUMBER) left.other++; }
  return left;
}

/** What stands under a column or a group of rows: a figure of the column's own cells. "filled" is how many of them hold something. */
export type Total = "sum" | "average" | "lowest" | "highest" | "filled" | "different";
/** One such figure from some rows, reckoned and written as an answer is. */
export function total(sheet: Sheet, of: Total, column: number, rows: readonly number[]): { value: number | null; shown: string } {
  if (of === "filled") { const n = rows.length - leftOf(sheet, { of: sheet.columns[column]?.kind === "text" ? "different" : "highest", column }, rows).empty; return { value: n, shown: showCount(n) }; }
  const measure: Measure = { of, column }, value = figure(sheet, measure, rows);
  return { value, shown: shown(sheet, measure, value) };
}

export function answer(sheet: Sheet, asked: Question): Answer {
  // What does not go with the rest is not reckoned with, and the sentence does not say it either (say.ts).
  const question = mended(sheet, asked), { measure, by, top, pick, compare } = question;
  const group = (label: string, of: readonly number[], rest?: boolean): Group => {
    const value = figure(sheet, measure, of);
    return { label, value, shown: shown(sheet, measure, value), rows: of, ...(rest ? { rest } : {}) };
  };
  let rows = keep(sheet, question.only);
  if (compare) return compared(sheet, question, compare, rows, group);
  const more: Partial<Answer> = {};
  if (pick && sheet.columns[pick.column]) {
    const { rows: first, tied, edge } = pickRows(sheet, rows, pick), column = sheet.columns[pick.column];
    rows = first;
    if (tied.length) more.tied = { rows: tied, shown: column.kind === "date" ? showDate(edge, undefined, column.timed) : showNumber(column, edge) };
  }
  const all = group(question.only.length || pick ? "All of these rows" : "All rows", rows), left = leftOf(sheet, measure, rows);
  if (!by || !sheet.columns[by.column]) return { question, all, groups: [], rows, left, ...more };

  const sorted = orderOf(sheet, question), { groupsWhere, mean } = question, week = by.every === "weekday" && sheet.columns[by.column].kind === "date";
  // A month in which nothing happened is a nought on the chart, not a month that is left out, and it counts for the average and for
  // "months under 100". In any order: the month with the least may be the one that nothing happened in. An average of nothing is no
  // figure.
  const counts = measure.of === "rows" || measure.of === "sum" || measure.of === "different", dated = sheet.columns[by.column].kind === "date", quiet = counts && (sorted === "own" || dated || !!groupsWhere || !!mean);
  const parts = split(sheet, by, rows, quiet, week ? weekdaysIn(question) : undefined), held: number[][] = parts.labels.map(() => []);
  for (let i = 0; i < rows.length; i++) held[parts.at[i]].push(rows[i]);
  const own = byPlace(parts), list = held.map((of, i) => ({ i, group: group(parts.labels[i], of) }));
  list.sort((a, b) => {
    if (sorted === "own") return own(a.i, b.i);
    // Turned round, but what has no date stays at the end.
    if (sorted === "latest") return isKind(parts, a.i) && isKind(parts, b.i) ? own(b.i, a.i) : own(a.i, b.i);
    const x = a.group.value, y = b.group.value;
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || own(a.i, b.i);
    return (sorted === "most" ? y - x : x - y) || own(a.i, b.i);
  });

  if (mean) {
    const of = list.filter((g) => isKind(parts, g.i) && g.group.value !== null), n = of.length + parts.unshown, inside = of.reduce((s, g) => s + g.group.rows.length, 0);
    // Added up from the rows, to the cent; different people of each month are counted anew each month.
    const sum = measure.of === "different" ? of.reduce((s, g) => s + (g.group.value ?? 0), 0) : inside === rows.length ? all.value : figure(sheet, measure, of.flatMap((g) => g.group.rows));
    const value = n && sum !== null ? sum / n : null;
    more.mean = { value, shown: shown(sheet, measure, value, true), groups: n, out: rows.length - inside };
  }
  let kept = list;
  if (groupsWhere) {
    const { from = Number.NEGATIVE_INFINITY, to = Number.POSITIVE_INFINITY } = groupsWhere;
    kept = list.filter(({ group: { value } }) => value !== null && value >= from && value <= to);
    more.kept = { groups: kept.length, of: list.length };
    if (kept.length < list.length) more.dropped = { groups: list.length - kept.length, rows: list.reduce((n, g) => n + g.group.rows.length, 0) - kept.reduce((n, g) => n + g.group.rows.length, 0) };
  }
  let groups = kept.map((g) => g.group);
  if (question.mark) {
    const marks = new Set(question.mark.map(fold));
    for (const g of kept) if (marks.has(isKind(parts, g.i) ? fold(g.group.label) : "")) g.group.marked = true;
  }
  if (top && top >= 1 && groups.length > top) {
    // Worked out from the rows themselves: averages do not average, and two groups may share a customer.
    const rest = new Uint8Array(held.length), others: number[] = [];
    // One the person asked for by name is never among the rest.
    const named = kept.slice(top).filter((g) => g.group.marked);
    for (const g of kept.slice(top)) if (!g.group.marked) rest[g.i] = 1;
    for (let i = 0; i < rows.length; i++) if (rest[parts.at[i]]) others.push(rows[i]);
    groups = [...groups.slice(0, top), ...named.map((g) => g.group), ...(others.length || !named.length ? [group("Everything else", others, true)] : [])];
  }
  if (question.share) {
    // A refund is a part of nothing: once figures lie on both sides of nought, one of them can be more than the whole.
    const whole = all.value ?? 0, below = list.some((g) => (g.group.value ?? 0) < 0), above = list.some((g) => (g.group.value ?? 0) > 0);
    if (below && above) more.unshared = "mixed";
    else if (whole === 0) more.unshared = "nothing";
    else for (const g of groups) if (g.value !== null) { g.part = g.value / whole; g.partShown = showPart(g.part); }
  }
  return { question, all, groups, rows, left, ...more };
}

/** The days of the week that a question's conditions leave: Monday is no quiet day of a question about weekends. */
function weekdaysIn(q: Question): number[] {
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => q.only.every((f) => f.is !== "weekday" || f.column !== q.by?.column || f.days.includes(d)));
}

/** Two stretches of time and how far the later one is from the earlier. */
function compared(sheet: Sheet, question: Question, { column, of }: NonNullable<Question["compare"]>, all: readonly number[], group: (label: string, of: readonly number[]) => Group): Answer {
  const { key } = keysOf(sheet, column), inside = of.map(({ from, to }) => all.filter((r) => key[r] >= from && key[r] <= to));
  const [before, after] = inside.map((rows, i) => group(showPeriod(of[i]), rows)), rows = all.filter((r) => of.some(({ from, to }) => key[r] >= from && key[r] <= to));
  return { question, all: group("All of these rows", rows), groups: [before, after], rows, left: leftOf(sheet, question.measure, rows), change: changeOf(sheet, question.measure, before, after) };
}

function changeOf(sheet: Sheet, measure: Measure, before: Group, after: Group): Change {
  if (before.value === null || after.value === null) return { value: null, shown: "–", words: `There is nothing to compare: ${(before.value === null ? before : after).label} has no figure.` };
  const column = measure.of === "rows" || measure.of === "different" ? COUNT : sheet.columns[measure.column], adds = measure.of === "sum" || column === COUNT;
  // The difference of two sums has no more digits than they have; that of two averages may be a speck that is none.
  const digits = measure.of === "sum" ? keysOf(sheet, measure.column).digits : null, rough = after.value - before.value;
  const value = digits !== null && Math.abs(rough) * 10 ** digits <= Number.MAX_SAFE_INTEGER ? Math.round(rough * 10 ** digits) / 10 ** digits : Math.abs(rough) < 1e-12 * Math.max(Math.abs(after.value), Math.abs(before.value)) ? 0 : rough;
  if (value === 0) return { value: 0, shown: "the same", words: `${after.label} is the same as ${before.label}: ${after.shown}.` };
  // Between 40% and 50% lie ten points, and "10% more" would be 44%.
  const points = column.look.percent, size = showNumber(points ? { ...column, look: { ...column.look, suffix: "" } } : column, Math.abs(value), !adds);
  // Money that went out is written below nought. There "more" would be taken for more spent, when it is the other way round.
  const sums = adds && before.value >= 0 && after.value >= 0, way = column === COUNT ? (value > 0 ? "more" : "fewer") : sums ? (value > 0 ? "more" : "less") : value > 0 ? "higher" : "lower";
  const shown = /[1-9]/.test(size) ? `${size}${points ? ` ${size === "1" ? "point" : "points"}` : ""} ${way}` : `a little ${way}`;
  const percent = !points && before.value > 0 && after.value >= 0 ? showPart(Math.abs(value) / before.value) : undefined;
  return { value, shown, ...(percent ? { percent } : {}), words: `${after.label} ${column === COUNT ? "has" : sums ? "comes to" : "is"} ${shown} than ${before.label}${percent ? ` (${percent})` : ""}.` };
}
