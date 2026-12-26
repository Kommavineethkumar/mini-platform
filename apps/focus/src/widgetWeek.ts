// The last 7 days under the Focus widget: a bar a day, and the total beside what 7 days usually hold. The same days as the "Last 7 days"
// on Focus's own screen, from the blocks it keeps. Only minutes, never what a block was for. Pure.
import type { WidgetDays } from "@mini/types";
import { KEPT_BLOCKS } from "./spentTime";

/** A finished block: when it was finished (ms), and the minutes that were focused. */
export interface DoneBlock { at: number; minutes: number }
const WEEK = 7;
/** "Usually" is the average of the weeks before this one: at least two, at most four. */
const WEEKS_MIN = 2, WEEKS_MAX = 4;
const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * Nothing until two of the days have some focus on them. The weeks before are cut at this time of the day too, so a morning is not held
 * against whole days, and only a week that Focus still has all of counts: from its first day with a block on.
 */
export function lastDays(log: readonly DoneBlock[], now: number, say: (minutes: number) => string): WidgetDays | undefined {
  const blocks = log.filter((b) => Number.isFinite(b.at) && Number.isFinite(b.minutes) && b.minutes > 0 && b.at <= now);
  const d = new Date(now), y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  // By the calendar, so a clock change moves no block to another day.
  const midnight = (back: number): number => new Date(y, m, day - back).getTime();
  const between = (from: number, to: number): number => blocks.reduce((n, b) => (b.at >= from && b.at < to ? n + b.minutes : n), 0);
  const bars = Array.from({ length: WEEK }, (_, i) => between(midnight(WEEK - 1 - i), midnight(WEEK - 2 - i)));
  if (bars.filter((n) => n > 0).length < 2) return undefined;

  const oldest = blocks.reduce((n, b) => Math.min(n, b.at), Number.POSITIVE_INFINITY), o = new Date(oldest);
  const known = log.length >= KEPT_BLOCKS ? oldest : new Date(o.getFullYear(), o.getMonth(), o.getDate()).getTime();
  let minutes = 0, weeks = 0;
  for (let back = 1; back <= WEEKS_MAX; back++) {
    const from = midnight(WEEK * back + WEEK - 1), to = new Date(y, m, day - WEEK * back, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
    if (from < known) break;
    minutes += between(from, to + 1);
    weeks++;
  }
  const usual = weeks >= WEEKS_MIN ? Math.round(minutes / weeks / 5) * 5 : 0, first = new Date(y, m, day - WEEK + 1);
  return {
    text: `${say(bars.reduce((n, b) => n + b, 0))} in ${WEEK} days${usual ? `, usually about ${say(usual)}` : ""}`,
    from: `${first.getFullYear()}-${pad(first.getMonth() + 1)}-${pad(first.getDate())}`, bars, values: bars.map(say),
  };
}
