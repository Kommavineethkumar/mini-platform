// One event on several weekdays ("Class every Tue and Thu"). It is kept as one ordinary weekly event for each weekday, so an older
// copy of Mini, another app, a reminder and a calendar file all read every date right: a repeat of a new kind would be refused by
// them, and a list of days beside "weekly" would be passed over, and with it every day but the first.
//
// What makes them one here is their id: the first keeps a plain one, the others add the weekday to it ("…-th"), as the days of an
// imported series do (ics.ts). They stay one for as long as they say the same thing. One that somebody changed by itself, here or in
// an older copy, is an event of its own from then on, and no change of the others writes over it.
import type { Change } from "./fitWrites";
import { endBefore, fromDate } from "./laterDates";
import { addDays, dayFromKey, dayKey, dayKeyOn, dayOn, daysBetween, daysTurned, firstIndexFrom, lastDay, minuteOn, nthDay, timeOn, type ScheduleEvent, type Span, type WeekStart } from "./model";
import { daysIn, onOf, weekdayOf } from "./onDays";

const CODES = ["su", "mo", "tu", "we", "th", "fr", "sa"];
const OF = new RegExp(`^(.{8,})-(?:${CODES.join("|")})\\d?$`);
const WORKDAYS = "12345";

/** What the ids of one event on several weekdays share. */
const sharedId = (id: string): string => OF.exec(id)?.[1] ?? id;

/** The event `days` days on, at the same clock times. */
const daysOn = (e: ScheduleEvent, days: number): Pick<ScheduleEvent, "start" | "end"> => timeOn(e, addDays(dayOn(e, e.start), days));

/**
 * The weekly events that together are `value` on each weekday of `on`, the first date first. `value` starts on its own first date,
 * which is always one of the days. "Every 2 weeks" counts whole weeks, from the day the week starts on. A number of times is for all
 * the days together, and a day that would first come round after the last one is left out.
 */
export function perWeekday(value: ScheduleEvent, on: string, weekStart: WeekStart): ScheduleEvent[] {
  const first = weekdayOf(value.start), every = value.every ?? 1, days = daysIn(onOf([...daysIn(on), first]));
  if (value.repeat !== "weekly" || days.length < 2) return [value];
  // Monday to Friday, and every day, are one repeat already.
  if (every === 1 && days.length === 7) { const { every: _every, ...e } = value; return [{ ...e, repeat: "daily" }]; }
  // Not where it is another day on the clock it keeps: Monday to Friday there would be Sunday to Thursday here.
  if (every === 1 && days.join("") === WORKDAYS && weekdayOf(dayOn(value, value.start)) === first) { const { every: _every, ...e } = value; return [{ ...e, repeat: "weekdays" }]; }
  const place = (d: number) => (d - weekStart + 7) % 7;
  const shifts = days.map((d) => place(d) - place(first) + (place(d) < place(first) ? 7 * every : 0)).sort((a, b) => a - b);
  return shifts.flatMap((shift, i) => {
    const count = value.count === undefined ? undefined : Math.floor(value.count / shifts.length) + (i < value.count % shifts.length ? 1 : 0);
    const e = { ...value, ...daysOn(value, shift), ...(count === undefined ? {} : { count }) };
    return count === 0 || (shift > 0 && value.until && dayKeyOn(e, e.start) > value.until) ? [] : [e];
  });
}

/** The ids for {@link perWeekday}'s events: `id` for the first. `taken` says whether one is used already. */
export function idsFor(id: string, values: ScheduleEvent[], taken: (id: string) => boolean): string[] {
  const used = new Set<string>(), free = (x: string) => !used.has(x) && !taken(x);
  return values.map((v, i) => {
    const plain = `${sharedId(id)}-${CODES[weekdayOf(v.start)]}`;
    const is = i === 0 ? id : [plain, ...Array.from({ length: 10 }, (_, n) => `${plain}${n}`)].find(free) ?? crypto.randomUUID();
    used.add(is);
    return is;
  });
}

// ------------------------------------------------------------------ an event that is there

const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
/** What the days of one event have in common: everything but their dates, how many times each has and the dates taken out of each. */
const shape = (e: ScheduleEvent): string => {
  const { start, end, count, skipped: _skipped, ...rest } = e;
  return JSON.stringify(stable({ ...rest, every: e.every ?? 1, from: minuteOn(e, start), to: minuteOn(e, end), nights: daysBetween(dayOn(e, start), dayOn(e, end)), counted: count !== undefined }));
};

/** The weekly events that are one with `of`, itself among them, the earliest first. Only `of` when it is on one weekday. */
export function daysOfEvent<S extends { id: string; value: ScheduleEvent; private: boolean }>(all: readonly S[], of: S): S[] {
  if (of.value.repeat !== "weekly") return [of];
  const id = sharedId(of.id), like = shape(of.value), days = new Set([weekdayOf(of.value.start)]), found = [of];
  for (const s of all) {
    const day = weekdayOf(s.value.start);
    if (s.id === of.id || s.private !== of.private || s.value.repeat !== "weekly" || sharedId(s.id) !== id || days.has(day) || shape(s.value) !== like) continue;
    days.add(day); found.push(s);
  }
  return found.sort((a, b) => a.value.start - b.value.start);
}

/** One weekday of an event as it is kept. */
export interface DayKept { id: string; seq: number; value: ScheduleEvent }
export const onOfDays = (days: readonly { value: ScheduleEvent }[]): string => onOf(days.map((d) => weekdayOf(d.value.start)));
const timesOf = (days: readonly { value: ScheduleEvent }[]): number | undefined =>
  days.some((d) => d.value.count === undefined) ? undefined : days.reduce((n, d) => n + (d.value.count ?? 0), 0);
const withTimes = (e: ScheduleEvent, count: number | undefined): ScheduleEvent => { const { count: _count, ...rest } = e; return count === undefined ? rest : { ...rest, count }; };
/** The event as its form shows it: from its first date on, with the times of all its days together. */
export const asOne = (days: readonly DayKept[], first: ScheduleEvent): ScheduleEvent => withTimes(first, timesOf(days));

/** The dates taken out of a day of the event, once its time at `was` is at `is`: on the clock it keeps that can be the day before or after. */
const outAt = (e: ScheduleEvent, was: number, is: number): string[] | undefined => {
  const turn = daysTurned(e, was, is);
  return turn === 0 ? e.skipped : e.skipped?.map((key) => { const day = dayFromKey(key); return day === null ? key : dayKey(addDays(day, turn)); });
};
const withSkipped = (e: ScheduleEvent, skipped: string[] | undefined): ScheduleEvent => { const { skipped: _skipped, ...rest } = e; return skipped?.length ? { ...rest, skipped } : rest; };

/**
 * "Every time": what to write so that the event is `edited` on the weekdays `on`. `edited` starts on the form's date. A day that stays
 * keeps its id, its first date and the dates taken out of it; a day that is new is added and one that is gone is deleted. When a day
 * comes in place of another, the event that was on the old one moves, so what is kept beside it (its notes, whose turn it is) goes along.
 */
export function changeDays(days: readonly DayKept[], edited: ScheduleEvent, on: string, weekStart: WeekStart, taken: (id: string) => boolean): Change[] {
  const [first] = days;
  if (!first) return [];
  const was = asOne(days, first.value);
  const stays = dayKey(edited.start) === dayKey(first.value.start) && edited.repeat === "weekly" && (edited.every ?? 1) === (was.every ?? 1);
  const every = stays && onOf([...daysIn(on), weekdayOf(edited.start)]) === onOfDays(days);
  const next = perWeekday(edited, on, weekStart);
  const left = [...days], take = (d: DayKept | undefined) => { if (d) left.splice(left.indexOf(d), 1); return d; };
  const placed = next.map((value) => ({ value, of: value.repeat === "weekly" ? take(left.find((d) => weekdayOf(d.value.start) === weekdayOf(value.start))) : take(left[0]) }));
  // "Every day" and "Every weekday" are one event: a date that was taken out on any of its days stays out.
  const out = edited.repeat !== "weekly" || next[0]?.repeat !== "weekly" ? [...new Set(days.flatMap((d) => outAt(d.value, d.value.start, edited.start) ?? []))].sort() : null;
  const changes: Change[] = [], isNew: ScheduleEvent[] = [];
  for (const { value, of } of placed) {
    const day = of ?? take(left[0]);
    if (!day) { isNew.push(withSkipped(value, undefined)); continue; }
    const at = stays && of && value.repeat === "weekly" ? daysOn(edited, daysBetween(edited.start, of.value.start)) : { start: value.start, end: value.end };
    const count = every && edited.count === was.count ? day.value.count : value.count;
    const after = withTimes(withSkipped({ ...value, ...at }, out ?? (of ? outAt(of.value, of.value.start, at.start) : undefined)), count);
    // Its first date comes after the new last one, so nothing of it is left.
    if (after.until && dayKeyOn(after, after.start) > after.until) { left.push(day); continue; }
    if (!same(after, day.value)) changes.push({ id: day.id, before: day.value, after, ifSeq: day.seq });
  }
  const ids = idsFor(first.id, [first.value, ...isNew], taken).slice(1);
  for (const [i, value] of isNew.entries()) changes.push({ id: ids[i] ?? crypto.randomUUID(), before: null, after: value, ifSeq: 0 });
  for (const d of left) changes.push({ id: d.id, before: d.value, after: null, ifSeq: d.seq });
  return changes;
}

/** A weekday of an event cut in two at a date: what stays before it (null when nothing does), and how many times are left after it. */
interface Cut { day: DayKept; /** Its first date from there on. */ next: number; rest: ScheduleEvent | null; left: number | undefined }
function cutAt(days: readonly DayKept[], from: string): Cut[] {
  const at = dayFromKey(from);
  return at === null ? [] : days.flatMap((day) => {
    const k = firstIndexFrom(day.value, at), next = nthDay(day.value, k), last = lastDay(day.value);
    // Over by then: nothing of it is later.
    if (last !== null && next > last) return [];
    return [{ day, next, rest: endBefore(day.value, dayKey(next)), left: day.value.count === undefined ? undefined : day.value.count - k }];
  });
}

/** Whether a day of the event has a date before `from`, so that "This and later" is another thing than every time. */
export const hasBefore = (days: readonly DayKept[], from: string): boolean => {
  const cut = cutAt(days, from);
  return cut.length < days.length || cut.some((c) => c.rest !== null);
};
/** How many times are left from `from` on, over all its days. */
export const timesLeft = (days: readonly DayKept[], from: string): number | undefined => {
  const cut = cutAt(days, from);
  return cut.some((c) => c.left === undefined) ? undefined : cut.reduce((n, c) => n + (c.left ?? 0), 0);
};

const endDay = ({ day, rest }: Cut): Change => ({ id: day.id, before: day.value, after: rest, ifSeq: day.seq });
/** "This and later" for a delete: every day of the event ends before `from`. */
export const deleteLater = (days: readonly DayKept[], from: string): Change[] => cutAt(days, from).map(endDay);
export const deleteAll = (days: readonly DayKept[]): Change[] => days.map((d) => ({ id: d.id, before: d.value, after: null, ifSeq: d.seq }));

/** The event from the opened date on as its form shows it before anything is changed: null when it cannot start there. */
export function laterAsOne(days: readonly DayKept[], opened: ScheduleEvent, at: Span): ScheduleEvent | null {
  const from = fromDate(opened, at);
  return from && withTimes(from, timesLeft(days, dayKeyOn(opened, at.start)));
}

/**
 * "This and later" for a change: every day ends before `from`, and `edited` goes on from there as an event of its own, `id` its first.
 * `moved` says which event each old one goes on as, for what is kept beside it.
 */
export function changeLater(days: readonly DayKept[], from: string, edited: ScheduleEvent, on: string, weekStart: WeekStart, id: string): { changes: Change[]; moved: { from: DayKept; at: number; to: string }[] } {
  const cuts = cutAt(days, from), values = perWeekday(edited, on, weekStart), ids = idsFor(id, values, () => false);
  const later = (e: ScheduleEvent): ScheduleEvent => withSkipped(e, e.skipped?.filter((d) => d > from));
  const daysOut = (list: Cut[], is: number) => [...new Set(list.flatMap((c) => outAt(later(c.day.value), timeOn(c.day.value, c.next).start, is) ?? []))].sort();
  const ofDay = (v: ScheduleEvent) => cuts.find((c) => weekdayOf(c.day.value.start) === weekdayOf(v.start));
  const added = values.map((value, i): Change => {
    const was = ofDay(value);
    return { id: ids[i] ?? id, before: null, after: withSkipped(value, value.repeat === "weekly" ? was && daysOut([was], value.start) : daysOut(cuts, value.start)), ifSeq: 0 };
  });
  return {
    changes: [...cuts.map(endDay), ...added],
    moved: cuts.map((c) => { const i = values.findIndex((v) => ofDay(v) === c); return { from: c.day, at: timeOn(c.day.value, c.next).start, to: ids[Math.max(0, i)] ?? id }; }),
  };
}
