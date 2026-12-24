// An event on its way to another app: "Send to…" (the intent `share.text`). Pure. Who is on the event is left out: the person
// chose to send what it is about, not the list of people.
import { addDays, dayFromKey, dayKey, expandEvents, isJoinLink, rangeLabel, repeatSaid, type ScheduleEvent, type Span } from "./model";
import { taskLink, type TaskLink } from "@mini/sdk/taskLink";
import type { Back } from "./origin";
import { daysOf, isWholeDays, lastDayOf } from "./wholeDays";

/** "Monday, December 28, 2026, 10:00 – 11:00", and through which day when it does not end on the one it starts on. */
export function whenWords(v: Span, hour12: boolean): string {
  const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  if (isWholeDays(v)) return daysOf(v) === 1 ? `${day(v.start)}, all day` : `${day(v.start)} to ${day(lastDayOf(v))}`;
  const last = v.end > v.start ? v.end - 1 : v.end;
  return `${day(v.start)}, ${rangeLabel(v.start, v.end, hour12)}${dayKey(last) === dayKey(v.start) ? "" : ` (ends ${day(last)})`}`;
}

/** The view params that open this event again in Schedule, on that day (openAt.ts). */
export const eventBack = (eventId: string, day: string): Back => ({ view: "main", params: { eventId, day } });

export const DASHBOARD_APP = "dev.mini.dashboard";
/** "Count down to this": the Dashboard's own pin of an event (`share.text` with the way back), which it shows as a countdown and keeps to the event's time. */
export const countDownView = (v: ScheduleEvent, eventId: string, day: string, hour12: boolean) =>
  ({ app: DASHBOARD_APP, view: "main", params: { intent: "share.text", data: { title: v.title, text: eventText(v, hour12), back: eventBack(eventId, day) } } });

/** "Add to a task…": the event's title and the way back to it on that day. Board keeps such a link for this person alone, so an Only me event is fine. */
export const eventToTask = (title: string, eventId: string, day: string): TaskLink => taskLink(title, eventBack(eventId, day));

/** The event as words: when it is, how it repeats, where to join, and its notes. Its title goes beside them. */
export function eventText(v: ScheduleEvent, hour12: boolean): string {
  const repeats = repeatSaid(v);
  const top = [whenWords(v, hour12), repeats, isJoinLink(v.link) ? v.link : null].filter(Boolean).join("\n");
  return v.notes?.trim() ? `${top}\n\n${v.notes.trim()}` : top;
}

/** A series as it is on one day it happens; anything else as it is. */
export function onDay(value: ScheduleEvent, day: string): ScheduleEvent {
  const at = (value.repeat ?? "none") === "none" ? null : dayFromKey(day);
  if (at === null) return value;
  return expandEvents([{ id: "e", value, private: false, readOnly: false }], { start: at, end: addDays(at, 1) }).find((o) => o.day === day)?.value ?? value;
}
