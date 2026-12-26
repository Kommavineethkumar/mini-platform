// The week beside the backlog: how big an item is and how much of it is on the plan, in what order the items stand, how full a day
// is, what is in the way of an hour, and where one lands when it is let go of. Pure: PlanWeek.tsx draws it, and the worker plans it.
import type { Row } from "../core";
import { type Busy, eventName, eventsOn, takenMinutes } from "../day/around";
import type { DayEvent } from "../day/read";
import { DAY, dayHours, freeGaps, HOUR, minutesOf, takenStarts, toMinutes, toTime, type Work, WORK_END, WORK_START } from "../dayTime";
import { clockWord, dayInWords, freeTime } from "../planTimes";
import { dayOf } from "../todayGlanceModel";
import { hoursWord } from "../usual/model";
import { slotOn, type WeekDay } from "../weekPlan";

/** How much an item matters, as it is kept, and in the person's words. */
export const IMPORTANCE = ["High", "Medium", "Low"] as const;
const MATTERS: Record<string, string> = { High: "Matters a lot", Medium: "Matters some", Low: "Matters a little" };
export const mattersWords = (importance: unknown): string => MATTERS[String(importance)] ?? "";
const text = (v: unknown): string => (typeof v === "string" ? v : "");
/** The day an item is wanted by, or "". */
export const dueOf = (item: Row): string => (/^\d{4}-\d{2}-\d{2}$/.test(text(item.due)) ? text(item.due) : "");
/** "by tomorrow", "by Fri, Dec 26", or that the day has passed. */
export const dueWords = (item: Row, today: string): string => { const due = dueOf(item); return !due ? "" : due < today ? `was for ${dayInWords(due, today)}` : `by ${dayInWords(due, today)}`; };

/** How many hours an item takes: at least one, and a part of one counts whole. */
export const sizeOf = (item: Row): number => Math.max(1, Math.ceil((Number(item.minutes) || 60) / HOUR));
/** An item with what stands of it on the plan. `left` is what still has no day. */
export interface Waiting { item: Row; size: number; planned: number; closed: number; left: number }
export function waitingOf(items: readonly Row[], hours: readonly Row[]): Waiting[] {
  const planned = new Map<string, number>(), closed = new Map<string, number>();
  for (const h of hours) {
    const id = text(h.backlogId);
    if (!id) continue;
    const count = h.status === "completed" ? closed : planned;
    count.set(id, (count.get(id) ?? 0) + 1);
  }
  return items.filter(b => b.status === "open").map(item => {
    const size = sizeOf(item), p = planned.get(item.id) ?? 0, c = closed.get(item.id) ?? 0;
    return { item, size, planned: p, closed: c, left: Math.max(0, size - p - c) };
  });
}
/** "3 hours to plan", "2 of 3 hours to plan", or what became of an item that is all on the plan. */
export function leftWords(w: Waiting): string {
  if (w.left === 0) return w.planned ? `${w.size === 1 ? "On the plan" : `All ${w.size} hours are on the plan`}` : "All its hours are done";
  return w.left === w.size ? hoursWord(w.size) : `${w.left} of ${w.size} hours to plan`;
}

export const ORDERS = ["Date", "How much it matters", "Longest", "Newest"] as const;
export type Order = (typeof ORDERS)[number];
export const GROUPS = ["Nothing", "How much it matters", "Project", "Date"] as const;
export type Grouping = (typeof GROUPS)[number];
const rank = (item: Row): number => { const at = (IMPORTANCE as readonly unknown[]).indexOf(item.importance); return at < 0 ? IMPORTANCE.length : at; };
const made = (item: Row) => Date.parse(text(item.createdAt)) || 0;
/** Soonest first, and one without a day after the others. */
const byDue = (a: Row, b: Row) => (dueOf(a) || "9999").localeCompare(dueOf(b) || "9999");
/** The items in an order. Where that says nothing between two, their date does, then how much they matter, then the newest. */
export function inOrder(list: readonly Waiting[], order: Order): Waiting[] {
  const rest = (a: Waiting, b: Waiting) => byDue(a.item, b.item) || rank(a.item) - rank(b.item) || made(b.item) - made(a.item);
  const by: Record<Order, (a: Waiting, b: Waiting) => number> = {
    Date: rest,
    "How much it matters": (a, b) => rank(a.item) - rank(b.item) || rest(a, b),
    Longest: (a, b) => b.left - a.left || rest(a, b),
    Newest: (a, b) => made(b.item) - made(a.item),
  };
  return [...list].sort(by[order]);
}
export interface Group { name: string; list: Waiting[] }
/** The items under headings, each in the order given; one heading with no name when they are not grouped. */
export function inGroups(list: readonly Waiting[], by: Grouping, today: string, weekEnd: string, projectOf: (item: Row) => string): Group[] {
  if (by === "Nothing") return list.length ? [{ name: "", list: [...list] }] : [];
  const nameOf = (item: Row): string => {
    if (by === "Project") return projectOf(item) || "No project";
    if (by === "How much it matters") return mattersWords(item.importance) || "Not said";
    const due = dueOf(item);
    return !due ? "No date" : due < today ? "Date has passed" : due <= weekEnd ? "By the end of this week" : "Later";
  };
  const groups = new Map<string, Waiting[]>();
  for (const w of list) { const name = nameOf(w.item); groups.set(name, [...(groups.get(name) ?? []), w]); }
  const fixed = by === "Project" ? [] : by === "Date" ? ["Date has passed", "By the end of this week", "Later", "No date"] : [...Object.values(MATTERS), "Not said"];
  const at = (name: string) => (by === "Project" ? (name === "No project" ? 1 : 0) : fixed.indexOf(name));
  return [...groups].map(([name, rows]) => ({ name, list: rows })).sort((a, b) => at(a.name) - at(b.name) || (by === "Project" ? a.name.localeCompare(b.name) : 0));
}

/** How full a day is, in minutes of the time worked on it. */
export interface Fullness { /** Hours on the plan, closed ones too. */ hours: number; /** Minutes that Schedule takes. */ events: number; /** Whole hours still free, from now on. */ free: number; /** The time worked, in minutes; 0 on a day off. */ work: number; /** The day is over. */ over: boolean }
export function fullness(date: string, hours: readonly Row[], events: readonly Busy[], work: Work, now: Date): Fullness {
  const today = dayOf(now), over = date < today, from = date === today ? Math.ceil(minutesOf(now) / HOUR) * HOUR : 0;
  const free = over ? 0 : work.flatMap(p => freeGaps(takenStarts(hours, date), Math.max(from, p.start), p.end, events)).reduce((n, g) => n + Math.floor((g.end - g.start) / HOUR), 0);
  return { hours: dayHours(hours, date).length, events: takenMinutes(events), free, work: work.reduce((n, p) => n + p.end - p.start, 0), over };
}
/** "3 h free", "Full", "Day off". */
export const freeShort = (f: Fullness): string => (f.over ? (f.hours ? `${f.hours} h` : "Nothing") : f.free > 0 ? `${f.free} h free` : f.work === 0 ? "Day off" : "Full");
/** The same whole, for whoever cannot see the bar. */
export function fullWords(f: Fullness): string {
  const on = [f.hours ? `${hoursWord(f.hours)} on the plan` : "Nothing on the plan", f.events ? `${f.events >= HOUR ? `${Math.floor(f.events / HOUR)} h${f.events % HOUR ? ` ${f.events % HOUR} min` : ""}` : `${f.events} min`} on your schedule` : ""].filter(Boolean).join(", ");
  return f.over ? `${on}.` : `${on}. ${f.free ? `${hoursWord(f.free)} still free.` : f.work === 0 ? "A day off." : "No free hour left."}`;
}

/** What an hour runs into: another hour, or something on Schedule. Its name, for each hour that does. */
export function clashes(day: WeekDay, events: readonly Busy[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const h of day.hours) {
    const at = toMinutes(h.startTime);
    if (at === null) continue;
    const other = day.hours.find(o => { const t = toMinutes(o.startTime); return o.id !== h.id && t !== null && Math.abs(t - at) < HOUR; });
    const event = events.find(e => e.start < at + HOUR && e.end > at);
    if (other) out.set(h.id, `“${text(other.intention)}”`); else if (event) out.set(h.id, event.title ? `“${event.title}”` : eventName(event));
  }
  return out;
}
/** Hours that lie on one another stand side by side: which of how many places each has. */
export function lanes(hours: readonly Row[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>(), list = hours.map(h => ({ id: h.id, at: toMinutes(h.startTime) })).filter((h): h is { id: string; at: number } => h.at !== null).sort((a, b) => a.at - b.at);
  let run: typeof list = [], end = -1;
  const close = () => {
    const ends: number[] = [], put: [string, number][] = [];
    for (const h of run) { const free = ends.findIndex(e => e <= h.at), lane = free < 0 ? ends.length : free; ends[lane] = h.at + HOUR; put.push([h.id, lane]); }
    for (const [id, lane] of put) out.set(id, { lane, of: ends.length });
  };
  for (const h of list) { if (h.at >= end) { close(); run = []; } run.push(h); end = Math.max(end, h.at + HOUR); }
  close();
  return out;
}
/** The hours of the clock the week shows: the time worked, and further where an hour stands outside it. All of them with `all`. */
export function clockSpan(days: readonly WeekDay[], work: readonly Work[], all: boolean): { from: number; to: number } {
  if (all) return { from: 0, to: DAY };
  const starts = days.flatMap(d => d.hours.map(h => toMinutes(h.startTime))).filter((m): m is number => m !== null), parts = work.flat();
  const from = Math.min(...starts, ...parts.map(p => p.start), WORK_START), to = Math.max(...starts.map(m => m + HOUR), ...parts.map(p => p.end), WORK_END);
  return { from: Math.floor(from / HOUR) * HOUR, to: Math.min(DAY, Math.ceil(to / HOUR) * HOUR) };
}

/** What is being moved: an item of the backlog, or an hour of the plan. */
export type Held = { item: Row } | { hour: Row };
export const heldName = (held: Held): string => text("item" in held ? held.item.title : held.hour.intention);
/** An hour at a place of the week. */
export interface Place { date: string; startTime: string }
export interface Landing extends Place { /** The hour that goes to the place this one leaves. */ swap?: Row; /** What was at the time asked for, when this is a later one. */ after?: string }
export interface Around { hours: readonly Row[]; events: readonly DayEvent[]; now: Date }
/** Only an hour that is still planned, and has a change stamp to move it by. */
export const canMove = (h: Row): boolean => h.status === "planned" && typeof h.updatedAt === "string";

/**
 * Where something lands when it is let go of at `minutes` of a day, or on the day itself when that is null. An hour let go of on another
 * hour changes places with it; anything else in the way sends it to the next free hour of that day. Null when it cannot go there.
 */
export function landing(held: Held, date: string, minutes: number | null, { hours, events, now }: Around): Landing | null {
  const today = dayOf(now), hour = "hour" in held ? held.hour : null;
  if (date < today || (hour && !canMove(hour))) return null;
  if (minutes === null) {
    if (hour && hour.date === date) return null;
    const at = hour ? slotOn(hours, hour, date, now, events) : freeTime(hours, date, now, { events });
    return at ? { date, startTime: at } : null;
  }
  const asked = toTime(minutes);
  if (hour && hour.date === date && hour.startTime === asked) return null;
  if (date === today && minutes < minutesOf(now)) return null;
  const there = dayHours(hours, date).filter(h => { const t = toMinutes(h.startTime); return h.id !== hour?.id && t !== null && Math.abs(t - minutes) < HOUR; });
  const event = eventsOn(events, date).find(e => e.start < minutes + HOUR && e.end > minutes);
  if (!there.length && !event) return { date, startTime: asked };
  const other = there[0];
  if (hour && other && there.length === 1 && canMove(other) && typeof other.startTime === "string" && stillToCome(hour, now)) return { date, startTime: other.startTime, swap: other };
  const next = freeTime(hours, date, now, { events, from: asked, ...(hour ? { except: hour.id } : {}) });
  return next ? { date, startTime: next, after: other ? `“${text(other.intention)}”` : event ? eventName(event) : "" } : null;
}
const stillToCome = (h: Row, now: Date): boolean => { const today = dayOf(now), at = toMinutes(h.startTime); return at !== null && (String(h.date) > today || (h.date === today && at >= minutesOf(now))); };

/** `count` hours one after the other from a place on, over what is free of that day. Fewer when the day has no more. */
export function placesFrom(first: Place, count: number, { hours, events, now }: Around): Place[] {
  const out: Place[] = [first], taken: Row[] = [...hours, { id: "0", ...first }];
  while (out.length < count) {
    const last = toMinutes(out[out.length - 1]?.startTime) ?? DAY;
    const at = last + HOUR < DAY ? freeTime(taken, first.date, now, { events, from: toTime(last + HOUR) }) : null;
    if (!at) break;
    out.push({ date: first.date, startTime: at });
    taken.push({ id: String(out.length), date: first.date, startTime: at });
  }
  return out;
}
/** Where it lands, in words: "Tue, Dec 22 at 10:00 AM", and what is different from what was asked for. */
export function landingWords(l: Landing, today: string): string {
  const at = `${dayInWords(l.date, today)} at ${clockWord(l.startTime)}`;
  return l.swap ? `Changes places with “${text(l.swap.intention)}”, ${at}` : l.after ? `${at}, the next free hour after ${l.after}` : at;
}
/** The week in a line: what waits, against what is free. */
export function weekSays(left: number, free: number, over: boolean, clashing: number): string {
  const clash = clashing ? ` ${clashing === 1 ? "One hour clashes" : `${clashing} hours clash`} with something.` : "";
  if (over) return `This week is over.${clash}`;
  const room = free ? `${hoursWord(free)} still free this week` : "No free hour is left in the time you work this week";
  return `${left ? `${hoursWord(left)} to plan, and ${free ? room : "no free hour is left this week"}.` : `${room}.`}${clash}`;
}
