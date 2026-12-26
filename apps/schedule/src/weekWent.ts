// "Where the week went" (Labs, `labsWeekWent`, off by default): how the hours of one week were spent on events, beside the week
// before. Pure: WeekWentDialog.tsx draws it and copies it as text.
//
// It goes by what is on the schedule, not by how long things really took. Only this person's own time counts: the events they
// host or are on and their Only me events, without those they answered Can't (on a local schedule, everything). Time under two
// events counts once. A week that is not over counts up to now, beside the same part of the week before.
import { openStretches, takesTimeOf } from "./freeTime";
import { shortLength, workDay } from "./lengths";
import { MINUTE, addDays, atMinute, clock, minuteOfDay, rangeLabel, startOfDay, type Occurrence, type Person, type Span } from "./model";
import { KEEP_DAYS } from "./replies";
import type { OnlyMeRead } from "./shareFree";
import { COMMON, workSpans, type WorkHours } from "./workHours";

/** How many lines name what took the most time. */
export const LINES = 8;

/** Over, going on, or still ahead: then the hours are only planned. */
export type WeekState = "over" | "now" | "ahead";

export interface Line { title: string; ms: number; times: number }

export interface WeekWent {
  state: WeekState;
  /** What was counted up to: the end of the week, or now. */
  until: number;
  total: number;
  /** Of the working hours up to then, how much events took, and how many there were. */
  worked: number;
  workHours: number;
  /** The same total for the week before, up to the same point. */
  before: number;
  /** The longest part of one day's working hours with no event. */
  open: Span | null;
  lines: Line[];
  /** What did not get a line of its own. */
  rest: { titles: number; ms: number };
  /** Some counted time was under events with other titles too, so the lines come to more than the total. */
  shared: boolean;
  /** A counted event lasted a day or longer. */
  long: boolean;
  /** An Only me event was counted. */
  ownCounted: boolean;
}

/** The time any of the spans covers from `from` to `to`, each moment once. */
export function covered(spans: Span[], from: number, to: number): number {
  let ms = 0, at = from;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const start = Math.max(s.start, at), end = Math.min(s.end, to);
    if (end > start) { ms += end - start; at = end; }
  }
  return ms;
}

/** Whether an event goes on for a day or longer, on the clock. */
const isLong = (s: Span): boolean => s.end >= atMinute(addDays(startOfDay(s.start), 1), minuteOfDay(s.start));

/** The time an event takes: all of it, but of one that lasts days only the working hours, since nobody meets through the night. */
export function takes(s: Span, hours: WorkHours): Span[] {
  if (!isLong(s)) return [s];
  const out: Span[] = [];
  for (let day = startOfDay(s.start); day < s.end; day = addDays(day, 1)) {
    for (const w of workSpans(day, hours)) {
      const [start, end] = [Math.max(w.start, s.start), Math.min(w.end, s.end)];
      if (end > start) out.push({ start, end });
    }
  }
  return out;
}

const nameOf = (title: string): string => title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export interface WentArgs {
  /** What happens in the week and in the one before it. */
  occurrences: Occurrence[];
  /** The first day of the week. */
  week: number;
  /** Null where every event is this person's (a local schedule). */
  me: Person | null;
  declined: (o: Occurrence) => boolean;
  now: number;
  /** The person's own working hours; the common ones when they are left out. */
  hours?: WorkHours | undefined;
}

export function weekWent({ occurrences, week, me, declined, now, hours = COMMON }: WentArgs): WeekWent {
  const end = addDays(week, 7), prior = addDays(week, -7);
  const state: WeekState = now >= end ? "over" : now <= week ? "ahead" : "now";
  // To the minute, as it says and as the week before is counted: an event going on now would otherwise read as seconds more than then.
  const until = state === "now" ? now - (now % MINUTE) : end;
  // The same day of the week and time on the clock, a week earlier.
  const priorUntil = state === "now" ? atMinute(addDays(startOfDay(now), -7), minuteOfDay(now)) : week;
  const mine = occurrences.filter((o) => (me === null || takesTimeOf(o, me, me)) && !declined(o)).map((o) => ({ o, spans: takes(o.value, hours) }));
  const all = mine.flatMap((m) => m.spans);

  const groups = new Map<string, { title: string; spans: Span[]; times: number }>();
  let long = false, ownCounted = false;
  for (const { o, spans } of mine) {
    if (covered(spans, week, until) === 0) continue;
    long ||= isLong(o.value);
    ownCounted ||= o.private;
    const key = nameOf(o.value.title);
    const g = groups.get(key) ?? { title: o.value.title.trim(), spans: [], times: 0 };
    g.spans.push(...spans);
    g.times++;
    groups.set(key, g);
  }
  const lines = [...groups.values()].map((g): Line => ({ title: g.title, ms: covered(g.spans, week, until), times: g.times }))
    .sort((a, b) => b.ms - a.ms || a.title.localeCompare(b.title));
  // One line for one last thing: "and 1 more" would take as much room.
  const shown = lines.length <= LINES ? lines : lines.slice(0, LINES - 1);
  const names = new Set(shown.map((l) => nameOf(l.title)));
  const total = covered(all, week, until);

  let worked = 0, workHours = 0;
  let open: Span | null = null;
  for (let day = week; day < until; day = addDays(day, 1)) {
    for (const w of workSpans(day, hours)) {
      const to = Math.min(w.end, until);
      if (to <= w.start) continue;
      workHours += to - w.start;
      worked += covered(all, w.start, to);
    }
    for (const s of openStretches(all, day, day, false, hours)) {
      const cut = { start: s.start, end: Math.min(s.end, until) };
      if (cut.end - cut.start >= MINUTE && (open === null || cut.end - cut.start > open.end - open.start)) open = cut;
    }
  }
  return {
    state, until, total, worked, workHours, before: covered(all, prior, priorUntil), open, lines: shown,
    rest: { titles: lines.length - shown.length, ms: covered([...groups].filter(([k]) => !names.has(k)).flatMap(([, g]) => g.spans), week, until) },
    shared: lines.reduce((sum, l) => sum + l.ms, 0) - total >= MINUTE, long, ownCounted,
  };
}

// ------------------------------------------------------------------ what it says

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long" });

/** The totals, a sentence each. */
export function wentSaid(w: WeekWent, now: number, hour12: boolean): string[] {
  const { state } = w;
  const some = w.total >= MINUTE / 2;
  const first = state === "over" ? `${some ? shortLength(w.total) : "No time"} in events.`
    : state === "now" ? `${some ? shortLength(w.total) : "No time"} in events so far, up to ${dayFmt.format(now)} ${clock(now, hour12)}.`
    : `${some ? shortLength(w.total) : "No time"} planned in events.`;
  const diff = w.total - w.before;
  const than = state === "now" ? "at the same point of the week before" : "the week before";
  const had = w.before >= MINUTE / 2 ? shortLength(w.before) : null;
  // The week before one that is ahead is not over either.
  const compared = state === "ahead" ? (had ? `The week before comes to ${had}, with what is still planned in it.` : "The week before has none.")
    : Math.abs(diff) < MINUTE / 2 ? (some ? `The same as ${than}.` : state === "now" ? "The week before had none by then either." : "The week before had none either.")
    : `${shortLength(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than ${than} (${had ?? "none"}).`;
  const working = w.workHours <= 0 ? "No working hours have passed yet."
    : `${w.worked < MINUTE / 2 ? "None" : shortLength(w.worked)} of the ${shortLength(w.workHours)} of working hours${state === "now" ? " so far" : ""} ${state === "ahead" ? "is" : "was"} in events.`;
  const open = w.workHours <= 0 ? "" : w.open === null ? `No open time ${state === "ahead" ? "is" : "was"} left in working hours.`
    : `The longest open stretch in working hours ${state === "ahead" ? "is" : "was"} ${dayFmt.format(w.open.start)} ${rangeLabel(w.open.start, w.open.end, hour12)}, ${shortLength(w.open.end - w.open.start)}.`;
  return [first, compared, working, open].filter(Boolean);
}

/** "3 hr, 3 times". */
export const lineSaid = (l: Line): string => `${shortLength(l.ms)}${l.times > 1 ? `, ${l.times} times` : ""}`;
export const restSaid = (r: WeekWent["rest"]): string => `${r.titles} others: ${shortLength(r.ms)}`;

/** What of the person's answers was read: a local schedule has none. */
export type AnswersRead = "none" | "read" | "missing";

/** What was counted, so that the hours are never read as more than they are. */
export function wentGoesBy(w: WeekWent, o: { onlyMe: OnlyMeRead; answers: AnswersRead; offline: boolean; week: number; now: number; hour12: boolean; /** The person's own hours in words, when they set them. */ own?: string | undefined }): string {
  const day = workDay(o.week);
  // The week before counts too, and an answer is not kept for long after its day (replies.ts).
  const old = addDays(o.week, -7) < addDays(startOfDay(o.now), -KEEP_DAYS);
  return [
    `Counts ${o.onlyMe === "none" ? "every event on this schedule" : `the events you host or are on${o.onlyMe === "counted" ? " and your Only me events" : ""}`}, by the times on the schedule and not by how long they really took.`,
    o.answers === "read" ? (old ? `Events you answered Can’t are left out, but answers are only kept for ${KEEP_DAYS} days, so an older one may be counted.` : "Events you answered Can’t are left out.")
      : o.answers === "missing" ? "Your answers could not be read, so events you answered Can’t may be counted." : "",
    `Time under two events counts once${w.shared ? ", so the lines can come to more than the total" : ""}.`,
    w.long ? "Of an event that lasts a day or longer, only working hours count." : "",
    o.own ? `Your working hours are ${o.own}.` : `Working hours are weekdays, ${clock(day.from, o.hour12)} to ${clock(day.to, o.hour12)}.`,
    o.onlyMe === "missing" ? "Your Only me events could not be opened, so they are not counted." : "",
    o.offline ? "You are offline, so the latest changes may be missing." : "",
  ].filter(Boolean).join(" ");
}

/** The same as plain text, to paste somewhere. */
export function wentText(o: { title: string; said: string[]; w: WeekWent; goesBy: string }): string {
  const { w } = o;
  const lines = [...w.lines.map((l) => `- ${l.title}: ${lineSaid(l)}`), ...(w.rest.titles > 0 ? [`- ${restSaid(w.rest)}`] : [])];
  return [o.title, o.said.join("\n"), ...(lines.length > 0 ? [lines.join("\n")] : []), o.goesBy].join("\n\n");
}
