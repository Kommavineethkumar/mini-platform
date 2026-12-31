// Chores as files: a CSV that a spreadsheet opens and Chores reads back exactly, a calendar file with what is due next, and lists
// from elsewhere (a name, how often, when it was last done, where and who) read into chores. Pure: fileActions.ts writes what comes
// out of here. The columns are guessed by name and the person can change them.
import { chosenColumns, guessColumns } from "@mini/bring/columns";
import { type CsvTable, columnKey, readTable, toCsv, unguard } from "@mini/bring/csv";
import { looksLikeDay, readDays } from "@mini/bring/days";
import type { IcsEvent } from "@mini/bring/ics";
import { readOften } from "@mini/bring/often";
import { type Chore, CHORES_MAX, LOG_MAX, NAME_MAX, nextDue, NOTES_TEXT_MAX, parseRhythm, PLACE_MAX, readChore, rhythmWords } from "./core";
import { dayWords, firstOn, type Fixed, readDayWords, readFixed } from "./fixed";
import { addDays, dateText, isDay, MONTHS, monthsText, rhythmText, type Unit } from "./days";

export const CSV_CHARS_MAX = 1_000_000;
export const ROWS_MAX = 2000;

// ------------------------------------------------------------------ out

const KEPT = "Kept by Mini";
const HEADER = ["Name", "How often", "Last done", "Place", "Months", "Notes", "Put off to", "Paused", "Times done", "On day", KEPT];
const short = (day: string): string => day.replaceAll("-", "");

/** Everything a person reads of a chore, and one last column with every day it was done and the notes on them. */
export function choresCsv(chores: readonly Chore[]): string {
  return toCsv([HEADER, ...chores.map((c) => [
    c.name, rhythmText(c.every, c.unit), c.log[c.log.length - 1] ?? "", c.place ?? "", c.months ? monthsText(c.months) : "", c.notes ?? "", c.putOff?.to ?? "", c.paused ? "Yes" : "", c.log.length, c.fixed ? dayWords(c.fixed) : "",
    JSON.stringify({ log: c.log.map(short).join(" "), ...(Object.keys(c.logNotes).length ? { logNotes: c.logNotes } : {}), months: c.months, putOff: c.putOff, fixed: c.fixed }),
  ])]);
}

/** Each chore that is on, once, on the day it is due next. It does not repeat there: the next date counts from when it is done. */
export function choreEvents(chores: readonly Chore[], today: string): IcsEvent[] {
  return chores.filter((c) => !c.paused).map((c): IcsEvent => {
    const due = nextDue(c, today), last = c.log[c.log.length - 1];
    const note = [`${rhythmWords(c).replace(/^./, (x) => x.toUpperCase())}. ${last ? `Last done ${dateText(last, today)}.` : "Not done yet."}`, c.notes].filter(Boolean).join("\n\n");
    return { uid: `${c.id}@chores.mini`, title: c.name, start: due && due > today ? due : today, note, ...(c.place ? { place: c.place } : {}) };
  }).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)));
}

// ------------------------------------------------------------------ in: columns

export const FIELDS = ["name", "often", "last", "place"] as const;
export type Field = (typeof FIELDS)[number];
const NAMES: Record<Field, readonly string[]> = {
  name: ["name", "chore", "chore name", "task", "task name", "title", "what", "item", "description", "job"],
  often: ["how often", "often", "frequency", "every n days", "every", "interval", "interval days", "days", "repeat", "repeats", "recurrence", "schedule", "period", "cycle"],
  last: ["last done", "last completed", "last completed on", "last time", "last date", "last", "completed", "done on", "done", "date"],
  place: ["place", "room", "area", "location", "zone", "category"],
};
const MORE = {
  onDay: ["on day"], months: ["months"], notes: ["notes", "note", "details", "comment"], putOff: ["put off to"], due: ["next due", "due date", "due", "next", "next date"], paused: ["paused"], times: ["times done"], who: ["who", "assignee", "assigned to", "assigned", "person", "responsible", "owner"], kept: [KEPT],
} as const;

export interface FileChoices { columns?: Partial<Record<Field, number>>; dayFirst?: boolean }
export type LeftReason = "name" | "often" | "date" | "ahead" | "full";
export const REASONS: Record<LeftReason, readonly [string, string]> = {
  name: ["has no name", "have no name"],
  often: ["does not say how often in words Chores knows", "do not say how often in words Chores knows"],
  date: ["has a day that was not understood", "have a day that was not understood"],
  ahead: ["was last done on a day still to come", "were last done on a day still to come"],
  full: [`does not fit: Chores holds at most ${CHORES_MAX}`, `do not fit: Chores holds at most ${CHORES_MAX}`],
};
export interface Left { line: number; text: string; reason: LeftReason }
export interface FileRead {
  columns: string[];
  /** The columns that were used, -1 for none. */
  used: Record<Field, number>;
  chores: { line: number; chore: Chore; cut: boolean }[];
  left: Left[];
  /** Rows that do not say when it was last done. */
  undone: number;
  /** Rows with someone's name: Chores has no people, so it goes in the notes. */
  people: number;
  unused: string[];
  dayFirst: boolean;
  dayUnclear?: { text: string; date: string };
}

const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();
const cut = (s: string, max: number): string => oneLine(Array.from(s.slice(0, max * 4)).join("")).slice(0, max).trim();

/** "every 3 months", or a number alone as days, which is what a column like "Every N days" holds. */
function rhythmOf(cell: string): { every: number; unit: Unit; fixed?: Fixed } | null {
  try { const own = parseRhythm(cell); if (own.fixed) return own; } catch { /* other words for it */ }
  const n = /^\d{1,4}(?:\.0+)?$/.test(cell.trim()) ? { every: Number(cell), unit: "day" as const } : readOften(cell);
  if (n === null || n === "once") return null;
  // 730 days is more than a chore can wait in days, and is two years.
  for (const [days, unit] of [[1, "day"], [7, "week"], [365, "year"]] as const) {
    if (n.unit !== "day" || n.every % days) continue;
    try { return parseRhythm(`${n.every / days} ${unit}`); } catch { /* the next larger unit may hold it */ }
  }
  try { return parseRhythm(`${n.every} ${n.unit}`); } catch { return null; }
}

/** "April to October", "March, June and September" as Chores writes them, or their numbers. */
function monthsOf(cell: string): number[] | undefined {
  const t = cell.trim().toLowerCase().slice(0, 200), at = (w: string): number => MONTHS.findIndex((m) => m.toLowerCase() === w || m.slice(0, 3).toLowerCase() === w) + 1;
  const run = /^([a-z]+) (?:to|-|–) ([a-z]+)$/.exec(t);
  if (run) {
    const from = at(run[1] ?? ""), to = at(run[2] ?? "");
    return from && to ? Array.from({ length: ((to - from + 12) % 12) + 1 }, (_, i) => ((from + i - 1) % 12) + 1).sort((a, b) => a - b) : undefined;
  }
  const all = t.split(/,| and /).map((w) => at(w.trim())).filter((m) => m > 0);
  return all.length ? [...new Set(all)].sort((a, b) => a - b) : undefined;
}

/** What only Chores needs of a chore it wrote, or null when the cell is not that. */
function readKept(cell: string): Record<string, unknown> | null {
  if (!cell.startsWith("{")) return null;
  try {
    const v: unknown = JSON.parse(cell);
    if (typeof v !== "object" || v === null) return null;
    const { log, logNotes, months, putOff, fixed } = v as Record<string, unknown>;
    const days = typeof log === "string" ? log.split(" ").map((d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`).filter(isDay) : [];
    const sorted = [...new Set(days)].sort().slice(-LOG_MAX), known = new Set(sorted);
    const notes = typeof logNotes === "object" && logNotes !== null ? Object.fromEntries(Object.entries(logNotes).filter(([d, n]) => known.has(d) && typeof n === "string")) : {};
    return { log: sorted, logNotes: notes, months, putOff, ...(fixed ? { fixed } : {}) };
  } catch { return null; }
}

/** A list without column names: its first row is already a chore. */
function named(text: string): { table: CsvTable; headless: boolean } {
  const table = readTable(text), first = table.columns, guess = guessColumns(first, NAMES);
  if (guess.name >= 0 || guess.often >= 0 || !first.some((c) => rhythmOf(c) !== null || looksLikeDay(c))) return { table, headless: false };
  return { headless: true, table: { ...table, columns: first.map((_, i) => `Column ${i + 1}`), rows: [{ line: 1, cells: first }, ...table.rows], find: () => -1 } };
}
function byContent(cells: readonly string[]): Record<Field, number> {
  const often = cells.findIndex((c) => rhythmOf(c) !== null), last = cells.findIndex((c, i) => i !== often && looksLikeDay(c)), name = cells.findIndex((c, i) => i !== often && i !== last && /\p{L}/u.test(c));
  return { name, often, last, place: -1 };
}

export function readChoresFile(text: string, choices: FileChoices, today: string, usualDayFirst: boolean, newId: () => string): FileRead {
  const { table, headless } = named(text);
  const used = chosenColumns(headless ? byContent(table.rows[0]?.cells ?? []) : guessColumns(table.columns, NAMES), choices.columns, table.columns.length);
  const extra = { ...guessColumns(table.columns, MORE) };
  for (const k of Object.keys(extra) as (keyof typeof extra)[]) if (Object.values(used).includes(extra[k])) extra[k] = -1;
  const at = (cells: readonly string[], i: number): string => (i < 0 ? "" : unguard((cells[i] ?? "").trim()));
  const dueAt = extra.putOff >= 0 ? extra.putOff : extra.due, count = table.rows.length;
  // Read together: a day in one of the two columns can say for both which number is the month.
  const days = readDays([used.last, dueAt].flatMap((c) => table.rows.map((r) => at(r.cells, c))), choices.dayFirst, usualDayFirst), dues = days.days.slice(count);
  const out: FileRead = {
    columns: table.columns, used, chores: [], left: [], undone: 0, people: 0, dayFirst: days.dayFirst, ...(days.unclear ? { dayUnclear: days.unclear } : {}),
    unused: table.columns.filter((c, i) => c && !Object.values(used).includes(i) && !Object.values(extra).includes(i)),
  };
  if (used.name < 0 || used.often < 0) return out;
  // "Months" or "Weeks" over a column of plain numbers says what they count.
  const head = columnKey(table.columns[used.often] ?? ""), counts = /week/.test(head) ? " weeks" : /month/.test(head) ? " months" : /year/.test(head) ? " years" : "";

  for (const [i, { line, cells }] of table.rows.entries()) {
    if (!cells.some((c) => c.trim())) continue;
    const whole = oneLine(at(cells, used.name).slice(0, 4000)), name = cut(whole, NAME_MAX), leave = (reason: LeftReason): void => { out.left.push({ line, text: whole || cells.filter(Boolean).join(", "), reason }); };
    if (!name) { leave("name"); continue; }
    const often = at(cells, used.often), rhythm = rhythmOf(/^\d+$/.test(often) ? `${often}${counts}` : often);
    if (!rhythm) { leave("often"); continue; }
    const lastCell = at(cells, used.last).toLowerCase(), word = lastCell === "today" ? today : lastCell === "yesterday" ? addDays(today, -1) : null;
    const last = word ?? days.days[i] ?? null, unknown = /^(?:|never|unknown|not yet|no|none|n\/a|-|–|—|\?)$/.test(lastCell);
    if (!last && !unknown) { leave("date"); continue; }
    if (last && (!isDay(last) || last > today)) { leave(isDay(last) ? "ahead" : "date"); continue; }

    const who = cut(at(cells, extra.who), 60), notes = [at(cells, extra.notes).replace(/\r\n?/g, "\n"), who && `Who: ${who}`].filter(Boolean).join("\n").replace(/[^\P{Cc}\n\t]/gu, "").trim().slice(0, NOTES_TEXT_MAX), place = cut(at(cells, used.place), PLACE_MAX);
    const months = monthsOf(at(cells, extra.months)), due = dues[i] ?? null, paused = /^(?:yes|y|true|1|x)$/i.test(at(cells, extra.paused));
    const day = readDayWords(at(cells, extra.onDay), rhythm.unit) ?? rhythm.fixed, fixed = day && { ...day, from: firstOn(day, day.from ?? today) };
    const base = { v: 1, id: newId(), name, ...rhythm, fixed, place, notes, paused };
    // A row Chores wrote, with nothing in it changed since: every day it was done, too.
    const kept = readKept(at(cells, extra.kept)), same = kept && readChore({ ...base, ...kept, ...(readFixed(kept.fixed, rhythm.unit)?.day === fixed?.day ? {} : { fixed }) });
    const chore = same && (same.log[same.log.length - 1] ?? "") === (last ?? "") && (same.months ? monthsText(same.months) : "") === at(cells, extra.months) && (same.putOff?.to ?? "") === (due ?? "") ? same
      : readChore({ ...base, log: last ? [last] : [], logNotes: {}, months, ...(due && due > today && (extra.putOff >= 0 || !last) ? { putOff: { to: due, from: last } } : {}) });
    if (!chore) { leave("often"); continue; }
    if (!last) out.undone++;
    if (who) out.people++;
    out.chores.push({ line, chore, cut: name !== whole });
  }
  return out;
}

// ------------------------------------------------------------------ in: what is new

export interface Plan { adds: Chore[]; known: number; /** Chores that got their place after their name, because it is taken. */ renamed: [string, string][]; cut: number; left: Left[] }

/** The same name is the same chore, unless both say where and it is somewhere else: "Dust" in two rooms is two chores. */
export function planChores(file: FileRead, here: readonly Chore[]): Plan {
  const plan: Plan = { adds: [], known: 0, renamed: [], cut: 0, left: [...file.left] }, low = (s: string): string => s.toLowerCase();
  const all = new Map(here.map((c) => [low(c.name), c] as const));
  for (const { line, chore, cut: wasCut } of file.chores) {
    const taken = all.get(low(chore.name)), elsewhere = taken?.place && chore.place && low(taken.place) !== low(chore.place);
    const name = elsewhere ? `${chore.name.slice(0, NAME_MAX - (chore.place ?? "").length - 2).trim()}, ${chore.place}` : chore.name;
    if (taken && (!elsewhere || all.has(low(name)))) { plan.known++; continue; }
    if (here.length + plan.adds.length >= CHORES_MAX) { plan.left.push({ line, text: chore.name, reason: "full" }); continue; }
    if (elsewhere) plan.renamed.push([chore.name, name]);
    if (wasCut) plan.cut++;
    const next = { ...chore, name };
    all.set(low(name), next);
    plan.adds.push(next);
  }
  return plan;
}
