// "Repeat a week" (Labs, `labsRepeatWeek`, off by default): which single events of one week can be made again in another, and
// what each would be there. Pure: RepeatWeekDialog.tsx lists them, App.tsx writes the ticked ones.
//
// A copy is a new event at the same time on the clock, the same weekday, hosted by this person. A series is never copied: it
// comes back by itself, or not, as its own repeat says. Answers, and what was to be talked about, belong to the old event.
import { aboutThing } from "./about";
import { overlaps, samePerson, takesTimeOf } from "./freeTime";
import { LIMITS, addDays, atMinute, dayFromKey, dayKey, daysBetween, eventProblem, expandEvents, minuteOfDay, startOfDay, startOfWeek, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored, type WeekStart } from "./model";

/** How many weeks back and on from the one shown can be copied, and how many can be copied into. */
const BACK = 8, ON = 4, INTO = 8;

/** Where the copy of an event is kept: beside the shared events, with the person's own, or nowhere they may write. */
export type Goes = "everyone" | "me" | null;

export interface Copy {
  /** The event it is made from. */
  key: string;
  from: Occurrence;
  /** The start of the day it was on, and of the day it goes to. */
  day: number;
  to: number;
  goes: Goes;
  /** The new event, with nobody else on it where others would see it. */
  value: ScheduleEvent;
  /** The people an event others see would have with them, when the person asks to keep them; empty when there are none. */
  people: Person[];
  /** Why it cannot be made there at all. */
  cannot: string | null;
  /** An event of that name is there at that time already. */
  there: boolean;
  past: boolean;
  /** One date of a series that was changed by itself, and the series is there that week: the copy would come on top of it. */
  ofSeries: boolean;
  /** The title of an event of this person's that is in the way. */
  over: string | null;
  /** Who hosts it, when that is somebody else. */
  hostedBy: string | null;
  /** The time was set aside for a task, or a note on a Canvas board, which the next week need not have. */
  forTask: boolean;
  /** Which of the two, in one word. */
  forThing?: string;
}

/** What of the week is not in the list. A series counts once. */
export interface LeftOut { repeats: number; repeatsElse: number; notMine: number; before: number }

export interface WeekPlan { copies: Copy[]; left: LeftOut }

const sameTitle = (t: string): string => t.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const weekSpan = (first: number): Span => ({ start: first, end: addDays(first, 7) });

/** The same clock times, as many days on as `to` is from the day of `at`. Null when the clocks skip one of them that day. */
export function sameClock(at: Span, to: number): Span | null {
  const start = atMinute(to, minuteOfDay(at.start));
  const last = addDays(to, daysBetween(at.start, at.end));
  let end = atMinute(last, minuteOfDay(at.end));
  if (minuteOfDay(start) !== minuteOfDay(at.start) || minuteOfDay(end) !== minuteOfDay(at.end)) return null;
  // Across the hour that comes twice, an end can read earlier than its start: then the length is what is kept.
  if (end <= start) end = start + (at.end - at.start);
  return { start, end };
}

export interface PlanArgs {
  stored: Stored[];
  /** The first day of each week. */
  from: number;
  into: number;
  me: Person;
  /** Every event here is this person's (a local schedule). */
  allMine: boolean;
  /** Where a copy of a shared event goes, and of an Only me event. */
  shared: Goes;
  own: Goes;
  now: number;
}

export function planWeek({ stored, from, into, me, allMine, shared, own, now }: PlanArgs): WeekPlan {
  const mine = (o: Occurrence): boolean => allMine || takesTimeOf(o, me, me);
  const there = expandEvents(stored, weekSpan(into));
  // A copy near the end of the week can run into the next one, and one from before into it.
  const inTheWay = expandEvents(stored, { start: addDays(into, -1), end: addDays(into, 7 + LIMITS.maxDays) }).filter(mine);
  const seriesThere = there.filter((o) => o.repeating);
  const skippedNear = (e: ScheduleEvent, day: number): boolean => (e.skipped ?? []).some((k) => { const d = dayFromKey(k); return d !== null && Math.abs(daysBetween(d, day)) <= 7; });
  const returns = new Set(seriesThere.map((o) => `${o.private}/${o.eventId}`));
  const [again, other, foreign] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let before = 0;
  const copies: Copy[] = [];
  for (const o of expandEvents(stored, weekSpan(from)).sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1))) {
    const series = `${o.private}/${o.eventId}`;
    if (!mine(o)) { foreign.add(series); continue; }
    if (o.repeating) { (returns.has(series) ? again : other).add(series); continue; }
    if (o.value.start < from) { before++; continue; }
    const day = startOfDay(o.value.start);
    const to = addDays(into, daysBetween(from, day));
    const goes = o.private ? own : shared;
    const at = sameClock(o.value, to);
    const { host: _host, attendees, repeat: _r, every: _e, until: _u, count: _c, skipped: _s, about, plan: _p, live, ...rest } = o.value;
    // Whoever hosted the old one comes along as a guest, as with Duplicate (copyEvent.ts).
    const people = [o.value.host, ...attendees].filter((p, i, all) => !samePerson(p, me) && all.findIndex((q) => q.id === p.id) === i).slice(0, LIMITS.attendees);
    const quiet = goes === "me" || allMine;
    const value: ScheduleEvent = {
      ...rest, start: at?.start ?? o.value.start, end: at?.end ?? o.value.end, host: me,
      attendees: quiet ? people : [], ...(live && goes === "everyone" ? { live } : {}),
    };
    const cannot = goes === null ? "It cannot be added here right now." : at === null ? "The clocks change then, so this time does not exist that day." : eventProblem(value);
    const isThere = at !== null && there.some((t) => t.value.start === at.start && sameTitle(t.value.title) === sameTitle(value.title));
    copies.push({
      key: o.id, from: o, day, to, goes, value, people: quiet ? [] : people, cannot, there: isThere, past: at !== null && at.start < now,
      // A date changed by itself is a single event under the same title, taken out of its series near that day (oneDate.ts).
      ofSeries: !isThere && seriesThere.some((t) => t.private === o.private && sameTitle(t.value.title) === sameTitle(value.title) && skippedNear(t.value, day)),
      over: at === null || isThere ? null : inTheWay.find((t) => overlaps(t.value, at))?.value.title ?? null,
      hostedBy: allMine || samePerson(o.value.host, me) ? null : o.value.host.name.trim() || "Someone else",
      forTask: about !== undefined, ...(about ? { forThing: aboutThing(about) } : {}),
    });
  }
  return { copies, left: { repeats: again.size, repeatsElse: other.size, notMine: foreign.size, before } };
}

/** Whether a row starts ticked: not when it is there already, has passed, comes back with its series, is somebody else's to host, or was time for one task. */
export const tickedFirst = (c: Copy): boolean => c.cannot === null && !c.there && !c.past && !c.ofSeries && c.hostedBy === null && !c.forTask;

/** The event to write. `keep`: the person ticked that the others stay on it. */
export const copyToWrite = (c: Copy, keep: boolean): ScheduleEvent => (keep && c.people.length > 0 ? { ...c.value, attendees: c.people } : c.value);

// ------------------------------------------------------------------ which weeks

/** The weeks to copy from: those round the one shown, and the one offered first when it is further back. */
export function weeksFrom(shown: number, first: number): number[] {
  const all = Array.from({ length: BACK + ON + 1 }, (_, i) => addDays(shown, (i - BACK) * 7));
  return all.includes(first) ? all : [first, ...all].sort((a, b) => a - b);
}

/** The weeks to copy into: the next ones, from the one after `from` or the one that is going on, whichever is later. */
export function weeksInto(from: number, now: number, weekStart: WeekStart): number[] {
  const first = Math.max(addDays(from, 7), startOfWeek(now, weekStart));
  return Array.from({ length: INTO }, (_, i) => addDays(first, i * 7));
}

/** The week shown, or when it has no single event of this person's, the last one before it that does. */
export function firstWeek(o: Pick<PlanArgs, "stored" | "me" | "allMine"> & { shown: number; weekStart: WeekStart }): number {
  const end = addDays(o.shown, 7);
  let last: number | null = null;
  for (const s of o.stored) {
    const e = s.value;
    if ((e.repeat ?? "none") !== "none" || e.start >= end || (last !== null && e.start <= last)) continue;
    const at: Occurrence = { eventId: s.id, id: s.id, value: e, day: dayKey(e.start), repeating: false, private: s.private, readOnly: s.readOnly };
    if (o.allMine || takesTimeOf(at, o.me, o.me)) last = e.start;
  }
  return last === null ? o.shown : startOfWeek(last, o.weekStart);
}

// ------------------------------------------------------------------ what it says

/** "Feb 5 – 11", with the year when it is not this one. */
export function weekWords(first: number, now: number): string {
  const last = addDays(first, 6);
  const year = new Date(last).getFullYear() === new Date(now).getFullYear() && new Date(first).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(year ? {} : { year: "numeric" }) }).formatRange(first, last);
}

/** The same, starting with which week it is where that has a name: then the year goes without saying. */
export function weekOption(first: number, now: number): string {
  const inIt = (n: number) => { const d = addDays(startOfDay(now), n); return d >= first && d < addDays(first, 7); };
  const named = inIt(0) ? "This week" : inIt(7) ? "Next week" : inIt(-7) ? "Last week" : "";
  if (!named) return weekWords(first, now);
  const last = addDays(first, 6), format = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  // Over New Year a range would name both years.
  return `${named}, ${new Date(first).getFullYear() === new Date(last).getFullYear() ? format.formatRange(first, last) : `${format.format(first)} – ${format.format(last)}`}`;
}

/** What the person should know about a copy before ticking it, the most important first. */
export function copyNotes(c: Copy): { text: string; warn: boolean }[] {
  if (c.cannot) return [{ text: c.cannot, warn: true }];
  const out: { text: string; warn: boolean }[] = [];
  if (c.there) out.push({ text: "Already there at that time.", warn: false });
  if (c.past) out.push({ text: "That time has passed.", warn: true });
  if (c.ofSeries) out.push({ text: "One changed time of a repeating event, which is in that week already.", warn: false });
  if (c.over) out.push({ text: `Overlaps with “${c.over}”.`, warn: true });
  if (c.hostedBy) out.push({ text: `${c.hostedBy} hosts this one. You would host the copy.`, warn: false });
  if (c.forTask) out.push({ text: `This time was set aside for one ${c.forThing ?? "task"}. The copy is not linked to it.`, warn: false });
  return out;
}

/** What is not in the list, and why; empty when nothing is missing. */
export function leftOutSaid({ repeats, repeatsElse, notMine, before }: LeftOut): string[] {
  return [
    repeats > 0 ? `${repeats} repeating ${repeats === 1 ? "event is" : "events are"} in that week already.` : "",
    repeatsElse > 0 ? `${repeatsElse} repeating ${repeatsElse === 1 ? "event keeps its" : "events keep their"} own days and ${repeatsElse === 1 ? "is" : "are"} not copied.` : "",
    notMine > 0 ? `${notMine} ${notMine === 1 ? "event" : "events"} you are not on ${notMine === 1 ? "is" : "are"} not listed.` : "",
    before > 0 ? `${before} ${before === 1 ? "event" : "events"} that began the week before ${before === 1 ? "is" : "are"} not listed.` : "",
  ].filter(Boolean);
}

export const eventsWord = (n: number): string => `${n} ${n === 1 ? "event" : "events"}`;

/** What became of the ticked ones, when not all of them were added. */
export function partSaid(o: { added: number; queued: number; of: number; why: string }): string {
  const rest = o.of - o.added - o.queued;
  return [
    `Added ${o.added} of ${eventsWord(o.of)}.`,
    o.queued > 0 ? `${o.queued} ${o.queued === 1 ? "waits" : "wait"} to sync and ${o.queued === 1 ? "is" : "are"} not confirmed yet.` : "",
    rest > 0 ? `${rest} could not be added${o.why ? `: ${o.why}` : "."}` : "",
    rest > 0 ? `${rest === 1 ? "It is" : "They are"} still ticked, so you can try again.` : "",
  ].filter(Boolean).join(" ");
}
