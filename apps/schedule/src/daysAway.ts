// "Days away" (Labs, `labsAway`, off by default): what falls inside whole days a person marked "I’m away then". Pure:
// useDaysAway.ts reads and writes, DaysAwayView.tsx draws. Nothing is changed, sent or decided by itself.
//
// The mark is kept beside the schedule on this device (storage.kv), by the event's id, and never in the event: a shared event has one
// host but many people who may change it, and whose days they are would be a guess for everyone else. So an older Schedule, a teammate
// and an assistant see the whole-day event as they always did, and taking the mark away changes nothing for them.
import { deadlineOf } from "./fitTasks";
import { dayLabel, samePerson, spacedTimes, takesTimeOf } from "./freeTime";
import { isPlanned } from "./landedOn";
import { addDays, dayFromKey, expandEvents, rangeLabel, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import type { PlanTask } from "./taskBlocks";
import { isWholeDays, lastDayOf, wholeSaid } from "./wholeDays";
import { COMMON, worksOn, type WorkHours } from "./workHours";

// ------------------------------------------------------------------ which days

const AWAY_PREFIX = "schedule.away.v1/";
/** Where the marks of one schedule are kept, by the schedule's own key. */
export const awayKey = (scope: string): string => `${AWAY_PREFIX}${encodeURIComponent(scope)}`;
const MARKS_MAX = 100;

/** The ids of the marked events in a stored value, oldest first; anything else that is there is left out. */
export function readMarks(v: unknown): string[] {
  const ids = typeof v === "object" && v !== null ? (v as { ids?: unknown }).ids : undefined;
  return Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200))].slice(-MARKS_MAX) : [];
}
export const withMark = (ids: readonly string[], id: string, on: boolean): string[] => [...ids.filter((x) => x !== id), ...(on ? [id] : [])].slice(-MARKS_MAX);

/** Whole days, once. Days off that repeat are left out: each of them would need a mark of its own. */
export const canBeAway = (e: ScheduleEvent): boolean => isWholeDays(e) && (e.repeat ?? "none") === "none";
/** An event that says something about this person's own days: only they see it, or they host it. */
export const isOwn = (s: { value: Pick<ScheduleEvent, "host">; private: boolean }, me: Person, allMine: boolean): boolean => s.private || allMine || samePerson(s.value.host, me);

const SAYS = /\b(?:out of (?:the )?office|ooo|(?:on|annual|sick|parental|maternity|paternity|family) leave|days? off|time off|pto|vacations?|holidays?)\b/i;
/** The whole title, or its last word: "Away", "Asha away", "Friday off". Not "Kick-off" or "Sign off". */
const ENDS = /(?:^|\s)(?:off|away|leave)$/i;
const NOT_OFF = /\b(?:kick|sign|hand|drop|cut|lift|show|take|pay|write|play|switch|turn|call|log|set|round|stand|see)[\s-]?(?:off|away)$/i;
/** A holiday that is worked on, not taken: "Holiday party", "Plan the vacation". */
const WORK = /\b(?:part(?:y|ies)|plan(?:s|ning)?|book(?:ing)?|calendar|schedule|requests?|polic(?:y|ies)|cover|campaign|sale|cards?|gifts?|shopping|deadline|dinner|lunch|budget)\b/i;
/** Whether a title plainly says that its person is away. It only offers the tick; it never sets it. */
export function saysAway(title: string): boolean {
  const t = title.trim().replace(/[\s.!…]+$/, "");
  return !WORK.test(t) && (SAYS.test(t) || (ENDS.test(t) && !NOT_OFF.test(t)));
}

/** "Fri, Feb 9" or "Mon, Feb 5 to Fri, Feb 9". */
export const awaySaid = (e: Span): string => (lastDayOf(e) === e.start ? dayLabel(e.start) : `${dayLabel(e.start)} to ${dayLabel(lastDayOf(e))}`);

/** The first working day from the end of these days on, and the last one before them that is not over. Other days away are no working days. */
export function aroundAway(e: Span, o: { now: number; hours?: WorkHours | undefined; others?: readonly Span[] }): { back: number; before: number | null } {
  const hours = o.hours ?? COMMON, works = (d: number) => worksOn(d, hours) && !(o.others ?? []).some((x) => x.start <= d && x.end > d);
  let back = startOfDay(e.end);
  // Hours always have a working day in them, so this ends within a week of the last of the days away; the bound is for broken values.
  for (let i = 0; i < 400 && !works(back); i++) back = addDays(back, 1);
  for (let d = addDays(e.start, -1); d >= startOfDay(o.now); d = addDays(d, -1)) if (works(d)) return { back, before: d };
  return { back, before: null };
}

// ------------------------------------------------------------------ what falls inside

/** One meeting, with every time of it in those days when it repeats. */
export interface AwayMeeting { key: string; times: Occurrence[]; /** Somebody else hosts it, and this person is on it. */ asked: boolean }
export interface AwayList { asked: AwayMeeting[]; hosted: AwayMeeting[]; /** Time the person set aside for themselves. */ blocks: Occurrence[]; tasks: PlanTask[] }

export const roomKey = (o: Pick<Occurrence, "private" | "eventId">): string => `${o.private ? "me:" : ""}${o.eventId}`;
const grouped = (list: readonly Occurrence[], asked: boolean): AwayMeeting[] => {
  const by = new Map<string, AwayMeeting>();
  for (const o of list) { const key = roomKey(o), had = by.get(key); if (had) had.times.push(o); else by.set(key, { key, times: [o], asked }); }
  return [...by.values()];
};

/** What of this person's is still to come in the days of an event, soonest first. `declined`: they said already that they can't come. */
export function fallsIn(o: { days: Span; except: string; stored: Stored[]; me: Person; allMine: boolean; now: number; declined: (x: Occurrence) => boolean; tasks: readonly PlanTask[] }): AwayList {
  const { me, allMine } = o, from = Math.max(o.days.start, o.now), first = startOfDay(from);
  const mine = o.days.end <= from ? [] : expandEvents(o.stored.filter((s) => s.id !== o.except), { start: from, end: o.days.end })
    .filter((x) => allMine || takesTimeOf(x, me, me)).sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
  const blocks = mine.filter((x) => isPlanned(x, allMine));
  // Another note about whole days with nobody else on it ("Back to school") is nothing to look after.
  const rest = mine.filter((x) => !isPlanned(x, allMine) && !(isWholeDays(x.value) && isOwn(x, me, allMine) && x.value.attendees.length === 0));
  return {
    asked: grouped(rest.filter((x) => !isOwn(x, me, allMine) && !o.declined(x)), true), hosted: grouped(rest.filter((x) => isOwn(x, me, allMine)), false), blocks,
    tasks: o.tasks.filter((t) => { const day = t.due ? dayFromKey(t.due) : null; return t.mine && !t.done && !t.note && day !== null && day >= first && day < o.days.end; })
      .sort((a, b) => (deadlineOf(a) ?? 0) - (deadlineOf(b) ?? 0)),
  };
}

/** The next open time of a block's length once the person is back; null when the weeks after are full. `busy` holds the days away too. */
export const timeBack = (length: number, o: { busy: Span[]; back: number; now: number; hours?: WorkHours | undefined }): Span | null =>
  spacedTimes({ busy: o.busy, length, from: o.back, now: o.now, days: BACK_DAYS, most: 1, hours: o.hours })[0] ?? null;
/** How many days from the first one back are looked through. */
export const BACK_DAYS = 28;

// ------------------------------------------------------------------ words

const n = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`;
export const countOf = (l: AwayList): number => l.asked.length + l.hosted.length + l.blocks.length + l.tasks.length;
/** A list of appointments with nobody else on them is not one of meetings. */
export const meetingsWord = (l: AwayList): "meeting" | "event" => ([...l.asked, ...l.hosted].every((m) => m.asked || (m.times[0]?.value.attendees.length ?? 0) > 0) ? "meeting" : "event");
/** "3 meetings, 2 tasks due, 1 block". Empty for nothing. */
export const countsSaid = (l: AwayList): string => {
  const meetings = l.asked.length + l.hosted.length;
  return [meetings && n(meetings, meetingsWord(l)), l.tasks.length && n(l.tasks.length, "task due", "tasks due"), l.blocks.length && n(l.blocks.length, "block")].filter(Boolean).join(", ");
};
export const NOTHING_FALLS = "Nothing falls in those days.";
/** `done`: something was looked after here already, so nothing is left rather than nothing there. */
export const lineSaid = (l: AwayList, done: boolean): string => (countOf(l) > 0 ? `While you are away: ${countsSaid(l)}` : done ? "Nothing is left in those days." : NOTHING_FALLS);

/** "Thu, Feb 8, 2 – 3 PM", "Mon, Feb 5, all day". */
export const timeSaid = (s: Span, hour12: boolean): string => (isWholeDays(s) ? `${dayLabel(s.start)}, ${wholeSaid(s).replace(/^A/, "a")}` : `${dayLabel(s.start)}, ${rangeLabel(s.start, s.end, hour12)}`);
/** When a meeting is, and how often in those days when it repeats. */
export function timesOf(m: AwayMeeting, hour12: boolean): string {
  const first = m.times[0]?.value, last = m.times.at(-1)?.value;
  if (!first || !last) return "";
  return m.times.length === 1 ? timeSaid(first, hour12) : `${m.times.length} times, ${dayLabel(first.start)} to ${dayLabel(last.start)}`;
}
/** Who is on it besides this person: "Ben hosts", "with Ben", "with Ben and 2 others". */
export function withSaid(m: AwayMeeting, me: Person): string {
  const v = m.times[0]?.value;
  if (!v) return "";
  if (m.asked) return `${v.host.name} hosts`;
  const others = v.attendees.filter((p) => !samePerson(p, me)), [one] = others;
  return !one ? "" : `with ${one.name}${others.length > 1 ? ` and ${n(others.length - 1, "other")}` : ""}`;
}
