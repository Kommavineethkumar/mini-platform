// How the habits go over a month, three months or a year: the share done of what was due, by day, week or month, by weekday and by
// habit, beside the same stretch of time before. Pure: the caller passes the marks and today.
import { bestRun, type DayState, dayStepOf, doneOn, type Habit, type Marks, nextLength, planned, planOn, type Run, runNow, runText, stateOn, trackedOn, weekStarts } from "./core";
import { DAY_IDS, type DayId, dateText, dayOf, longDate, monthOf, weekdayName, weekdayOf, weekOf, yearOf } from "./days";

export const RANGES = ["month", "quarter", "year"] as const;
export type Range = (typeof RANGES)[number];
const SAID: Record<Range, string> = { month: "the last 30 days", quarter: "the last 13 weeks", year: "the last 12 months" };
const BEFORE: Record<Range, string> = { month: "the 30 days before", quarter: "the 13 weeks before", year: "the year before" };

/** Done, of what was asked for. */
export interface Share { done: number; of: number }
const none = (): Share => ({ done: 0, of: 0 });
const add = (to: Share, more: Share) => { to.done += more.done; to.of += more.of; };
/** 0 to 100, or nothing where nothing was asked. Everything is only said of everything, and nothing only of nothing. */
export const percent = ({ done, of }: Share): number | undefined => (!of ? undefined : done >= of ? 100 : done ? Math.min(99, Math.max(1, Math.round((done / of) * 100))) : 0);

/** One day of one habit: its own share, and what a week that ended on it was short of. */
interface Day extends Share { short: number; off: boolean }

/**
 * Every day from `from` to `to`. What is due on a day counts on that day, and today only once it is done. A number of times a week is asked by
 * the week: each time counts on its day, up to that number, and what a whole week was short of counts on its last day. A week
 * with a day off, a skip or a pause in it is never held against the person.
 */
export function daysOf(h: Habit, marks: Marks, from: number, to: number, today: number): Day[] {
  const out: Day[] = [];
  let week = 0, start = Number.NaN;
  for (let d = from; d <= to; d++) {
    const plan = planOn(h, d), day: Day = { done: 0, of: 0, short: 0, off: marks.rest(d) && d >= h.from && !doneOn(h, marks, d) };
    if (plan.every === "week") {
      const first = weekOf(d, marks.week);
      if (first !== start) { start = first; week = 0; for (let e = first; e < d; e++) if (doneOn(h, marks, e)) week++; }
      if (doneOn(h, marks, d)) { week++; if (week <= plan.times) day.done = day.of = 1; }
      if (d === first + 6 && d < today && week < plan.times && Array.from({ length: 7 }, (_, i) => first + i).every((e) => trackedOn(h, marks, e) && !marks.at(e).skip && planOn(h, e).every === "week" && !marks.unread(e))) day.short = plan.times - week;
    } else {
      const s: DayState = stateOn(h, marks, d, today);
      if (s === "done") day.done = day.of = 1;
      else if (d !== today && (s === "notdone" || (s === "partly" && trackedOn(h, marks, d) && planned(plan, d)))) day.of = 1;
    }
    out.push(day);
  }
  return out;
}

const monthStart = (day: number, by = 0): number => { const at = yearOf(day) * 12 + monthOf(day) - 1 + by; return dayOf(Math.floor(at / 12), (at % 12) + 1, 1); };
/** The days a range covers, the same stretch before it, and the parts it is drawn in. */
export function spanOf(range: Range, today: number, week: number): { from: number; before: number; parts: { from: number; to: number }[] } {
  if (range === "month") return { from: today - 29, before: today - 59, parts: Array.from({ length: 30 }, (_, i) => ({ from: today - 29 + i, to: today - 29 + i })) };
  if (range === "quarter") {
    const from = weekOf(today, week) - 7 * 12;
    return { from, before: from - 7 * 13, parts: Array.from({ length: 13 }, (_, i) => ({ from: from + 7 * i, to: Math.min(today, from + 7 * i + 6) })) };
  }
  return { from: monthStart(today, -11), before: monthStart(today, -23), parts: Array.from({ length: 12 }, (_, i) => ({ from: monthStart(today, i - 11), to: Math.min(today, monthStart(today, i - 10) - 1) })) };
}

export interface Part extends Share { from: string; to: string; percent?: number }
export interface HabitShare extends Share { id: string; name: string; percent?: number; change?: number; line: (number | null)[]; run: Run & { text: string }; best: Run & { text: string }; next?: { from: number; to: number } }
export interface PastRun extends Run { text: string; from: string; to: string; now: boolean }
export interface MapDay extends Share { date: string; off?: boolean }
export interface Insights extends Share {
  range: Range; from: string; to: string; percent?: number;
  /** Points more or less than in the same stretch of time before, when that had enough to compare with. */
  change?: number;
  parts: Part[];
  weekdays: ({ day: DayId } & Part2)[];
  /** The weekday that goes best and the one that goes least well, when they are apart. */
  bestDay?: DayId; leastDay?: DayId;
  habits: HabitShare[];
  /** The longest runs of the one habit that was asked for. */
  runs?: PastRun[];
  /** Every day of the last 53 weeks, when it is asked for. */
  map?: MapDay[];
  text: string;
}
type Part2 = Share & { percent?: number };

const ENOUGH = 7, APART = 5;
export const MAP_WEEKS = 53;
const withPercent = (s: Share): Part2 => { const p = percent(s); return p === undefined ? { ...s } : { ...s, percent: p }; };
/** The change is only said when the time before had enough in it. */
const changeOf = (now: Share, before: Share): number | undefined => { const a = percent(now), b = percent(before); return a === undefined || b === undefined || before.of < ENOUGH ? undefined : a - b; };
const points = (n: number): string => `${Math.abs(n)} ${Math.abs(n) === 1 ? "point" : "points"}`;

/** The longest runs of days there were, the longest first. A habit counted by the week has them in weeks, which begin where they make the best run. */
export function pastRuns(h: Habit, marks: Marks, today: number, most = 3): PastRun[] {
  const start = Math.min(h.from, marks.first ?? today, today);
  if (planOn(h, today).every !== "week") return runsFrom(h, marks, start, false, today, most);
  return weekStarts(start, marks.week).map((from) => runsFrom(h, marks, from, true, today, most)).reduce((a, b) => ((b[0]?.count ?? 0) > (a[0]?.count ?? 0) ? b : a));
}
function runsFrom(h: Habit, marks: Marks, start: number, weeks: boolean, today: number, most: number): PastRun[] {
  const { unit } = runNow(h, marks, today);
  const all: { count: number; from: number; to: number }[] = [];
  let run: { count: number; from: number; to: number } | null = null;
  for (let d = start; d <= today; d += weeks ? 7 : 1) {
    const step = dayStepOf(h, marks, d, today);
    if (step === "ends") run = null;
    else if (step === "adds") { const to = weeks ? Math.min(d + 6, today) : d; if (run) { run.count++; run.to = to; } else { run = { count: 1, from: d, to }; all.push(run); } }
  }
  const last = run;
  return all.filter((r) => r.count > 1).sort((a, b) => b.count - a.count || b.to - a.to).slice(0, most).map((r) => ({ count: r.count, unit, text: runText({ count: r.count, unit }), from: dateText(r.from), to: dateText(r.to), now: r === last }));
}

export function insightsOf(all: readonly { habit: Habit; marks: Marks }[], range: Range, today: number, { map = false, runs = false }: { map?: boolean; runs?: boolean } = {}): Insights {
  const week = all[0]?.marks.week ?? 1, { from, before, parts } = spanOf(range, today, week), mapFrom = weekOf(today, week) - 7 * (MAP_WEEKS - 1), first = Math.min(before, mapFrom);
  const total = none(), was = none(), byPart = parts.map(none), byWeekday = DAY_IDS.map(none);
  const byDay = Array.from({ length: today - mapFrom + 1 }, () => ({ ...none(), off: 0 }));
  const partAt = (day: number) => parts.findIndex((p) => p.from <= day && day <= p.to);
  const habits = all.map(({ habit: h, marks }): HabitShare => {
    const now = none(), old = none(), line = parts.map(none);
    daysOf(h, marks, first, today, today).forEach((day, i) => {
      const at = first + i, whole = { done: day.done, of: day.of + day.short };
      if (at >= mapFrom) { const cell = byDay[at - mapFrom]; if (cell) { add(cell, day); if (day.off) cell.off++; } }
      if (at < before) return;
      if (at < from) { add(old, whole); return; }
      add(now, whole);
      const p = partAt(at), part = byPart[p], own = line[p], weekday = byWeekday[weekdayOf(at)];
      if (part) add(part, whole);
      if (own) add(own, whole);
      // A time in the week is on no weekday in particular, so only what was due on a day says how that weekday goes.
      if (weekday && planOn(h, at).every !== "week") add(weekday, day);
    });
    add(total, now); add(was, old);
    const run = runNow(h, marks, today), best = bestRun(h, marks, today), next = h.stopped === undefined && run.count ? nextLength(run) : null, change = changeOf(now, old);
    return { id: h.id, name: h.name, ...withPercent(now), ...(change === undefined ? {} : { change }), line: line.map((s) => percent(s) ?? null), run: { ...run, text: runText(run) }, best: { ...best, text: runText(best) }, ...(next ? { next } : {}) };
  });
  const change = changeOf(total, was), share = percent(total);
  const weekdays = byWeekday.map((s, i) => ({ day: DAY_IDS[i] as DayId, ...withPercent(s) })), known = weekdays.filter((d) => d.of >= 3).sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
  const best = known[0], least = known.at(-1), apart = best && least && known.length > 2 && (best.percent ?? 0) - (least.percent ?? 0) >= APART;
  const name = (d: DayId) => weekdayName(DAY_IDS.indexOf(d));
  const text = share === undefined ? `Nothing was due in ${SAID[range]}.` : [
    `${share}% done of what was due in ${SAID[range]}${change === undefined ? "" : change === 0 ? `, the same as in ${BEFORE[range]}` : `, ${points(change)} ${change > 0 ? "more" : "less"} than in ${BEFORE[range]}`}.`,
    apart ? `${name(best.day)} goes best with ${best.percent}%, ${name(least.day)} goes least well with ${least.percent}%.` : "",
  ].filter(Boolean).join(" ");
  const only = all.length === 1 ? all[0] : undefined;
  return {
    range, from: dateText(from), to: dateText(today), ...withPercent(total), ...(change === undefined ? {} : { change }),
    parts: parts.map((p, i) => ({ from: dateText(p.from), to: dateText(p.to), ...withPercent(byPart[i] ?? none()) })), weekdays, ...(apart ? { bestDay: best.day, leastDay: least.day } : {}), habits,
    ...(runs && only ? { runs: pastRuns(only.habit, only.marks, today) } : {}),
    ...(map ? { map: byDay.map((d, i) => ({ date: dateText(mapFrom + i), done: d.done, of: d.of, ...(d.off && !d.of ? { off: true } : {}) })) } : {}), text,
  };
}

/** The change in words: "Up 5 points", "Down 3 points", "The same". */
export const changeText = (n: number): string => (n === 0 ? "The same" : `${n > 0 ? "Up" : "Down"} ${points(n)}`);
export const comparedTo = (range: Range): string => BEFORE[range];
export const rangeText = (range: Range): string => SAID[range];

/** One day of the picture in words: "Tuesday 22 December: 3 of 4 done". */
export function mapWords(d: MapDay, today: number, at: number): string {
  return `${longDate(at, today)}: ${d.of ? `${d.done} of ${d.of} done` : d.off ? "a day off" : at === today ? "nothing done yet" : "nothing due"}`;
}
/** How dark a day is drawn, 0 to 4. */
export const shade = ({ done, of }: Share): number => (!of || !done ? 0 : done >= of ? 4 : Math.min(3, Math.max(1, Math.ceil((done / of) * 3.999))));
