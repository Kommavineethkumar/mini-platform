// Habits as a file: a CSV with one row for each day and one column for each habit, which reads back exactly, and the files other
// habit trackers give. Pure: fileActions.ts reads and writes storage.
//
// Read, from memory of the shapes: Loop Habit Tracker's export (Checkmarks.csv with Date and one column for each habit, 2 for a tick, 1
// for a day its rhythm covers, 0 for none, 3 for a skipped day, amounts times 1000, newer ones in words; Habits.csv with how often),
// a table of the same form with any plain marks, and a list with a habit, a day and a status in each row.
import { columnKey, readTable, toCsv, unguard } from "@mini/bring/csv";
import { looksLikeDay, readDays } from "@mini/bring/days";
import { guessColumns } from "@mini/bring/columns";
import { AMOUNT_MAX, type Habit, HABITS_MAX, howOften, type Mark, markIn, NAME_MAX, oneLine, type Plan, planOn, readHabit, storeHabit, UNIT_MAX, type YearPage } from "./core";
import { dateText, parseDate, yearOf } from "./days";
import { YEARS_BACK } from "./edits";

export const TEXT_MAX = 1_000_000;
export const HABITS_TEXT_MAX = 200_000;

// ------------------------------------------------------------------ out

/** The last row: what only Habits needs of each habit, such as how often it was before and its pauses. */
const KEPT = "Kept by Mini";
const SKIP = "skip";

export type Pages = ReadonlyMap<number, YearPage>;
const keyDay = (year: number, key: string): number | null => parseDate(`${year}-${key.slice(0, 2)}-${key.slice(2)}`);
function daysOf(pages: Pages): number[] {
  return [...pages].flatMap(([year, p]) => [...new Set([...Object.keys(p.days), ...p.skipped])].flatMap((k) => keyDay(year, k) ?? []));
}
export const markOn = (pages: Pages, day: number): Mark => { const p = pages.get(yearOf(day)); return p ? markIn(p, day) : { n: 0, skip: false }; };

export function habitsCsv(all: readonly { habit: Habit; pages: Pages }[]): string {
  const days = [...new Set(all.flatMap((h) => daysOf(h.pages)))].sort((a, b) => a - b);
  const cell = ({ n, skip }: Mark): string | number => (skip ? (n ? `${SKIP} ${n}` : SKIP) : n || "");
  const kept = ({ habit }: { habit: Habit }): string => { const { v: _v, id: _id, name: _name, created: _created, ...rest } = storeHabit(habit); return JSON.stringify(rest); };
  return toCsv([["Date", ...all.map((h) => h.habit.name)], ...days.map((d) => [dateText(d), ...all.map((h) => cell(markOn(h.pages, d)))]), [KEPT, ...all.map(kept)]]);
}

// ------------------------------------------------------------------ in

/** One day of one habit in a file. `done` stands apart from the number, since another habit may ask for another amount. */
export interface FileMark { n: number; skip: boolean; done: boolean }
export interface FileHabit {
  name: string;
  /** How often, without the day it holds from. */
  plan: Omit<Plan, "from">;
  /** A habit this app wrote, as it was. */
  whole?: Habit;
  stopped: boolean;
  marks: Map<number, FileMark>;
}
export type LeftReason = "limit" | "unclear" | "date" | "status" | "unnamed" | "full";
export const REASONS: Record<LeftReason, readonly [string, string]> = {
  limit: ["is about doing less of something, which Habits does not count", "are about doing less of something, which Habits does not count"],
  unclear: ["holds no marks that were understood", "hold no marks that were understood"],
  date: ["has a day that was not understood", "have a day that was not understood"],
  status: ["has a status that was not understood", "have a status that was not understood"],
  unnamed: ["has no habit", "have no habit"],
  full: [`does not fit: Habits keeps up to ${HABITS_MAX}`, `do not fit: Habits keeps up to ${HABITS_MAX}`],
};
export interface HabitsFile {
  habits: FileHabit[];
  left: { line?: number; text: string; reason: LeftReason }[];
  /** Habits whose rhythm Habits cannot count, with the closest one it can. */
  closest: string[];
  /** Days Loop filled in by itself, because the rhythm covers them. */
  covered: number;
  /** Marks on days too long ago or still to come. */
  outside: number;
  /** Amounts with a part were rounded. */
  rounded: boolean;
  /** Notes and colours were in the file. */
  words: boolean;
  dayFirst: boolean;
  dayUnclear?: { text: string; date: string };
}

const DAILY: Omit<Plan, "from"> = { every: "day", days: [], times: 0, amount: 1, unit: "" };
const empty = (): HabitsFile => ({ habits: [], left: [], closest: [], covered: 0, outside: 0, rounded: false, words: false, dayFirst: true });

/** Each name once: two habits of one name could not be told apart. */
function namer(): (raw: string) => string {
  const seen = new Set<string>();
  return (raw) => {
    const name = oneLine(raw, NAME_MAX);
    if (!name) return "";
    let next = name;
    for (let n = 2; seen.has(next.toLowerCase()); n++) next = `${oneLine(name, NAME_MAX - 4)} ${n}`;
    seen.add(next.toLowerCase());
    return next;
  };
}

type Read = FileMark | "none" | "covered" | null;
const DONE = /^(?:yes|y|true|x|✓|✔|✔️|☑|☑️|✅|done|completed?|ok)$/i, NOT = /^(?:|0+(?:[.,]0+)?|no|n|false|[-–—]|✗|✘|❌|missed|not done|incomplete|unknown)$/i, SKIPPED = /^(?:skip|skipped|s|rest)$/i;
/** Any plain mark: a tick in words or signs, or a number above 0. */
function readPlain(cell: string): Read {
  const t = cell.trim().slice(0, 40);
  if (NOT.test(t)) return "none";
  if (DONE.test(t)) return { n: 1, skip: false, done: true };
  if (SKIPPED.test(t)) return { n: 0, skip: true, done: false };
  const n = /^\d{1,7}(?:[.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : 0;
  return n > 0 ? { n: Math.min(AMOUNT_MAX, Math.max(1, Math.round(n))), skip: false, done: true } : null;
}

/** The file with Loop's words for it, or any other with a day in each row. */
export function readHabitsFile(input: { text: string; habits?: string; loop?: boolean; dayFirst?: boolean }, today: number, newId: () => string): HabitsFile | null {
  const table = readTable(input.text), [head = ""] = table.columns;
  if (!table.rows.length || table.columns.length < 2) return null;
  const last = table.rows[table.rows.length - 1];
  if (last && columnKey(head) === "date" && (last.cells[0] ?? "").trim() === KEPT) return ownFile(table, last.cells, input.dayFirst, today, newId);
  if (input.loop) return wide(table, input, today, input.habits === undefined ? undefined : loopHabits(input.habits));
  const at = guessColumns(table.columns, { name: ["habit", "habit name", "task", "task name", "title", "name", "activity"], date: ["date", "entry date", "day", "completed at", "completion date", "timestamp"], status: ["status", "entry type", "state", "completed", "done", "result", "value"] });
  // A column called "Habit 1" or "Evening task" that holds only marks is a habit of its own, not a column of names.
  const names = table.rows.slice(0, 50).map((r) => (r.cells[at.name] ?? "").trim()).filter(Boolean);
  if (at.name >= 0 && at.date >= 0 && !(names.length && names.every((n) => readPlain(n) !== null))) return list(table, at, input.dayFirst, today);
  return wide(table, input, today);
}
type Table = ReturnType<typeof readTable>;

/** Puts a mark on a day, when it is one that Habits keeps. A day given twice keeps the fuller mark. */
function put(out: HabitsFile, h: FileHabit, day: number, mark: FileMark, today: number): void {
  if (day > today || day < today - 366 * YEARS_BACK) { out.outside++; return; }
  const was = h.marks.get(day);
  if (!was || (!was.done && mark.done) || (was.skip && !mark.skip)) h.marks.set(day, mark);
}

function ownFile(table: Table, kept: readonly string[], dayFirst: boolean | undefined, today: number, newId: () => string): HabitsFile {
  const name = namer(), rows = table.rows.slice(0, -1), { days, unclear, ...read } = readDays(rows.map((r) => r.cells[0] ?? ""), dayFirst);
  const out: HabitsFile = { ...empty(), dayFirst: read.dayFirst, ...(unclear ? { dayUnclear: unclear } : {}) };
  const dayNumbers = days.map(parseDate);
  table.columns.slice(1).forEach((column, k) => {
    const called = name(unguard(column));
    if (!called) return;
    let whole: Habit | null = null;
    try { const v: unknown = JSON.parse(kept[k + 1] ?? ""); if (typeof v === "object" && v !== null) whole = readHabit({ ...v, id: newId(), name: called }); } catch { /* the marks still say enough for a plain habit */ }
    const h: FileHabit = { name: called, plan: whole ? planOf(whole, today) : DAILY, ...(whole ? { whole } : {}), stopped: whole?.stopped !== undefined, marks: new Map() };
    rows.forEach((r, i) => {
      const cell = (r.cells[k + 1] ?? "").trim(), day = dayNumbers[i] ?? null;
      const m = /^(?:(skip)(?: (\d{1,6}))?|(\d{1,6}))$/i.exec(cell);
      if (!cell || day === null || !m) return;
      const n = Number(m[2] ?? m[3] ?? 0);
      if (m[1] || n > 0) put(out, h, day, { n, skip: !!m[1], done: !m[1] && n >= (whole ? planOn(whole, day).amount : 1) }, today);
    });
    out.habits.push(h);
  });
  rows.forEach((r, i) => { if (days[i] === null && r.cells.some((c) => c.trim())) out.left.push({ line: r.line, text: r.cells[0] ?? "", reason: "date" }); });
  return out;
}
const planOf = (h: Habit, today: number): Omit<Plan, "from"> => { const { from: _from, ...plan } = planOn(h, today); return plan; };

interface LoopHabit { plan: Omit<Plan, "from">; closest: boolean; stopped: boolean; numeric: boolean; atMost: boolean; target: number; words: boolean }
/** Loop's Habits.csv, by the habit's name: how often, the amount and whether it is archived. */
function loopHabits(text: string): Map<string, LoopHabit[]> {
  const t = readTable(text), out = new Map<string, LoopHabit[]>();
  const at = { name: t.find("Name"), type: t.find("Type"), times: t.find("FrequencyNumerator", "NumRepetitions"), of: t.find("FrequencyDenominator", "Interval"), unit: t.find("Unit"), kind: t.find("Target Type"), target: t.find("Target Value"), archived: t.find("Archived?"), question: t.find("Question"), note: t.find("Description") };
  for (const { cells } of t.rows.slice(0, 500)) {
    const cell = (i: number): string => (i < 0 ? "" : (cells[i] ?? "").trim()), name = cell(at.name), times = Number(cell(at.times)) || 1, of = Number(cell(at.of)) || 1;
    const numeric = /^(?:NUMERICAL|1)$/i.test(cell(at.type)), target = Number(cell(at.target)) || 1;
    const perWeek = Math.round((7 * times) / of), daily = times >= of, week = Math.min(6, Math.max(1, perWeek));
    const h: LoopHabit = {
      plan: { every: daily ? "day" : "week", days: [], times: daily ? 0 : week, amount: numeric ? Math.min(AMOUNT_MAX, Math.max(1, Math.ceil(target))) : 1, unit: numeric ? oneLine(cell(at.unit), UNIT_MAX) : "" },
      closest: !daily && (of !== 7 || times !== week), stopped: /^(?:true|yes|1)$/i.test(cell(at.archived)), numeric, atMost: numeric && /^(?:AT_MOST|1)$/i.test(cell(at.kind)), target, words: !!(cell(at.question) || cell(at.note)),
    };
    out.set(name, [...(out.get(name) ?? []), h]);
  }
  return out;
}

const LOOP: Record<string, Read> = {
  "2": { n: 1, skip: false, done: true }, yesmanual: { n: 1, skip: false, done: true }, "1": "covered", yesauto: "covered", "0": "none", "-1": "none", no: "none", unknown: "none", "3": { n: 0, skip: true, done: false }, skip: { n: 0, skip: true, done: false }, "": "none",
};

/** A day in the first column of days, and a habit in each other column. */
function wide(table: Table, input: { loop?: boolean; dayFirst?: boolean }, today: number, about?: Map<string, LoopHabit[]>): HabitsFile | null {
  const sample = table.rows.slice(0, 50), count = (i: number): number => sample.filter((r) => looksLikeDay(r.cells[i] ?? "")).length;
  const byName = table.find("Date", "Day"), dayAt = byName >= 0 ? byName : table.columns.findIndex((_, i) => count(i) > 0 && count(i) * 2 >= sample.length);
  if (dayAt < 0 || count(dayAt) === 0) return null;
  const days = readDays(table.rows.map((r) => r.cells[dayAt] ?? ""), input.dayFirst), out: HabitsFile = { ...empty(), dayFirst: days.dayFirst, ...(days.unclear ? { dayUnclear: days.unclear } : {}) }, name = namer();
  table.rows.forEach((r, i) => { if (days.days[i] === null && r.cells.some((c) => c.trim())) out.left.push({ line: r.line, text: r.cells[dayAt] ?? "", reason: "date" }); });
  const nth = new Map<string, number>(), dayNumbers = days.days.map(parseDate);
  table.columns.forEach((column, k) => {
    // Loop ends every row with a comma, so its last column has no name and nothing in it.
    if (k === dayAt || (!column && table.rows.every((r) => !(r.cells[k] ?? "").trim()))) return;
    const turn = nth.get(column) ?? 0, a = about?.get(column)?.[turn];
    nth.set(column, turn + 1);
    const h: FileHabit = { name: name(column) || name("Habit"), plan: a?.plan ?? DAILY, stopped: !!a?.stopped, marks: new Map() };
    if (a?.atMost) { out.left.push({ text: h.name, reason: "limit" }); return; }
    let read = 0, unread = 0;
    table.rows.forEach((r, i) => {
      const day = dayNumbers[i] ?? null, cell = (r.cells[k] ?? "").trim();
      if (day === null) return;
      let mark: Read;
      if (!input.loop) mark = readPlain(cell);
      else if (a?.numeric && /^\d{1,12}$/.test(cell)) {
        const value = Number(cell) / 1000, whole = Math.round(value), done = value >= a.target;
        if (value > 0 && (whole !== value || a.target !== h.plan.amount)) out.rounded = true;
        mark = value > 0 ? { n: done ? Math.min(AMOUNT_MAX, Math.max(whole, h.plan.amount)) : Math.min(whole, h.plan.amount - 1), skip: false, done } : "none";
        if (mark !== "none" && mark.n === 0) mark = "none";
      } else if (Object.hasOwn(LOOP, cell)) mark = LOOP[cell] ?? null;
      else { const code = cell.slice(0, 20).toLowerCase().replaceAll("_", ""); mark = Object.hasOwn(LOOP, code) ? LOOP[code] ?? null : null; }
      if (mark === null) { unread++; return; }
      if (cell) read++;
      if (mark === "covered") out.covered++;
      else if (mark !== "none") put(out, h, day, mark, today);
    });
    // Without Habits.csv nothing says that a column of amounts is one, or what was asked of a day.
    if (unread > read || (input.loop && !a && unread > 0)) { out.left.push({ text: h.name, reason: "unclear" }); return; }
    if (a?.closest) out.closest.push(`${h.name}: ${howOften({ ...h.plan, from: 0 }).toLowerCase()}`);
    if (a?.words) out.words = true;
    out.habits.push(h);
  });
  return out;
}

/** One row for each habit and day, with a status. Without a status, being there means done. */
function list(table: Table, at: { name: number; date: number; status: number }, dayFirst: boolean | undefined, today: number): HabitsFile {
  const days = readDays(table.rows.map((r) => (r.cells[at.date] ?? "").slice(0, 60)), dayFirst), out: HabitsFile = { ...empty(), dayFirst: days.dayFirst, ...(days.unclear ? { dayUnclear: days.unclear } : {}) };
  const byName = new Map<string, FileHabit>();
  table.rows.forEach(({ line, cells }, i) => {
    if (!cells.some((c) => c.trim())) return;
    const name = oneLine(cells[at.name], NAME_MAX), day = parseDate(days.days[i]), status = at.status < 0 ? "done" : (cells[at.status] ?? "").trim().slice(0, 60).toLowerCase().replaceAll("_", " ");
    if (!name) { out.left.push({ line, text: cells.filter(Boolean).join(", "), reason: "unnamed" }); return; }
    if (day === null) { out.left.push({ line, text: name, reason: "date" }); return; }
    let h = byName.get(name.toLowerCase());
    if (!h) { h = { name, plan: DAILY, stopped: false, marks: new Map() }; byName.set(name.toLowerCase(), h); }
    let mark = readPlain(status);
    // "missed_manually", "completed_auto", "not completed": the word that says no comes first.
    if (mark === null) mark = /\bskip/.test(status) ? { n: 0, skip: true, done: false } : /\b(?:miss|not|incomplet|fail|unfinish)/.test(status) ? "none" : /\b(?:complet|done|check|success|finish)/.test(status) ? { n: 1, skip: false, done: true } : null;
    if (mark === null || mark === "covered") { out.left.push({ line, text: `${name}, ${status}`, reason: "status" }); return; }
    if (mark !== "none") put(out, h, day, mark, today);
  });
  out.habits = [...byName.values()];
  return out;
}

// ------------------------------------------------------------------ what is new

/** A habit with everything the file has of it. */
export interface NewHabit { habit: Habit; pages: Map<number, YearPage>; days: number }
/** Days added to a habit that is here already, on days with nothing on them. `added` holds just those. */
export interface Filled { habit: Habit; pages: Map<number, YearPage>; added: Map<number, YearPage>; days: number }

/** The marks of one habit by year. Built in one go: a file can hold ten years of every day. */
function pagesFrom(marks: ReadonlyMap<number, Mark>, before: Pages = new Map()): Map<number, YearPage> {
  const out = new Map([...before].map(([y, p]) => [y, { v: 1 as const, days: { ...p.days }, skipped: [...p.skipped] }]));
  for (const [day, m] of marks) {
    const year = yearOf(day), key = dateText(day).slice(5).replace("-", "");
    let page = out.get(year);
    if (!page) { page = { v: 1, days: {}, skipped: [] }; out.set(year, page); }
    if (m.n > 0) page.days[key] = Math.min(AMOUNT_MAX, m.n);
    if (m.skip) page.skipped.push(key);
  }
  for (const p of out.values()) p.skipped.sort();
  return out;
}

export function newOf(f: FileHabit, id: string, created: number, today: number): NewHabit {
  const pages = pagesFrom(f.marks);
  if (f.whole) return { habit: { ...f.whole, id, created }, pages, days: f.marks.size };
  let from = today;
  for (const day of f.marks.keys()) from = Math.min(from, day);
  return { habit: { id, name: f.name, from, plans: [{ ...f.plan, from }], pauses: [], created, ...(f.stopped ? { stopped: today } : {}) }, pages, days: f.marks.size };
}

export function fill(f: FileHabit, habit: Habit, here: Pages): Filled {
  const fresh = new Map<number, Mark>();
  for (const [day, m] of f.marks) {
    const now = markOn(here, day);
    if (now.n > 0 || now.skip || (habit.stopped !== undefined && day >= habit.stopped)) continue;
    // Done there is done here, whatever amount this habit asks for; part of it stays a part.
    const amount = planOn(habit, day).amount, n = m.done ? Math.max(m.n, amount) : Math.min(m.n, amount - 1);
    if (n <= 0 && !m.skip) continue;
    fresh.set(day, { n: Math.max(0, n), skip: m.skip });
  }
  return { habit, pages: pagesFrom(fresh, here), added: pagesFrom(fresh), days: fresh.size };
}
