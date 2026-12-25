// What a widget's one-line box read out of the words about when (`WidgetAdd.when`, CONTRACT § 3.7 "What the box understands"): the shape an
// app's action gets, read back the same way by the app and by the window that passes it on. The reading of the words is the kit's
// (ui/kit/src/widgetWhen.ts).
import { readDays, readRepeats, type Repeats } from "./reminderDays";

/** `at` is always there: the first time, or the next one of a repeat. At most one of `minutes`, `every`, `daily` and `repeats` stands beside it. */
export interface WidgetWhen {
  /** With its offset from UTC: "2026-12-24T18:00:00.000+05:30". */
  at: string;
  /** The person's time zone, so that a repeat keeps its time when the clocks change. */
  timeZone?: string;
  /** A timer: this many minutes from the moment it was sent. */
  minutes?: number;
  /** Every so often: "30m", "2h", "2d". */
  every?: string;
  /** Every day at this time ("18:00"), or only on these days of the week, 0 is Sunday. */
  daily?: string; days?: number[];
  /** Every month or year, on this day of the month. */
  repeats?: Repeats; day?: number;
}

export const LENGTH_MAX = 1440;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/, ZONE = /^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/;
const whole = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
export const readLength = (v: unknown): number | undefined => (whole(v, LENGTH_MAX) ? v : undefined);

/** Only what is known of it, or undefined when it says no time. */
export function readWidgetWhen(v: unknown): WidgetWhen | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const w = v as Record<string, unknown>;
  if (typeof w.at !== "string" || !AT.test(w.at) || !Number.isFinite(Date.parse(w.at))) return undefined;
  const out: WidgetWhen = { at: w.at, ...(typeof w.timeZone === "string" && ZONE.test(w.timeZone) ? { timeZone: w.timeZone } : {}) };
  const repeats = readRepeats(w.repeats), days = readDays(w.days);
  if (readLength(w.minutes)) return { ...out, minutes: w.minutes as number };
  if (typeof w.every === "string" && /^[1-9]\d{0,3}[mhd]$/.test(w.every)) return { ...out, every: w.every };
  if (typeof w.daily === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(w.daily)) return { ...out, daily: w.daily, ...(days ? { days } : {}) };
  return repeats ? { ...out, repeats, ...(whole(w.day, 31) ? { day: w.day } : {}) } : out;
}
