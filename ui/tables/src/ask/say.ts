// A question as the sentence a person reads and presses: "Add up Amount for each Category, only where Month is March".
import type { Filter, Measure, Question, Sheet } from "../types";
import { fold, keysOf } from "./cells";
import { everyFor, orderOf } from "./groups";
import { keep } from "./rows";
import { DAY, showDate, showNumber } from "./show";

export type Slot = "measure" | "column" | "by" | "every" | "order" | "top" | { filter: number };
export interface Part { text: string; slot?: Slot }

const LONGEST = 60, MOST_NAMED = 5;
const clip = (s: string): string => { const one = s.replace(/\s+/g, " ").trim(); return one.length > LONGEST ? `${one.slice(0, LONGEST - 1).trimEnd()}…` : one; };
const list = (words: string[], join: string): string => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${join} ${words[words.length - 1]}`;

function measureParts(sheet: Sheet, m: Measure): Part[] {
  if (m.of === "rows") return [{ text: "Count the rows", slot: "measure" }];
  const column = sheet.columns[m.column], date = column?.kind === "date";
  const verb = { sum: "Add up", average: "Average of", middle: "Middle value of", lowest: date ? "Earliest" : "Lowest", highest: date ? "Latest" : "Highest", different: "Count the different values of" }[m.of];
  return [{ text: verb, slot: "measure" }, { text: " " }, { text: clip(column?.name ?? "a column that is gone"), slot: "column" }];
}

/** The number just past a whole one, in the smallest digit the column uses: "$500.01 or more" is only a way to say "over $500". */
export function stepOf(sheet: Sheet, col: number): number {
  const { digits } = keysOf(sheet, col);
  return 1 / 10 ** Math.min(Math.max(digits ?? 6, sheet.columns[col].look.decimals), 6);
}

function between(sheet: Sheet, f: Extract<Filter, { is: "between" }>): string {
  const column = sheet.columns[f.column], { from, to } = f;
  if (column.kind === "date") {
    const day = (ms: number): string => showDate(ms, "day");
    // Midnight at the start and the last moment at the end are the whole day; any other time of day has to be said.
    const start = from === undefined ? "" : from % DAY === 0 ? day(from) : showDate(from, undefined, true);
    const end = to === undefined ? "" : (to + 1) % DAY === 0 || !column.timed ? day(to) : showDate(to, undefined, true);
    if (from === undefined) return `up to ${end}`;
    if (to === undefined) return `from ${start} on`;
    return start === end ? `on ${start}` : `from ${start} to ${end}`;
  }
  // Written out whole: a limit rounded to the look of the column would not be the limit that is used.
  const show = (n: number): string => showNumber({ ...column, look: { ...column.look, decimals: Number.isInteger(n) ? 0 : Math.max(column.look.decimals, String(n).split(".")[1]?.length ?? 6) } }, n);
  const step = stepOf(sheet, f.column), near = (n: number, round: number): boolean => step < 1 && !Number.isInteger(n) && Math.abs(Math.abs(n - round) - step) < step / 1e3;
  const over = from !== undefined && near(from, Math.floor(from)), under = to !== undefined && near(to, Math.ceil(to));
  if (from !== undefined && to !== undefined) {
    if (from === to) return `is ${show(from)}`;
    if (!over && !under) return `is from ${show(from)} to ${show(to)}`;
    return `is ${over ? `over ${show(Math.floor(from))}` : `${show(from)} or more`} and ${under ? `under ${show(Math.ceil(to))}` : `${show(to)} or less`}`;
  }
  if (from !== undefined) return over ? `is over ${show(Math.floor(from))}` : `is ${show(from)} or more`;
  return to === undefined ? "is filled in" : under ? `is under ${show(Math.ceil(to))}` : `is ${show(to)} or less`;
}

/** One condition in words, the column's name first. */
export function sayFilter(sheet: Sheet, f: Filter): string {
  const column = sheet.columns[f.column], name = clip(column?.name ?? "A column that is gone");
  switch (f.is) {
    case "empty": return `${name} is empty`;
    case "filled": return `${name} is filled in`;
    case "has": return `${name} contains “${clip(f.text)}”`;
    case "between": return column ? `${name} ${between(sheet, f).replace(/^(?!is )/, "is ")}` : name;
    default: {
      const said = f.values.map((v) => !v.trim() ? "empty" : column?.kind === "yesno" && /^(yes|no|true|false)$/i.test(v.trim()) ? fold(v) : clip(v));
      const named = said.length > MOST_NAMED + 1 ? [...said.slice(0, MOST_NAMED), `${(said.length - MOST_NAMED).toLocaleString("en-US")} others`] : said;
      return `${name} is ${f.is === "none" ? "not " : ""}${list(named, "or")}`;
    }
  }
}

/** The sentence, in parts. Those with a `slot` can be pressed; read one after the other they are plain English. */
export function say(sheet: Sheet, question: Question): Part[] {
  const { measure, by, only, order, top } = question, parts = measureParts(sheet, measure);
  const group = by && sheet.columns[by.column];
  if (by && group) {
    parts.push({ text: " for each " });
    if (group.kind === "date") parts.push({ text: by.every ?? everyFor(sheet, by.column, keep(sheet, only)), slot: "every" }, { text: " of " });
    parts.push({ text: clip(group.name), slot: "by" });
  }

  // With a single date column nobody needs to be told which dates are meant.
  const oneDate = sheet.columns.filter((c) => c.kind === "date").length === 1;
  const when = (f: Filter): f is Extract<Filter, { is: "between" }> => oneDate && f.is === "between" && sheet.columns[f.column]?.kind === "date" && (f.from !== undefined || f.to !== undefined);
  const where = only.map((f, i) => ({ i, text: when(f) ? "" : sayFilter(sheet, f) })).filter((f) => f.text), dates = only.flatMap((f, i) => when(f) ? [{ i, text: between(sheet, f) }] : []);
  // "Month is March or April and Person is Lin" could be read two ways; a comma settles it.
  const and = where.some((f) => / or /.test(f.text)) ? ", and " : " and ";
  where.forEach((f, n) => { parts.push({ text: n ? and : ", only where " }, { text: f.text, slot: { filter: f.i } }); });
  dates.forEach((f, n) => { parts.push({ text: n || where.length ? ", and only " : ", only " }, { text: f.text, slot: { filter: f.i } }); });

  if (!by || !group) return parts;
  if (order) parts.push({ text: ", " }, { text: orderWords(sheet, question, order), slot: "order" });
  if (top) parts.push({ text: ", " }, { text: orderOf(sheet, question) === "most" ? `top ${top}` : `first ${top} only`, slot: "top" });
  return parts;
}

/** The order of the groups in words, for the sentence and for the choices behind it. */
export function orderWords(sheet: Sheet, question: Question, order: "most" | "least" | "own"): string {
  const { measure, by } = question;
  if (order === "own") {
    const kind = by && sheet.columns[by.column]?.kind;
    if (kind === "date") return "earliest first";
    if (kind === "number") return "in order of size";
    if (kind === "yesno") return "yes before no";
    return by && orderOf(sheet, { ...question, order: undefined }) === "own" ? "in calendar order" : "from A to Z";
  }
  const most = order === "most";
  if (measure.of === "rows" || measure.of === "different") return most ? "most first" : "fewest first";
  if ((measure.of === "lowest" || measure.of === "highest") && sheet.columns[measure.column]?.kind === "date") return most ? "latest first" : "earliest first";
  return most ? "highest first" : "lowest first";
}
