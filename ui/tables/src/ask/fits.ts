// A question from outside (kept from last time, sent by another app, written by a model) checked against the sheet it is asked
// of. What cannot be asked is refused rather than guessed at: a wrong question would give a wrong answer that looks right.
import type { Column, Every, Filter, Measure, Question, Sheet } from "../types";

const EVERY: readonly string[] = ["day", "week", "month", "quarter", "year"];
const MOST_FILTERS = 20, MOST_VALUES = 1_000, LONGEST = 1_000, MOST_TOP = 1_000;

/** Adding the cells of this column up says something. */
export const canAdd = (c: Column): boolean => c.kind === "number" && c.adds && !c.look.percent;
/** Percentages have an average, though no sum. */
export const canAverage = (c: Column): boolean => c.kind === "number" && (c.adds || c.look.percent);
/** What can be asked of a column. */
export const canMeasure = (c: Column, of: Measure["of"]): boolean =>
  of === "rows" || of === "different" || (of === "sum" ? canAdd(c) : of === "average" || of === "middle" ? canAverage(c) : c.kind === "number" || c.kind === "date");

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
  if (gone(question.by)) return out;
  if (!isObject(question.by)) return null;
  const by = columnAt(question.by.column), every = question.by.every;
  if (!by) return null;
  if (!gone(every) && !EVERY.includes(every as string)) return null;
  out.by = { column: question.by.column as number, ...(by.kind === "date" && !gone(every) ? { every: every as Every } : {}) };
  if (!gone(question.order)) {
    if (question.order !== "most" && question.order !== "least" && question.order !== "own") return null;
    out.order = question.order;
  }
  if (!gone(question.top)) {
    if (!isNumber(question.top) || !Number.isInteger(question.top) || question.top < 1 || question.top > MOST_TOP) return null;
    out.top = question.top;
  }
  return out;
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
    case "between": {
      const { from, to } = given;
      if (c.kind !== "number" && c.kind !== "date") return null;
      if ((!gone(from) && !isNumber(from)) || (!gone(to) && !isNumber(to)) || (gone(from) && gone(to))) return null;
      if (isNumber(from) && isNumber(to) && from > to) return null;
      return { column, is: "between", ...(isNumber(from) ? { from } : {}), ...(isNumber(to) ? { to } : {}) };
    }
    default: return null;
  }
}
