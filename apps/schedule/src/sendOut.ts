// An event on its way to another app: "Send to…" (the intent `share.text`). Pure. Who is on the event is left out: the person
// chose to send what it is about, not the list of people.
import { addDays, dayFromKey, dayKey, expandEvents, isJoinLink, rangeLabel, repeatSaid, type ScheduleEvent, type Span } from "./model";
import type { Carry } from "@mini/sdk/carry";
import type { Back } from "./origin";
import { daysOf, isWholeDays, lastDayOf } from "./wholeDays";

/** "Monday, December 28, 2026, 10:00 – 11:00", and through which day when it does not end on the one it starts on. */
export function whenWords(v: Span, hour12: boolean): string {
  const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  if (isWholeDays(v)) return daysOf(v) === 1 ? `${day(v.start)}, all day` : `${day(v.start)} to ${day(lastDayOf(v))}`;
  const last = v.end > v.start ? v.end - 1 : v.end;
  return `${day(v.start)}, ${rangeLabel(v.start, v.end, hour12)}${dayKey(last) === dayKey(v.start) ? "" : ` (ends ${day(last)})`}`;
}

/** The most events a day's list takes along. */
const CARRY_EVENTS = 20;
/** "Take this with me" (`@mini/sdk/carry`): the open event, else what is still to come today, or tomorrow's when today is over. */
export function carrySchedule(o: { open: { id: string; day: string; value: ScheduleEvent } | null; ahead: readonly { day: string; value: ScheduleEvent }[]; now: number; hour12: boolean }): Carry | null {
  if (o.open) return { intent: "share.text", data: { title: o.open.value.title, text: eventText(onDay(o.open.value, o.open.day), o.hour12), back: eventBack(o.open.id, o.open.day) } };
  const left = o.ahead.filter((e) => e.value.end > o.now), day = left[0]?.day, list = left.filter((e) => e.day === day).slice(0, CARRY_EVENTS);
  if (!day || !list.length) return null;
  const at = dayFromKey(day) ?? o.now, words = day === dayKey(o.now) ? "Today" : new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const text = list.map((e) => `${isWholeDays(e.value) ? "All day" : rangeLabel(e.value.start, e.value.end, o.hour12)}  ${e.value.title}${isJoinLink(e.value.link) ? `\n${e.value.link}` : ""}`).join("\n");
  return { intent: "share.text", data: { title: words, text, back: { view: "main", params: {} } } };
}

/** The view params that open this event again in Schedule, on that day (openAt.ts). */
export const eventBack = (eventId: string, day: string): Back => ({ view: "main", params: { eventId, day } });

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
