// The team's week on Team today: Monday to Friday, and a weekend day only when something is on it, each with what is known of it in
// one short line. Pure: which week shows, and what each day says. Nothing here is read for it alone: the duties and the dates are the
// lists the Dashboard has anyway, the rest is what Schedule answers (`schedule.events.list.v1`). ui/TeamWeek.tsx draws it.
import { dateTexts } from "./dates";
import { awayDays, called, changesIn, dayText, dayWord, isWorkday, localDay, weekdayOf, workdayFrom, type AwaySpan } from "./duties";
import type { RoomEntry } from "./teamLinks";
import { localTime, sharedEvents } from "./teamToday";

/** The Monday of the week the person turned the card to, kept for this session on this device. */
export const WEEK_KEY = "dashboard.teamToday.week";
export type Shows = "today" | "this" | "next";
const DAY_MS = 24 * 3_600_000, NOON = 12;
/** Things of one kind that a day's line names. */
const NAMED = 3;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** The Monday of the week the reader is in, as a count of days (`dayNumber`). */
export const mondayOf = (now: number): number => { const n = localDay(now); return n - ((weekdayOf(n) + 6) % 7); };
/** What the card shows. The next week becomes this week when it comes, and this one stays this week. */
export const showsNow = (kept: number | null, now: number): Shows => (kept === null ? "today" : kept > mondayOf(now) ? "next" : "this");
/** From Friday noon the week that comes is one press away from today too. */
export function nextOffered(now: number): boolean { const d = new Date(now), w = d.getDay(); return w === 6 || w === 0 || (w === 5 && d.getHours() >= NOON); }

export interface Part { /** What it is about, said before the words: "Away", a duty's name. */ head?: string; text: string }
export interface WeekDay { day: string; label: string; full: string; today: boolean; over: boolean; parts: Part[]; /** Shared events that day; 0 when there are none, or it is not known. */ events: number }

const noon = (n: number): Date => { const u = new Date(n * DAY_MS); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), NOON); };
const startOf = (n: number): number => { const d = noon(n); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const some = (all: readonly string[]): string => [...all.slice(0, NAMED), ...(all.length > NAMED ? [`${all.length - NAMED} more`] : [])].join(", ");

/** Whether an answer of Schedule says anything the team may read here: a refusal, and one with the person's own events in it, do not. */
export const answered = (out: unknown): boolean => isObj(out) && Array.isArray(out.events) && out.private === undefined && out.problem === undefined;

/** The time the team keeps free of meetings on one day; an older Schedule says nothing of it. */
function keptFree(out: unknown, n: number): string {
  if (!isObj(out) || !answered(out) || !Array.isArray(out.keptFree)) return "";
  const from = startOf(n), to = startOf(n + 1);
  const spans = out.keptFree.slice(0, 200).flatMap((k: unknown) => {
    const a = isObj(k) ? localTime(k.start) : null, z = isObj(k) ? localTime(k.end) : null;
    return a === null || z === null || z <= a || z <= from || a >= to ? [] : [{ a: Math.max(a, from), z: Math.min(z, to) }];
  }).sort((x, y) => x.a - y.a);
  return some(spans.map((s) => (s.a === from && s.z === to ? "all day" : `${clock(s.a)}–${clock(s.z)}`)));
}

/** How many shared events there are on one day, or 0 where the answer may not hold them all. */
function eventsOn(out: unknown, n: number): number {
  if (!isObj(out) || !answered(out) || out.incomplete !== undefined) return 0;
  // Cut off after so many: the day it was cut on, and those after it, are not known.
  const last = out.truncated === true && Array.isArray(out.events) ? localTime((out.events.at(-1) as { start?: unknown } | undefined)?.start) : null;
  if (last !== null && localDay(last) <= n) return 0;
  return sharedEvents(out).filter((e) => localDay(e.at) === n).length;
}

export interface WeekOf {
  /** The first day of the week to tell. */
  monday: number;
  now: number;
  me: string | undefined;
  duties: readonly RoomEntry[];
  dates: readonly RoomEntry[];
  /** What Schedule answered, or null. */
  schedule: unknown;
}
export function weekOf({ monday, now, me, duties, dates, schedule }: WeekOf): WeekDay[] {
  const today = localDay(now), changes = changesIn(duties, monday, monday + 6, now), away = awayDays(schedule), told = new Set<AwaySpan>();
  return Array.from({ length: 7 }, (_, i) => monday + i).flatMap((n): WeekDay[] => {
    const day = dayText(n), parts: Part[] = [], named = dateTexts(dates, day), turns = changes.filter((c) => c.on === n), events = eventsOn(schedule, n);
    if (!isWorkday(n) && !named.length && !turns.length && !events) return [];
    if (named.length) parts.push({ text: some(named) });
    for (const c of turns.slice(0, NAMED)) parts.push({ head: c.title, text: `${called(c.who, me)}${c.for ? ` for ${called(c.for, me)}` : ""}${c.at === startOf(n) ? "" : ` from ${clock(c.at)}`}` });
    if (turns.length > NAMED) parts.push({ text: `${turns.length - NAMED} more ${turns.length - NAMED === 1 ? "duty changes" : "duties change"}` });
    // When they are back is said once, on the first day that names them, and not when it is simply the next day.
    const out = away.filter((a) => a.from <= n && n <= a.to).sort((a, b) => Number(b.yours) - Number(a.yours));
    if (out.length) parts.push({ head: "Away", text: some(out.map((a) => {
      const back = workdayFrom(a.to + 1), first = !told.has(a);
      told.add(a);
      return `${a.yours ? "you" : a.name}${first && back > n + 1 ? ` until ${dayWord(back, now)}` : ""}`;
    })) });
    const free = keptFree(schedule, n);
    if (free) parts.push({ head: "Kept free of meetings", text: free });
    const d = noon(n);
    return [{ day, label: n === today ? "Today" : `${d.toLocaleDateString(undefined, { weekday: "short" })} ${d.toLocaleDateString(undefined, { day: "numeric" })}`, full: d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }), today: n === today, over: n < today, parts, events }];
  });
}
