// "Put on my schedule": one planned hour as an Only me event on the person's own Schedule. Pure: what Capital asks Schedule,
// how it reads the answers, what is remembered, and the words. useOnSchedule.ts sends the asks.
//
// Schedule marks such an event with the app and the task it is for (`about`, which any app may state for itself alone), and
// that is what makes a second press add nothing, an Undo possible, and the event findable again (`schedule.about.list.v1`).
// Here the task is the hour. Only the hour's intention, day and time leave Capital, on the person's press.
//
// What was put there is remembered beside the hours (LINKS_KEY) and never in them: an hour's record goes into backups and the
// CSV file, where an id of this device's Schedule means nothing. Schedule stays right about its own events: each look at the
// day asks it where they are now.
import type { Row } from "../core";
import { clockWord, dayInWords } from "../planTimes";
import { dayOf, hourStart } from "../todayGlanceModel";
import { clock, type DayEvent, HOUR_MS, line, localTime, rec } from "./read";

const CAPITAL = "dev.mini.capital";
export const SCHEDULE = "dev.mini.schedule";
export const CREATE_EVENT = "schedule.event.create.v1", UNDO_EVENT = "schedule.event.undo.v1", PUT_EVENTS = "schedule.about.list.v1";
export const NEEDED: readonly string[] = [CREATE_EVENT, UNDO_EVENT, PUT_EVENTS];

export const LINKS_KEY = "capital.onSchedule.v1";
/** Remembered this long after its time, and this many at most. */
const KEEP_MS = 40 * 86400000, MOST = 300;
/** How many hours one ask names (Schedule's own limit). */
export const MOST_ASKED = 100;

/** The event of an hour. `start` and `end` are where it stands now, in ms. */
export interface Link {
  eventId: string;
  /** What Schedule needs to take it back; missing when it did not say, and then it is only opened there. */
  version?: number;
  title: string; start: number; end: number;
  /** It was moved in Schedule since: it is changed there, not from here. */
  movedThere?: true;
}
/** By the hour's id. */
export type Links = Readonly<Record<string, Link>>;

/** What was remembered, checked, without what is long over. */
export function readLinks(value: unknown, now: number): Links {
  const kept = Object.entries(rec(rec(value)?.hours) ?? {}).flatMap(([id, x]): [string, Link][] => {
    const l = rec(x);
    if (!l || typeof l.eventId !== "string" || !l.eventId || typeof l.start !== "number" || typeof l.end !== "number" || !(l.end > l.start) || l.end < now - KEEP_MS) return [];
    return [[id, { eventId: l.eventId, title: line(l.title, 120), start: l.start, end: l.end, ...(typeof l.version === "number" ? { version: l.version } : {}), ...(l.movedThere === true ? { movedThere: true as const } : {}) }]];
  });
  return Object.fromEntries(kept.sort((a, b) => b[1].start - a[1].start).slice(0, MOST));
}
export const keptLinks = (links: Links) => ({ v: 1, hours: links });

/** The words and time an event has or gets. */
export interface Slot { title: string; start: number }
/** An hour as Schedule would hold it; null when its time is over or cannot be read, or it has no words. */
export function slotOf(hour: Row, now: number): Slot | null {
  const start = hourStart(hour), title = line(hour.intention, 120);
  return start !== null && start >= now && title && hour.status === "planned" && /^[^\s\p{Cc}]{1,200}$/u.test(hour.id) ? { title, start } : null;
}
export const createInput = (hourId: string, s: Slot) =>
  ({ title: s.title, date: dayOf(new Date(s.start)), time: clock(s.start), minutes: 60, about: { app: CAPITAL, task: hourId, title: s.title } });
export const putInput = (hourIds: readonly string[]) => ({ app: CAPITAL, tasks: hourIds.slice(0, MOST_ASKED) });
/** Schedule, on the day of a moment. `at` keeps a restored window from asking again. */
export const openDay = (day: string, now: number) => ({ app: SCHEDULE, view: "main", params: { day, at: now } });

export const NOT_ADDED = "That hour was not put on your schedule. Try again.";
export const NOT_TAKEN = "Could not undo that. Open it in Schedule instead.";
export const WAITS = "It waits for your approval in Mini.";
export const messageOf = (out: unknown, otherwise: string): string => line(rec(out)?.message, 200) || otherwise;

/** The event Schedule made, or already had for this hour; null when there is none, and `messageOf` says why. */
export function readCreated(out: unknown, s: Slot): Link | null {
  const r = rec(out);
  // "Already there" comes with the id of the event it found, and with no version to take it back by.
  if (!r || typeof r.id !== "string" || !r.id) return null;
  return { eventId: r.id, title: s.title, start: s.start, end: s.start + HOUR_MS, ...(r.created === true && typeof r.version === "number" ? { version: r.version } : {}) };
}

/** The coming events of these hours in Schedule's answer; null when it is not one, or not the whole of it. */
function readPut(out: unknown): Map<string, { eventId: string; start: number; end: number }[]> | null {
  const r = rec(out);
  if (!r || !Array.isArray(r.events) || r.incomplete === true) return null;
  const by = new Map<string, { eventId: string; start: number; end: number }[]>();
  for (const x of r.events) {
    const e = rec(x), start = localTime(e?.start), end = localTime(e?.end);
    if (!e || typeof e.task !== "string" || typeof e.eventId !== "string" || start === null || end === null || end <= start) continue;
    by.set(e.task, [...(by.get(e.task) ?? []), { eventId: e.eventId, start, end }]);
  }
  return by;
}

/**
 * What is remembered, put right by what Schedule says is there: an event deleted there is forgotten, one moved there stands
 * where it is now, and one that was not remembered (another window put it there) is taken up. One that is over is not in the
 * answer, so it stays as it was. The same object when nothing changed.
 */
export function settled(links: Links, hours: readonly Row[], answer: unknown, now: number): Links {
  const there = readPut(answer);
  if (!there) return links;
  const out: Record<string, Link> = { ...links };
  let changed = false;
  for (const h of hours) {
    const had = links[h.id], events = there.get(h.id) ?? [];
    const here = events.find((e) => e.eventId === had?.eventId) ?? events[0];
    if (!here) { if (had && had.end > now) { delete out[h.id]; changed = true; } continue; }
    if (had?.eventId === here.eventId && had.start === here.start && had.end === here.end) continue;
    // Not remembered: whether it is as it was put cannot be told, so it has no version.
    out[h.id] = had?.eventId === here.eventId ? { ...had, start: here.start, end: here.end, movedThere: true } : { ...here, title: line(h.intention, 120) };
    changed = true;
  }
  return changed ? out : links;
}
/** Whether Schedule still has this event, by its answer for the hour; true when that cannot be told. */
export const stillThere = (out: unknown, hourId: string, eventId: string): boolean => {
  const there = readPut(out);
  return !there || (there.get(hourId) ?? []).some((e) => e.eventId === eventId);
};
/** The hours to ask about: the open ones still to come or running, soonest first. */
export const toAsk = (hours: readonly Row[], now: number): Row[] => hours.flatMap((hour) => {
  const start = hourStart(hour);
  return hour.status === "planned" && start !== null && start + HOUR_MS > now ? [{ hour, start }] : [];
}).sort((a, b) => a.start - b.start).slice(0, MOST_ASKED).map((x) => x.hour);

/** The events without those that are an hour of the plan themselves: they are not in that hour's way, nor beside it. */
export function withoutOwn(events: readonly DayEvent[], links: Links, hours: readonly Row[]): DayEvent[] {
  const out = [...events];
  for (const h of hours) {
    const l = links[h.id];
    if (!l) continue;
    const at = (named: (title: string) => boolean) => out.findIndex((e) => e.start === l.start && e.end === l.end && named(e.title));
    // Its title may be kept back, or have been changed in Schedule; its time is what it stands by.
    const i = [at((t) => t === line(l.title)), at((t) => !t), at(() => true)].find((n) => n >= 0);
    if (i !== undefined) out.splice(i, 1);
  }
  return out;
}

export type Offer = "put" | "update" | "open";
/** What an hour's menu offers: to put it there, to bring what is there up to date, or to open it there. Null for none. */
export function offerFor(hour: Row, link: Link | undefined, now: number): Offer | null {
  const slot = slotOf(hour, now);
  if (!link) return slot ? "put" : null;
  return slot && !link.movedThere && link.version !== undefined && (slot.start !== link.start || slot.title !== link.title) ? "update" : "open";
}

/** When, inside a sentence: "today at 2:00 PM", "Mon, Dec 28 at 9:00 AM". */
export function whenWords(start: number, today: string): string {
  return `${dayInWords(dayOf(new Date(start)), today)} at ${clockWord(clock(start))}`;
}
/** Beside an hour that is on the schedule: "On your schedule", with the time where that is another one. "" for one that is not. */
export function placedWords(hour: Row, link: Link | undefined, today: string): string {
  if (!link) return "";
  if (link.start === hourStart(hour)) return "On your schedule";
  return `On your schedule ${dayOf(new Date(link.start)) === hour.date ? `at ${clockWord(clock(link.start))}` : whenWords(link.start, today)}`;
}
