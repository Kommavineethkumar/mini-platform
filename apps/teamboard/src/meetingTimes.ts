// When the meetings on a task are: what Board asks Schedule (`schedule.task.events.v1`), how it reads the answer, and the words.
// A link keeps no time, only the way back, so what is said here is what Schedule said last and never an old copy. Pure;
// MeetingDue.tsx asks, AnyLinks.tsx and MeetingDue.tsx draw.
import { daysUntil } from "./core";
import { dayLabel } from "./plan";
import { eventOf, isPrivate } from "./privateWork";
import type { AnyLink } from "./privateWork";
import { clockWords, dayWord, localeHour12, slotOf, type Slot } from "./taskTime";

export const WHEN_ACTION = "schedule.task.events.v1";

/** Its next date, or its last when none is ahead. */
export interface Meeting extends Slot { title: string; repeats: boolean }
/** By the link's key. A link that is not in it: Schedule did not say, so nothing is said about its time. */
export type MeetingTimes = ReadonlyMap<string, Meeting | "gone">;
export const NO_TIMES: MeetingTimes = new Map();

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});
/** The ids to ask about, once each. */
export const meetingIds = (links: readonly AnyLink[]): string[] => [...new Set(links.flatMap((l) => eventOf(l) ?? []))];

/**
 * Schedule's answer for these links. An event is only called gone when this device's copy of the schedule goes on to after it was
 * linked: before that it may be one that has not arrived here yet, and then the link just has no time. Nor is the event of a link that
 * only this person sees: Schedule says the same of an Only me event here as of one that is not there.
 */
export function readMeetings(out: unknown, links: readonly AnyLink[]): MeetingTimes {
  const { events, asOf } = rec(out);
  const said = new Map((Array.isArray(events) ? events : []).map(rec).map((e) => [e.id, e] as const));
  const times = new Map<string, Meeting | "gone">();
  for (const l of links) {
    const e = said.get(eventOf(l) ?? undefined);
    if (!e) continue;
    const slot = slotOf(e), title = typeof e.title === "string" ? e.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    if (slot) times.set(l.key, { ...slot, title: title || l.title, repeats: e.repeats === true });
    else if (e.gone === true && !isPrivate(l) && typeof asOf === "number" && asOf >= l.at) times.set(l.key, "gone");
  }
  return times;
}

/** The link as it is now: under the event's own title, and opening on the day it is on. What is kept stays as it is. */
export function linkNow(l: AnyLink, times: MeetingTimes): AnyLink {
  const m = times.get(l.key);
  const eventId = eventOf(l);
  if (!m || m === "gone" || eventId === null) return l;
  const params = { eventId, day: m.day };
  return isPrivate(l) ? { ...l, title: m.title, back: { ...l.back, params } } : { ...l, title: m.title, back: params };
}

// ------------------------------------------------------------------ words

const midnight = (at: number): boolean => { const d = new Date(at); return d.getHours() === 0 && d.getMinutes() === 0; };
const dayOf = (at: number): string => { const d = new Date(at); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
/** "2 – 3 PM", "2 – 3:30 PM", "14:00 – 15:00". */
const short = (clock: string): string => (localeHour12() ? clock.replace(/:00/g, "") : clock);

/** "Thu 2 – 3 PM", "Fri, Jan 9, 9 AM" for one that ends on another day, "Thu" or "Thu – Sat" for whole days, "Was Tue, Dec 22" once over. */
export function whenWords(m: Slot, today: string, now: number): string {
  const word = (day: string) => dayWord(day, today).replace(/,$/, "");
  if (m.end <= now) {
    const away = daysUntil(m.day, today);
    if (away === 0 || away === -1) return away ? "Was yesterday" : "Was today";
    return `Was ${dayLabel(m.day, { weekday: "short", month: "short", day: "numeric", ...(m.day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })}`;
  }
  const last = dayOf(m.end - 1);
  if (m.day < today) return "On now";
  if (midnight(m.start) && midnight(m.end)) return last === m.day ? word(m.day) : `${word(m.day)} – ${word(last)}`;
  return `${dayWord(m.day, today)} ${short(last === m.day ? clockWords(m) : clockWords({ ...m, end: m.start }))}`;
}

/** What stands beside a link's title: when it is, that it is gone, or the app's name when there is nothing more to say. */
export function whenSaid(at: Meeting | "gone" | undefined, app: string, today: string, now: number): string {
  if (!at) return app;
  return at === "gone" ? "No longer on the schedule" : `${whenWords(at, today, now)}${at.repeats ? " · repeats" : ""}`;
}

/** The soonest meeting still ahead, when the task is due before its day or on it: its title, and the rest of the line. */
export function dueSaid(times: MeetingTimes, due: string, today: string, now: number): { title: string; said: string } | null {
  const next = [...times.values()].filter((m): m is Meeting => m !== "gone" && m.end > now).sort((a, b) => a.start - b.start)[0];
  if (!next || daysUntil(due, today) === null || due > next.day) return null;
  return { title: next.title, said: due === next.day ? "is on the day it is due" : "is after the due date" };
}
