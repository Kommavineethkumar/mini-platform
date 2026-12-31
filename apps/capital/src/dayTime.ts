// Today in clock order: which hours are taken, where the free time between them is, and where now stands. Every hour Capital
// plans is sixty minutes from its start. Pure: minutes since midnight in and out; the caller says what time it is.
import type { WorkingDays } from "@mini/kit";
import type { Row } from "./core";
import { type Busy, folded } from "./day/around";
import { addDays, clockWord } from "./planTimes";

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

/** The hours of one day in clock order. One without a readable start time comes last. */
export function dayHours(hours: readonly Row[], day: string): Row[] {
  return hours.filter(h => h.date === day).sort((a, b) => (toMinutes(a.startTime) ?? DAY) - (toMinutes(b.startTime) ?? DAY));
}

/** When the hours of a day start, in order. */
export function takenStarts(hours: readonly Row[], day: string): number[] {
  return dayHours(hours, day).map(h => toMinutes(h.startTime)).filter((m): m is number => m !== null);
}

/** The hour a new one at `time` would lie on top of, if any; the earliest when it touches two. One late the day before goes on past midnight. */
export function hourAt(hours: readonly Row[], day: string, time: string, except?: string): Row | null {
  const start = toMinutes(time);
  if (start === null) return null;
  const on = (n: number) => dayHours(hours, n ? addDays(day, n) : day).find(h => { const t = h.id === except ? null : toMinutes(h.startTime); return t !== null && Math.abs(t + n * DAY - start) < HOUR; });
  return (start < HOUR ? on(-1) : undefined) ?? on(0) ?? (start > DAY - HOUR ? on(1) : undefined) ?? null;
}

export interface Gap { start: number; end: number }

/** The stretches worked on a day: the common hours, or the person's own with lunch between two of them. None on a day off. */
export type Work = readonly Gap[];
export const COMMON_WORK: Work = [{ start: WORK_START, end: WORK_END }];
/** The day's stretches as Schedule has them ("My working hours", Labs), or the common hours when nothing is known of the day. */
export const workOn = (known: WorkingDays, day: string): Work => known.get(day)?.parts.map(p => ({ start: p.from, end: p.to })) ?? COMMON_WORK;

/** The stretches of at least an hour with nothing planned, between `from` and `to`; `busy` is what else takes time. */
export function freeGaps(taken: readonly number[], from: number, to: number, busy: readonly Gap[] = []): Gap[] {
  const out: Gap[] = [];
  let at = Math.max(0, from);
  for (const { start, end } of [...taken.map(t => ({ start: t, end: t + HOUR })), ...busy].sort((a, b) => a.start - b.start)) {
    if (start - at >= HOUR && at < to) out.push({ start: at, end: Math.min(start, to) });
    at = Math.max(at, end);
  }
  if (to - at >= HOUR) out.push({ start: at, end: to });
  return out.filter(g => g.end - g.start >= HOUR);
}

/** "2 free hours", "1 free hour", or "1 and a half free hours" when half of one is over; smaller ends are left out. */
export function freeWords(gap: Gap): string {
  const whole = Math.floor((gap.end - gap.start) / HOUR), half = (gap.end - gap.start) % HOUR >= 30;
  return half ? `${whole}½ free hours` : `${whole} free ${whole === 1 ? "hour" : "hours"}`;
}

/** Minutes since midnight as this device writes a time: "2:00 PM". */
export const clockAt = (min: number): string => clockWord(toTime(min));
/** "12:00 PM – 2:00 PM". */
export const rangeWords = (gap: Gap): string => `${clockAt(gap.start)} – ${clockAt(gap.end)}`;

export type TimelineRow = { kind: "hour"; hour: Row; now: boolean } | { kind: "gap"; gap: Gap } | { kind: "now" } | { kind: "event"; event: Busy; over: boolean } | { kind: "more"; count: number };

/**
 * Today as it is drawn: every hour in clock order, the free time still ahead between them (working hours, and further when an
 * hour is planned outside them), and a line for now between what is behind and what is to come, where no hour is running.
 * `events` (day/around.ts) stand between the hours and cut the free time; past the first few they fold into one line, unless `all`.
 */
export function timeline(hours: readonly Row[], day: string, now: number, events: readonly Busy[] = [], all = false, work: Work = COMMON_WORK): TimelineRow[] {
  const rows = dayHours(hours, day);
  const taken = takenStarts(hours, day);
  if (rows.length === 0 && events.length === 0) return [];
  const { shown, more } = folded(events, now);
  const next = Math.ceil(now / HOUR) * HOUR;
  // Free time starts at the next full hour, or where a running hour ends when that is sooner.
  const running = taken.filter(t => t <= now && t + HOUR > now).map(t => t + HOUR);
  const from = Math.min(next, ...running);
  // The first stretch reaches back to an hour planned before it, and the last one on to an hour planned after it. On a day off
  // there is only what lies between the hours that are planned all the same.
  const parts = work.length > 0 ? work : [{ start: DAY, end: 0 }];
  const gaps = parts.flatMap((p, i) => freeGaps(taken, Math.max(from, i === 0 ? Math.min(p.start, taken[0] ?? DAY) : p.start), i === parts.length - 1 ? Math.max(p.end, taken[taken.length - 1] ?? 0) : p.end, events));
  const live = new Set(rows.filter(h => { const t = toMinutes(h.startTime); return h.status === "planned" && t !== null && t <= now && now < t + HOUR; }).map(h => h.id));
  const placed: { at: number; order: number; row: TimelineRow }[] = [
    ...rows.map(hour => ({ at: toMinutes(hour.startTime) ?? DAY, order: 1, row: { kind: "hour", hour, now: live.has(hour.id) } as const })),
    ...gaps.map(gap => ({ at: gap.start, order: 2, row: { kind: "gap", gap } as const })),
    ...(all ? events : shown).map(event => ({ at: event.start, order: 1, row: { kind: "event", event, over: event.end <= now } as const })),
  ];
  if (live.size === 0) placed.push({ at: now, order: 0, row: { kind: "now" } });
  return placed.sort((a, b) => a.at - b.at || a.order - b.order).map(p => p.row)
    .filter((row, i, list) => row.kind !== "now" || (i > 0 && i < list.length - 1))
    .concat(more ? [{ kind: "more", count: more }] : []);
}
