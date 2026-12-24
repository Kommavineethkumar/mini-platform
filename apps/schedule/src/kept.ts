// Time the team keeps free of meetings: one to three times of the week, such as every Wednesday morning, in the collab room
// "schedule-kept" beside the shared schedule. Pure: KeptView.tsx opens the room and draws, the worker reads its copy for the
// Agent and Focus.
//
// It is an agreement and no lock: whoever plans or moves a meeting onto it is told, and can do so all the same. It belongs to the
// team and to nobody in it, so there is one entry with all of the times, and whoever can change the schedule can change them. Each
// change is made to the version that was read, so of two people who press at once the Portal lets one in and the other is told.
//
// The days and hours are those of the clock they were agreed on (`zone`): "Wednesday from 9 to 12" stays that there when clocks
// change, and everyone else reads the instants on their own clock, where part of it can be on another day.
import { dayLabel, overlaps } from "./freeTime";
import { MINUTE, addDays, expandEvents, rangeLabel, startOfDay, type ScheduleEvent, type Span, type WeekStart } from "./model";
import { instantIn } from "./openHours";
import { isZone, readIn, zoneOf } from "./secondClock";
import { NAME_MAX, cut, isRecord, oneLine } from "./talk";
import { isWholeDays } from "./wholeDays";

export const KEPT_ROOM = "schedule-kept";
/** The one entry of the room. */
export const KEPT_ID = "team";
export const TIMES_MAX = 3;
export const WORDS_MAX = 40;
/** The shortest time that is worth agreeing on, in minutes. */
export const SHORTEST = 30;
/** How far ahead a repeating event is looked through. */
const AHEAD_DAYS = 35;

/** `days`: 1 is Monday and 7 is Sunday, in order. `from` and `to`: minutes of the day. All of them on the clock of `zone`. */
export interface KeptTime { id: string; days: number[]; from: number; to: number; zone: string; words?: string }
/** `name`: of the person who changed it last, for whoever does not know them by id. Who that was is what the Portal recorded. */
export interface KeptValue { times: KeptTime[]; name: string }

const whole = (x: unknown, least: number, most: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= least && x <= most;
const timeOk = (t: unknown): t is KeptTime => isRecord(t) && typeof t.id === "string" && /^[\w-]{1,40}$/.test(t.id)
  && Array.isArray(t.days) && t.days.length > 0 && t.days.length <= 7 && t.days.every((d, i, all) => whole(d, 1, 7) && (i === 0 || d > (all[i - 1] as number)))
  && whole(t.from, 0, 1440) && whole(t.to, 0, 1440) && t.to - t.from >= SHORTEST && typeof t.zone === "string" && t.zone.length > 0 && t.zone.length <= 64
  && (t.words === undefined || (typeof t.words === "string" && t.words.length <= WORDS_MAX));

export function keptProblem(value: unknown): string | null {
  if (!isRecord(value)) return "This must be an object.";
  if (typeof value.name !== "string" || value.name.length > NAME_MAX) return "This needs a name.";
  const { times } = value;
  if (!Array.isArray(times) || times.length > TIMES_MAX || !times.every(timeOk)) return "The times are not valid.";
  return new Set(times.map((t) => t.id)).size === times.length ? null : "The times are not valid.";
}
/** The room's `validate` option. */
export const validKept = (id: string, value: unknown): string | null => (id === KEPT_ID ? keptProblem(value) : "There is only one entry here.");

/** The times as they are read, in the order of the week. What is malformed, or in a zone nobody here knows, is nothing. */
export function readKept(value: unknown): KeptTime[] {
  if (keptProblem(value) !== null) return [];
  return (value as KeptValue).times.filter((t) => isZone(t.zone)).map(({ words, ...t }) => ({ ...t, ...(cut(words ?? "", WORDS_MAX) ? { words: cut(words ?? "", WORDS_MAX) } : {}) }))
    .sort((a, b) => (a.days[0] ?? 0) - (b.days[0] ?? 0) || a.from - b.from || (a.id < b.id ? -1 : 1));
}

// ------------------------------------------------------------------ when it is

export interface KeptSpan extends Span { time: KeptTime }

/** 1 January 1970 was a Thursday. */
const weekdayOf = (day: number): number => ((day + 3) % 7 + 7) % 7 + 1;

/** Each time these are kept that has a part in `range`, soonest first. */
export function keptSpans(times: readonly KeptTime[], range: Span): KeptSpan[] {
  const out: KeptSpan[] = [];
  for (const time of times) {
    const last = readIn(range.end, time.zone).day;
    for (let day = readIn(range.start, time.zone).day; day <= last; day++) {
      if (!time.days.includes(weekdayOf(day))) continue;
      const start = instantIn(time.zone, day, time.from), end = instantIn(time.zone, day, time.to);
      if (end > start && start < range.end && end > range.start) out.push({ start, end, time });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}
/** The part of each on one day of the reader's. */
export const keptOn = (spans: readonly KeptSpan[], day: number): KeptSpan[] => {
  const end = addDays(day, 1);
  return spans.filter((s) => s.start < end && s.end > day).map((s) => ({ ...s, start: Math.max(s.start, day), end: Math.min(s.end, end) }));
};

/**
 * Whether an event of the shared schedule is one that this is about. Time somebody sets aside for their own work (a build session
 * with nobody else, or a block for a task) is what it is kept for, and whole days take no time of a day.
 */
export const isMeeting = (e: ScheduleEvent): boolean => !isWholeDays(e) && (e.attendees.length > 0 || (e.kind !== "build" && !e.about));

/** The first time that is not over when a shared event is in time that is kept free; of a repeating one, in the next weeks. */
export function keptHit(times: readonly KeptTime[], e: ScheduleEvent, now: number): KeptSpan | null {
  if (times.length === 0 || !isMeeting(e) || !(e.end > e.start)) return null;
  const from = Math.max(startOfDay(now), startOfDay(e.start));
  const all = (e.repeat ?? "none") === "none" ? [e] : expandEvents([{ id: "e", value: e, private: false, readOnly: true }], { start: from, end: addDays(from, AHEAD_DAYS) }).map((o) => o.value).sort((a, b) => a.start - b.start);
  for (const at of all) {
    const hit = at.end > now ? keptSpans(times, at).find((s) => overlaps(s, at)) : undefined;
    if (hit) return hit;
  }
  return null;
}
/** The time that is kept free which a move took an event into. None when it was in it before. */
export function keptAfterMove(times: readonly KeptTime[], before: ScheduleEvent, after: ScheduleEvent, now: number): KeptSpan | null {
  const hit = keptHit(times, after, now);
  return hit && keptHit(times, before, now)?.time.id !== hit.time.id ? hit : null;
}

// ------------------------------------------------------------------ the form

export interface KeptDraft { days: number[]; from: string; to: string; words: string }
export type KeptField = keyof KeptDraft;
export const blankDraft = (): KeptDraft => ({ days: [], from: "09:00", to: "12:00", words: "" });

const minutesOf = (text: string): number | null => { const m = /^(\d{2}):(\d{2})/.exec(text); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const clockText = (m: number): string => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const draftOf = (t: KeptTime): KeptDraft => ({ days: [...t.days], from: clockText(t.from), to: clockText(t.to), words: t.words ?? "" });
export const keptTime = (d: KeptDraft, o: { id: string; zone: string }): KeptTime => ({
  // Midnight is the end of a day when something ends at it.
  id: o.id, days: [...new Set(d.days)].sort((a, b) => a - b), from: minutesOf(d.from) ?? 0, to: minutesOf(d.to) || 1440, zone: o.zone, ...(oneLine(d.words) ? { words: oneLine(d.words) } : {}),
});

/** What is wrong with it, by field, in plain words. `others`: the times that are kept besides this one. */
export function draftProblems(d: KeptDraft, o: { zone: string; others: readonly KeptTime[]; now: number; hour12: boolean }): Partial<Record<KeptField, string>> {
  const out: Partial<Record<KeptField, string>> = {};
  if (oneLine(d.words).length > WORDS_MAX) out.words = `Keep it under ${WORDS_MAX} characters.`;
  if (d.days.length === 0) out.days = "Choose at least one day.";
  if (minutesOf(d.from) === null) out.from = "Choose when it starts.";
  if (minutesOf(d.to) === null) out.to = "Choose when it ends.";
  if (out.days || out.from || out.to) return out;
  const t = keptTime(d, { id: "new", zone: o.zone });
  if (t.to <= t.from) out.to = "The end is before the start.";
  else if (t.to - t.from < SHORTEST) out.to = `Choose at least ${SHORTEST} min.`;
  else if (o.others.length >= TIMES_MAX) out.days = `There are ${TIMES_MAX} already. Delete one that is no longer needed.`;
  else {
    const range = { start: o.now, end: addDays(o.now, 15) }, mine = keptSpans([t], range), over = keptSpans(o.others, range).find((s) => mine.some((m) => overlaps(m, s)));
    if (over) out.days = `Part of this is kept free already: ${whenSaid(over.time, o.hour12)}. Change that one instead.`;
  }
  return out;
}

/** The times with this one added, or in the place of the one with its id. */
export const withTime = (all: readonly KeptTime[], t: KeptTime): KeptTime[] => (all.some((x) => x.id === t.id) ? all.map((x) => (x.id === t.id ? t : x)) : [...all, t]);

// ------------------------------------------------------------------ in words

/** A Monday, so that a weekday can be named. */
const MONDAY = new Date(2024, 0, 1).getTime();
export const weekdayName = (day: number, style: "long" | "short"): string => new Date(addDays(MONDAY, day - 1)).toLocaleDateString(undefined, { weekday: style });
/** The days in the order this person's week has them. */
export const weekOrder = (weekStart: WeekStart): number[] => Array.from({ length: 7 }, (_, i) => (weekStart + i + 6) % 7 + 1);

/** "Every Wednesday", "Every Tuesday and Thursday", "Every Mon, Wed and Fri", "Every weekday", "Every day". */
export function daysSaid(days: readonly number[]): string {
  if (days.length === 7) return "Every day";
  if (days.join("") === "12345") return "Every weekday";
  const names = days.map((d) => weekdayName(d, days.length > 2 ? "short" : "long"));
  return `Every ${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`}`;
}
/** "Every Wednesday, 9 AM – 12 PM", on the clock it was agreed on. */
export const whenSaid = (t: Pick<KeptTime, "days" | "from" | "to">, hour12: boolean): string =>
  `${daysSaid(t.days)}, ${t.from === 0 && t.to === 1440 ? "all day" : rangeLabel(new Date(2024, 0, 3, 0, t.from).getTime(), new Date(2024, 0, 3, 0, t.to).getTime(), hour12)}`;

/** Whether two zones show the same time now and half a year from now. One place can have two names. */
export const sameClock = (a: string, b: string, now: number): boolean => a === b || [now, now + 182 * 1440 * MINUTE].every((ts) => {
  const [x, y] = [readIn(ts, a), readIn(ts, b)];
  return x.day === y.day && x.hour === y.hour && x.minute === y.minute;
});
/** For somebody whose clock is another one: whose clock the hours are on, and when the next one is on theirs. Empty when it is the same. */
export function clockSaid(t: KeptTime, zone: string, now: number, hour12: boolean): string {
  if (sameClock(t.zone, zone, now)) return "";
  const next = keptSpans([t], { start: now, end: addDays(now, 8) })[0];
  return `On the clock in ${zoneOf(t.zone).city}.${next ? ` The next one for you: ${spanSaid(next, hour12)}.` : ""}`;
}
/** "Wed, Feb 7, 9 AM – 12 PM". */
export const spanSaid = (s: Span, hour12: boolean): string => `${dayLabel(s.start)}, ${rangeLabel(s.start, s.end, hour12)}`;

/** "Wed, Feb 7, 9 AM – 12 PM is kept free of meetings here: Deep work." */
export const hitSaid = (s: KeptSpan, hour12: boolean): string => `${spanSaid(s, hour12)} is kept free of meetings here${s.time.words ? `: ${s.time.words}` : ""}.`;
/** Of a day, after its name: "no meetings 9 AM – 12 PM". */
export const daySaid = (on: readonly KeptSpan[], hour12: boolean): string => on.map((s) => `no meetings ${partSaid(s, hour12)}`).join(", ");
const partSaid = (s: Span, hour12: boolean): string => (isWholeDays(s) ? "all day" : rangeLabel(s.start, s.end, hour12));
/** The same standing by itself: "No meetings, 9 AM – 12 PM". */
export const markSaid = (s: Span, hour12: boolean): string => `No meetings, ${partSaid(s, hour12)}`;
