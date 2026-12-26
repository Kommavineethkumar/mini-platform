// The plain words the parts share: what each way of working something out is called, which columns it makes sense for, and what
// an answer's figure is. Nothing here draws.
import { canBeLatest, everyFor, orderWords, say, showNumber, showPeriod, starters } from "../ask";
import type { Answer, Column, Every, Filter, Measure, Question, Sheet } from "../types";
import { sampleRows } from "./gridMath";

export type Of = Measure["of"];
export const EVERY: readonly Every[] = ["day", "week", "month", "quarter", "year", "weekday"];
/** A step of time where one is chosen. */
export const everyName = (every: Every): string => (every === "weekday" ? "Day of the week" : cap(every));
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
  // A limit on what people spent says nothing about how many times they did.
  const count = (o: Of): boolean => o === "rows" || o === "different";
  if (q.groupsWhere && count(of) !== count(q.measure.of)) { const { groupsWhere: _limit, ...rest } = q; return withMeasure(sheet, rest, of); }
  if (of === "rows") return { ...q, measure: { of } };
  const was = q.measure.of === "rows" ? -1 : q.measure.column, column = suits(sheet.columns[was], of) ? was : bestColumn(sheet, of);
  return column < 0 ? q : { ...q, measure: { of, column } };
}
/** The question asked for each value of another column, or of nothing (-1). The order goes with the column it was meant for. */
export function withGroup(q: Question, column: number): Question {
  const { by: _by, order: _order, top: _top, mark: _mark, compare: _compare, ...bare } = q;
  if (column < 0) return bare;
  return { ...bare, by: { column }, ...(q.by && q.top ? { top: q.top } : {}) };
}
export function withFilter(q: Question, at: number | null, f: Filter | null): Question {
  const only = [...q.only];
  if (at === null) { if (f) only.push(f); } else if (f) only[at] = f; else only.splice(at, 1);
  return { ...q, only };
}

/** The orders of groups, in words that fit what is counted and what the groups are: the same ones the sentence uses. */
export function orderNames(sheet: Sheet, q: Question): { value: NonNullable<Question["order"]>; label: string }[] {
  const all = ["most", "least", "own", ...(canBeLatest(sheet, q.by) ? ["latest" as const] : [])] as const;
  return all.map((value) => ({ value, label: cap(orderWords(sheet, q, value)) }));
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
export function leftWords(sheet: Sheet, a: Pick<Answer, "left"> & { question: Pick<Answer["question"], "measure"> }): string {
  const m = a.question.measure, { empty, other } = a.left;
  if (m.of === "rows" || !(empty + other)) return "";
  const c = sheet.columns[m.column], name = c?.name ?? "", kind = c?.kind === "date" ? "a date" : "a number", all = empty + other;
  const what = [empty ? `${many(empty, "row")} ${empty === 1 ? "has" : "have"} no ${name}` : "", other ? `${empty ? other.toLocaleString("en-US") : many(other, "row")} ${other === 1 ? "has" : "have"} something there that is not ${kind}` : ""].filter(Boolean).join(" and ");
  return `${empty ? what : what.replace("something there", `something in ${name}`)}, so ${all === 1 ? "it is" : "they are"} not counted in this.`;
}

const PLURALS: Record<string, string> = { person: "people", category: "categories", country: "countries", city: "cities", company: "companies", status: "statuses", class: "classes" };
const PLAIN_S = /^(customer|client|supplier|vendor|merchant|seller|buyer|product|item|order|region|department|team|project|employee|member|store|shop|type|name|event|source|channel|page|device|account|group|brand|job|task|student|driver|author|owner|payee|month|day|week|year)$/;
/** What the groups of an answer are called, several of them: "months", "people". Only for headings that surely are such a word; "groups" for the rest. */
export function groupNoun(sheet: Sheet, a: Answer, every: Every | undefined, n = 2): string {
  const by = a.question.by, c = by && sheet.columns[by.column];
  if (c?.kind === "date" && every) return every === "weekday" ? (n === 1 ? "day of the week" : "days of the week") : n === 1 ? every : `${every}s`;
  const name = c?.name.trim().toLowerCase() ?? "", word = name === "who" ? "person" : name;
  if (Object.hasOwn(PLURALS, word)) return n === 1 ? word : PLURALS[word] ?? word;
  return PLAIN_S.test(word) ? (n === 1 ? word : `${word}s`) : n === 1 ? "group" : "groups";
}
/** The step the groups stand for, also where the question names none. */
export function everyOf(sheet: Sheet, a: Answer): Every | undefined {
  const by = a.question.by;
  return by && sheet.columns[by.column]?.kind === "date" ? by.every ?? everyFor(sheet, by.column, a.rows) : undefined;
}

/** The minus of print is no minus to a spreadsheet, which would take the figure for words. */
const typed = (s: string): string => s.replace(/^−/, "-");
const COUNT: Column = { name: "", kind: "number", adds: true, look: { prefix: "", suffix: "", decimals: 0, percent: false } };
/**
 * An answer as a table of words, its headings first: what is copied, and what a file of it holds. `together`: with a line for all of
 * it, which a file must not have, for opened as a table it would be counted once more. What the question itself asked for, such as
 * the change between two months, is always there.
 */
export function answerTable(sheet: Sheet, a: Answer, together = true): string[][] {
  const q = a.question, m = q.measure, title = figureTitle(sheet, m), by = q.by ? sheet.columns[q.by.column]?.name ?? "" : null;
  if (a.change && q.compare) {
    const column = m.of === "rows" || m.of === "different" ? COUNT : sheet.columns[m.column] ?? COUNT, { value } = a.change;
    return [[sheet.columns[q.compare.column]?.name ?? "", title], ...a.groups.map((g) => [g.label, typed(g.shown)]), ["Change", value === null ? "" : typed(showNumber(column, value, m.of === "average" || m.of === "middle"))]];
  }
  if (by === null) {
    // "The 5 highest" are rows, so rows are what is taken along.
    if (q.pick && m.of === "rows") return [sheet.columns.map((c) => c.name), ...a.rows.map((r) => sheet.columns.map((_, c) => typed(sheet.text(r, c))))];
    return [[title], [typed(a.all.shown)]];
  }
  const shares = a.groups.some((g) => g.partShown), line = (label: string, shown: string, part = ""): string[] => [label, typed(shown), ...(shares ? [part] : [])];
  return [
    line(by, title, "Share"), ...a.groups.map((g) => line(g.label, g.shown, g.partShown)),
    ...(a.mean ? [line("On average", a.mean.shown)] : []),
    // What a limit left out is in the whole, so the whole is no sum of these lines.
    ...(together && !a.kept ? [line("All together", a.all.shown)] : []),
  ];
}
/** An answer named as a thing, for the file it is saved in: "Actual added up for each Category". */
export function answerTitle(sheet: Sheet, a: Answer): string {
  const q = a.question, by = q.by && sheet.columns[q.by.column], figure = figureTitle(sheet, q.measure);
  if (q.compare) return `${figure}, ${q.compare.of.map((p) => showPeriod(p)).join(" and ")}`;
  if (!by && q.pick && q.measure.of === "rows") return say(sheet, { measure: q.measure, only: [], pick: q.pick }).slice(1).map((p) => p.text).join("").trim();
  if (!by) return figure;
  // "For each month of Date", but not "for each month of Month".
  const every = everyOf(sheet, a);
  return `${figure}${a.mean ? " on average" : q.share ? " and shares" : ""} for each ${every && !by.name.toLowerCase().includes(every) ? `${every === "weekday" ? "day of the week" : every} of ` : ""}${by.name}`;
}
