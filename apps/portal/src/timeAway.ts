// Time away (docs/PORTAL_API.md, "Time away"): on which days people said they are away and who covers, as words, rows and the
// calendar strip of the team. Pure: timeAwayApi.ts asks the Portal, useTimeAway.ts keeps it fresh, sections/TimeAway.tsx draws it.
//
// Days are calendar days as their person means them, so they are compared with the reader's own today and never turned into a time.
// There is no reason anywhere in it, and nothing here guesses one.
import { homeDates, homeWeek } from "@mini/types/region";
import { addDays, isoDay } from "./projects";
import { bare } from "./util";

export const NOTE_MAX = 280;
/** How soon before it somebody's time away is worth a word while they are written to or given work. */
export const SOON_DAYS = 7;

export interface Named { userId: string; name: string }
export interface Days {
  /** The first and the last day away, `YYYY-MM-DD`. */
  from: string; until: string;
  /** The first day from midday only; the last day until midday only. */
  fromNoon: boolean; untilNoon: boolean;
}
export interface Away extends Days {
  id: string; userId: string; name: string; note: string; cover: Named | null;
  /** Only to whoever covers: whether they have seen it with these days. */
  coverSeen?: boolean;
  /** Only to the person themselves: whoever they chose has left, or said that they cannot. */
  coverLeft?: boolean; coverDeclined?: Named;
}
export interface AwayRead { away: Away[]; /** The reader's own that are over. */ earlier: Away[]; /** There are more than were sent. */ more: boolean; mayEnter: boolean }

// ---------------------------------------------------------------- what the Portal answered

const DAY = /^\d{4}-\d\d-\d\d$/;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const isDay = (v: unknown): v is string => typeof v === "string" && DAY.test(v);
function named(v: unknown): Named | null {
  const { userId, name } = (v ?? {}) as Record<string, unknown>;
  return typeof userId === "string" && userId ? { userId, name: text(name) || "Someone" } : null;
}
function parseAway(raw: unknown): Away[] {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!text(r.id) || !text(r.userId) || !isDay(r.from) || !isDay(r.until) || r.until < r.from) return [];
  const declined = named(r.coverDeclined);
  return [{
    id: text(r.id), userId: text(r.userId), name: text(r.name) || "Someone", from: r.from, until: r.until, fromNoon: r.fromNoon === true, untilNoon: r.untilNoon === true,
    note: text(r.note), cover: named(r.cover),
    ...(typeof r.coverSeen === "boolean" ? { coverSeen: r.coverSeen } : {}), ...(r.coverLeft === true ? { coverLeft: true } : {}), ...(declined ? { coverDeclined: declined } : {}),
  }];
}
export function parseRead(raw: unknown): AwayRead {
  const r = (raw ?? {}) as Record<string, unknown>, list = (v: unknown) => (Array.isArray(v) ? v.flatMap(parseAway) : []);
  return { away: list(r.away), earlier: list(r.earlier), more: r.more === true, mayEnter: r.mayEnter === true };
}
export const entryOf = (raw: unknown): Away | null => parseAway((raw as { entry?: unknown } | null)?.entry)[0] ?? null;

// ---------------------------------------------------------------- when

const local = (day: string) => { const [y = 1970, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d, 12); };
/** Whole days from one day to another. */
export const daysBetween = (a: string, b: string) => Math.round((local(b).getTime() - local(a).getTime()) / 86_400_000);
/** A half day as a number that follows the one before it: mornings are even. */
const startOf = (a: Days, first: string) => daysBetween(first, a.from) * 2 + (a.fromNoon ? 1 : 0);
/** The half day after its last one. */
const endOf = (a: Days, first: string) => daysBetween(first, a.until) * 2 + (a.untilNoon ? 1 : 2);
const halfNow = (now: Date) => (now.getHours() >= 12 ? 1 : 0);

export const isNow = (a: Days, now: Date): boolean => { const day = isoDay(now), h = halfNow(now); return startOf(a, day) <= h && h < endOf(a, day); };
export const isOver = (a: Days, now: Date): boolean => endOf(a, isoDay(now)) <= halfNow(now);
export const isAhead = (a: Days, now: Date): boolean => !isNow(a, now) && !isOver(a, now);
/** Two stretches share at least half a day. */
export const meets = (a: Days, b: Days): boolean => startOf(a, a.from) < endOf(b, a.from) && startOf(b, a.from) < endOf(a, a.from);

/** Now or ahead, the first to come first. Whoever is away now leads, those who are back soonest first. */
export function current(list: readonly Away[], now: Date): Away[] {
  const rank = (a: Away) => (isNow(a, now) ? 0 : 1);
  return list.filter((a) => !isOver(a, now)).sort((a, b) => rank(a) - rank(b)
    || (rank(a) ? a.from.localeCompare(b.from) || Number(a.fromNoon) - Number(b.fromNoon) : a.until.localeCompare(b.until)) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
export const ofPerson = (list: readonly Away[] | undefined, userId: string): Away[] => (list ?? []).filter((a) => bare(a.userId) === bare(userId));

/**
 * The one time away of this person that matters to somebody who writes to them or gives them work: they are away now, they are away on
 * the day it is due, or they go within a week.
 */
export function worthSaying(list: readonly Away[] | undefined, userId: string, now: Date, due = ""): Away | undefined {
  const mine = current(ofPerson(list, userId), now), soon = addDays(isoDay(now), SOON_DAYS);
  return mine.find((a) => isNow(a, now)) ?? mine.find((a) => !!due && a.from <= due && due <= a.until) ?? mine.find((a) => a.from <= soon);
}

// ---------------------------------------------------------------- words

const format = (o: Intl.DateTimeFormatOptions) => {
  let kept: { locale: string | undefined; f: Intl.DateTimeFormat } | undefined;
  return (day: string) => { const locale = homeDates(); if (!kept || kept.locale !== locale) kept = { locale, f: new Intl.DateTimeFormat(locale, o) }; return kept.f.format(local(day)); };
};
const short = format({ month: "short", day: "numeric" }), shortYear = format({ month: "short", day: "numeric", year: "numeric" });
const full = format({ weekday: "short", month: "short", day: "numeric" }), fullYear = format({ weekday: "short", month: "short", day: "numeric", year: "numeric" });
export const monthOf = format({ month: "short" }), longDay = format({ weekday: "long", month: "long", day: "numeric" }), letterOf = format({ weekday: "narrow" });
/** The year is said once it could be mistaken: a January is the next one until it is most of a year away. */
const far = (day: string, now: Date) => Math.abs(daysBetween(isoDay(now), day)) > 300;
/** "Mon, Jan 5" */
export const dayWords = (day: string, now: Date): string => (far(day, now) ? fullYear : full)(day);
const shortDay = (day: string, now: Date) => (far(day, now) ? shortYear : short)(day);
const oneDay = (a: Days) => a.from === a.until;
const part = (a: Days) => (a.fromNoon ? "afternoon" : a.untilNoon ? "morning" : "");

/** "Dec 28 to Jan 3", "Mon, Jan 5", "Mon, Jan 5, morning", "Dec 28 from midday to Jan 3" */
export function spanWords(a: Days, now: Date): string {
  if (oneDay(a)) return [dayWords(a.from, now), part(a)].filter(Boolean).join(", ");
  return `${shortDay(a.from, now)}${a.fromNoon ? " from midday" : ""} to ${shortDay(a.until, now)}${a.untilNoon ? " at midday" : ""}`;
}

/** "away until Mon, Jan 5", "away today", "away this afternoon", "away tomorrow", "away Dec 28 to Jan 3" */
export function awayWords(a: Days, now: Date): string {
  const today = isoDay(now), tomorrow = addDays(today, 1);
  if (isNow(a, now)) {
    if (a.until !== today) return `away until ${a.untilNoon ? "midday on " : ""}${a.until === tomorrow ? "tomorrow" : dayWords(a.until, now)}`;
    return a.untilNoon ? "away until midday" : halfNow(now) || (oneDay(a) && a.fromNoon) ? "away for the rest of today" : "away today";
  }
  if (!oneDay(a)) return `away ${a.from === tomorrow ? `from ${a.fromNoon ? "midday " : ""}tomorrow to ${shortDay(a.until, now)}${a.untilNoon ? " at midday" : ""}` : spanWords(a, now)}`;
  const half = part(a);
  if (a.from === today) return `away this ${half || "afternoon"}`;
  if (a.from === tomorrow) return `away tomorrow${half && ` ${half}`}`;
  return `away on ${dayWords(a.from, now)}${half && `, ${half}`}`;
}
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Ravi covers.", or "You cover." to Ravi. */
export const coverWords = (a: Away, me: string): string => (!a.cover ? "" : bare(a.cover.userId) === bare(me) ? "You cover." : `${a.cover.name} covers.`);
/** "Mia is away until Mon, Jan 5. Ravi covers." */
export const sentence = (a: Away, name: string, me: string, now: Date): string =>
  [`${bare(a.userId) === bare(me) ? "You are" : `${name} is`} ${awayWords(a, now)}.`, coverWords(a, me)].filter(Boolean).join(" ");

/** "Half a day", "1 day", "7 days", "4 and a half days" */
export function lengthWords(a: Days): string {
  const halves = endOf(a, a.from) - startOf(a, a.from), whole = Math.floor(halves / 2);
  if (halves === 1) return "Half a day";
  return halves % 2 ? `${whole} and a half days` : `${whole} day${whole === 1 ? "" : "s"}`;
}
/** "Tomorrow", "In 5 days", "In 3 weeks" */
export function inWords(day: string, now: Date): string {
  const n = daysBetween(isoDay(now), day);
  return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : n < 14 ? `In ${n} days` : n < 60 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30.4)} months`;
}

/** "Mia is away today.", "Mia and Ravi are away today.", "Mia, Ravi and 3 more are away today." */
export function awayTodayWords(names: readonly string[]): string {
  const [a, b] = names, n = names.length;
  if (!n) return "Nobody is away today.";
  if (n === 1) return `${a} is away today.`;
  return n === 2 ? `${a} and ${b} are away today.` : n === 3 ? `${a}, ${b} and ${names[2]} are away today.` : `${a}, ${b} and ${n - 2} more are away today.`;
}

// ---------------------------------------------------------------- the form

export type Part = "day" | "morning" | "afternoon";
export interface AwayDraft extends Days { note: string; cover: string }
export const partOf = (d: Days): Part => (d.fromNoon ? "afternoon" : d.untilNoon ? "morning" : "day");
export const draftOf = (a: Away): AwayDraft => ({ from: a.from, until: a.until, fromNoon: a.fromNoon, untilNoon: a.untilNoon, note: a.note, cover: a.cover ? bare(a.cover.userId) : "" });
/** Today, or the first day after it that the person did not enter yet. */
export function freshDraft(mine: readonly Away[], today: string): AwayDraft {
  const day = (d: string): AwayDraft => ({ from: d, until: d, fromNoon: false, untilNoon: false, note: "", cover: "" });
  let d = today;
  for (let n = 0; n < 400 && mine.some((a) => meets(a, day(d))); n++) d = addDays(d, 1);
  return day(d);
}
const tidy = (d: AwayDraft): AwayDraft => (d.from === d.until && d.fromNoon && d.untilNoon ? { ...d, fromNoon: false, untilNoon: false } : d);
/** Another first day takes the last one along when it would come before it, and keeps the length. */
export function withFrom(d: AwayDraft, from: string): AwayDraft {
  if (!isDay(from)) return { ...d, from };
  const until = !isDay(d.until) ? from : from > d.until ? addDays(from, isDay(d.from) && d.until >= d.from ? daysBetween(d.from, d.until) : 0) : d.until;
  return tidy({ ...d, from, until });
}
export const withUntil = (d: AwayDraft, until: string): AwayDraft => tidy({ ...d, until });
export const withPart = (d: AwayDraft, part: Part): AwayDraft => ({ ...d, fromNoon: part === "afternoon", untilNoon: part === "morning" });

export type AwayField = "from" | "until" | "note" | "cover";
export interface Problem { field: AwayField; words: string }
/** Why it cannot be kept, or null. The Portal checks again. */
export function problemOf(d: AwayDraft, others: readonly Away[], now: Date): Problem | null {
  const today = isoDay(now);
  if (!isDay(d.from)) return { field: "from", words: "Choose the first day away." };
  if (!isDay(d.until)) return { field: "until", words: "Choose the last day away." };
  if (d.until < d.from) return { field: "until", words: "The last day is before the first one." };
  if (d.until < today) return { field: "until", words: "These days are over. Choose a last day from today on." };
  if (d.until > addDays(today, 365)) return { field: "until", words: "Choose days within a year from now." };
  const taken = others.find((o) => meets(o, d));
  if (taken) return { field: "from", words: `You are already away ${spanWords(taken, now)}. Change that one, or choose other days.` };
  if (Array.from(d.note.trim()).length > NOTE_MAX) return { field: "note", words: `A note can have up to ${NOTE_MAX} characters.` };
  return null;
}
/** When whoever would cover is away on some of the same days. */
export const coverClash = (d: Days & { cover: string }, list: readonly Away[]): Away | undefined =>
  (d.cover && isDay(d.from) && isDay(d.until) && d.until >= d.from ? ofPerson(list, d.cover).find((a) => meets(a, d)) : undefined);
/** It ends the day before today, so its person is back; undefined when nothing of it would be left. */
export const endedNow = (a: Away, now: Date): string | undefined => { const day = addDays(isoDay(now), -1); return day >= a.from ? day : undefined; };

// ---------------------------------------------------------------- the team, by weeks

/** The first day of the week `weeks` from this one, as the person's weeks begin. */
export function weekStart(now: Date, weeks = 0): string {
  const today = isoDay(now), dow = now.getDay() || 7;
  return addDays(today, -((dow - homeWeek().first + 7) % 7) + weeks * 7);
}
export interface StripDay { day: string; letter: string; num: number; off: boolean; today: boolean; weekStart: boolean }
export interface StripMonth { key: string; label: string; days: number }
/** The days of the strip, and the months over them. */
export function stripDays(first: string, count: number, now: Date): { days: StripDay[]; months: StripMonth[] } {
  const off = homeWeek().off, today = isoDay(now), days: StripDay[] = [], months: StripMonth[] = [];
  for (let i = 0; i < count; i++) {
    const day = addDays(first, i), at = local(day), key = day.slice(0, 7);
    days.push({ day, letter: letterOf(day), num: at.getDate(), off: off.includes(at.getDay() || 7), today: day === today, weekStart: i % 7 === 0 });
    const last = months[months.length - 1];
    if (last?.key === key) last.days++;
    else months.push({ key, label: monthOf(day), days: 1 });
  }
  return { days, months };
}
export interface Bar { away: Away; /** Grid lines in half days, from 1. */ start: number; end: number; /** It goes on before or after what the strip shows. */ before: boolean; after: boolean }
export interface StripRow { userId: string; name: string; bars: Bar[] }
/** One row a person who is away in these days, whoever goes first on top. */
export function stripRows(list: readonly Away[], first: string, count: number): StripRow[] {
  const by = new Map<string, StripRow>();
  for (const a of [...list].sort((x, y) => startOf(x, first) - startOf(y, first) || x.name.localeCompare(y.name))) {
    const start = startOf(a, first), end = endOf(a, first);
    if (end <= 0 || start >= count * 2) continue;
    const id = bare(a.userId), row = by.get(id) ?? { userId: id, name: a.name, bars: [] };
    row.bars.push({ away: a, start: Math.max(0, start) + 1, end: Math.min(count * 2, end) + 1, before: start < 0, after: end > count * 2 });
    by.set(id, row);
  }
  return [...by.values()];
}

export interface Group { key: string; label: string; rows: Away[] }
/** The same as a list, for a narrow pane: now, this week, next week, then by month. */
export function groups(list: readonly Away[], now: Date): Group[] {
  const next = weekStart(now, 1), after = weekStart(now, 2), out: Group[] = [];
  for (const a of current(list, now)) {
    const key = isNow(a, now) ? "now" : a.from < next ? "week" : a.from < after ? "next" : a.from.slice(0, 7);
    const label = key === "now" ? "Away now" : key === "week" ? "Later this week" : key === "next" ? "Next week" : monthLong(a.from);
    const g = out.find((x) => x.key === key);
    if (g) g.rows.push(a); else out.push({ key, label, rows: [a] });
  }
  return out;
}
const monthLong = format({ month: "long", year: "numeric" });
