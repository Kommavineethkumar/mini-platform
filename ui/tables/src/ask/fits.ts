// A question from outside (kept from last time, sent by another app, written by a model) checked against the sheet it is asked
// of. What cannot be asked is refused rather than guessed at: a wrong question would give a wrong answer that looks right.
import type { Column, Every, Filter, Measure, Period, Question, Sheet } from "../types";
import { canBeLatest } from "./groups";

const EVERY: readonly string[] = ["day", "week", "month", "quarter", "year", "weekday"];
const MOST_FILTERS = 20, MOST_VALUES = 1_000, LONGEST = 1_000, MOST_TOP = 1_000;

/** Adding the cells of this column up says something. */
export const canAdd = (c: Column): boolean => c.kind === "number" && c.adds && !c.look.percent;
/** Percentages have an average, though no sum. */
export const canAverage = (c: Column): boolean => c.kind === "number" && (c.adds || c.look.percent);
/** What can be asked of a column. */
export const canMeasure = (c: Column, of: Measure["of"]): boolean =>
  of === "rows" || of === "different" || (of === "sum" ? canAdd(c) : of === "average" || of === "middle" ? canAverage(c) : c.kind === "number" || c.kind === "date");

/** Parts of a whole make sense of what adds up to it: rows, and sums. */
export const canShare = (q: Question): boolean => !!q.by && (q.measure.of === "rows" || q.measure.of === "sum");
/**
 * An average over groups makes sense of what each of them adds up to or counts. "For each day of the week" would be two averages in
 * one word, and round ranges of numbers are nobody's idea of a group to average over.
 */
export const canMean = (sheet: Sheet, q: Question): boolean => {
  const by = q.by && sheet.columns[q.by.column];
  return !!by && q.by?.every !== "weekday" && (by.kind !== "number" || (!by.adds && !by.look.percent)) && (q.measure.of === "rows" || q.measure.of === "sum" || q.measure.of === "different");
};
/** A limit on the groups' figures is a number: nothing asks for the people whose latest date is over 5. */
export const canLimit = (sheet: Sheet, q: Question): boolean => !!q.by && (q.measure.of === "rows" || q.measure.of === "different" || sheet.columns[q.measure.column]?.kind === "number");
/** Two stretches of time stand on their own: they are the groups. */
export const canCompare = (sheet: Sheet, q: Question): boolean => q.measure.of === "rows" || q.measure.of === "different" || sheet.columns[q.measure.column]?.kind === "number";

/**
 * The same question without the parts that no longer go with the rest of it: for after a word of the sentence was changed. A share
 * of an average is no share, and two months side by side leave no room for "for each Category".
 */
export function mended(sheet: Sheet, question: Question): Question {
  const { by, order, first, top, share, mark, pick, groupsWhere, compare, mean, ...q } = question;
  if (compare && !by && canCompare(sheet, question)) return { ...q, compare };
  const out: Question = { ...q, ...(pick ? { pick } : {}) };
  if (!by) return out;
  out.by = by;
  if (order && (order !== "latest" || canBeLatest(sheet, by))) out.order = order;
  if (top) out.top = top;
  if (first && (order === "most" || order === "least") && !top && !share && !groupsWhere && !mean && !pick) out.first = true;
  if (share && canShare(question)) out.share = true;
  if (mark && sheet.columns[by.column]?.kind !== "number" && sheet.columns[by.column]?.kind !== "date") out.mark = mark;
  if (groupsWhere && canLimit(sheet, question)) out.groupsWhere = groupsWhere;
  // One average over all the groups, or a look at some of them.
  if (mean && canMean(sheet, question) && !share && !pick && !groupsWhere && !top) out.mean = true;
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const gone = (v: unknown): boolean => v === undefined || v === null;

export function fits(sheet: Sheet, question: unknown): Question | null {
  const columnAt = (v: unknown): Column | undefined => typeof v === "number" && Number.isInteger(v) && v >= 0 ? sheet.columns[v] : undefined;
  if (!isObject(question) || !isObject(question.measure)) return null;

  const { of, column } = question.measure;
  let measure: Measure;
  if (of === "rows") measure = { of };
  else if (of === "sum" || of === "average" || of === "middle" || of === "lowest" || of === "highest" || of === "different") {
    const c = columnAt(column);
    if (!c || !canMeasure(c, of)) return null;
    measure = { of, column: column as number };
  } else return null;

  const only: Filter[] = [];
  if (!gone(question.only)) {
    if (!Array.isArray(question.only) || question.only.length > MOST_FILTERS) return null;
    for (const given of question.only) {
      const f = filter(given, columnAt);
      if (f === null) return null;
      // A condition that every row meets is left out: the sentence would only grow.
      if (f !== "always") only.push(f);
    }
  }

  const out: Question = { measure, only };
  if (!gone(question.pick)) {
    const { column: at, down, top } = isObject(question.pick) ? question.pick : {}, c = columnAt(at);
    if (!c || (c.kind !== "number" && c.kind !== "date") || typeof down !== "boolean" || !isTop(top)) return null;
    out.pick = { column: at as number, down, top };
  }
  if (!gone(question.compare)) {
    const { column: at, of: two } = isObject(question.compare) ? question.compare : {};
    if (columnAt(at)?.kind !== "date" || !Array.isArray(two) || two.length !== 2) return null;
    const [a, b] = two.map(period);
    if (!a || !b) return null;
    // The earlier one comes first, whichever was named first. A day that is in both would be compared with itself.
    const of: [Period, Period] = a.from <= b.from ? [a, b] : [b, a];
    if (of[0].to >= of[1].from) return null;
    out.compare = { column: at as number, of };
  }
  if (!gone(question.by)) {
    if (!grouped(question, columnAt, out)) return null;
    if (out.order === "latest" && !canBeLatest(sheet, out.by)) return null;
  } else if (question.share === true || question.mean === true || !gone(question.groupsWhere)) return null;
  // What does not go together was not understood by whoever wrote it.
  return same(mended(sheet, out), out) ? out : null;
}

const same = (a: Question, b: Question): boolean => Object.keys(a).length === Object.keys(b).length;
const isTop = (v: unknown): v is number => isNumber(v) && Number.isInteger(v) && v >= 1 && v <= MOST_TOP;
const period = (v: unknown): Period | null => isObject(v) && isNumber(v.from) && isNumber(v.to) && v.from <= v.to ? { from: v.from, to: v.to } : null;
/** The ends of a span, or null when it has none, or has them back to front. */
function ends(v: Record<string, unknown>): { from?: number; to?: number } | null {
  const { from, to } = v;
  if ((!gone(from) && !isNumber(from)) || (!gone(to) && !isNumber(to)) || (gone(from) && gone(to))) return null;
  if (isNumber(from) && isNumber(to) && from > to) return null;
  return { ...(isNumber(from) ? { from } : {}), ...(isNumber(to) ? { to } : {}) };
}

/** Everything about groups. False when any of it is wrong. */
function grouped(question: Record<string, unknown>, columnAt: (v: unknown) => Column | undefined, out: Question): boolean {
  if (!isObject(question.by)) return false;
  const by = columnAt(question.by.column), every = question.by.every;
  if (!by) return false;
  if (!gone(every) && !EVERY.includes(every as string)) return false;
  out.by = { column: question.by.column as number, ...(by.kind === "date" && !gone(every) ? { every: every as Every } : {}) };
  if (!gone(question.order)) {
    if (question.order !== "most" && question.order !== "least" && question.order !== "own" && question.order !== "latest") return false;
    out.order = question.order;
  }
  if (!gone(question.top)) {
    if (!isTop(question.top)) return false;
    out.top = question.top;
  }
  for (const flag of ["share", "mean", "first"] as const) {
    if (!gone(question[flag]) && typeof question[flag] !== "boolean") return false;
    if (question[flag] === true) out[flag] = true;
  }
  if (!gone(question.mark)) {
    const { mark } = question;
    if (!Array.isArray(mark) || mark.length > MOST_FILTERS || !mark.every((v): v is string => typeof v === "string" && v.length <= LONGEST)) return false;
    if (mark.length) out.mark = [...mark];
  }
  if (!gone(question.groupsWhere)) {
    const limits = isObject(question.groupsWhere) ? ends(question.groupsWhere) : null;
    if (!limits) return false;
    out.groupsWhere = limits;
  }
  return true;
}

function filter(given: unknown, columnAt: (v: unknown) => Column | undefined): Filter | "always" | null {
  if (!isObject(given)) return null;
  const c = columnAt(given.column), column = given.column as number;
  if (!c) return null;
  switch (given.is) {
    case "empty": case "filled": return { column, is: given.is };
    case "has": {
      if (typeof given.text !== "string" || given.text.length > LONGEST) return null;
      return given.text.trim() ? { column, is: "has", text: given.text } : "always";
    }
    case "any": case "none": {
      const { values } = given;
      if (!Array.isArray(values) || values.length > MOST_VALUES || !values.every((v): v is string => typeof v === "string" && v.length <= LONGEST)) return null;
      // Any of nothing keeps no row, which nobody means to ask; none of nothing keeps them all.
      if (!values.length) return given.is === "none" ? "always" : null;
      return { column, is: given.is, values: [...values] };
    }
    case "between": case "outside": {
      const limits = c.kind === "number" || c.kind === "date" ? ends(given) : null;
      return limits && { column, is: given.is, ...limits };
    }
    case "weekday": {
      const { days } = given;
      if (c.kind !== "date" || !Array.isArray(days) || !days.length || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return null;
      return { column, is: "weekday", days: [...new Set(days as number[])].sort((a, b) => a - b) };
    }
    default: return null;
  }
}
