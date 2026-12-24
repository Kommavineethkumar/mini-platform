// The choices behind the words of a sentence that say more than one figure for each of something: which few rows, which two periods,
// a share, an average of the groups. Pure: what is offered, and the question that each choice makes.
import { canCompare, canLimit, canMean, canShare, everyFor, keep, nextOf, periodUnit, showPeriod, startOf } from "../ask";
import type { Every, Period, Question, Sheet } from "../types";
import type { OptionGroup } from "./Choices";
import { cap } from "./words";

type Step = Exclude<Every, "weekday">;
export interface Choice { groups: OptionGroup[]; make: (value: string) => Question }
const DAY = 86_400_000;
/** More periods than this are found by typing. */
const MOST_PERIODS = 60;

const columnName = (sheet: Sheet, c: number | undefined): string => sheet.columns[c ?? -1]?.name ?? "";
/** What one group is called in "for each month", "for each Category". */
export function eachName(sheet: Sheet, q: Question): string {
  const by = q.by;
  if (!by) return "";
  if (sheet.columns[by.column]?.kind !== "date") return columnName(sheet, by.column);
  const every = by.every ?? everyFor(sheet, by.column, keep(sheet, q.only));
  return every === "weekday" ? "day of the week" : every;
}

/** How many rows of "the 5 highest". */
export function pickSizes(q: Question): Choice {
  const p = q.pick, now = p?.top ?? 5, sizes = [...new Set([1, 3, 5, 10, 20, now])].sort((a, b) => a - b);
  return { groups: [{ options: sizes.map((n) => ({ value: String(n), label: n === 1 ? "Only one row" : `${n.toLocaleString("en-US")} rows`, chosen: n === now })) }], make: (v) => (p ? { ...q, pick: { ...p, top: Number(v) } } : q) };
}
/** Highest or lowest, and of what. */
export function pickWays(sheet: Sheet, q: Question): Choice {
  const p = q.pick;
  if (!p) return { groups: [], make: () => q };
  const date = (c: number): boolean => sheet.columns[c]?.kind === "date", name = columnName(sheet, p.column);
  const way = (down: boolean): string => `${date(p.column) ? (down ? "Latest" : "Earliest") : down ? "Highest" : "Lowest"} ${name}`;
  const others = sheet.columns.flatMap((c, i) => (i !== p.column && (c.kind === "date" || (c.kind === "number" && (c.adds || c.look.percent))) ? [i] : []));
  const { pick: _pick, ...every } = q;
  return {
    groups: [
      { options: [true, false].map((down) => ({ value: down ? "down" : "up", label: way(down), chosen: p.down === down })) },
      { title: "By another column", options: others.map((i) => ({ value: String(i), label: columnName(sheet, i), kind: sheet.columns[i]?.kind })) },
      { title: "Or", options: [{ value: "every", label: "Every row" }] },
    ],
    make: (v) => (v === "every" ? every : v === "down" || v === "up" ? { ...q, pick: { ...p, down: v === "down" } } : { ...q, pick: { ...p, column: Number(v) } }),
  };
}

/** The steps of time that a column's dates lie in, the latest first. */
function periodsOf(sheet: Sheet, column: number, unit: Step, rows?: readonly number[]): Period[] {
  const starts = new Set<number>(), days = new Set<number>(), n = rows ? rows.length : sheet.rows;
  for (let i = 0; i < n; i++) {
    const k = sheet.key(rows ? (rows[i] ?? 0) : i, column);
    if (k === null || days.has(Math.floor(k / DAY))) continue;
    days.add(Math.floor(k / DAY)); starts.add(startOf(k, unit));
  }
  return [...starts].sort((a, b) => b - a).map((from) => ({ from, to: nextOf(from, unit) - 1 }));
}
/** The periods either side of a comparison can be. The earlier one always stands first, whichever of the two was changed. */
export function periodChoices(sheet: Sheet, q: Question, side: 0 | 1): Choice {
  const c = q.compare;
  if (!c) return { groups: [], make: () => q };
  const mine = c.of[side], other = c.of[side ? 0 : 1], unit = periodUnit(mine) ?? periodUnit(other) ?? "month", { compare: _compare, ...bare } = q;
  const list = periodsOf(sheet, c.column, unit), known = list.some((p) => p.from === mine.from) ? list : [mine, ...list];
  return {
    groups: [
      { options: known.filter((p) => p.from !== other.from).slice(0, MOST_PERIODS).map((p) => ({ value: String(known.indexOf(p)), label: showPeriod(p), chosen: p.from === mine.from && p.to === mine.to })) },
      { title: "Or", options: [{ value: "each", label: `Every ${unit}, not only two` }, { value: "none", label: "Do not compare" }] },
    ],
    make: (v) => {
      if (v === "none") return bare;
      if (v === "each") return { ...bare, by: { column: c.column, every: unit } };
      const next = known[Number(v)] ?? mine;
      return { ...q, compare: { ...c, of: next.from <= other.from ? [next, other] : [other, next] } };
    },
  };
}

/** One average over the groups, or a figure for each. */
export function meanChoices(sheet: Sheet, q: Question): Choice {
  const each = eachName(sheet, q), { mean: _mean, ...bare } = q;
  return { groups: [{ options: [{ value: "mean", label: `On average for each ${each}`, chosen: true }, { value: "each", label: `Only what each ${each} comes to` }] }], make: (v) => (v === "each" ? bare : q) };
}

/** Other ways to look at an answer that has groups, for whoever does not know that they can be asked for. Only those that apply and are not there yet. */
export function otherWays(sheet: Sheet, q: Question): Choice {
  const { share: _share, mark: _mark, mean: _mean, top: _top, groupsWhere: _limit, ...bare } = q, by = q.by, each = eachName(sheet, q), options: OptionGroup["options"] = [];
  if (!by) return { groups: [], make: () => q };
  if (!q.share && canShare(q)) options.push({ value: "share", label: "As parts of the whole", sub: `How much of it each ${each} is` });
  if (!q.mean && !q.pick && canMean(sheet, q)) options.push({ value: "mean", label: `Average for each ${each}`, sub: `What one ${each} comes to` });
  const unit = sheet.columns[by.column]?.kind === "date" && by.every !== "weekday" && canCompare(sheet, q) && !q.pick ? (by.every ?? everyFor(sheet, by.column, keep(sheet, q.only))) as Step : null;
  const last = unit ? periodsOf(sheet, by.column, unit, keep(sheet, q.only))[0] : undefined, before = last && unit ? { from: startOf(last.from - 1, unit), to: last.from - 1 } : undefined;
  if (last && before) options.push({ value: "compare", label: `The last two ${unit}s side by side`, sub: `${showPeriod(before)} and ${showPeriod(last)}` });
  return {
    groups: [{ options }],
    make: (v) => {
      if (v === "share") return { ...q, share: true };
      if (v === "mean") return { ...bare, mean: true };
      const { by: _by, order: _order, ...none } = bare;
      return last && before ? { ...none, compare: { column: by.column, of: [before, last] } } : q;
    },
  };
}

export const canBeLimited = (sheet: Sheet, q: Question): boolean => canLimit(sheet, q) && !q.mean;
/** The first word of the sentence when it speaks of shares, as it stands among the other ways to work something out. */
export const shareName = (q: Question): string => cap(q.measure.of === "rows" ? "share of the rows" : "share of the total");
