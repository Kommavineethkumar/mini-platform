// "Block out my week": a few common blocks of a working week, chosen together, shown on the grid before anything is written, and
// added in one go as ordinary events: every week, or this week alone. Pure: WeekBlocksPanel.tsx draws the choice and App.tsx
// writes it, where the River's planned blocks go (never where others see it).
import { addDays, atMinute, dayKey, eventProblem, expandEvents, isWeekend, rangeLabel, startOfDay, type EventKind, type Person, type ScheduleEvent, type Span } from "./model";

interface BlockKind {
  id: string;
  title: string;
  kind: EventKind;
  /** Minutes after midnight. */
  from: number;
  to: number;
  /** The one weekday it is on (0 is Sunday), or every weekday. */
  weekday?: number;
  /** Ticked when the panel opens. */
  first: boolean;
  /** When it is, in words, before its times. */
  when: string;
}
const at = (h: number, m = 0) => h * 60 + m;

export const WEEK_BLOCKS: readonly BlockKind[] = [
  { id: "focus", title: "Focus time", kind: "build", from: at(9), to: at(11), first: true, when: "Weekday mornings" },
  { id: "lunch", title: "Lunch", kind: "meeting", from: at(12, 30), to: at(13, 30), first: true, when: "Weekdays" },
  { id: "review", title: "Weekly review", kind: "review", from: at(16), to: at(16, 30), weekday: 5, first: true, when: "Fridays" },
  { id: "plan", title: "Plan the week", kind: "review", from: at(8, 30), to: at(9), weekday: 1, first: false, when: "Mondays" },
];

export interface BlocksChoice { ids: readonly string[]; weekly: boolean }
/** What the panel opens with. A block that is on the schedule already by its name (`have`) is not ticked again. */
export const firstChoice = (have: ReadonlySet<string> = new Set()): BlocksChoice => ({ ids: WEEK_BLOCKS.filter((b) => b.first && !have.has(b.title)).map((b) => b.id), weekly: true });
export const ticked = (c: BlocksChoice, id: string, on: boolean): BlocksChoice => ({ ...c, ids: WEEK_BLOCKS.map((b) => b.id).filter((x) => (x === id ? on : c.ids.includes(x))) });

export const blockTimes = (b: BlockKind, day: number, hour12: boolean): string => rangeLabel(atMinute(day, b.from), atMinute(day, b.to), hour12);

/** The days a block is on from today to the same weekday again, whose time has not come yet. */
function daysOf(b: BlockKind, now: number): number[] {
  const today = startOfDay(now);
  return Array.from({ length: 8 }, (_, i) => addDays(today, i))
    .filter((d) => (b.weekday === undefined ? !isWeekend(d) : new Date(d).getDay() === b.weekday) && atMinute(d, b.from) > now);
}

/**
 * The events a choice becomes. Every week: one series a block, from the next time it comes round. This week alone: one event a day,
 * to the end of the working week (the next one, once this one is over). A time the clocks skip that day is left out.
 */
export function blockEvents(c: BlocksChoice, me: Person, now: number): ScheduleEvent[] {
  const today = startOfDay(now), dow = new Date(today).getDay();
  // Saturday and Sunday look at the week that is coming; so does Friday evening, by itself, as nothing of this one is left.
  const lastDay = addDays(today, dow === 6 ? 6 : 5 - dow);
  const chosen = WEEK_BLOCKS.filter((b) => c.ids.includes(b.id));
  const until = chosen.some((b) => daysOf(b, now).some((d) => d <= lastDay)) ? lastDay : addDays(lastDay, 7);
  return chosen.flatMap((b) => {
    const days = daysOf(b, now);
    return (c.weekly ? days.slice(0, 1) : days.filter((d) => d <= until)).map((d): ScheduleEvent => ({
      title: b.title, kind: b.kind, start: atMinute(d, b.from), end: atMinute(d, b.to), host: me, attendees: [],
      ...(c.weekly ? { repeat: b.weekday === undefined ? "weekdays" as const : "weekly" as const } : {}),
    }));
  }).filter((e) => eventProblem(e) === null);
}

export interface Ghost extends Span { id: string; title: string }
/** Where those events would be on the days shown. */
export const ghostsOf = (events: readonly ScheduleEvent[], days: readonly number[]): Ghost[] => {
  const first = days[0], last = days[days.length - 1];
  if (first === undefined || last === undefined) return [];
  return expandEvents(events.map((value, i) => ({ id: String(i), value, private: true, readOnly: true })), { start: first, end: addDays(last, 1) })
    .map((o) => ({ id: `${o.eventId}@${dayKey(o.value.start)}`, title: o.value.title, start: o.value.start, end: o.value.end }));
};

/** "Focus time, Lunch and Weekly review". */
export function namesSaid(events: readonly ScheduleEvent[]): string {
  const names = [...new Set(events.map((e) => e.title))];
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

