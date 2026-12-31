// What a chore is and when it is due. Pure: the worker, the view, the launcher and the widget all go by these rules.
//
// One record per chore under `chore:<id>`. The next date counts from the day the chore was really done, in one step from that day, so it
// never drifts; one that keeps a day of the week or the month (fixed.ts) stays on it. History is a list of days (one entry a day, oldest first) with the notes kept beside it by day. Every date
// is kept, up to LOG_MAX (over ten years of a daily chore) and the newest NOTES_MAX notes; past that the oldest go. A full record
// stays well under the 1 MB a stored value may hold.
import { dayWords, type Fixed, firstOn, nextOn, readDayWords, readFixed } from "./fixed";
import { addDays, addMonths, addRhythm, agoText, aheadText, beginsWithDate, dateText, daysBetween, gapText, isDay, monthOf, monthsText, rhythmText, type Unit } from "./days";

export const CHORES_MAX = 300;
export const LOG_MAX = 4000;
export const NOTES_MAX = 500;
export const NAME_MAX = 80;
export const PLACE_MAX = 40;
export const NOTES_TEXT_MAX = 2000;
export const NOTE_MAX = 300;
const EVERY_MAX: Record<Unit, number> = { day: 365, week: 104, month: 60, year: 20 };

/** `from` is the last day it had been done when it was put off (null: never), so doing it ends the putting off and undoing that brings it back. */
export interface PutOff { to: string; from: string | null }
export interface Chore {
  v: 1; id: string; name: string; every: number; unit: Unit;
  /** The day it keeps, for one by the week or the month. */
  fixed?: Fixed;
  place?: string; notes?: string;
  /** 1 to 12, in order. Absent: all year. */
  months?: number[];
  putOff?: PutOff; paused?: boolean;
  log: string[]; logNotes: Record<string, string>;
}

/** A sentence for the person; the worker's errors are all of these. */
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" | "forbidden" = "invalid_input"): Error => Object.assign(new Error(message), { code });

// ---------------------------------------------------------------- what is stored

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const UNITS: readonly unknown[] = ["day", "week", "month", "year"];
const isUnit = (v: unknown): v is Unit => UNITS.includes(v);
const goodEvery = (n: unknown, unit: Unit): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= EVERY_MAX[unit];
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

function cleanMonths(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const months = [...new Set(v.filter((m): m is number => Number.isInteger(m) && m >= 1 && m <= 12))].sort((a, b) => a - b);
  return months.length > 0 && months.length < 12 ? months : undefined;
}

/** A stored value as a chore, or null when it is not one. Anything odd in it is left out. */
export function readChore(v: unknown): Chore | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || !text(v.name) || !isUnit(v.unit) || !goodEvery(v.every, v.unit)) return null;
  // This runs for every chore on each look, so days are only checked for their shape: the worker alone writes them, checked and in order.
  const log = (Array.isArray(v.log) ? v.log : []).filter((d): d is string => typeof d === "string" && d.length === 10 && d > "19" && d < "22");
  const fixed = readFixed(v.fixed, v.unit), months = cleanMonths(v.months), place = text(v.place), notes = text(v.notes);
  const off = isObj(v.putOff) && isDay(v.putOff.to) ? { to: v.putOff.to, from: isDay(v.putOff.from) ? v.putOff.from : null } : undefined;
  return {
    v: 1, id: v.id, name: v.name as string, every: v.every, unit: v.unit, log,
    logNotes: isObj(v.logNotes) ? Object.fromEntries(Object.entries(v.logNotes).filter((e): e is [string, string] => typeof e[1] === "string")) : {},
    ...(fixed ? { fixed } : {}), ...(place ? { place } : {}), ...(notes ? { notes } : {}), ...(months ? { months } : {}), ...(off ? { putOff: off } : {}), ...(v.paused === true ? { paused: true } : {}),
  };
}

const lastOf = (c: Chore): string | undefined => c.log[c.log.length - 1];

/** The history with one more day, or null when that day is already in it. Past the caps the oldest go. */
function withDay(c: Chore, day: string, note?: string): Chore {
  const log = c.log.includes(day) ? c.log : [...c.log, day].sort().slice(-LOG_MAX);
  const notes = Object.entries({ ...c.logNotes, ...(note ? { [day]: note } : {}) }).filter(([d]) => log.includes(d)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-NOTES_MAX);
  return { ...c, log, logNotes: Object.fromEntries(notes) };
}
function withoutDay(c: Chore, day: string): Chore {
  const { [day]: _gone, ...logNotes } = c.logNotes;
  return { ...c, log: c.log.filter((d) => d !== day), logNotes };
}

// ---------------------------------------------------------------- changes

/** Marks it done on `day`. `added` is false when that day was there already: a second press changes nothing. */
export function markDone(c: Chore, day: string, note?: string): { chore: Chore; added: boolean } {
  const added = !c.log.includes(day), had = c.logNotes[day];
  if (!added && note && had && had !== note) throw problem(`“${c.name}” is already marked done on that day, with a note. Change the note in its history.`, "conflict");
  return { chore: added || (note && !had) ? withDay(c, day, note) : c, added };
}

const missingDay = (c: Chore): Error => problem(`“${c.name}” is not marked done on that day.`, "not_found");

export function removeEntry(c: Chore, day: string): Chore {
  if (!c.log.includes(day)) throw missingDay(c);
  return withoutDay(c, day);
}

/** Corrects one entry: another day, another note, or both. An empty note takes the note away. */
export function changeEntry(c: Chore, day: string, to: string, note: string): Chore {
  if (!c.log.includes(day)) throw missingDay(c);
  if (to !== day && c.log.includes(to)) throw problem(`“${c.name}” is already marked done on that day. Pick another day, or remove this entry.`, "conflict");
  const next = withDay(withoutDay(c, day), to, note);
  // Correcting the last date is not doing it again, so it stays put off.
  return c.putOff && c.putOff.from === day && lastOf(c) === day ? { ...next, putOff: { to: c.putOff.to, from: lastOf(next) ?? null } } : next;
}

export type PutOffBy = "few-days" | "week" | "month";
/** The day it moves to: counted from today, or from its own date when that is still ahead, and never outside its months. */
export function putOffTo(c: { due?: string; months?: number[] }, by: PutOffBy, today: string): string {
  const from = c.due && c.due > today ? c.due : today;
  return inSeason(by === "month" ? addMonths(from, 1) : addDays(from, by === "week" ? 7 : 3), c.months);
}

/** A day to put it off to: after today, and not before the date it has of its own. */
export function parseLater(c: Chore, v: unknown, today: string): string {
  if (!isDay(v) || v <= today) throw problem("Give a day after today to put it off to.");
  const { putOff: _was, ...rest } = c, own = nextDue(rest, today);
  if (own && v < own) throw problem(`“${c.name}” is not due before ${dateText(own, today)}. Pick a day after that.`);
  return v;
}

// ---------------------------------------------------------------- when it is due

/** `day`, or the first day of the next month it may be done in. */
function inSeason(day: string, months?: number[]): string {
  let at = day;
  for (let i = 0; months && !months.includes(monthOf(at)) && i < 12; i++) at = `${addMonths(at, 1).slice(0, 8)}01`;
  return at;
}

/** The day the run of allowed months that `today` is in began. Only for a chore with months, on a day inside them. */
function seasonStart(today: string, months: number[]): string {
  let at = `${today.slice(0, 8)}01`;
  for (let i = 0; i < 12 && months.includes(monthOf(addMonths(at, -1))); i++) at = addMonths(at, -1);
  return at;
}

/** Whether it is put off now: doing it since, on any day after it was put off, ends that. */
const putOffNow = (c: Chore): string | undefined => (c.putOff && c.putOff.from === (lastOf(c) ?? null) ? c.putOff.to : undefined);

/** The day it is next due, or null for one that was never done and may be done now. */
export function nextDue(c: Chore, today: string): string | null {
  const last = lastOf(c), off = putOffNow(c);
  const natural = c.fixed ? (last ? nextOn(c.fixed, c.every, last) : c.fixed.from ?? null) : last ? addRhythm(last, c.every, c.unit) : null;
  /** A season begins on the first of a month: one that keeps a day begins on that day. */
  const kept = (day: string): string => (c.fixed ? firstOn(c.fixed, day) : day), into = (day: string): string => { const at = inSeason(day, c.months); return at === day ? at : kept(at); };
  const raw = off && (!natural || off > natural) ? off : natural;
  if (!c.months) return raw;
  // A season that has passed is not something to catch up on: it waits for the next one, and is late only from that one's first day.
  if (!c.months.includes(monthOf(today))) return into(raw && raw > today ? raw : today);
  if (!raw) return null;
  const from = [kept(seasonStart(today, c.months)), into(raw)].sort();
  return from[1] ?? null;
}

/** How many days ahead a chore shows under Soon: none for a daily one, a day for one done every few days or every week, three weeks for a yearly one. */
export function soonDays(every: number, unit: Unit): number {
  const days = every * { day: 1, week: 7, month: 30, year: 365 }[unit];
  return days < 2 ? 0 : days < 14 ? 1 : days < 28 ? 2 : days < 60 ? 4 : days < 180 ? 7 : days < 360 ? 14 : 21;
}

/** "every 3 months", "every Monday", "every 2 weeks on Friday", "every month on the 15th". */
export const rhythmWords = ({ every, unit, fixed }: Pick<Chore, "every" | "unit" | "fixed">): string =>
  (!fixed ? rhythmText(every, unit) : unit === "week" && every === 1 ? `every ${dayWords(fixed)}` : `${rhythmText(every, unit)} on ${dayWords(fixed)}`);
/** The same as `parseRhythm` reads it back, with its first day: one marked done meanwhile may be put back to not done. */
export const rhythmKept = (c: Pick<Chore, "every" | "unit" | "fixed">): string => `${c.every} ${c.unit}${c.fixed ? ` on ${dayWords(c.fixed)}${c.fixed.from ? ` from ${c.fixed.from}` : ""}` : ""}`;

export type Status = "due" | "soon" | "later" | "paused";

/** One chore as every place shows it. Fields with nothing in them are left out. */
export interface ChoreRow {
  id: string; name: string; every: number; unit: Unit;
  /** "every 3 months", "every Monday" */
  rhythm: string;
  /** The day it keeps: "Monday", "the 15th", "the last day". */
  onDay?: string;
  place?: string; notes?: string; months?: number[];
  /** "April to October" */
  season?: string;
  status: Status;
  /** In words: "due 3 days ago", "not done yet", "put off to 12 Jan", "paused". */
  when: string;
  due?: string;
  lastDone?: string;
  /** "last done 2 Nov" */
  last?: string;
  doneToday: boolean;
  putOff: boolean;
  /** How many times it is in the history. */
  times: number;
  /** "every 4 months": how often it really gets done, once there are three dates or more. */
  usually?: string;
}

export function rowOf(c: Chore, today: string): ChoreRow {
  const due = nextDue(c, today), last = lastOf(c), off = putOffNow(c);
  const status: Status = c.paused ? "paused" : !due || due <= today ? "due" : daysBetween(today, due) <= soonDays(c.every, c.unit) ? "soon" : "later";
  const waiting = !!off && !!due && due > today;
  const when = c.paused ? "paused"
    : !due ? "not done yet"
    : waiting ? `put off to ${dateText(due, today)}`
    : due > today ? `due ${aheadText(due, today)}` : `due ${agoText(due, today)}`;
  const usually = usualGap(c.log);
  return {
    id: c.id, name: c.name, every: c.every, unit: c.unit, rhythm: rhythmWords(c), ...(c.fixed ? { onDay: dayWords(c.fixed) } : {}),
    ...(c.place ? { place: c.place } : {}), ...(c.notes ? { notes: c.notes } : {}), ...(c.months ? { months: c.months, season: monthsText(c.months) } : {}),
    status, when, ...(due ? { due } : {}),
    ...(last ? { lastDone: last, last: `last done ${daysBetween(last, today) < 2 ? agoText(last, today) : dateText(last, today)}` } : {}),
    doneToday: last === today, putOff: waiting, times: c.log.length, ...(usually ? { usually } : {}),
  };
}

/** The middle one of the last dozen gaps, so one long break or one early turn does not change the answer. */
export function usualGap(log: readonly string[]): string | undefined {
  const days = log.slice(-13);
  return days.length < 3 ? undefined : middleGap(days);
}
/** The middle one of the gaps between these days, in order, as a rhythm. There are two days or more. */
export function middleGap(days: readonly string[]): string {
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i] ?? d, d)).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  const middle = gaps.length % 2 ? (gaps[mid] ?? 1) : ((gaps[mid - 1] ?? 1) + (gaps[mid] ?? 1)) / 2;
  return gapText(Math.max(1, Math.round(middle)));
}

const ORDER: Record<Status, number> = { due: 0, soon: 1, later: 2, paused: 3 };
/** Due first, the longest waiting at the top; one that was never done has no date to be late by, so it follows. */
export function compareRows(a: ChoreRow, b: ChoreRow): number {
  const at = a.due ?? "9999", bt = b.due ?? "9999";
  if (a.status !== b.status) return ORDER[a.status] - ORDER[b.status];
  if (a.status !== "paused" && at !== bt) return at < bt ? -1 : 1;
  const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
  return an < bn ? -1 : an > bn ? 1 : a.id < b.id ? -1 : 1;
}

/** The whole list in one line: "2 due, 1 soon", or what comes next when nothing is. `turns`: how many of the due ones wait for this
 *  person. With a single one due, its row says so. */
export function summaryText(rows: readonly ChoreRow[], today: string, turns = 0): string {
  const n = (s: Status) => rows.filter((r) => r.status === s).length;
  const due = n("due"), soon = n("soon");
  if (due) return `${due} due${due < 2 || !turns ? "" : turns === due ? ", all your turn" : turns === 1 ? ", 1 is your turn" : `, ${turns} are your turn`}${soon ? `, ${soon} soon` : ""}`;
  const next = nextRow(rows);
  return next?.due ? `Nothing due. Next: ${next.name}, ${onOr(aheadText(next.due, today))}` : "Nothing due.";
}
/** The morning reminder, for whatever is due or late. It can be seen by others, so it names nothing. `turns`: the shared ones that are
 *  due and wait for this person. */
export function reminderText(rows: readonly ChoreRow[], turns = 0): string | null {
  const due = rows.filter((r) => r.status === "due").length, own = due ? `${due === 1 ? "1 chore is" : `${due} chores are`} due today` : "";
  const shared = turns === 1 ? "1 shared chore" : `${turns} shared chores`;
  return !turns ? own || null : own ? `${own}, and it is your turn on ${shared}` : `It is your turn on ${shared} due today`;
}
/** "in 9 days" and "tomorrow" stand by themselves; a date takes "on". */
const onOr = (when: string): string => (beginsWithDate(when) ? `on ${when}` : when);

export const nextRow = (rows: readonly ChoreRow[]): ChoreRow | undefined => rows.filter((r) => r.status === "soon" || r.status === "later").sort(compareRows)[0];

/** The answer to "when did I last…". */
export function lastSentence(row: ChoreRow, today: string): string {
  const ago = row.lastDone ? agoText(row.lastDone, today) : "";
  const done = !row.lastDone ? `“${row.name}” is not marked as done yet.`
    : `“${row.name}” was last done ${ago.endsWith("ago") ? `on ${dateText(row.lastDone, today)}, ${ago}` : ago}.`;
  if (row.status === "paused" || row.putOff) return `${done} It is ${row.when}.`;
  if (!row.due) return done;
  return `${done} It ${row.due < today ? `was ${row.when}` : `is due ${onOr(aheadText(row.due, today))}`}.`;
}

// ---------------------------------------------------------------- what a person or the Agent gives

function line(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This one is ${s.length}.`);
  return s;
}
function lines(v: unknown, max: number, what: string): string {
  if (v !== undefined && typeof v !== "string") throw problem(`${what} must be text.`);
  const s = (v ?? "").replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim();
  if (s.length > max) throw problem(`${what} can be at most ${max} characters. This is ${s.length}.`);
  return s;
}

const WORDS: Record<string, [number, Unit]> = { daily: [1, "day"], weekly: [1, "week"], fortnightly: [2, "week"], monthly: [1, "month"], quarterly: [3, "month"], yearly: [1, "year"], annually: [1, "year"] };
const EVERY_DAY = /^every (?:(other|second) )?([a-z]+)$/;
/** Reads "3 months", "every 2 weeks", "every week" or "yearly", and with the day it keeps "every Monday", "every 2 weeks on Friday" or
 *  "every month on the 15th". "from 2027-01-04" says when one that was never done is first due. */
export function parseRhythm(v: unknown): { every: number; unit: Unit; fixed?: Fixed } {
  const all = /^(.*?)(?: on (.+?))?(?: from (\d{4}-\d{2}-\d{2}))?$/.exec(typeof v === "string" ? v.trim().toLowerCase().replace(/\s+/g, " ") : ""), [, often = "", on, from] = all ?? [];
  const weekly = EVERY_DAY.exec(often), named = !on && weekly ? readDayWords(weekly[2] ?? "", "week") : null, start = isDay(from) ? { from } : {};
  if (from !== undefined && !isDay(from)) throw problem("The day after “from” does not exist. Write it like “every Monday from 2027-01-04”.");
  if (named) return { every: weekly?.[1] ? 2 : 1, unit: "week", fixed: { ...named, ...start } };
  const plain = plainRhythm(often);
  if (on === undefined) return plain;
  const fixed = readDayWords(on, plain.unit);
  if (!fixed) throw problem(plain.unit === "week" ? "Say which day of the week, like “every 2 weeks on Monday”." : plain.unit === "month" ? "Say which day of the month, like “every month on the 15th” or “every month on the last day”." : "Only a chore by the week or by the month can keep a day.");
  return { ...plain, fixed: { ...fixed, ...start } };
}
function plainRhythm(v: unknown): { every: number; unit: Unit } {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  const word = Object.hasOwn(WORDS, s) ? WORDS[s] : undefined;
  if (word) return { every: word[0], unit: word[1] };
  const m = /^(?:every )?\s*(?:(\d{1,4}) ?|(other |second ))?(day|week|month|year)s?$/.exec(s);
  if (!m) throw problem("Say how often, for example “every 3 months” or “every 2 weeks”.");
  const unit = m[3] as Unit, every = m[1] ? Number(m[1]) : m[2] ? 2 : 1;
  if (!goodEvery(every, unit)) throw problem(`How often can be from 1 to ${EVERY_MAX[unit]} ${unit}s.`);
  return { every, unit };
}

/** A day that has come: `YYYY-MM-DD`, "today" or "yesterday". */
export function parsePast(v: unknown, today: string): string {
  const s = v === "today" ? today : v === "yesterday" ? addDays(today, -1) : v;
  if (!isDay(s)) throw problem("Give the day as a date, like 2026-11-02, or “today” or “yesterday”.");
  if (s > today) throw problem("That day has not come yet. Pick today or a day before it.");
  return s;
}

function parseMonths(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) throw problem("Give the months as numbers from 1 (January) to 12 (December).");
  return cleanMonths(v);
}

export interface ChoreFields { name?: unknown; rhythm?: unknown; place?: unknown; notes?: unknown; months?: unknown }
/** The fields given in `f`, checked, over `base`. A field left out keeps what it was; an empty one is taken away. */
export function withFields(base: Chore, f: ChoreFields, today: string): Chore {
  const next: Chore = { ...base };
  if (f.name !== undefined) {
    next.name = line(f.name, NAME_MAX, "The name");
    if (!next.name) throw problem("Give the chore a name, like “Change the water filter”.");
  }
  if (f.rhythm !== undefined) {
    const { fixed, ...often } = parseRhythm(f.rhythm), was = base.fixed;
    Object.assign(next, often);
    if (fixed) next.fixed = { ...fixed, from: fixed.from ? firstOn(fixed, fixed.from) : was?.from && was.unit === fixed.unit && was.day === fixed.day ? was.from : firstOn(fixed, today) }; else delete next.fixed;
  }
  const set = <K extends "place" | "notes" | "months">(k: K, v: Chore[K]) => { if (v) next[k] = v; else delete next[k]; };
  if (f.place !== undefined) set("place", line(f.place, PLACE_MAX, "The place"));
  if (f.notes !== undefined) set("notes", lines(f.notes, NOTES_TEXT_MAX, "The notes"));
  if (f.months !== undefined) set("months", parseMonths(f.months));
  return next;
}

/** A new chore. `lastDone` left out, or "unknown", means nobody knows: it is due as "not done yet". */
export function newChore(id: string, f: ChoreFields & { lastDone?: unknown }, today: string): Chore {
  const blank: Chore = { v: 1, id, name: "", every: 1, unit: "month", log: [], logNotes: {} };
  const chore = withFields(blank, { ...f, name: f.name ?? "", rhythm: f.rhythm ?? "" }, today);
  return f.lastDone === undefined || f.lastDone === "unknown" || f.lastDone === "" ? chore : withDay(chore, parsePast(f.lastDone, today));
}

export const parseNote = (v: unknown): string => line(v, NOTE_MAX, "The note");

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const nameTaken = (chores: readonly Chore[], name: string, but?: string): boolean => chores.some((c) => c.id !== but && same(c.name, name));

/** The chore a person means by `name`: the exact name, else the only one that holds every word of it. */
export function findByName<T extends { name: string }>(chores: readonly T[], name: string): T {
  const q = name.trim();
  if (!q) throw problem("Say which chore, by its name.");
  const exact = chores.filter((c) => same(c.name, q));
  const words = q.toLowerCase().split(/\s+/);
  const hits = exact.length ? exact : chores.filter((c) => { const n = c.name.toLowerCase(); return words.every((w) => n.includes(w)); });
  const only = hits[0];
  if (only && hits.length === 1) return only;
  if (!only) throw problem(chores.length ? `There is no chore called “${q}”.` : "There are no chores yet. Add one first.", "not_found");
  const names = hits.slice(0, 5).map((c) => `“${c.name}”`);
  throw problem(`Several chores fit “${q}”: ${names.join(", ")}${hits.length > 5 ? ` and ${hits.length - 5} more` : ""}. Say which one.`, "conflict");
}
