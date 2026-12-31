// "Your week of routines" (Labs, `labsRoutineWeek`): the next seven days of a person's routines, a column per day in the
// device's own time, worked out from what the Routines tab already holds. The times come from core.ts `nextRuns`, so each
// routine keeps its own time zone and daylight saving rules; here they are only sorted into days. Pure: reads nothing,
// changes nothing.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import { saidAt } from "./saidClock";
import { afterWords } from "./chainWords";
import { recordWhen } from "./recordStart";
import { MOST_DATED, readCron } from "./cron";
import { type Routine, type RunRecord, type ScheduleForm, describeSchedule, effectiveZone, eventChoice, localParts, nextRuns, runsFrom, validZone, wallToInstant, zonedParts } from "./core";
import { ended } from "./skip";
import { whenWords } from "./when";

export type WeekRoutine = Pick<Routine, "id" | "label" | "enabled" | "schedule" | "tzOffsetMinutes"> & Partial<Pick<Routine, "triggerOnEvent" | "after" | "record" | "skipUntil" | "endsAt" | "when" | "ranOnce">> & {
  history?: RunRecord[];
  host?: { nextAt?: number | null };
};

export interface WeekEntry {
  id: string;
  label: string;
  at: number;
  /** The wall clock on this device, "09:00". */
  time: string;
  /** Its own clock when it keeps another zone's time: "09:00 in New York". */
  own?: string;
  /** How a run earlier today ended; absent for one still to come. */
  ran?: RunRecord["status"];
  byHand?: boolean;
}

/** A routine that repeats many times a day: one line for the day, not a row for each run. */
export interface WeekBand { id: string; label: string; every: string; count: number; /** Of the `kept` runs from earlier today, how many did not finish. The history holds only the last few. */ failed: number; kept: number }

export interface WeekDay { start: number; end: number; today: boolean; name: string; entries: WeekEntry[]; bands: WeekBand[] }

/** Three or more routines that start within the same five minutes, on one day or several. */
export interface WeekClash { routines: { id: string; label: string }[]; time: string; days: string[] }

export interface Week {
  days: WeekDay[];
  /** The clock now, for the mark in today's column. */
  now: string;
  events: { id: string; label: string; what: string }[];
  /** Routines on a pattern of their own (cron): only the next run is known. */
  patterns: { id: string; label: string }[];
  clashes: WeekClash[];
  paused: number;
  on: number;
}

const MINUTE = 60_000;
/** Repeating at least this often is a band: four or more runs a day. */
const BAND_STEP = 6 * 60 * MINUTE;
export const CLASH_WINDOW = 5 * MINUTE;
const CLASH_MIN = 3;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** The device's clock: its zone when it can tell, else its fixed offset from UTC. */
export interface Clock { zone?: string; tz: number }
const partsAt = (c: Clock, ms: number) => (validZone(c.zone) ? zonedParts(ms, c.zone) : localParts(ms, c.tz));
export const clockTime = (c: Clock, ms: number): string => { const p = partsAt(c, ms); return saidAt(`${pad(p.h)}:${pad(p.min)}`); };

/** When each of `n` calendar days from today starts, and when the last one ends: days of 23 and 25 hours included. */
export function dayStarts(c: Clock, now: number, n = 7): number[] {
  const p = partsAt(c, now);
  return Array.from({ length: n + 1 }, (_, i) => {
    const d = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
    return validZone(c.zone) ? wallToInstant(c.zone, y, m, day, 0, 0) : Date.UTC(y, m - 1, day) - c.tz * MINUTE;
  });
}

const stepOf = (f: ScheduleForm): number | undefined =>
  f.kind === "minutes" ? Number(f.every) * MINUTE : f.kind === "hours" ? Number(f.every) * 60 * MINUTE : undefined;

/** The next run of an interval: the host counts from the last one, so its own next time leads when it is known. */
function firstOf(r: WeekRoutine, step: number, now: number): number | undefined {
  const at = r.host?.nextAt;
  const from = runsFrom(r, now);
  if (typeof at === "number" && Number.isFinite(at)) return at > from ? at : at + Math.ceil((from + 1 - at) / step) * step;
  return nextRuns(r.schedule, r.tzOffsetMinutes, from, 1)[0];
}

/** "09:00 in New York", when the routine keeps another place's clock and that clock reads differently. */
function ownClock(f: ScheduleForm, at: number, c: Clock): string | undefined {
  if (f.kind === "minutes" || f.kind === "hours") return undefined;
  const zone = effectiveZone(f);
  if (!zone || zone === c.zone) return undefined;
  const p = zonedParts(at, zone);
  const there = saidAt(`${pad(p.h)}:${pad(p.min)}`);
  if (there === clockTime(c, at)) return undefined;
  return `${there} in ${(zone.split("/").pop() ?? zone).replace(/_/g, " ")}`;
}

export function planWeek(routines: readonly WeekRoutine[], c: Clock, now: number): Week {
  const starts = dayStarts(c, now);
  const first = starts[0] as number, last = starts[starts.length - 1] as number;
  const days: WeekDay[] = starts.slice(0, -1).map((start, i) => {
    const p = partsAt(c, start + 12 * 60 * MINUTE); // midday is always inside the day, whatever the clocks do at midnight
    return { start, end: starts[i + 1] as number, today: i === 0, name: i === 0 ? "Today" : i === 1 ? "Tomorrow" : sayDate(p.d, SHORT_MONTHS[p.m - 1] ?? "", undefined, WEEKDAYS[p.wd]), entries: [], bands: [] };
  });
  const put = (at: number, e: Omit<WeekEntry, "at" | "time">) => {
    const day = days.find((d) => at >= d.start && at < d.end);
    day?.entries.push({ ...e, at, time: clockTime(c, at) });
  };
  const on = routines.filter((r) => r.enabled);
  const events: Week["events"] = [];
  const patterns: Week["patterns"] = [];
  const today = days[0] as WeekDay;

  for (const r of on) {
    const base = { id: r.id, label: r.label }, until = Math.min(last, r.endsAt ?? last);
    if (r.record) events.push({ ...base, what: `${r.record.app}: ${recordWhen(r.record)}` });
    else if (r.triggerOnEvent) { const e = eventChoice(r.triggerOnEvent); events.push({ ...base, what: afterWords(r) || (e.label === e.event ? `${e.app}: ${e.event}` : `${e.app}: ${e.label.toLowerCase()}`) }); }
    if (r.when) events.push({ ...base, what: whenWords(r.when) });
    const earlier = (r.history ?? []).filter((h) => !h.missed && h.at >= first && h.at <= now);
    const step = stepOf(r.schedule);
    if (step !== undefined && step > 0 && step <= BAND_STEP) {
      const start = firstOf(r, step, now);
      const failed = earlier.filter((h) => h.status === "error" || h.status === "partial").length;
      for (const d of days) {
        if (start === undefined) break;
        const from = Math.max(0, Math.ceil((d.start - start) / step));
        const count = Math.max(0, Math.ceil((Math.min(d.end, r.endsAt ?? d.end) - start) / step) - from);
        if (count || (d.today && failed)) d.bands.push({ ...base, every: describeSchedule(r.schedule), count, failed: d.today ? failed : 0, kept: d.today ? earlier.length : 0 });
      }
      continue;
    }
    for (const h of earlier) today.entries.push({ ...base, at: h.at, time: clockTime(c, h.at), ran: h.status, ...(h.via === "schedule" || h.event ? {} : { byHand: true }) });
    const cron = r.schedule.kind === "cron" ? readCron(r.schedule.cron) : "";
    // A custom schedule that runs a few times a day has them all in the week; of one that runs more often only the next is shown.
    if (r.schedule.kind === "cron" && (typeof cron === "string" || cron.times.length > MOST_DATED)) {
      patterns.push(base);
      const at = r.host?.nextAt;
      if (typeof at === "number" && at > runsFrom(r, now) && at < until) put(at, base);
      continue;
    }
    let times: number[];
    if (step !== undefined) {
      times = [];
      for (let t = firstOf(r, step, now) ?? last; t < last; t += step) times.push(t);
    } else times = nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), typeof cron === "string" ? 9 : 8 * MOST_DATED + 1); // a week holds at most eight of a once-a-day time
    for (const at of times) {
      if (at >= until) continue;
      const own = ownClock(r.schedule, at, c);
      put(at, { ...base, ...(own ? { own } : {}) });
    }
  }
  for (const d of days) d.entries.sort((a, b) => a.at - b.at || a.label.localeCompare(b.label));
  return { days, now: clockTime(c, now), events, patterns, clashes: clashesIn(days), paused: routines.filter((r) => !r.enabled && r.ranOnce === undefined && !ended(r, now)).length, on: on.length };
}

/** Runs still to come that crowd together, the same group on several days told once. Runs of a band are everywhere, so they don't count. */
export function clashesIn(days: readonly WeekDay[]): WeekClash[] {
  const found = new Map<string, WeekClash>();
  const all = days.flatMap((d) => d.entries.filter((e) => !e.ran).map((e) => ({ e, day: d.name })));
  for (let i = 0; i < all.length;) {
    const lead = all[i] as (typeof all)[number];
    let j = i;
    const group = new Map<string, string>();
    while (j < all.length && (all[j] as typeof lead).e.at - lead.e.at <= CLASH_WINDOW) { const { e } = all[j] as typeof lead; group.set(e.id, e.label); j++; }
    if (group.size < CLASH_MIN) { i++; continue; }
    const key = [...group.keys()].sort().join("\n");
    const had = found.get(key);
    if (had) { if (!had.days.includes(lead.day)) had.days.push(lead.day); }
    else found.set(key, { routines: [...group].map(([id, label]) => ({ id, label })), time: lead.e.time, days: [lead.day] });
    i = j;
  }
  return [...found.values()].sort((a, b) => b.routines.length - a.routines.length || b.days.length - a.days.length);
}

/** "“A”, “B” and “C” start within five minutes of each other, at about 09:00 today." */
export function clashWords(c: WeekClash): string {
  const names = c.routines.map((r) => `“${r.label}”`);
  const shown = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names;
  const who = `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  const [one] = c.days;
  const when = c.days.length > 1 ? `on ${c.days.length} days this week` : one === "Today" || one === "Tomorrow" ? one.toLowerCase() : `on ${one}`;
  return `${who} start within five minutes of each other, at about ${c.time} ${when}.`;
}

/** "Every 15 minutes, 96 times", and for today what is left of it. */
export function bandWords(b: WeekBand, today: boolean): string {
  const n = b.count.toLocaleString("en-US");
  const left = b.count === 0 ? "no more today" : today ? (b.count === 1 ? "once more today" : `${n} more times today`) : b.count === 1 ? "once" : `${n} times`;
  return `${b.every}, ${left}${!b.failed ? "" : b.kept === 1 ? ". The last run did not finish" : `. ${b.failed} of the last ${b.kept} runs did not finish`}`;
}
