// What a reminder or a timer is while it is kept, pure: when it comes next, how it is put off, passed over, paused and taken up again.
// Every place that shows one (the widgets, the island, the search bar, the Reminders page) goes through these rules, so they agree.
//
//   a moment      `at`: once, or with `again` every month or year
//   a repeat      `every` or `daily`: the host's own timer runs it. With `at` beside it this one time was moved: it comes then, and after
//                 that the repeat goes on. `from` is the time it was moved from, which is not shown a second time.
//   a timer       `timer`: how long it is in all. `left` while it is paused: no moment, nothing runs.
import { nextInDays, nextMoment, nextOnDays, minutesAhead, readDays, type InZone } from "@mini/types/reminderDays";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import type { Again } from "./core";

export interface Kept {
  text: string; at?: number; from?: number; every?: string; daily?: string; days?: number[]; again?: Again;
  /** The zone of a `daily`, so its time stays when the clocks change. */
  zone?: InZone;
  /** The one time it was asked not to come at, with `at` the one after it. */
  skip?: number;
  timer?: number; left?: number; about?: ReminderAbout;
  /** Keep reminding until it is marked as done: once it has come it is said again after a while, a few times at most. */
  keep?: true;
}
/** One that has been shown and that nobody has answered yet. It is no longer set, unless it repeats. */
export interface Came { id: string; text: string; /** When it was shown. */ at: number; /** It came long after its time, while Mini was closed: told with the others, in one notice. */ missed?: true; timer?: number; about?: ReminderAbout; /** It is said again until it is done; `again`: how often it has been so far. */ keep?: true; again?: number }

export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const CAME_KEY = "reminders-came", CAME_MOST = 20;
/** One from half a day ago is history; a timer that rang an hour ago too. */
const CAME_MS = 12 * HOUR, RANG_MS = HOUR;
/** A daily one missed for longer than this is passed over, as the host does with its own. */
export const MISSED_MS = 18 * HOUR;
export const TIMER_MOST = 24 * HOUR;

const isMs = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const words = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 300;
const isZone = (v: unknown): v is InZone => (typeof v === "string" && !!v) || (typeof v === "number" && Math.abs(v) <= 840);

/** What was kept, checked: also a record that Undo brings back. Null when it is none. */
export function readKept(v: unknown): Kept | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const k = v as Record<string, unknown>, g = k.again as Partial<Again> | null | undefined, about = readAbout(k.about);
  if (!words(k.text)) return null;
  // Written for some hours of December 2026 as the time left out and the one after it, beside the host's own repeat.
  const pair = k.skip as { at?: unknown; next?: unknown } | null | undefined;
  if (pair && typeof pair === "object") return readKept({ ...k, skip: undefined, ...(isMs(pair.at) && isMs(pair.next) ? { at: pair.next, from: pair.next, skip: pair.at } : {}) });
  return {
    text: k.text, ...(isMs(k.at) ? { at: k.at } : {}), ...(isMs(k.from) ? { from: k.from } : {}), ...(isMs(k.at) && isMs(k.skip) ? { skip: k.skip } : {}),
    ...(typeof k.every === "string" && /^\d{1,4}[mhd]$/.test(k.every) ? { every: k.every } : {}),
    ...(typeof k.daily === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(k.daily) ? { daily: k.daily, ...(readDays(k.days) ? { days: readDays(k.days) } : {}), ...(isZone(k.zone ?? k.tzOffsetMinutes) ? { zone: (k.zone ?? k.tzOffsetMinutes) as InZone } : {}) } : {}),
    ...(g && (g.repeats === "month" || g.repeats === "year") && isZone(g.zone) && Number.isInteger(g.day) && Number.isInteger(g.minute) ? { again: { repeats: g.repeats, day: Number(g.day), minute: Number(g.minute), zone: g.zone } } : {}),
    ...(isMs(k.timer) && k.timer <= TIMER_MOST ? { timer: k.timer } : {}), ...(isMs(k.left) && k.left <= TIMER_MOST ? { left: k.left } : {}), ...(about ? { about } : {}), ...(k.keep === true ? { keep: true as const } : {}),
  };
}
export function readCame(v: unknown, now: number): Came[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c: Partial<Came> | null) => {
    if (!c || typeof c.id !== "string" || !c.id || !words(c.text) || !isMs(c.at) || now - c.at >= (c.timer ? RANG_MS : CAME_MS)) return [];
    const about = readAbout(c.about);
    return [{ id: c.id, text: c.text, at: c.at, ...(isMs(c.timer) ? { timer: c.timer } : {}), ...(c.missed === true ? { missed: true as const } : {}), ...(about ? { about } : {}), ...(c.keep === true ? { keep: true as const, ...(isMs(c.again) && c.again <= AGAIN_WAITS.length ? { again: c.again } : {}) } : {}) }];
  });
}

export const repeating = (k: Kept): boolean => !!(k.every || k.daily || k.again);
/** One that repeats from before Mini kept how: it can be taken off, and nothing else can be said of its next times. */
export const unknown = (k: Kept): boolean => k.at === undefined && k.left === undefined && !repeating(k);
/** Again in minutes or hours: a habit. It comes by itself soon enough, so it never waits to be answered. */
export const isHabit = (k: Kept): boolean => /[mh]$/.test(k.every ?? "");
export const minuteOf = (daily: string): number => Number(daily.slice(0, 2)) * 60 + Number(daily.slice(3));

/** The time after `after` that a repeating one comes. `shown`: the one it stands at now. */
export function nextOf(k: Kept, shown: number, after: number, here: InZone): number | null {
  const base = k.from ?? shown;
  if (k.again) return nextMoment(base, k.again.repeats, k.again.zone, after, k.again.day, k.again.minute);
  if (k.daily) return nextOnDays(after, minuteOf(k.daily), k.zone ?? here, k.days);
  if (!k.every) return null;
  const n = Number.parseInt(k.every, 10);
  if (k.every.endsWith("d")) return nextInDays(base, n, here, after);
  const step = n * (k.every.endsWith("h") ? HOUR : MIN);
  return base + Math.max(1, Math.floor((after - base) / step) + 1) * step;
}
/** What is kept once it has been shown (or its time let go by), or null when that was all. `at` alone: the host's own repeat runs it. */
export function onward(k: Kept, shown: number, now: number, here: InZone): Kept | null {
  if (!repeating(k)) return null;
  const { at: _a, from: _f, skip: _s, ...rest } = k;
  const next = nextOf(k, shown, Math.max(now, k.from ?? shown), here);
  if (next === null) return rest;
  if (k.again) return { ...rest, at: next };
  // Moved to an earlier time, the one it was moved from is still ahead and must not come as well. And days apart are kept on the clock,
  // which the host's own timer, counting minutes, would leave when the clocks change.
  const early = !!k.daily && next !== nextOf(rest, now, now, here), leaves = !!k.every?.endsWith("d") && minutesAhead(next, here) !== minutesAhead(now, here);
  return early || leaves ? { ...rest, at: next, from: next } : rest;
}
/** This one time let go by, before it came: the next one. */
export function passed(k: Kept, shown: number, now: number, here: InZone): Kept | null {
  const { at: _a, from: _f, skip: _s, ...rest } = k, next = nextOf(k, shown, Math.max(now, k.from ?? shown), here);
  return next === null ? null : { ...rest, at: next, ...(k.again ? {} : { from: next }) };
}
/** Set again with the same repeat, so what was done to its next time still holds. */
const sameRepeat = (a: Kept, b: Kept): boolean => a.every === b.every && a.daily === b.daily && String(a.days) === String(b.days) && !a.again && !b.again;
/**
 * Only its words changed, so what was done to its next time still holds: one that was put off comes when it was put off to, and one
 * that was done before its time does not come again today. Days apart also keep the day they stand at.
 */
function stands(k: Kept, was: Kept, now: number): Kept {
  if (was.at === undefined || was.at <= now) return k;
  // Every month or year: the same moment again means nobody chose another, so the day it was put off to is not its day.
  if (k.again) return was.again?.repeats === k.again.repeats && k.at === was.at ? { ...k, again: was.again, ...(was.from === undefined ? {} : { from: was.from }) } : k;
  return k.at === undefined && sameRepeat(k, was) ? { ...k, at: was.at, ...(was.from === undefined ? {} : { from: was.from }) } : k;
}
/**
 * `k` as it is set again over `was`. With `skip` its next time (`due`, when the host has one) is left out, and a skip that still
 * stands is kept; without it, one that was left out is back.
 */
export function skipping(k: Kept, was: Kept | null, skip: boolean, due: number | null, now: number, here: InZone): Kept {
  const held = was && sameRepeat(k, was) ? was : null, left = held?.skip !== undefined && held.skip > now ? held.skip : null;
  if (!skip) return left !== null ? (k.every ? { ...k, at: left, from: left } : k) : was ? stands(k, was, now) : k;
  if (left !== null) return { ...k, at: held?.at, from: held?.from, skip: left };
  const shown = k.at ?? (held ? held.at ?? due : null) ?? nextOf(k, now, now, here) ?? now;
  const next = passed(held?.from === undefined ? k : { ...k, from: held.from }, shown, now, here) ?? k;
  return k.again ? next : { ...next, skip: shown };
}
/** This one time at another moment. */
export const moved = (k: Kept, shown: number, to: number): Kept => { const { skip: _s, ...rest } = k; return repeating(k) ? { ...rest, at: to, from: k.from ?? shown } : { ...rest, at: to }; };

export type Later = "soon" | "hour" | "evening" | "morning" | "week";
export const LATER: readonly Later[] = ["soon", "hour", "evening", "morning", "week"];
/** What "this evening" and "tomorrow morning" mean, in minutes of the day. */
export interface LaterTimes { evening: number; morning: number }
export const USUAL: Readonly<LaterTimes> = { evening: 18 * 60, morning: 9 * 60 };
/** The person's own two times (Platform tools' settings). One that is no time, or no evening or morning at all, leaves the usual one. */
export function laterTimes(settings: Record<string, unknown> | undefined): LaterTimes {
  const read = (v: unknown): number => { const m = typeof v === "string" ? /^\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s*$/.exec(v) : null; return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
  const evening = read(settings?.reminderEvening), morning = read(settings?.reminderMorning), noon = 12 * 60;
  return { evening: evening >= noon ? evening : USUAL.evening, morning: morning >= 0 && morning < noon ? morning : USUAL.morning };
}
export const laterAt = (to: Later, now: number, here: InZone, times: LaterTimes = USUAL): number => {
  if (to === "soon") return now + 10 * MIN;
  if (to === "hour") return now + HOUR;
  if (to === "evening") return nextOnDays(now, times.evening, here);
  // Next week starts on its Monday morning; on a Monday that is the one a week on.
  if (to === "week") return nextOnDays(nextOnDays(now, 0, here) - 1, times.morning, here, [1]);
  // Before dawn "tomorrow morning" is still the one after sleeping: the one of the date after this one.
  return nextOnDays(nextOnDays(now, 0, here) - 1, times.morning, here);
};

// ---------------------------------------------------------------- said again, missed, and done

/** Minutes between one saying of a reminder that is kept until done and the next. After the last it waits quietly in the list. */
export const AGAIN_WAITS: readonly number[] = [10, 30, 60, 120];
/** How long until it is said once more, after `said` times already; null when that was enough. */
export const againWait = (said: number): number | null => { const m = AGAIN_WAITS[said]; return m === undefined ? null : m * MIN; };

/** One whose time passed while Mini was closed or the computer slept: this much later than its time, it is told with the others, once. */
export const LATE_MS = 5 * MIN;
export interface Missed { id: string; text: string; /** When it was to come. */ at: number }
export const MISSED_KEY = "reminders-missed", MISSED_MOST = 50;
export function readMissed(v: unknown): Missed[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((m: Partial<Missed> | null) => (m && typeof m.id === "string" && m.id && words(m.text) && isMs(m.at) ? [{ id: m.id, text: m.text, at: m.at }] : [])).slice(-MISSED_MOST);
}
const short = (t: string, most = 40) => ([...t].length > most ? `${[...t].slice(0, most - 1).join("").trimEnd()}…` : t);
/** The one notice for all of them: how many, and the first two by name. Null when there is nothing to tell. */
export function missedWords(all: readonly Missed[]): string | null {
  const list = [...all].sort((a, b) => a.at - b.at), n = list.length;
  if (!n) return null;
  if (n === 1) return `While Mini was closed, a reminder came: ${short(list[0].text, 80)}`;
  const named = list.slice(0, 2).map((m) => short(m.text)), rest = n - named.length;
  return `While Mini was closed, ${n} reminders came: ${rest ? `${named.join(", ")} and ${rest} more` : named.join(" and ")}`;
}
/** When a daily one was last to come, at or before `now`; null when that is more than a day back. */
export function lastDaily(k: Kept, now: number, here: InZone): number | null {
  if (!k.daily) return null;
  const t = nextOnDays(now - DAY, minuteOf(k.daily), k.zone ?? here, k.days);
  return t <= now ? t : null;
}

/** One that was marked as done, for the Done list. */
export interface Done { id: string; text: string; /** When it was marked. */ at: number; about?: ReminderAbout }
export const DONE_KEY = "reminders-done", DONE_MOST = 50;
/** Done a month ago is forgotten. */
const DONE_MS = 30 * DAY;
export function readDone(v: unknown, now: number): Done[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((d: Partial<Done> | null) => {
    if (!d || typeof d.id !== "string" || !d.id || !words(d.text) || !isMs(d.at) || now - d.at >= DONE_MS) return [];
    const about = readAbout(d.about);
    return [{ id: d.id, text: d.text, at: d.at, ...(about ? { about } : {}) }];
  }).slice(-DONE_MOST);
}

// ---------------------------------------------------------------- timers

/** An unnamed one is kept as the words for its end, which is what its notice says. */
export const timerWords = (minutes: number): string => `${minutes % 60 ? `${minutes}-minute` : `${minutes / 60}-hour`} timer is up`;
const UNNAMED = /^(\d+)-(minute|hour) timer is up$/;
/** How long an unnamed one from before Mini kept a length was. */
export const timerLength = (k: Pick<Kept, "text" | "timer">): number | undefined => {
  const m = UNNAMED.exec(k.text);
  return k.timer ?? (m ? Number(m[1]) * (m[2] === "hour" ? HOUR : MIN) : undefined);
};
export const pausedTimer = (k: Kept, now: number): Kept => { const { at, ...rest } = k; return { ...rest, left: k.left ?? Math.max(1_000, (at ?? now) - now) }; };
export const goingTimer = (k: Kept, now: number): Kept => { const { left, ...rest } = k; return left === undefined ? k : { ...rest, at: now + left }; };
/** More time: from now when its time is already up. The whole length grows with it, so a ring is not fuller than full. */
export function longerTimer(k: Kept, by: number, now: number): Kept {
  const timer = Math.min(TIMER_MOST, (timerLength(k) ?? 0) + by);
  return k.left === undefined ? { ...k, timer, at: Math.max(k.at ?? now, now) + by } : { ...k, timer, left: k.left + by };
}

// ---------------------------------------------------------------- the stopwatch

/** The one stopwatch, as the shell keeps it too (ui/shell/src/state/stopwatchModel.ts). `from`: since when it counts, null while paused; `set`: when it was last changed, so the newer of two copies counts; no `on`: there is none, and since when. */
export interface Watch { on: boolean; from: number | null; kept: number; laps: number[]; set: number }
export const WATCH_KEY = "stopwatch";
export function readWatch(v: unknown): Watch | null {
  const w = v as Partial<Watch> | null | undefined, ms = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!w || typeof w !== "object" || !ms(w.set) || !(w.from === null || ms(w.from)) || !ms(w.kept)) return null;
  return { on: w.on === true, from: w.from, kept: w.kept, laps: Array.isArray(w.laps) ? w.laps.filter(ms).slice(0, 99) : [], set: w.set };
}
export const watched = (w: Watch, now: number): number => w.kept + (w.from === null ? 0 : Math.max(0, now - w.from));
export function turnWatch(w: Watch | null, op: string, now: number): Watch {
  const is = w?.on ? w : { on: true, from: null, kept: 0, laps: [], set: now };
  if (op === "stop") return { on: false, from: null, kept: 0, laps: [], set: now };
  if (op === "pause") return { ...is, from: null, kept: watched(is, now), set: now };
  if (op === "lap") return is.from === null ? is : { ...is, laps: [...is.laps, watched(is, now)].slice(0, 99), set: now };
  return { ...is, from: is.from ?? now, set: now };
}
