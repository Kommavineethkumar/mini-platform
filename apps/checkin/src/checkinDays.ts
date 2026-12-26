// "Check-in days": the days a shared project checks in on, and by when. Imports nothing but the clocks of zone.ts (Intl).
// dayStatus.ts says who has checked in, useCheckinDays.ts keeps the room and DaysLine.tsx draws the line.
//
// The time is a wall-clock time in the zone of whoever set it, so it stays 11:00 there when the clocks change. A check-in day is
// that zone's calendar day, one and the same for everybody, and each person reads its time on their own clock, which may show
// another weekday. A check-in counts from a day before the time, so an early one, or a morning further east, is not missed. It
// never reaches into the check-in day before, so one check-in counts for one day.
//
// The project's shared room "days" (this app's own) holds three kinds of entry: "days", the one agreement; "away", a person's own
// word that they do not check in on a day; and "posted", the newest check-in of a person who has this page open, so the others'
// pages read the list again. The last two count only when the Portal recorded them from the very person their id names.
import { isTimeZone, wallClock, zonedInstant, zoneOffsetMinutes } from "./zone";

export const ROOM = "days", KEY = "days";
const NAME_MAX = 80, ID_MAX = 200, MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** `days`: 0 = Sunday to 6 = Saturday, each once, in order. `time`: "HH:MM" on the clock of `zone`, an IANA name. */
export interface Plan { days: number[]; time: string; zone: string }
/** `name`: what to call whoever wrote it, when the project no longer knows them. */
export interface PlanValue extends Plan { kind: "days"; name: string }
/** `day`: the check-in day as "YYYY-MM-DD" in the plan's zone. */
export interface AwayValue { kind: "away"; day: string; name: string }
export interface PostedValue { kind: "posted"; id: string; at: number }
export type DaysValue = PlanValue | AwayValue | PostedValue;
export interface DaysEntry { id: string; value: DaysValue; seq: number; by: string; at: number; pending?: true }

export const awayId = (day: string, who: string): string => `a:${day}~${who}`;
export const postedId = (who: string): string => `p:${who}`;

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
export const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00Z`));

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function daysProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object") return "not about check-in days";
  if (v.kind === "posted") return id.startsWith(postedId("")) && id.length > 2 && text(v.id, ID_MAX) && typeof v.at === "number" && Number.isFinite(v.at) ? null : "not a check-in";
  if (!text(v.name, NAME_MAX, 0)) return "not about check-in days";
  if (v.kind === "away") return isDate(v.day) && id.startsWith(awayId(v.day, "")) && id.length > awayId(v.day, "").length ? null : "not a day";
  const days = v.days;
  if (v.kind !== "days" || id !== KEY || !Array.isArray(days) || !days.length || days.length > 7) return "check-in days need their days";
  if (!days.every((d, i) => Number.isInteger(d) && d >= 0 && d <= 6 && (i === 0 || d > days[i - 1]))) return "check-in days need their days, each once";
  return isTime(v.time) && isTimeZone(v.zone) ? null : "check-in days need a time and its zone";
}

// ------------------------------------------------------------------ when

/** One check-in day. All but `day` are instants. */
export interface CheckinDay {
  /** "YYYY-MM-DD" in the plan's zone. */
  day: string;
  /** The day itself, midnight to midnight there, and when it is due. */
  from: number; to: number; by: number;
  /** Check-ins count from here on. */
  opens: number;
}
const pad = (n: number): string => String(n).padStart(2, "0");
const parts = (time: string): [number, number] => [Number(time.slice(0, 2)), Number(time.slice(3))];

function dayAt(p: Plan, y: number, m: number, d: number): CheckinDay {
  const at = (offset: number, hh = 0, mm = 0) => { const c = new Date(Date.UTC(y, m - 1, d + offset)); return zonedInstant(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate(), hh, mm, p.zone); };
  const by = at(0, ...parts(p.time)), from = at(0), week = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  // The last check-in day before this one, one to seven days ago.
  const ago = Math.min(...p.days.map(x => (week - x + 6) % 7 + 1));
  return { day: `${y}-${pad(m)}-${pad(d)}`, from, to: at(1), by, opens: Math.min(from, Math.max(by - DAY, at(1 - ago))) };
}
/** The check-in day that is on now, or the next one. */
export function dayNow(p: Plan, now: number): CheckinDay {
  const w = wallClock(now, p.zone);
  for (let i = 0; i <= 7; i++) {
    const c = new Date(Date.UTC(w.y, w.m - 1, w.d + i));
    if (!p.days.includes(c.getUTCDay())) continue;
    const day = dayAt(p, c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
    if (day.to > now) return day;
  }
  throw new Error("A plan has at least one day.");
}
/**
 * When a day starts to show as today's: as it begins in the plan's zone, or in the morning of whoever is further east, since
 * their own day is under way by then.
 */
export function showsFrom(d: CheckinDay, zone: string): number {
  const w = wallClock(d.by, zone);
  return Math.max(d.opens, Math.min(d.from, zonedInstant(w.y, w.m, w.d, 0, 0, zone)));
}

/** The same days and time as another zone's clock has them around the next check-in day. */
export function planIn(p: Plan, zone: string, now: number): Plan {
  const { day, by } = dayNow(p, now), there = wallClock(by, zone);
  const shift = Math.round((Date.UTC(there.y, there.m - 1, there.d) - Date.parse(`${day}T00:00Z`)) / DAY);
  return { days: p.days.map(d => (d + shift + 7) % 7).sort((a, b) => a - b), time: `${pad(there.hh)}:${pad(there.mm)}`, zone };
}
export const samePlan = (a: Plan, b: Plan): boolean => a.time === b.time && a.zone === b.zone && a.days.join() === b.days.join();

// ------------------------------------------------------------------ the person's own reminder

export const REMIND_BEFORE = 30;
/**
 * The host's timer for a reminder half an hour before: it keeps a fixed offset from UTC, so this one is right for the next
 * check-in day, and is set again after every run and every time the page opens.
 */
export function reminderEntry(p: Plan, now: number): { daily: string; days: number[]; tzOffsetMinutes: number } {
  let next = dayNow(p, now);
  if (next.by - REMIND_BEFORE * MIN <= now) next = dayNow(p, next.to);
  const offset = zoneOffsetMinutes(p.zone, next.by), first = new Date(next.by - REMIND_BEFORE * MIN + offset * MIN);
  const shift = first.getUTCDay() - new Date(`${next.day}T00:00Z`).getUTCDay();
  return { daily: `${pad(first.getUTCHours())}:${pad(first.getUTCMinutes())}`, days: p.days.map(d => (d + shift + 7) % 7).sort((a, b) => a - b), tzOffsetMinutes: offset };
}

// ------------------------------------------------------------------ in words

const spoken = (zone: string, how: Intl.DateTimeFormatOptions, at: number): string => new Intl.DateTimeFormat(undefined, { timeZone: zone, ...how }).format(at);
/** 4 January 1970 was a Sunday. */
export const dayName = (d: number, how: "long" | "short" = "long"): string => spoken("UTC", { weekday: how }, Date.UTC(1970, 0, 4 + d));
export const clock = (at: number, zone: string): string => spoken(zone, { hour: "numeric", minute: "2-digit" }, at);
/** "11:00" as the person's own language writes it. */
export const timeWords = (time: string): string => { return clock(Date.UTC(1970, 0, 4, ...parts(time)), "UTC"); };
/** "Europe/Berlin" reads "Berlin". */
export const zoneName = (zone: string): string => (zone.split("/").pop() ?? zone).replace(/_/g, " ");
/** "Monday and Thursday", "every day", "every weekday". The week starts on Monday. */
export function daysWords(days: readonly number[]): string {
  if (days.length === 7) return "every day";
  if (days.join() === "1,2,3,4,5") return "every weekday";
  const names = [...days].sort((a, b) => (a + 6) % 7 - (b + 6) % 7).map(d => dayName(d));
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
const local = (at: number, zone: string): number => { const w = wallClock(at, zone); return Date.UTC(w.y, w.m - 1, w.d) / DAY; };
/** "11:00", and the day with it when it is not today on that clock: "2:00 tomorrow", "11:00 on Thursday". */
export function byWords(at: number, zone: string, now: number): string {
  const ahead = local(at, zone) - local(now, zone), day = spoken(zone, { weekday: "long" }, at);
  return ahead === 0 ? clock(at, zone) : `${clock(at, zone)} ${ahead === 1 ? "tomorrow" : ahead === -1 ? "yesterday" : `on ${day}`}`;
}
/** "today by 11:00", "tomorrow by 11:00", "Thursday by 11:00": for the next one. A week from now is still named by its day. */
export function nextWords(at: number, zone: string, now: number): string {
  const ahead = local(at, zone) - local(now, zone);
  return `${ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : spoken(zone, { weekday: "long" }, at)} by ${clock(at, zone)}`;
}

// ------------------------------------------------------------------ keeping the room from filling up

/** My own word on days that are long over. Nobody else's is touched. */
export const outdated = (entries: readonly DaysEntry[], me: string, now: number): { id: string; seq: number }[] =>
  entries.filter(e => e.value.kind === "away" && e.by === me && !e.pending && now - Date.parse(`${e.value.day}T00:00Z`) > 14 * DAY).map(e => ({ id: e.id, seq: e.seq }));
