// A question as the sentence a person reads and presses: "Add up Amount for each Category, only where Month is March".
import type { Column, Filter, Measure, Question, Sheet } from "../types";
import { fold, keysOf } from "./cells";
import { canBeLatest, everyFor, orderOf } from "./groups";
import { mended } from "./fits";
import { keep, pickRows } from "./rows";
import { DAY, periodUnit, showCount, showDate, showNumber, showPeriod, WEEKDAYS } from "./show";

export type Slot = "measure" | "column" | "by" | "every" | "order" | "top" | { filter: number };
/** The words that say more than a figure for each of something, for whoever wants to have them pressed as well. */
export type Also = "share" | "mark" | "pick" | "pickTop" | "groupsWhere" | "compare" | "compareWith" | "mean";
export interface Part { text: string; slot?: Slot; also?: Also }

const LONGEST = 60, MOST_NAMED = 5;
const clip = (s: string): string => { const one = s.replace(/\s+/g, " ").trim(); return one.length > LONGEST ? `${one.slice(0, LONGEST - 1).trimEnd()}…` : one; };
const list = (words: string[], join: string): string => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${join} ${words[words.length - 1]}`;

function measureParts(sheet: Sheet, m: Measure): Part[] {
  if (m.of === "rows") return [{ text: "Count the rows", slot: "measure" }];
  const column = sheet.columns[m.column], date = column?.kind === "date";
  const verb = { sum: "Add up", average: "Average of", middle: "Middle value of", lowest: date ? "Earliest" : "Lowest", highest: date ? "Latest" : "Highest", different: "Count the different values of" }[m.of];
  return [{ text: verb, slot: "measure" }, { text: " " }, { text: clip(column?.name ?? "a column that is gone"), slot: "column" }];
}

/** The figure named as a thing: "the sum of Amount", for a sentence that does something more with it. */
function namedFigure(sheet: Sheet, m: Measure): Part[] {
  if (m.of === "rows") return [{ text: "number of rows", slot: "measure" }];
  return [{ text: m.of === "different" ? "number of different values of" : "sum of", slot: "measure" }, { text: " " }, { text: clip(sheet.columns[m.column]?.name ?? "a column that is gone"), slot: "column" }];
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
    // "In Mar 2026" and not "from 1 Mar 2026 to 31 Mar 2026".
    const unit = to === undefined ? null : periodUnit({ from, to });
    if (unit && unit !== "day" && to !== undefined) return unit === "week" ? `in the week of ${day(from)}` : `in ${showPeriod({ from, to })}`;
    if (to === undefined) return `from ${start} on`;
    return start === end ? `on ${start}` : `from ${start} to ${end}`;
  }
  const said = limitWords(column, stepOf(sheet, f.column), from, to);
  return said ? `is ${said}` : "is filled in";
}

export interface Ends { from?: number; /** "Over 500", though what is kept begins at 500.01. */ over: boolean; to?: number; under: boolean }
/** The ends of a span as a person puts them, and back again: 500.01 and up, in a column of cents, is "over 500". */
export function endsOf(step: number, from: number | undefined, to: number | undefined): Ends {
  const near = (n: number, round: number): boolean => step < 1 && !Number.isInteger(n) && Math.abs(Math.abs(n - round) - step) < step / 1e3;
  const over = from !== undefined && near(from, Math.floor(from)), under = to !== undefined && near(to, Math.ceil(to));
  return { ...(from !== undefined ? { from: over ? Math.floor(from) : from } : {}), over, ...(to !== undefined ? { to: under ? Math.ceil(to) : to } : {}), under };
}

/** The ends of a span of numbers: "over $500", "from 10 to 20", "2 or less". "" when it has none. */
function limitWords(column: Column, step: number, from: number | undefined, to: number | undefined): string {
  // Written out whole: a limit rounded to the look of the column would not be the limit that is used.
  const show = (n: number): string => showNumber({ ...column, look: { ...column.look, decimals: Number.isInteger(n) ? 0 : Math.max(column.look.decimals, String(n).split(".")[1]?.length ?? 6) } }, n);
  const { over, under } = endsOf(step, from, to);
  if (from !== undefined && to !== undefined) {
    if (from === to) return show(from);
    if (!over && !under) return `from ${show(from)} to ${show(to)}`;
    return `${over ? `over ${show(Math.floor(from))}` : `${show(from)} or more`} and ${under ? `under ${show(Math.ceil(to))}` : `${show(to)} or less`}`;
  }
  if (from !== undefined) return over ? `over ${show(Math.floor(from))}` : `${show(from)} or more`;
  return to === undefined ? "" : under ? `under ${show(Math.ceil(to))}` : `${show(to)} or less`;
}
const PLAIN: Column = { name: "", kind: "number", adds: true, look: { prefix: "", suffix: "", decimals: 0, percent: false } };
/** The smallest step a group's figure can take: "over 100" is the next one up. Counts go by ones; an average can lie anywhere. */
export const figureStep = (sheet: Sheet, m: Measure): number => m.of === "rows" || m.of === "different" ? 1 : m.of === "average" || m.of === "middle" ? 1e-6 : stepOf(sheet, m.column);
/** "results over $100", "results of 3 or more". */
export function resultWords(sheet: Sheet, m: Measure, { from, to }: { from?: number; to?: number }): string {
  const said = limitWords(m.of === "rows" || m.of === "different" ? PLAIN : sheet.columns[m.column], figureStep(sheet, m), from, to);
  return `results ${/^(over|under|from) /.test(said) ? "" : "of "}${said}`;
}

/** "a Saturday or Sunday", "a day from Monday to Friday". */
function dayWords(days: readonly number[]): string {
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  return run ? `a day from ${WEEKDAYS[days[0]]} to ${WEEKDAYS[days[days.length - 1]]}` : `a ${list(days.map((d) => WEEKDAYS[d]), "or")}`;
}

/** One condition in words, the column's name first. */
export function sayFilter(sheet: Sheet, f: Filter): string {
  const column = sheet.columns[f.column], name = clip(column?.name ?? "A column that is gone");
  switch (f.is) {
    case "empty": return `${name} is empty`;
    case "filled": return `${name} is filled in`;
    case "has": return `${name} contains “${clip(f.text)}”`;
    case "between": return column ? `${name} ${between(sheet, f).replace(/^(?!is )/, "is ")}` : name;
    case "outside": return column ? `${name} is not ${between(sheet, { ...f, is: "between" }).replace(/^is /, "")}` : name;
    case "weekday": return `${name} is on ${dayWords(f.days)}`;
    default: {
      const said = f.values.map((v) => !v.trim() ? "empty" : column?.kind === "yesno" && /^(yes|no|true|false)$/i.test(v.trim()) ? fold(v) : clip(v));
      const named = said.length > MOST_NAMED + 1 ? [...said.slice(0, MOST_NAMED), `${(said.length - MOST_NAMED).toLocaleString("en-US")} others`] : said;
      return `${name} is ${f.is === "none" ? "not " : ""}${list(named, "or")}`;
    }
  }
}

/** The sentence, in parts. Those with a `slot` can be pressed; read one after the other they are plain English. */
export function say(sheet: Sheet, asked: Question): Part[] {
  const question = mended(sheet, asked), { measure, by, only, order, top, pick, compare, share, mean, groupsWhere, mark } = question;
  const group = by && sheet.columns[by.column], parts: Part[] = [];
  // With a single date column nobody needs to be told which dates are meant.
  const oneDate = sheet.columns.filter((c) => c.kind === "date").length === 1;
  /** "the 5 rows with the highest Amount" */
  const picked = (p: NonNullable<Question["pick"]>): Part[] => {
    const column = sheet.columns[p.column], date = column?.kind === "date";
    return [{ text: "the " }, ...(p.top === 1 ? [{ text: "row", also: "pickTop" } as const] : [{ text: showCount(p.top), also: "pickTop" } as const, { text: " rows" }]),
      { text: " with the " }, { text: `${date ? (p.down ? "latest" : "earliest") : p.down ? "highest" : "lowest"} ${clip(column?.name ?? "column that is gone")}`, also: "pick" }];
  };
  const forEach = (): void => {
    if (!by || !group) return;
    if (by.every === "weekday" && group.kind === "date") {
      // "The day of the week of Date" is what nobody says. With one column of dates there is nothing to add; the steps lead to other columns.
      parts.push({ text: "day of the week", slot: "every" }, ...(oneDate ? [] : [{ text: " by " }, { text: clip(group.name), slot: "by" } as const]));
      return;
    }
    if (group.kind === "date") parts.push({ text: by.every ?? everyFor(sheet, by.column, pick ? pickRows(sheet, keep(sheet, only), pick).rows : keep(sheet, only)), slot: "every" }, { text: " of " });
    parts.push({ text: clip(group.name), slot: "by" });
  };

  const rowsOnly = pick && !group && measure.of === "rows";
  if (mean && group) {
    parts.push({ text: "On average", also: "mean" }, { text: " for each " });
    forEach();
    parts.push({ text: ", the " }, ...namedFigure(sheet, measure));
  } else if (rowsOnly) parts.push({ text: "Show", slot: "measure" }, { text: " " }, ...picked(pick));
  else {
    if (share && group) parts.push({ text: measure.of === "rows" ? "Share of the rows" : "Share of the total", slot: "measure", also: "share" }, ...(measure.of === "sum" ? [{ text: " " }, { text: clip(sheet.columns[measure.column].name), slot: "column" } as const] : []));
    else parts.push(...measureParts(sheet, measure));
    if (group) parts.push({ text: " for each " });
    forEach();
    if (pick) parts.push({ text: ", from " }, ...picked(pick));
  }

  if (compare) {
    parts.push({ text: ", comparing " }, { text: showPeriod(compare.of[0]), also: "compare" }, { text: " with " }, { text: showPeriod(compare.of[1]), also: "compareWith" });
    if (!oneDate) parts.push({ text: ` by ${clip(sheet.columns[compare.column]?.name ?? "a column that is gone")}` });
  }
  const when = (f: Filter): f is Extract<Filter, { is: "between" }> => oneDate && f.is === "between" && sheet.columns[f.column]?.kind === "date" && (f.from !== undefined || f.to !== undefined);
  const where = only.map((f, i) => ({ i, text: when(f) ? "" : sayFilter(sheet, f) })).filter((f) => f.text), dates = only.flatMap((f, i) => when(f) ? [{ i, text: between(sheet, f) }] : []);
  // "Month is March or April and Person is Lin" could be read two ways; a comma settles it.
  const and = where.some((f) => / or /.test(f.text)) ? ", and " : " and ";
  // "The 5 highest, only where Category is Food": five of all, or five of the food? Of the food, and it has to say so.
  where.forEach((f, n) => { parts.push({ text: n ? and : pick ? " among those where " : ", only where " }, { text: f.text, slot: { filter: f.i } }); });
  dates.forEach((f, n) => { parts.push({ text: pick ? (n || where.length ? ", and " : " among those ") : n || where.length ? ", and only " : ", only " }, { text: f.text, slot: { filter: f.i } }); });

  if (!by || !group) return parts;
  if (groupsWhere) parts.push({ text: ", then keep only " }, { text: resultWords(sheet, measure, groupsWhere), also: "groupsWhere" });
  if (order) parts.push({ text: ", " }, { text: orderWords(sheet, question, order), slot: "order" });
  if (top) parts.push({ text: ", " }, { text: orderOf(sheet, question) === "most" ? `top ${top}` : `first ${top} only`, slot: "top" });
  if (mark?.length) parts.push({ text: ", with " }, { text: list(mark.length > MOST_NAMED + 1 ? [...mark.slice(0, MOST_NAMED).map(clip), `${mark.length - MOST_NAMED} others`] : mark.map((v) => v.trim() ? clip(v) : `no ${clip(group.name)}`), "and"), also: "mark" }, { text: " marked" });
  return parts;
}

/** The order of the groups in words, for the sentence and for the choices behind it. */
export function orderWords(sheet: Sheet, question: Question, order: NonNullable<Question["order"]>): string {
  const { measure, by } = question;
  if (order === "latest" && canBeLatest(sheet, by)) return "latest first";
  if (order === "own" || order === "latest") {
    const kind = by && sheet.columns[by.column]?.kind;
    if (kind === "date") return by?.every === "weekday" ? "Monday first" : "earliest first";
    if (kind === "number") return "in order of size";
    if (kind === "yesno") return "yes before no";
    return by && orderOf(sheet, { ...question, order: undefined }) === "own" ? "in calendar order" : "from A to Z";
  }
  const most = order === "most";
  if (measure.of === "rows" || measure.of === "different") return most ? "most first" : "fewest first";
  if ((measure.of === "lowest" || measure.of === "highest") && sheet.columns[measure.column]?.kind === "date") return most ? "latest first" : "earliest first";
  return most ? "highest first" : "lowest first";
}
