// The plain words the parts share: what each way of working something out is called, which columns it makes sense for, and what
// an answer's figure is. Nothing here draws.
import { say, starters } from "../ask";
import type { Answer, Column, Every, Filter, Measure, Question, Sheet } from "../types";
import { sampleRows } from "./gridMath";

export type Of = Measure["of"];
export const EVERY: readonly Every[] = ["day", "week", "month", "quarter", "year"];
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A long condition cut short where it stands in a line; its whole text is in the title. */
export const capped = (s: string, most = 60): string => (s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s);

/** A question as it stands on a button: what is worked out, without the order the answer comes in. */
export function shortSay(sheet: Sheet, q: Question): string {
  const { order: _order, top: _top, ...bare } = q;
  return say(sheet, bare).map((p) => p.text).join("");
}

/** What a way of working out is called where one is chosen. */
export function measureName(of: Of, column?: Column): string {
  const date = column?.kind === "date";
  return { rows: "Count the rows", sum: "Add up", average: "Average", middle: "Middle value", lowest: date ? "Earliest" : "Lowest", highest: date ? "Latest" : "Highest", different: "Count the different" }[of];
}
export const measureHint = (of: Of): string | undefined => (of === "middle" ? "Half are above it, half below" : undefined);

/** The same rules the engine holds a question to (ask/fits.ts), so a choice that would be refused is never offered. */
export function suits(c: Column | undefined, of: Of): boolean {
  if (of === "rows") return true;
  if (!c) return false;
  if (of === "different") return true;
  if (of === "sum") return c.kind === "number" && c.adds && !c.look.percent;
  if (of === "average" || of === "middle") return c.kind === "number" && (c.adds || c.look.percent);
  return c.kind === "number" || c.kind === "date";
}
export const columnsFor = (sheet: Sheet, of: Of): number[] => sheet.columns.flatMap((c, i) => (suits(c, of) ? [i] : []));

export interface Groupers { /** Columns that put many rows together. */ good: number[]; /** Notes, names met once, ids. */ rest: number[] }
const groupers = new WeakMap<Sheet, Groupers>();
/** The columns "for each" makes sense with, judged from some of the rows; the ones that would make a group of every row come after. */
export function groupersOf(sheet: Sheet): Groupers {
  const had = groupers.get(sheet);
  if (had) return had;
  const rows = sampleRows(sheet.rows, 800, 400), out: Groupers = { good: [], rest: [] };
  sheet.columns.forEach((c, i) => {
    if (c.kind === "date" || c.kind === "yesno") { out.good.push(i); return; }
    const seen = new Set<string>();
    let filled = 0;
    for (const r of rows) { const t = sheet.text(r, i).trim(); if (t) { filled++; seen.add(t.toLowerCase()); } }
    (seen.size > 1 && seen.size <= Math.max(2, filled * 0.5) && (c.kind === "text" || seen.size <= 24) ? out.good : out.rest).push(i);
  });
  groupers.set(sheet, out);
  return out;
}

/** The column most people would mean, were they asked for a figure of this sort. */
export function bestColumn(sheet: Sheet, of: Of): number {
  const fit = columnsFor(sheet, of);
  for (const q of starters(sheet)) if (q.measure.of !== "rows" && fit.includes(q.measure.column)) return q.measure.column;
  return fit[0] ?? -1;
}
/** The grouping most people would ask for first, leaving one column out. */
export function bestGroup(sheet: Sheet, not = -1): number {
  for (const q of starters(sheet)) if (q.by && q.by.column !== not && sheet.columns[q.by.column]?.kind !== "date") return q.by.column;
  return groupersOf(sheet).good.find((c) => c !== not && sheet.columns[c]?.kind === "text") ?? -1;
}

/** The question worked out another way, on the column it was about where that makes sense. */
export function withMeasure(sheet: Sheet, q: Question, of: Of): Question {
  if (of === "rows") return { ...q, measure: { of } };
  const was = q.measure.of === "rows" ? -1 : q.measure.column, column = suits(sheet.columns[was], of) ? was : bestColumn(sheet, of);
  return column < 0 ? q : { ...q, measure: { of, column } };
}
/** The question asked for each value of another column, or of nothing (-1). The order goes with the column it was meant for. */
export function withGroup(q: Question, column: number): Question {
  const { by: _by, order: _order, top: _top, ...bare } = q;
  if (column < 0) return bare;
  return { ...bare, by: { column }, ...(q.by && q.top ? { top: q.top } : {}) };
}
export function withFilter(q: Question, at: number | null, f: Filter | null): Question {
  const only = [...q.only];
  if (at === null) { if (f) only.push(f); } else if (f) only[at] = f; else only.splice(at, 1);
  return { ...q, only };
}

/** The three orders of groups, in words that fit what is counted and what the groups are. */
export function orderNames(sheet: Sheet, q: Question): { value: "most" | "least" | "own"; label: string }[] {
  const by = q.by ? sheet.columns[q.by.column] : undefined, count = q.measure.of === "rows" || q.measure.of === "different";
  const date = !count && q.measure.of !== "rows" && sheet.columns[q.measure.column]?.kind === "date";
  const own = by?.kind === "date" ? "In order of time" : by?.kind === "number" ? "In order of size" : by?.kind === "yesno" ? "Yes before no" : "By name";
  return [{ value: "most", label: date ? "Latest first" : count ? "Most first" : "Highest first" }, { value: "least", label: date ? "Earliest first" : count ? "Fewest first" : "Lowest first" }, { value: "own", label: own }];
}

/** What the headline figure is, in words that stand on their own. */
export function figureTitle(sheet: Sheet, m: Measure): string {
  if (m.of === "rows") return "Rows";
  const c = sheet.columns[m.column], name = c?.name ?? "";
  if (m.of === "sum") return `${name} added up`;
  if (m.of === "different") return `Different values of ${name}`;
  return `${m.of === "middle" ? "Middle value of" : measureName(m.of, c)} ${name}`;
}

/** What the figures leave out, said plainly. "" when they leave out nothing. */
export function leftWords(sheet: Sheet, a: Answer): string {
  const m = a.question.measure, { empty, other } = a.left;
  if (m.of === "rows" || !(empty + other)) return "";
  const c = sheet.columns[m.column], name = c?.name ?? "", kind = c?.kind === "date" ? "a date" : "a number", all = empty + other;
  const what = [empty ? `${many(empty, "row")} ${empty === 1 ? "has" : "have"} no ${name}` : "", other ? `${empty ? other.toLocaleString("en-US") : many(other, "row")} ${other === 1 ? "has" : "have"} something there that is not ${kind}` : ""].filter(Boolean).join(" and ");
  return `${empty ? what : what.replace("something there", `something in ${name}`)}, so ${all === 1 ? "it is" : "they are"} not counted in this.`;
}

/** The minus of print is no minus to a spreadsheet, which would take the figure for words. */
const typed = (s: string): string => s.replace(/^−/, "-");
/** An answer as a table of words, its headings first: what is copied, and what a file of it holds. */
export function answerTable(sheet: Sheet, a: Answer, together = true): string[][] {
  const title = figureTitle(sheet, a.question.measure), by = a.question.by ? sheet.columns[a.question.by.column]?.name ?? "" : null;
  if (by === null) return [[title], [typed(a.all.shown)]];
  return [[by, title], ...a.groups.map((g) => [g.label, typed(g.shown)]), ...(together ? [["All together", typed(a.all.shown)]] : [])];
}
