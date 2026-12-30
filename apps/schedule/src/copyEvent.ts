// An event as the start of a new one: the Duplicate button of the event form.
import { dateInput, type Draft, type Visibility } from "./form";
import { addDays, atMinute, dayOn, indexOfDay, minuteOfDay, startOfDay, type Person, type ScheduleEvent } from "./model";

/** Which day a copy starts on: the same weekday of the next week still to come, or for a series the next day it is not on itself. */
function copyDay(series: ScheduleEvent | null, opened: number, today: number): number {
  const step = series ? 1 : 7;
  let day = addDays(opened, step);
  while (day < today) day = addDays(day, step);
  if (!series) return day;
  for (let i = 0; i < 14; i++) if (indexOfDay(series, dayOn(series, atMinute(addDays(day, i), minuteOfDay(series.start)))) === null) return addDays(day, i);
  return day;
}

/**
 * A new event like the one in the form: the same times, people, link and notes, on another day. It never repeats by itself.
 * Whoever hosted the old one (`from`, opened on `day`) comes along as a guest.
 */
export function copyDraft(draft: Draft, o: { from: ScheduleEvent; day: number; now: number; me: Person; visibility: Visibility }): Draft {
  const { from, me } = o;
  const day = copyDay((from.repeat ?? "none") === "none" ? null : from, startOfDay(o.day), startOfDay(o.now));
  const people = from.host.id === me.id ? draft.people : [from.host.name, draft.people.trim()].filter(Boolean).join(", ");
  return { ...draft, date: dateInput(day), people, repeat: "none", on: undefined, every: "1", until: "", count: "", visibility: o.visibility };
}
