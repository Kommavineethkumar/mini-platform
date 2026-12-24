// "How it is going, week by week" (Labs, this app's `labsHealthWeeks` setting, off by default). The health the check-ins gave in each
// of the last eight weeks, and one plain sentence about it. Pure: HealthWeeks.tsx draws it.
//
// A week starts on Monday at the person's own midnight. A week with several check-ins goes by its last one, and says when they
// differed. Posts this app writes by itself (a weekly check, a release snapshot) carry a health nobody chose, so they are not counted.
import { healthLabel, type Health, type Update } from "./core";
import { isCapped } from "./checkinBody";
import { dateWords } from "./days";

export const WEEKS = 8;
export interface Week {
  start: number; end: number; health: Health | null; count: number; differed: boolean;
  /** False when none was found but some of the week is older than the oldest update the list holds: "no check-in" would be a guess. */
  known: boolean;
}

/** Monday 00:00 of the week a time falls in, `add` weeks on. By calendar day, so a clock change or a new year never shifts it. */
export function weekStart(at: number, add = 0): number {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + 7 * add).getTime();
}

const automatic = (u: Update): boolean => /^Weekly check \d{4}-W\d{2}:/.test(u.title ?? "") || u.body.startsWith("Release snapshot captured.");

/** The last eight weeks, oldest first, this week last. */
export function healthWeeks(feed: readonly Update[], now: number, shared: boolean): Week[] {
  const oldest = isCapped(feed, shared) ? Math.min(...feed.map(u => u.createdAt)) : -Infinity;
  return Array.from({ length: WEEKS }, (_, i) => {
    const start = weekStart(now, i + 1 - WEEKS), end = weekStart(now, i + 2 - WEEKS);
    const mine = feed.filter(u => u.createdAt >= start && u.createdAt < end && !automatic(u));
    const last = mine.reduce<Update | null>((a, u) => (!a || u.createdAt > a.createdAt ? u : a), null);
    return { start, end, health: last?.health ?? null, count: mine.length, differed: mine.some(u => u.health !== last?.health), known: !!last || start >= oldest };
  });
}

/** One week alone says nothing about how it is going. */
export const worthShowing = (weeks: readonly Week[]): boolean => weeks.filter(w => w.health).length >= 2;

export const weekName = (w: Week, now: number): string => w.end > now ? "This week" : `Week of ${dateWords(w.start, now)}`;
/** The whole of what a column shows, in words. */
export function weekLabel(w: Week, now: number): string {
  if (!w.health) return `${weekName(w, now)}: ${w.known ? "No check-in" : "Older than the check-ins shown here"}`;
  const several = w.count > 1 ? `, by the last of ${w.count} check-ins${w.differed ? ", which differed" : ""}` : "";
  return `${weekName(w, now)}: ${healthLabel(w.health)}${several}`;
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight"];
const count = (n: number) => NUMBERS[n] ?? String(n);
const weeksOf = (n: number) => n === 1 ? "a week" : `${count(n)} weeks`;

/** "At risk for two weeks, after five on track." */
export function summary(weeks: readonly Week[], now: number): string {
  const current = weeks.length - 1;
  let end = current;
  while (end >= 0 && !weeks[end]?.health) end--;
  const latest = weeks[end], health = latest?.health;
  if (!latest || !health) return "";
  /** The first week of the stretch that ends at `from` and stays the same. */
  const back = (from: number) => { let i = from; while (i > 0 && weeks[i - 1]?.health === weeks[from]?.health && weeks[i - 1]?.known) i--; return i; };
  const start = back(end), n = end - start + 1, label = healthLabel(health);
  const week = `the week of ${dateWords(latest.start, now)}`;
  const long = n === weeks.length ? `${label} in all ${count(n)} weeks`
    : n === 1 ? `${label} ${end === current ? "this week" : end === current - 1 ? "last week" : `in ${week}`}`
      : `${label} for ${count(n)} weeks${end < current - 1 ? ` up to ${week}` : ""}`;
  const before = weeks[start - 1];
  let after = "";
  if (before?.known) {
    const from = back(start - 1), m = start - from;
    if (before.health) after = `, after ${n === 1 ? `${weeksOf(m)} ` : `${count(m)} `}${healthLabel(before.health).toLowerCase()}`;
    else if (from > 0 && weeks[from - 1]?.known) after = `, after ${weeksOf(m)} with no check-in`;
  }
  const quiet = current - end;
  const since = quiet === 0 ? "" : quiet === 1 ? " No check-in yet this week." : ` No check-in in the ${count(quiet)} weeks since.`;
  return `${long}${after}.${since}`;
}
