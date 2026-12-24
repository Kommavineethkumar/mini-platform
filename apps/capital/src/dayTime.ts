// Today in clock order: which hours are taken, where the free time between them is, and where now stands. Every hour Capital
// plans is sixty minutes from its start. Pure: minutes since midnight in and out; the caller says what time it is.
import type { Row } from "./core";
import { type Busy, folded } from "./day/around";
import { clockWord } from "./planTimes";

export const HOUR = 60, DAY = 24 * HOUR;
export interface Gap { start: number; end: number }
/** The working hours of a day, in order, the break left out. */
export type Work = readonly Gap[];
/** What counts where Schedule does not say what this person's working hours are (workday.ts): 8 AM to 6 PM. */
export const USUAL_WORK: Work = [{ start: 8 * HOUR, end: 18 * HOUR }];
export const workStart = (work: Work): number => work[0]?.start ?? 0;
export const workEnd = (work: Work): number => work[work.length - 1]?.end ?? 0;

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

/** The hour a new one at `time` would lie on top of, if any; the earliest when it touches two. */
export function hourAt(hours: readonly Row[], day: string, time: string, except?: string): Row | null {
  const start = toMinutes(time);
  if (start === null) return null;
  return dayHours(hours, day).find(h => { const t = h.id === except ? null : toMinutes(h.startTime); return t !== null && Math.abs(t - start) < HOUR; }) ?? null;
}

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
export const clockAt = (min: number): string => (min === DAY ? "midnight" : clockWord(toTime(min)));
/** "12:00 PM – 2:00 PM". */
export const rangeWords = (gap: Gap): string => `${clockAt(gap.start)} – ${clockAt(gap.end)}`;

export type TimelineRow = { kind: "hour"; hour: Row; now: boolean } | { kind: "gap"; gap: Gap } | { kind: "now" } | { kind: "event"; event: Busy; over: boolean } | { kind: "more"; count: number };

/**
 * Today as it is drawn: every hour in clock order, the free time still ahead between them (working hours, and further when an
 * hour is planned outside them), and a line for now between what is behind and what is to come, where no hour is running.
 * `events` (day/around.ts) stand between the hours and cut the free time; past the first few they fold into one line, unless `all`.
 */
export function timeline(hours: readonly Row[], day: string, now: number, events: readonly Busy[] = [], all = false, work: Work = USUAL_WORK): TimelineRow[] {
  const rows = dayHours(hours, day);
  const taken = takenStarts(hours, day);
  if (rows.length === 0 && events.length === 0) return [];
  const { shown, more } = folded(events, now);
  const next = Math.ceil(now / HOUR) * HOUR;
  // Free time starts at the next full hour, or where a running hour ends when that is sooner.
  const running = taken.filter(t => t <= now && t + HOUR > now).map(t => t + HOUR);
  const from = Math.max(Math.min(next, ...running), Math.min(workStart(work), taken[0] ?? DAY));
  const latest = Math.max(workEnd(work), taken[taken.length - 1] ?? 0);
  const gaps = work.flatMap((p, i) => freeGaps(taken, i === 0 ? from : Math.max(from, p.start), i === work.length - 1 ? latest : p.end, events));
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
