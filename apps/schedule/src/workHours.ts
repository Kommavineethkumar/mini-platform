// "My working hours" (Labs, `labsWorkHours`, off by default): when this person works on each day of the week, and a stretch for
// lunch. Pure. WorkHoursDialog.tsx sets it, and everything that offers this person time reads it: the Labs in Schedule, and the
// other apps through `schedule.hours.read.v1`.
//
// Kept in one place, Schedule's own `workingHours` setting: on this device, the same in every workspace, and never in a shared
// room. Nobody else is told. The views with several people's calendars, and what an assistant is answered about open times, go by
// the common hours as before (`COMMON`: Monday to Friday, 8 AM to 6 PM).
//
// Minutes are minutes of the clock, so a day when the clocks change still opens and closes at the same time. A day ends at
// midnight: a day's hours are one stretch of that day, so a shift that runs past midnight cannot be said here, and the form says so.
import { DAY_MINUTES, addDays, atMinute, clock, dayFromKey, dayKey, daysBetween, startOfDay, type Span, type WeekStart } from "./model";
import type { Asker } from "./about";
import { localStamp } from "./agentEvents";

export const HOURS_LAB = "labsWorkHours";
export const HOURS_KEY = "workingHours";

/** Minutes of one day. `to` is exclusive; 1440 is midnight. */
export interface Reach { from: number; to: number }
export interface WorkHours {
  /** Sunday first, as `Date.getDay()` counts. Null is a day off. */
  days: readonly (Reach | null)[];
  /** Left free on every working day; only what falls inside a day's hours counts. */
  lunch: Reach | null;
}

const EIGHT_TO_SIX: Reach = { from: 8 * 60, to: 18 * 60 };
/** The hours Mini goes by for someone who has not said, and wherever several people's time is looked at together. */
export const COMMON: WorkHours = { days: [null, EIGHT_TO_SIX, EIGHT_TO_SIX, EIGHT_TO_SIX, EIGHT_TO_SIX, EIGHT_TO_SIX, null], lunch: null };

/** The shortest working day and the shortest lunch, in minutes, and the step the form offers times in. */
export const SHORTEST_DAY = 30;
export const SHORTEST_LUNCH = 15;
export const STEP = 15;

// ------------------------------------------------------------------ a day of it

export const sameReach = (a: Reach | null | undefined, b: Reach | null | undefined): boolean => a === b || (!!a && !!b && a.from === b.from && a.to === b.to);

/** The stretches worked on a day of the week: its hours, with lunch taken out. None on a day off. */
export function reachesOn(h: WorkHours, weekday: number): Reach[] {
  const day = h.days[weekday] ?? null, { lunch } = h;
  if (!day) return [];
  if (!lunch || lunch.to <= day.from || lunch.from >= day.to) return [day];
  return [{ from: day.from, to: lunch.from }, { from: lunch.to, to: day.to }].filter((r) => r.to > r.from);
}

/** The rest of that day: before, between and after what is worked, and all of a day off. */
export function restOf(h: WorkHours, weekday: number): Reach[] {
  const work = reachesOn(h, weekday), ends = [0, ...work.map((r) => r.to)];
  return ends.map((from, i) => ({ from, to: work[i]?.from ?? DAY_MINUTES })).filter((r) => r.to > r.from);
}

/** The hours most of the working days have; of two as common, the one that comes first in the week from Monday on. */
export function usualOf(h: WorkHours): Reach {
  const order = [1, 2, 3, 4, 5, 6, 0].flatMap((d) => h.days[d] ?? []);
  const count = (r: Reach) => order.filter((x) => sameReach(x, r)).length;
  return order.reduce<Reach | null>((best, r) => (!best || count(r) > count(best) ? r : best), null) ?? EIGHT_TO_SIX;
}

export const worksOn = (dayStart: number, h: WorkHours = COMMON): boolean => reachesOn(h, new Date(dayStart).getDay()).length > 0;

/** The stretches worked on a calendar day, as instants. `anyDay`: a day off that was asked for has the usual hours. */
export function workSpans(dayStart: number, h: WorkHours = COMMON, anyDay = false): Span[] {
  const weekday = new Date(dayStart).getDay();
  const own = reachesOn(h, weekday);
  const reaches = own.length > 0 || !anyDay ? own : reachesOn({ ...h, days: h.days.map((d, i) => (i === weekday ? usualOf(h) : d)) }, weekday);
  // Early on a day the clocks go forward, an hour that is not there can leave a stretch with nothing in it.
  return reaches.map((r) => ({ start: atMinute(dayStart, r.from), end: atMinute(dayStart, r.to) })).filter((s) => s.end > s.start);
}

// ------------------------------------------------------------------ as it is kept

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const reachOf = (x: unknown, least: number): Reach | null => {
  if (!isRecord(x) || !Number.isInteger(x.from) || !Number.isInteger(x.to)) return null;
  const from = Number(x.from), to = Number(x.to);
  return from >= 0 && to <= DAY_MINUTES && to - from >= least ? { from, to } : null;
};

/** The hours in a stored value, or null for none, and for anything that is not hours: then the common ones count, as if none were set. */
export function parseHours(x: unknown): WorkHours | null {
  if (!isRecord(x) || !Array.isArray(x.days) || x.days.length !== 7) return null;
  const days = x.days.map((d) => (d === null ? null : reachOf(d, SHORTEST_DAY)));
  const lunch = x.lunch === null || x.lunch === undefined ? null : reachOf(x.lunch, SHORTEST_LUNCH);
  const h = { days, lunch };
  const broken = days.some((d, i) => d === null && (x.days as unknown[])[i] !== null) || (lunch === null && x.lunch !== null && x.lunch !== undefined);
  return broken || hoursProblem(h) !== null ? null : h;
}

/** This person's own hours from Schedule's settings; null while the lab is off, or when they have not said. */
export function hoursOf(settings: unknown): WorkHours | null {
  return isRecord(settings) && settings[HOURS_LAB] === true ? parseHours(settings[HOURS_KEY]) : null;
}

/** Why these hours cannot be kept, in words for the person; null when they can. */
export function hoursProblem(h: WorkHours): string | null {
  const on = h.days.flatMap((d, i) => (d ? [i] : []));
  if (on.length === 0) return "Keep at least one working day.";
  const eaten = on.find((d) => reachesOn(h, d).length === 0);
  return eaten === undefined ? null : `Lunch takes all of ${dayName(eaten)}. Make it shorter, or move it.`;
}

export const sameHours = (a: WorkHours | null, b: WorkHours | null): boolean =>
  a === b || (!!a && !!b && sameReach(a.lunch, b.lunch) && a.days.every((d, i) => sameReach(d, b.days[i])));

// ------------------------------------------------------------------ in words

const nameFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });
/** The name of a day of the week, 0 for Sunday. 2 January 2000 was one. */
export const dayName = (weekday: number): string => nameFmt.format(new Date(2000, 0, 2 + weekday));
/** The days in the order of this person's week. */
export const weekOrder = (weekStart: WeekStart): number[] => Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
/** "9 AM", "18:00", "12 AM" for midnight at either end of the day. */
export const minuteSaid = (minute: number, hour12: boolean): string => clock(new Date(2000, 0, 3, 0, minute).getTime(), hour12);
export const reachSaid = (r: Reach, hour12: boolean): string => `${minuteSaid(r.from, hour12)} to ${r.to === DAY_MINUTES ? "midnight" : minuteSaid(r.to, hour12)}`;

const listed = (words: string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** "Monday to Friday", "Sunday to Thursday", "Monday, Wednesday and Friday", "every day". */
export function daysSaid(days: readonly number[], weekStart: WeekStart): string {
  const on = new Set(days);
  if (on.size === 7) return "every day";
  // A run goes round the end of the week: Sunday to Thursday is one, wherever the week starts.
  const firsts = [...on].filter((d) => !on.has((d + 6) % 7));
  const [first] = firsts;
  if (firsts.length === 1 && first !== undefined && on.size > 2) return `${dayName(first)} to ${dayName((first + on.size - 1) % 7)}`;
  return listed(weekOrder(weekStart).filter((d) => on.has(d)).map(dayName));
}

/** The days whose hours are not the usual ones. */
export const ownDays = (h: WorkHours, usual: Reach = usualOf(h)): number[] => h.days.flatMap((d, i) => (d && !sameReach(d, usual) ? [i] : []));

/** "9 AM to 6 PM, Monday to Friday, but 9 AM to 1 PM on Wednesday". `lunch`: with ", with lunch 12:30 PM to 1:30 PM" after it. */
export function hoursSaid(h: WorkHours, o: { hour12: boolean; weekStart: WeekStart; lunch?: boolean }): string {
  const usual = usualOf(h), own = ownDays(h, usual);
  const other = [...new Set(own.map((d) => reachSaid(h.days[d] ?? usual, o.hour12)))]
    .map((r) => `${r} on ${daysSaid(own.filter((d) => reachSaid(h.days[d] ?? usual, o.hour12) === r), o.weekStart).replace(/^every day$/, "all days")}`);
  const all = `${reachSaid(usual, o.hour12)}, ${daysSaid(h.days.flatMap((d, i) => (d ? [i] : [])), o.weekStart)}`;
  return `${all}${other.length ? `, but ${listed(other)}` : ""}${o.lunch && h.lunch ? `, with lunch ${reachSaid(h.lunch, o.hour12)}` : ""}`;
}

/**
 * The same in a few words, for a menu: "10 AM to 7 PM, Sunday to Thursday", or "10 AM to 7 PM on most days" when a day differs.
 * Never shorter than the 25 letters from which a menu row writes its second half on a line of its own: beside the name it is cut.
 */
export function hoursShort(h: WorkHours, o: { hour12: boolean; weekStart: WeekStart }): string {
  const usual = reachSaid(usualOf(h), o.hour12);
  return ownDays(h).length > 0 ? `${usual} on most days` : h.days.every(Boolean) ? `${usual}, every day of the week` : hoursSaid(h, o);
}

// ------------------------------------------------------------------ the form

/** Days that share hours of their own. */
export interface OwnGroup { days: readonly number[]; at: Reach }
/** What is being filled in. A day keeps its hours while it is off, so pressing it off and on again loses nothing. */
export interface HoursDraft { usual: Reach; on: readonly boolean[]; groups: readonly OwnGroup[]; lunch: Reach; hasLunch: boolean }

const NOON_LUNCH: Reach = { from: 12 * 60, to: 13 * 60 };
/** Where lunch starts out: noon to one, or an hour in the middle of a day that does not hold that. */
function lunchFor(day: Reach): Reach {
  if (day.from < NOON_LUNCH.from && day.to > NOON_LUNCH.to) return NOON_LUNCH;
  const length = Math.min(60, Math.floor((day.to - day.from) / 3 / STEP) * STEP || SHORTEST_LUNCH);
  const from = Math.round((day.from + day.to - length) / 2 / STEP) * STEP;
  return { from, to: from + length };
}

export function draftHours(h: WorkHours | null): HoursDraft {
  const was = h ?? COMMON, usual = usualOf(was), groups: { days: number[]; at: Reach }[] = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const at = was.days[d];
    if (!at || sameReach(at, usual)) continue;
    const same = groups.find((g) => sameReach(g.at, at));
    if (same) same.days.push(d); else groups.push({ days: [d], at });
  }
  return { usual, on: was.days.map((d) => d !== null), groups, lunch: was.lunch ?? lunchFor(usual), hasLunch: was.lunch !== null };
}
export const hoursIn = (d: HoursDraft): WorkHours => ({
  days: d.on.map((on, i) => (on ? d.groups.find((g) => g.days.includes(i))?.at ?? d.usual : null)), lunch: d.hasLunch ? d.lunch : null,
});

/** Another start keeps the end while that still leaves a working day, else the length, as far as midnight allows. */
export function withFrom(r: Reach, from: number, least = SHORTEST_DAY): Reach {
  const start = Math.min(from, DAY_MINUTES - least);
  return { from: start, to: r.to - start >= least ? r.to : Math.min(DAY_MINUTES, start + (r.to - r.from)) };
}
/** Another end; the form offers only those after the start. */
export const withTo = (r: Reach, to: number, least = SHORTEST_DAY): Reach => ({ from: r.from, to: Math.max(to, r.from + least) });

/** A day pressed on or off. */
export const pressDay = (d: HoursDraft, weekday: number): HoursDraft => ({ ...d, on: d.on.map((x, i) => (i === weekday ? !x : x)) });
/** Lunch switched on or off. One that would fall outside every day, because the hours were changed, is put where it counts. */
export function pressLunch(d: HoursDraft): HoursDraft {
  const on = !d.hasLunch, next = { ...d, hasLunch: on };
  return on && lunchIdle(next) ? { ...next, lunch: lunchFor(d.usual) } : next;
}
/** Lunch is set, but no day's hours hold any of it. */
export const lunchIdle = (d: HoursDraft): boolean =>
  d.hasLunch && hoursIn(d).days.every((r) => !r || d.lunch.to <= r.from || d.lunch.from >= r.to);
/** A day gets hours of its own, which start out as the usual ones. */
export const ownHours = (d: HoursDraft, weekday: number): HoursDraft => ({ ...d, groups: [...without(d.groups, weekday), { days: [weekday], at: d.usual }] });
export const setGroup = (d: HoursDraft, index: number, at: Reach): HoursDraft => ({ ...d, groups: d.groups.map((g, i) => (i === index ? { ...g, at } : g)) });
/** Gives one more day the hours of a group, or gives it the usual ones back. A day off that gets them is worked from then on. */
export function joinGroup(d: HoursDraft, index: number, weekday: number): HoursDraft {
  const group = d.groups[index];
  if (!group) return d;
  if (group.days.includes(weekday)) return { ...d, groups: without(d.groups, weekday) };
  const groups = d.groups.map((g, i) => (i === index ? { ...g, days: [...g.days, weekday] } : { ...g, days: g.days.filter((x) => x !== weekday) }));
  return { ...d, on: d.on.map((x, i) => x || i === weekday), groups: groups.filter((g) => g.days.length > 0) };
}
/** The days of a group have the usual hours again. */
export const dropGroup = (d: HoursDraft, index: number): HoursDraft => ({ ...d, groups: d.groups.filter((_, i) => i !== index) });
const without = (groups: readonly OwnGroup[], weekday: number): OwnGroup[] =>
  groups.map((g) => ({ ...g, days: g.days.filter((x) => x !== weekday) })).filter((g) => g.days.length > 0);

/** The times a menu offers between two minutes, a quarter of an hour apart, with the one that is chosen among them. */
export function timesBetween(from: number, to: number, chosen: number): number[] {
  const out: number[] = [];
  for (let m = Math.ceil(from / STEP) * STEP; m <= to; m += STEP) out.push(m);
  return !out.includes(chosen) ? [...out, chosen].sort((a, b) => a - b) : out;
}

/** The part of the day the week's picture shows: 7 AM to 8 PM, and as much more as the hours need. */
export function pictureOf(h: WorkHours): Reach {
  const all = h.days.filter((d): d is Reach => d !== null);
  return { from: Math.min(7 * 60, ...all.map((r) => r.from)), to: Math.max(20 * 60, ...all.map((r) => r.to)) };
}

// ------------------------------------------------------------------ for the other apps

export const HOURS_ACTION = "schedule.hours.read.v1";
/** The apps that offer this person their own time on this device, to them alone. */
export const HOURS_APPS: readonly string[] = ["dev.mini.focus", "dev.mini.capital", "dev.mini.teamboard", "dev.mini.dashboard"];
/** Whether the asker may have the hours: one of those apps itself or the person, with no task behind it (a task is an assistant's work). */
export const mayReadHours = (actor: Asker | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && typeof actor.appId === "string" && HOURS_APPS.includes(actor.appId)));

/**
 * Whose question about open times (openTime.ts) is answered by them: the person's, and Board's "Plan time", which shows them only to
 * the person. Not the Dashboard's, although it may read the hours for its own card: a tile there can be chosen by an assistant.
 */
export const asksForOwnTimes = (actor: Asker | undefined, task?: string): boolean => mayReadHours(actor, task) && (actor?.kind === "user" || actor?.appId === "dev.mini.teamboard");

/** At most this many days in one answer. */
export const HOURS_DAYS = 31;
export interface HoursList {
  /** The person set these hours themselves. False: they are the common ones, and an app goes on as it does without an answer. */
  own: boolean;
  /** `hours` are local times, `YYYY-MM-DDTHH:mm`, with lunch between two of them; empty on a day off. */
  days: { day: string; off: boolean; hours: { start: string; end: string }[] }[];
}

/** The working hours of some days, from today for a week when none are named. */
export function hoursFor(h: WorkHours | null, input: unknown, now: number): HoursList {
  const o = isRecord(input) ? input : {};
  const named = (x: unknown): number | null => (typeof x === "string" ? dayFromKey(x) : null);
  const from = named(o.from) ?? startOfDay(now), until = named(o.to);
  const count = until === null ? 7 : Math.min(HOURS_DAYS, Math.max(0, daysBetween(from, until) + 1));
  return {
    own: h !== null,
    days: Array.from({ length: count }, (_, i) => {
      const day = addDays(from, i), spans = workSpans(day, h ?? COMMON);
      return { day: dayKey(day), off: spans.length === 0, hours: spans.map((s) => ({ start: localStamp(s.start), end: localStamp(s.end) })) };
    }),
  };
}
