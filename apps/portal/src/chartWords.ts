// What a screen reader is told in place of a bar chart: what it counts, over which time, and where the highest bar is.
import { plural } from "./util";

const DAY_MS = 86_400_000;
/** The highest bar; the first one when several are as high, as the page's own "Peak" line has it. */
function highest(values: readonly number[]): { at: number; n: number } {
  const n = Math.max(0, ...values);
  return { at: values.indexOf(n), n };
}

/** `hourlyBuckets`: one bar an hour, the last one is the hour of `now`. */
export function eventsPerHourLabel(values: readonly number[], now = Date.now()): string {
  const what = `Events per hour over the last ${values.length} hours`;
  const top = highest(values);
  if (!top.n) return `${what}: none`;
  const hour = new Date(now - (values.length - 1 - top.at) * 3_600_000);
  hour.setMinutes(0, 0, 0);
  return `${what}: ${values.reduce((a, b) => a + b, 0)} in all, the most ${top.n} at ${hour.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** The day a bar of `Overview.activity` stands for, `back` bars before the last. The Portal counts by the days of UTC, so in the evening or
 *  at night the last one can be another day than it is where the reader is. At noon, so no clock change moves it. */
export function dayOfBar(back: number, now: number): Date {
  const d = new Date(now - back * DAY_MS);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
}

/** `Overview.activity`: one bar a day, the day it is now last. */
export function eventsPerDayLabel(values: readonly number[], now = Date.now()): string {
  const what = `Events per day over the last ${plural(values.length, "day")}`;
  const top = highest(values);
  if (!top.n) return `${what}: none`;
  const back = values.length - 1 - top.at;
  const day = (bars: number) => { const d = dayOfBar(bars, now); return bars === 0 && d.toDateString() === new Date(now).toDateString() ? "today" : `on ${d.toLocaleDateString(undefined, { day: "numeric", month: "long" })}`; };
  return `${what}: the most ${top.n} ${day(back)}${back === 0 ? "" : `, ${values[values.length - 1]} ${day(0)}`}`;
}
