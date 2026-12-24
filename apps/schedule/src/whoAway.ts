// Who is away (schedule.away.list.v1): which people of this workspace are away on which days, for Board and Check-ins to say it
// beside a name before a task is handed over or a check-in is waited for. Pure: the worker reads the schedule and passes it in.
//
// Only what a person told everyone already counts: a whole-day event on a shared schedule that they host, whose title plainly says
// that they are away. An Only me event is not read at all, and neither is anyone's "I’m away then" (daysAway.ts), which is private.
// The answer is the person and the days. The title stays here, and with it whether it is a holiday or sick leave.
//
// A mark "show me as away" on the event itself is left out: a Schedule from before it builds an event anew from its form when it is
// edited (`eventOf` in form.ts) and would drop the mark without a word.
import type { Asker } from "./about";
import { saysAway } from "./daysAway";
import { addDays, dayFromKey, dayKey, daysBetween, expandEvents, startOfDay, LIMITS, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import { clean } from "./reminders";
import { isWholeDays } from "./wholeDays";

export const WHO_AWAY_ACTION = "schedule.away.list.v1";
/** The apps that say it beside a name. */
const APPS: readonly string[] = ["dev.mini.teamboard", "dev.mini.checkin"];
/** One of those apps itself, as the host names it, or the person; never an assistant working for either. */
export const mayAskWhoAway = (actor: Asker | undefined, task?: string): boolean =>
  !task && (actor?.kind === "user" || (actor?.kind === "app" && typeof actor.appId === "string" && APPS.includes(actor.appId)));

/** At most this many days in one ask, and this many rows in one answer. */
export const AWAY_DAYS = 31;
export const MAX_AWAY = 200;

/** `from` and `to`: the first and the last day away, `YYYY-MM-DD`, also where they lie outside the days asked for. */
export interface AwayRow { id: string; name: string; from: string; to: string }
export interface WhoAway { people: AwayRow[]; incomplete?: true }

/** Words that turn it round, put it off, or make it a part of the day or somebody else's: "Back from holiday", "Half day off", "School holidays". */
const NOT_THEIRS = /\b(?:no|not|never|back from|after|before|cancell?ed|maybe|half|morning|afternoon|school|kids|visitors?|team)\b|\?/i;
const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const OWNER = /(\p{L}+)[’'](?:s\b|(?=\s|$))/u;

/**
 * Whether a title plainly says that the event's host is away. More careful than the tick that `saysAway` offers, because others are
 * told: "Priya on leave" that Ben put there is about Priya, and says nothing about either.
 */
export function hostIsAway(title: string, host: Person, others: readonly Person[]): boolean {
  if (!saysAway(title) || NOT_THEIRS.test(title)) return false;
  const said = new Set(words(title)), own = words(host.name);
  if (own.some((w) => said.has(w))) return true;
  return !OWNER.test(title) && !others.some((p) => { const [first] = words(p.name); return !!first && first.length > 1 && p.id !== host.id && said.has(first); });
}

/**
 * The days an event is on, for whoever made it: whole days here, or whole days of a teammate further east or west, which begin at
 * another hour here and are taken to the nearest midnight. Null for an event with hours.
 */
export function wholeDaysOf(e: Span): Span | null {
  if (isWholeDays(e)) return e;
  const near = (t: number): number => { const d = startOfDay(t), next = addDays(d, 1); return t - d <= next - t ? d : next; };
  const start = near(e.start), end = near(e.end), hour = 3_600_000;
  // An hour more or less: the clocks may change in between, there or here.
  return end > start && Math.abs((e.end - e.start) - (end - start)) <= hour && Math.abs((e.start - start) - (e.end - end)) <= hour ? { start, end } : null;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** The days asked for: from today, and 31 of them, when none are named; null when they are the wrong way round. */
export function daysAsked(input: unknown, now: number): Span | null {
  const o = isRecord(input) ? input : {};
  const named = (x: unknown): number | null => (typeof x === "string" ? dayFromKey(x) : null);
  const start = named(o.from) ?? startOfDay(now), last = named(o.to), days = last === null ? AWAY_DAYS : Math.min(AWAY_DAYS, daysBetween(start, last) + 1);
  return days < 1 ? null : { start, end: addDays(start, days) };
}

/** Who is away in those days, soonest first. Days that follow each other are one stretch, whatever events they come from. */
export function whoIsAway(events: readonly Stored[], input: unknown, now: number, incomplete = false): WhoAway {
  const asked = daysAsked(input, now), more = incomplete ? { incomplete: true as const } : {};
  if (!asked) return { people: [], ...more };
  const shared = events.filter((s) => !s.private), known = new Map<string, Person>();
  for (const { value: e } of shared) for (const p of [e.host, ...e.attendees]) if (!known.has(p.id)) known.set(p.id, p);
  const others = [...known.values()];
  const off = shared.filter(({ value: e }) => hostIsAway(e.title, e.host, others) && wholeDaysOf(e) !== null);
  const by = new Map<string, { host: ScheduleEvent["host"]; spans: Span[] }>();
  // A stretch may begin before the days asked for and go on after them: another event can touch it there.
  for (const { value: e } of expandEvents(off, { start: addDays(asked.start, -LIMITS.maxDays), end: addDays(asked.end, LIMITS.maxDays) })) {
    const span = wholeDaysOf(e), has = by.get(e.host.id);
    if (span) { if (has) has.spans.push(span); else by.set(e.host.id, { host: e.host, spans: [span] }); }
  }
  const rows: { host: Person; span: Span }[] = [];
  for (const { host, spans } of by.values()) {
    let last: Span | null = null;
    for (const s of spans.sort((a, b) => a.start - b.start)) {
      if (last && s.start <= last.end) { last.end = Math.max(last.end, s.end); continue; }
      last = { ...s };
      rows.push({ host, span: last });
    }
  }
  return {
    people: rows.filter(({ span }) => span.start < asked.end && span.end > asked.start).sort((a, b) => a.span.start - b.span.start || (a.host.id < b.host.id ? -1 : 1)).slice(0, MAX_AWAY)
      .map(({ host, span }) => ({ id: host.id, name: clean(host.name, 80) || "Someone", from: dayKey(span.start), to: dayKey(addDays(span.end, -1)) })),
    ...more,
  };
}
