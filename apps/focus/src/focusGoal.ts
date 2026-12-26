// A goal for the week (Labs, Focus's own `labsFocusGoal` setting, off by default): the hours the person wants to focus this week,
// what is done of them, and what it takes from here over the working days that are left. Pure: WeekGoal.tsx asks and draws. It
// counts finished blocks, by the minutes really focused, so a pause never counts. It never looks back at an earlier week to judge it.
import { dayOf, sameName, taskIdOf } from "./planned";
import { KEPT_BLOCKS, NO_TITLE, weekStart, type Spent } from "./spentTime";
import { NOT_READ } from "./store";

/** The `storage.kv` key that holds the goal. */
export const GOAL_KEY = "focus.weekGoal";
export const THINGS_MAX = 3;
/** What a goal may be, in hours. A thing may have half an hour. */
export const HOURS_MIN = 1, HOURS_MAX = 60, THING_MIN = 0.5;
/** How many weeks before this one the average is made from. */
const WEEKS_BACK = 4;
/** Those weeks, this one, and a day for a clock change. */
export const DAYS_BACK = 7 * (WEEKS_BACK + 1) + 1;
/** A day that would need more focus than this is not called a pace. */
const MOST_A_DAY = 4 * 60;
const OFFERED = 6, TITLE_MAX = 200;

/** `key` is "task:<id>", "title:<name>" or "category:<name>". */
export interface Thing { key: string; title: string; minutes: number }
export interface Goal { minutes: number; things: Thing[] }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const minutesIn = (v: unknown, least: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= least * 60 && v <= HOURS_MAX * 60 ? Math.round(v) : null);

function thingOf(v: unknown): Thing | null {
  const o = rec(v), minutes = minutesIn(o?.minutes, THING_MIN), key = o?.key, title = o?.title;
  if (minutes === null || typeof key !== "string" || typeof title !== "string" || !title.trim()) return null;
  const good = key.startsWith("task:") ? taskIdOf(key.slice(5)) !== "" : /^(title|category):./.test(key);
  return good ? { key, title: title.slice(0, TITLE_MAX), minutes } : null;
}

/** The goal as it is stored, or null for none and for anything that is not one. */
export function parseGoal(v: unknown): Goal | null {
  const o = rec(v), minutes = minutesIn(o?.minutes, HOURS_MIN);
  if (minutes === null) return null;
  const seen = new Set<string>();
  const things = (Array.isArray(o?.things) ? o.things : []).map(thingOf).filter((t): t is Thing => !!t && !seen.has(t.key) && !!seen.add(t.key));
  return { minutes, things: things.slice(0, THINGS_MAX) };
}

/** What to store in place of `stored`. A thing in it that cannot be read stays with the goal; a goal that cannot be read is never written over. */
export function packGoal(goal: Goal | null, stored: unknown): unknown {
  const was = parseGoal(stored);
  if (!was && stored !== undefined && stored !== null) throw new Error(NOT_READ);
  if (!goal) return undefined;
  const things = rec(stored)?.things, known = new Set([...(was?.things ?? []), ...goal.things].map((t) => t.key));
  const odd = (Array.isArray(things) ? things : []).filter((x) => x !== null && !known.has(String(rec(x)?.key)));
  return odd.length ? { ...goal, things: [...goal.things, ...odd] } : goal;
}

// ------------------------------------------------------------------ the days the person works

/** Schedule's own answer about the person's working hours, when it can give one. */
export const HOURS_ACTION = "schedule.hours.read.v1";
/** What is known of a day by its `YYYY-MM-DD`; `ends` is when its working hours are over. A day that is not in it goes by the week: Monday to Friday. */
export type WorkDays = ReadonlyMap<string, { works: boolean; ends?: number }>;
export const MONDAY_TO_FRIDAY: WorkDays = new Map();

/** The first and the last day of the week `now` is in, to ask Schedule about. */
export function weekToAsk(now: number): { from: string; to: string } {
  const m = new Date(weekStart(now));
  return { from: dayOf(m.getTime()), to: dayOf(new Date(m.getFullYear(), m.getMonth(), m.getDate() + 6).getTime()) };
}
/** The days in Schedule's answer. Hours the person has not set themselves say nothing about when their day is over. */
export function workDaysOf(answer: unknown): WorkDays {
  const o = rec(answer), days = new Map<string, { works: boolean; ends?: number }>();
  for (const x of Array.isArray(o?.days) ? o.days.slice(0, 31) : []) {
    const d = rec(x), hours: unknown[] = Array.isArray(d?.hours) ? d.hours : [];
    if (typeof d?.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.day) || typeof d.off !== "boolean") continue;
    const ends = Math.max(...hours.map((h) => { const end = rec(h)?.end; return typeof end === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end) ? Date.parse(end) : Number.NaN; }).filter(Number.isFinite));
    days.set(d.day, { works: !d.off, ...(o?.own === true && Number.isFinite(ends) ? { ends } : {}) });
  }
  return days;
}
export const works = (work: WorkDays, d: Date): boolean => work.get(dayOf(d.getTime()))?.works ?? (d.getDay() > 0 && d.getDay() < 6);
/** Midnight of each day of this week, by the calendar, so a clock change does not move one. */
const weekDays = (now: number): Date[] => { const m = new Date(weekStart(now)); return Array.from({ length: 7 }, (_, i) => new Date(m.getFullYear(), m.getMonth(), m.getDate() + i)); };

// ------------------------------------------------------------------ this week against the goal

export interface GoalDay { at: number; date: string; minutes: number; works: boolean; when: "past" | "today" | "ahead" }
export interface GoalWeek {
  days: GoalDay[];
  done: number;
  /** Working days still to come, today among them until its working hours are over. */
  left: { days: number; /** The only one left is today. */ today: boolean; /** The first of them. */ first?: number; /** The minutes that still fit when it is today. */ room?: number };
  /** The goal spread evenly over the working days. */
  pace: number;
  things: (Thing & { done: number })[];
}

/** Whether a finished block was for a thing. A block with no task counts for the task it shares its title with. */
export function isFor(s: Spent, t: Thing): boolean {
  if (t.key.startsWith("category:")) return !!s.category && `category:${sameName(s.category)}` === t.key;
  if (t.key.startsWith("task:")) return s.taskId ? `task:${s.taskId}` === t.key : sameName(s.title) === sameName(t.title);
  return `title:${sameName(s.title)}` === t.key;
}

export function goalWeek(spent: readonly Spent[], goal: Goal, work: WorkDays, now: number): GoalWeek {
  const monday = weekStart(now), today = dayOf(now), mine = spent.filter((s) => s.at >= monday);
  const days = weekDays(now).map((d): GoalDay => {
    const at = d.getTime(), date = dayOf(at);
    return { at, date, minutes: mine.reduce((n, s) => (dayOf(s.at) === date ? n + s.minutes : n), 0), works: works(work, d), when: date === today ? "today" : at < now ? "past" : "ahead" };
  });
  const left = days.filter((d) => d.works && (d.when === "ahead" || (d.when === "today" && now < (work.get(d.date)?.ends ?? Infinity))));
  const lastOne = left.length === 1 && left[0]?.when === "today", midnight = new Date(now).setHours(24, 0, 0, 0);
  return {
    days, done: mine.reduce((n, s) => n + s.minutes, 0),
    left: { days: left.length, today: lastOne, ...(left[0] ? { first: left[0].at } : {}), ...(lastOne ? { room: Math.floor((Math.min(midnight, work.get(today)?.ends ?? midnight) - now) / 60_000) } : {}) },
    pace: goal.minutes / Math.max(1, days.filter((d) => d.works).length),
    things: goal.things.map((t) => ({ ...t, done: mine.reduce((n, s) => (isFor(s, t) ? n + s.minutes : n), 0) })),
  };
}

/** The length most of the person's blocks were set to, the longer one of two alike, or `usual` before there is any. */
export function blockLength(spent: readonly Spent[], usual: number): number {
  const counts = new Map<number, number>();
  for (const s of spent) if (s.planned && s.planned >= 10 && s.planned <= 180) counts.set(s.planned, (counts.get(s.planned) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? usual;
}

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const some = (n: number): string => NUMBERS[n] ?? String(n);

/** What it takes from here, in blocks of `length`: "Two 50 minute blocks a day gets there", or "" when that is no longer a pace. */
export function paceSaid(minutes: number, left: GoalWeek["left"], length: number, dayName: (at: number) => string): string {
  if (minutes <= 0 || !left.days) return "";
  const blocks = Math.ceil(minutes / length), a = Math.ceil(blocks / left.days);
  if (a * length > Math.min(MOST_A_DAY, left.room ?? MOST_A_DAY)) return "";
  if (blocks === 1) return `One more ${length} minute block gets there`;
  if (left.days === 1) return `${some(blocks)} ${length} minute blocks ${left.today || left.first === undefined ? "today" : `on ${dayName(left.first)}`} get there`;
  if (blocks < left.days) return `${some(blocks)} more ${length} minute blocks get there`;
  return a === 1 ? `One ${length} minute block a day gets there` : `${some(a)} ${length} minute blocks a day gets there`;
}

/** What stands under the timer: how much is done, and what it takes from here. A goal that is out of reach is not said to be: then only what is done is said. */
export function goalSaid(week: GoalWeek, goal: Goal, length: number, say: (minutes: number) => string, dayName: (at: number) => string): { reached: boolean; done: string; pace: string } {
  if (week.done >= goal.minutes) return { reached: true, pace: "", done: week.done === goal.minutes ? `Goal reached: ${say(goal.minutes)} this week` : `Goal reached: ${say(week.done)} this week, ${say(week.done - goal.minutes)} over` };
  return {
    reached: false, pace: paceSaid(goal.minutes - week.done, week.left, length, dayName),
    done: week.done > 0 ? `${say(week.done)} of ${say(goal.minutes)} this week` : `Your goal is ${say(goal.minutes)} this week`,
  };
}

// ------------------------------------------------------------------ setting one

/**
 * How much the person focused in a week lately: up to four full weeks before this one, from the first that has a block. A week
 * that may have lost its oldest blocks (Focus keeps the latest 200) is left out.
 */
export function averageOf(spent: readonly Spent[], now: number): { minutes: number; weeks: number } | null {
  const oldest = spent.reduce((n, s) => Math.min(n, s.at), Infinity), cut = spent.length >= KEPT_BLOCKS;
  let minutes = 0, weeks = 0;
  for (let back = 1; back <= WEEKS_BACK; back++) {
    const from = weekStart(now, back), to = weekStart(now, back - 1);
    if (to <= oldest || (cut && from <= oldest)) break;
    minutes += spent.reduce((n, s) => (s.at >= from && s.at < to ? n + s.minutes : n), 0);
    weeks++;
  }
  return weeks && minutes ? { minutes: Math.round(minutes / weeks), weeks } : null;
}

/** The hours a new goal starts from: the average to the half hour, else an hour for each working day. */
export function startHours(average: { minutes: number } | null, work: WorkDays, now: number): number {
  const hours = average ? Math.round(average.minutes / 30) / 2 : weekDays(now).filter((d) => works(work, d)).length;
  return Math.min(HOURS_MAX, Math.max(HOURS_MIN, hours));
}
export function averageSaid(average: { minutes: number; weeks: number } | null, say: (minutes: number) => string): string {
  if (!average) return "There is no full week to go by yet. An hour for each working day is a gentle start.";
  return average.weeks === 1 ? `Last week it was ${say(average.minutes)}.` : `You averaged ${say(average.minutes)} a week over the last ${average.weeks} weeks.`;
}

/** What the person focused on lately, most first, to pick a thing from: tasks and titles, then categories. */
export function pickable(spent: readonly Spent[], chosen: readonly { key: string }[]): { key: string; title: string }[] {
  const rows = new Map<string, { key: string; title: string; minutes: number; kind: number }>();
  const add = (key: string, title: string, minutes: number, kind: number) => { const r = rows.get(key) ?? { key, title, minutes: 0, kind }; r.minutes += minutes; rows.set(key, r); };
  const tasks = new Map<string, string>();
  for (const s of spent) if (s.taskId && s.title && !tasks.has(sameName(s.title))) tasks.set(sameName(s.title), s.taskId);
  for (const s of spent) {
    const name = sameName(s.title), id = s.taskId ?? tasks.get(name);
    if (name && s.title !== NO_TITLE) add(id ? `task:${id}` : `title:${name}`, s.title, s.minutes, 0);
    if (s.category) add(`category:${sameName(s.category)}`, s.category, s.minutes, 1);
  }
  const free = [...rows.values()].filter((r) => !chosen.some((c) => c.key === r.key)).sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title));
  const categories = free.filter((r) => r.kind === 1).slice(0, 2);
  return [...free.filter((r) => r.kind === 0).slice(0, OFFERED - categories.length), ...categories].map(({ key, title }) => ({ key, title }));
}

export interface GoalDraft { hours: number | null; things: { key: string; title: string; hours: number | null }[] }
/** The goal in a filled-in form, or what is wrong with it: the field and the words. */
export function goalFrom(d: GoalDraft): { goal: Goal } | { field: string; problem: string } {
  const ok = (h: number | null, least: number): h is number => h !== null && Number.isFinite(h) && h >= least && h <= HOURS_MAX;
  if (!ok(d.hours, HOURS_MIN)) return { field: "hours", problem: `Enter ${HOURS_MIN} to ${HOURS_MAX} hours.` };
  for (const t of d.things) if (!ok(t.hours, THING_MIN)) return { field: t.key, problem: `Enter half an hour to ${HOURS_MAX} hours for ${t.title}, or take it off.` };
  return { goal: { minutes: Math.round(d.hours * 60), things: d.things.map((t) => ({ key: t.key, title: t.title, minutes: Math.round((t.hours ?? 0) * 60) })) } };
}
/** Said when the things ask for more than the week has. It is allowed: one block can count for two things. */
export function overSaid(d: GoalDraft, say: (minutes: number) => string): string {
  const sum = d.things.reduce((n, t) => n + (t.hours ?? 0), 0);
  return d.hours !== null && sum > d.hours ? `These add up to ${say(Math.round(sum * 60))}, more than the week has.` : "";
}
