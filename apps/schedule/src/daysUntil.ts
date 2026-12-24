// The "Days until" widget: how many days are left until the next whole days on the schedule (a trip, a birthday, a day off).
// "Up next" lists the next hours, where a trip in twelve days never shows. Pure shaping, no DOM, no ctx.
import type { WidgetData } from "@mini/types";
import { MINUTE, addDays, daysBetween, expandEvents, startOfDay, type Occurrence, type Stored } from "./model";

const APP_ID = "dev.mini.schedule";
export const DAYS_ROWS = 6;
/** As far ahead as something that comes once a year. */
const AHEAD_DAYS = 366;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Whole days, from midnight to midnight (as a calendar file's all-day events are kept), once or once a year. A weekly day off is a habit, not something to count down to. */
function countsDown({ value: e }: Stored): boolean {
  const repeat = e.repeat ?? "none";
  return (repeat === "none" || repeat === "yearly") && startOfDay(e.start) === e.start && startOfDay(e.end) === e.end;
}

const daysLeft = (days: number): string => (days === 0 ? "Today" : days === 1 ? "Tomorrow" : `${days} days`);

const short = (d: Date): string => `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;
const shortWithMonth = (d: Date): string => `${short(d)} ${MONTHS[d.getMonth()]}`;
/** "Fri 8 Jan", "Fri 8 to Thu 14 Jan", with the year when it is not this one. No locale is assumed: the worker may not have one. */
function datesOf(o: Occurrence, now: number): string {
  const first = new Date(o.value.start), last = new Date(startOfDay(o.value.end - MINUTE));
  const year = last.getFullYear() === new Date(now).getFullYear() ? "" : ` ${last.getFullYear()}`;
  if (first.getTime() === last.getTime()) return `${shortWithMonth(first)}${year}`;
  return `${first.getMonth() === last.getMonth() ? short(first) : shortWithMonth(first)} to ${shortWithMonth(last)}${year}`;
}

/**
 * The soonest first. A title only this person can see is marked `private`, as in "Up next": while Mini is locked or shared its row
 * is a bar. The glance says only a number of days.
 */
export function daysUntilWidget(events: Stored[], now = Date.now()): WidgetData {
  const today = startOfDay(now), title = "Days until";
  const ahead = expandEvents(events.filter(countsDown), { start: today, end: addDays(today, AHEAD_DAYS) })
    .filter((o) => o.value.start >= today)
    .sort((a, b) => a.value.start - b.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1));
  const [next] = ahead;
  if (!next) return { kind: "empty", title, updatedAt: now, empty: { text: "No whole days ahead. An event from midnight to midnight, like a trip or a birthday, is counted down here." }, glance: { text: "Nothing ahead", icon: "cal" } };
  const days = daysBetween(today, next.value.start);
  // The figure over the list is the days left until the first one: it is what the smallest card is for.
  const figure = days ? { value: days, subtitle: days === 1 ? "day to go" : "days to go" } : { value: "Today", subtitle: shortWithMonth(new Date(today)) };
  return {
    kind: "list", title, updatedAt: now, ...figure, unit: "days", glance: { text: days > 1 ? `${days} days to go` : daysLeft(days), icon: "cal" },
    items: ahead.slice(0, DAYS_ROWS).map((o) => ({
      id: o.id, title: o.value.title, subtitle: datesOf(o, now), badge: daysLeft(daysBetween(today, o.value.start)), icon: "cal", private: o.private,
      open: { app: APP_ID, view: "main", params: { eventId: o.eventId, day: o.day } },
    })),
  };
}
