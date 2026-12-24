// The clock side of a day in Capital: which hours are taken, which are free, and how a time is written. Every hour Capital
// plans is sixty minutes from its start. Pure: minutes since midnight in, minutes out; the caller says what time it is.
import type { Row } from "./core";
import { dayOf } from "./todayGlanceModel";

export const HOUR = 60, DAY = 24 * HOUR;
/** The hours Mini counts as working hours: 8 AM to 6 PM, as Schedule does. */
export const WORK_START = 8 * HOUR, WORK_END = 18 * HOUR;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** "09:30" as minutes since midnight, or null when it is not a time. */
export function toMinutes(time: unknown): number | null {
  const m = typeof time === "string" ? TIME.exec(time) : null;
  return m ? Number(m[1]) * HOUR + Number(m[2]) : null;
}
/** Minutes since midnight as "09:30". */
export const toTime = (min: number): string => `${pad(Math.floor(min / HOUR))}:${pad(min % HOUR)}`;
/** The minutes since midnight of a moment, on this computer's clock. */
export const minutesOf = (d: Date): number => d.getHours() * HOUR + d.getMinutes();

/** The day `n` days from `day` (YYYY-MM-DD). Calendar days, so a clock change does not shift it. */
export function addDays(day: string, n: number): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return dayOf(new Date(y, m - 1, d + n));
}

// Some engines put narrow or thin spaces into a time; an ordinary one reads the same and can be searched for.
const plain = (s: string) => s.replace(/[\u2009\u202f\u00a0]/g, " ");
const at = (min: number) => new Date(2000, 0, 1, Math.floor(min / HOUR), min % HOUR);
const FORMAT: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/** "3:00 PM", or "15:00" where that is how a time is written. */
export const clock = (min: number): string => plain(at(min).toLocaleTimeString([], FORMAT));
/** The start time of an hour as the person writes times; one that is not a time shows as it is. */
export function clockOf(time: unknown): string {
  const min = toMinutes(time);
  return min === null ? String(time ?? "") : clock(min);
}
/** "1:00 – 3:00 PM". */
export function clockRange(from: number, to: number): string {
  if (to < DAY) try { return plain(new Intl.DateTimeFormat(undefined, FORMAT).formatRange(at(from), at(to))); } catch { /* an older engine */ }
  return `${clock(from)} – ${clock(to % DAY)}`;
}

/** The hours of one day in clock order. One without a readable start time comes last. */
export function dayHours(hours: readonly Row[], day: string): Row[] {
  return hours.filter(h => h.date === day).sort((a, b) => (toMinutes(a.startTime) ?? DAY) - (toMinutes(b.startTime) ?? DAY));
}

/** When the hours of a day start, in order. `except` leaves one out: the hour being moved does not stand in its own way. */
export function takenStarts(hours: readonly Row[], day: string, except?: string): number[] {
  return dayHours(hours, day).filter(h => h.id !== except).map(h => toMinutes(h.startTime)).filter((m): m is number => m !== null);
}

const clear = (start: number, taken: readonly number[]) => taken.every(t => Math.abs(t - start) >= HOUR);

/**
 * The next hour nobody planned anything in, at or after `from`: the next full hour, or the end of an hour already planned
 * when that comes first, so a day of half past nine, half past ten goes on that way. Null when the day has none left.
 */
export function nextFree(taken: readonly number[], from: number): number | null {
  const tries = [...taken.map(t => t + HOUR).filter(t => t >= from)];
  for (let t = Math.ceil(from / HOUR) * HOUR; t < DAY; t += HOUR) tries.push(t);
  return tries.sort((a, b) => a - b).find(t => t + HOUR <= DAY && clear(t, taken)) ?? null;
}

/** The hour a new one at `time` would lie on top of, if any; the earliest when it touches two. */
export function hourAt(hours: readonly Row[], day: string, time: string, except?: string): Row | null {
  const start = toMinutes(time);
  if (start === null) return null;
  return dayHours(hours, day).find(h => { const t = h.id === except ? null : toMinutes(h.startTime); return t !== null && Math.abs(t - start) < HOUR; }) ?? null;
}

export interface Gap { start: number; end: number }

/** The stretches of at least an hour with nothing planned, between `from` and `to`. */
export function freeGaps(taken: readonly number[], from: number, to: number): Gap[] {
  const out: Gap[] = [];
  let at = Math.max(0, from);
  for (const t of [...taken].sort((a, b) => a - b)) {
    if (t - at >= HOUR && at < to) out.push({ start: at, end: Math.min(t, to) });
    at = Math.max(at, t + HOUR);
  }
  if (to - at >= HOUR) out.push({ start: at, end: to });
  return out.filter(g => g.end - g.start >= HOUR);
}

/** "2 free hours", "1 free hour", or "1 and a half free hours" when half of one is over; smaller ends are left out. */
export function freeWords(gap: Gap): string {
  const whole = Math.floor((gap.end - gap.start) / HOUR), half = (gap.end - gap.start) % HOUR >= 30;
  return half ? `${whole}½ free hours` : `${whole} free ${whole === 1 ? "hour" : "hours"}`;
}

export type TimelineRow = { kind: "hour"; hour: Row; now: boolean } | { kind: "gap"; gap: Gap } | { kind: "now" };

/**
 * Today as it is drawn: every hour in clock order, the free time still ahead between them (working hours, and further when an
 * hour is planned outside them), and a line for now where no hour is running.
 */
export function timeline(hours: readonly Row[], day: string, now: number): TimelineRow[] {
  const rows = dayHours(hours, day);
  const taken = takenStarts(hours, day);
  if (rows.length === 0) return [];
  const next = Math.ceil(now / HOUR) * HOUR;
  // Free time starts at the next full hour, or where a running hour ends when that is sooner.
  const running = taken.filter(t => t <= now && t + HOUR > now).map(t => t + HOUR);
  const from = Math.max(Math.min(next, ...running), Math.min(WORK_START, taken[0] ?? WORK_START));
  const gaps = freeGaps(taken, from, Math.max(WORK_END, taken[taken.length - 1] ?? 0));
  const live = new Set(rows.filter(h => { const t = toMinutes(h.startTime); return h.status === "planned" && t !== null && t <= now && now < t + HOUR; }).map(h => h.id));
  const placed: { at: number; order: number; row: TimelineRow }[] = [
    ...rows.map(hour => ({ at: toMinutes(hour.startTime) ?? DAY, order: 1, row: { kind: "hour", hour, now: live.has(hour.id) } as const })),
    ...gaps.map(gap => ({ at: gap.start, order: 2, row: { kind: "gap", gap } as const })),
  ];
  if (live.size === 0) placed.push({ at: now, order: 0, row: { kind: "now" } });
  return placed.sort((a, b) => a.at - b.at || a.order - b.order).map(p => p.row);
}

/** Where the next new hour starts by itself. */
export interface NextStart { date: string; time: string }

/**
 * The start the plan form offers: the next free hour of `date`, or of today when the person chose no date. `after` is the hour
 * planned last from the form (its day and the minute it ends), so planning one moves on to the next. When today has no hour
 * left it is tomorrow's first free working hour.
 */
export function nextStart(hours: readonly Row[], date: string | null, now: Date, after: { date: string; end: number } | null): NextStart {
  const today = dayOf(now), day = date || today;
  const taken = takenStarts(hours, day);
  const from = day === today ? minutesOf(now) : WORK_START;
  // Only while that hour is still there: once it is undone its time is free again.
  const on = after?.date === day && taken.includes(after.end - HOUR) ? Math.max(after.end, from) : from;
  const free = nextFree(taken, on) ?? nextFree(taken, from);
  if (free !== null) return { date: day, time: toTime(free) };
  if (date) return { date, time: toTime(DAY - HOUR) };
  const tomorrow = addDays(today, 1);
  return { date: tomorrow, time: toTime(nextFree(takenStarts(hours, tomorrow), WORK_START) ?? WORK_START) };
}
