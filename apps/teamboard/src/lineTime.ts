// The time of one line as a task (Labs, lineRead.ts): what Board asks Schedule about it and how the answers are read. Pure.
//
// Whether the time is taken is read from `schedule.events.list.v1`, the list every app gets: a team's event has its title there,
// and an Only me event is a busy time with no name, so that is all the line says of it.
import type { WorkingDays } from "@mini/kit/src/workingDays";
import { startClock, type Slot } from "@mini/kit/src/planTimeModel";
import { atMinute, dayFromKey, dayKey } from "../../schedule/src/model";
import { slotOf } from "./taskTime";
import { COMMON_WORK } from "./todayPicks";

export const EVENTS = "schedule.events.list.v1";
const DAY_MS = 86_400_000, QUARTER = 15;

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

export const eventsAsk = (s: Slot) => ({ from: s.day, to: dayKey(s.end - 1), limit: 100 });

/** An event that takes the person's time, with its title when Schedule gave it. */
export interface Taken { start: number; end: number; title: string }
/** What takes this person's time in the answer, soonest first; null when Schedule could not say. */
export function takenTimes(out: unknown): Taken[] | null {
  const { events, problem } = rec(out);
  if (!Array.isArray(events) || problem !== undefined) return null;
  return events.flatMap((e): Taken[] => {
    const { title, busy, yours } = rec(e), at = slotOf(e);
    // What fills whole days is not a time of its own, and someone else's event takes none of this person's.
    if (!at || yours === false || at.end - at.start >= DAY_MS) return [];
    return [{ start: at.start, end: at.end, title: busy !== true && typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 120) : "" }];
  }).sort((a, b) => a.start - b.start);
}
const over = (t: Pick<Taken, "start" | "end">, start: number, end: number): boolean => t.start < end && t.end > start;
/** What is in the way of `s`: one with a name before one without. */
export function inTheWay(s: Slot, all: readonly Taken[]): Taken | null {
  const found = all.filter((t) => over(t, s.start, s.end));
  return found.find((t) => t.title) ?? found[0] ?? null;
}

/** A time as a slot on this device's clock. */
export function slotAt(start: number, end: number): Slot {
  const d = new Date(start), two = (n: number) => String(n).padStart(2, "0"), day = dayKey(start);
  return { day, stamp: `${day}T${two(d.getHours())}:${two(d.getMinutes())}`, start, end };
}

/** The next time that day with nothing on it, as long and inside the hours the person works; null when the day has none left. */
export function nextThatDay(s: Slot, all: readonly Taken[], hours: WorkingDays): Slot | null {
  const day = dayFromKey(s.day);
  if (day === null) return null;
  const own = hours.get(s.day), weekend = [0, 6].includes(new Date(day).getDay());
  const work = own ? own.parts : weekend ? [] : COMMON_WORK, long = s.end - s.start;
  for (const { from, to } of work) {
    let at = Math.max(s.start, atMinute(day, from));
    for (let i = 0; i <= all.length; i++) {
      const ends = all.filter((t) => over(t, at, at + long)).map((t) => t.end);
      if (!ends.length) break;
      const d = new Date(Math.max(...ends)), minute = d.getHours() * 60 + d.getMinutes();
      if (dayKey(d.getTime()) !== s.day) return null;
      at = atMinute(day, Math.ceil(minute / QUARTER) * QUARTER);
    }
    if (at + long <= atMinute(day, to)) return at > s.start ? slotAt(at, at + long) : null;
  }
  return null;
}

export const takenSaid = (s: Slot, t: Taken): string => `${startClock(s)} is taken ${t.title ? `by “${t.title}”` : "on your Schedule"}.`;

/** What came of setting the time of a new task aside. */
export type LinePlan = { slot: Slot; event: { id: string; version: number } } | { slot: Slot; why: string; /** It may still be added. */ waits?: true };
export function readPlan(slot: Slot, out: unknown, sorry: string): LinePlan {
  const { created, id, version, message } = rec(out);
  if (created === true && typeof id === "string" && typeof version === "number") return { slot, event: { id, version } };
  return { slot, why: typeof message === "string" && message ? message.slice(0, 160) : sorry };
}
