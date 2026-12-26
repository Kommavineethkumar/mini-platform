// How the week and the month are drawn, as this person likes them: with or without the weekend, a few days at a time, how tall an hour is,
// and week numbers. Kept on this device, never in the schedule: it changes what is on screen for one person and nothing for the others.
// Pure but for the hook. What is out of sight is always counted, so that no event is hidden without a word.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { addDays, expandEvents, isWeekend, startOfDay, weekDays, type Occurrence, type Span, type Stored, type WeekStart } from "./model";

export const VIEW_KEY = "schedule.view.v1";
export const HOUR_SIZES = ["small", "medium", "large"] as const;
export type HourSize = (typeof HOUR_SIZES)[number];
/** An hour in pixels. Medium is what the grid always had; small shows a working day without scrolling. */
export const HOUR_OF: Record<HourSize, number> = { small: 38, medium: 56, large: 84 };
export const HOUR_SAID: Record<HourSize, string> = { small: "Small hours", medium: "Medium hours", large: "Large hours" };
export const FEW_DAYS = 3;

export interface ViewOptions { weekend: boolean; /** The week shows three days, from the one it is at. */ few: boolean; hour: HourSize; weekNumbers: boolean; /** A line of the person's own for each day (dayLines.ts). */ lines: boolean }
export const USUAL: ViewOptions = { weekend: true, few: false, hour: "medium", weekNumbers: false, lines: false };

/** What was kept, with what is missing or not understood as it usually is. */
export function readView(v: unknown): ViewOptions {
  const o = typeof v === "object" && v !== null ? (v as Partial<Record<keyof ViewOptions, unknown>>) : {};
  const flag = (x: unknown, usual: boolean): boolean => (typeof x === "boolean" ? x : usual);
  return { weekend: flag(o.weekend, USUAL.weekend), few: flag(o.few, USUAL.few), hour: HOUR_SIZES.find((h) => h === o.hour) ?? USUAL.hour, weekNumbers: flag(o.weekNumbers, USUAL.weekNumbers), lines: flag(o.lines, USUAL.lines) };
}

/** One size up or down; the same at the end. */
export const hourBy = (at: HourSize, by: 1 | -1): HourSize => HOUR_SIZES[Math.min(HOUR_SIZES.length - 1, Math.max(0, HOUR_SIZES.indexOf(at) + by))] ?? at;

/** The first working day of the week a day is in. */
export const workdayIn = (day: number, weekStart: WeekStart): number => weekDays(day, weekStart).find((d) => !isWeekend(d)) ?? startOfDay(day);

/**
 * The days of the week on screen. A weekend that is hidden still shows while the schedule is at one of its days: somebody went there, by
 * Today on a Saturday or to an event on a Sunday, and has to see it.
 */
export function weekShown(anchor: number, weekStart: WeekStart, o: ViewOptions): number[] {
  if (o.few) return Array.from({ length: FEW_DAYS }, (_, i) => addDays(startOfDay(anchor), i));
  const week = weekDays(anchor, weekStart);
  return o.weekend || isWeekend(anchor) ? week : week.filter((d) => !isWeekend(d));
}
/** Where a step goes. From a weekend that is usually hidden to a working day, or every week after it would show the weekend too. */
export const weekStep = (anchor: number, by: 1 | -1, weekStart: WeekStart, o: ViewOptions): number =>
  o.few ? addDays(startOfDay(anchor), by * FEW_DAYS) : addDays(o.weekend ? startOfDay(anchor) : isWeekend(anchor) ? workdayIn(anchor, weekStart) : startOfDay(anchor), by * 7);

/** The rows of the month without the weekend, unless today is on it and is what the person went to. */
export const monthShown = (weeks: number[][], anchor: number, today: number, o: ViewOptions): number[][] =>
  o.weekend || (isWeekend(today) && startOfDay(anchor) === today) ? weeks : weeks.map((w) => w.filter((d) => !isWeekend(d)));

/** The days that belong to the period and are not drawn. */
export const daysHidden = (all: readonly number[], shown: readonly number[]): number[] => { const on = new Set(shown); return all.filter((d) => !on.has(d)); };

/** What is on days that are not drawn, each event once, without those that also reach into a day that is. */
export function hiddenEvents(stored: Stored[], hidden: readonly number[], shown: readonly number[], keep: (o: Occurrence) => boolean = () => true): Occurrence[] {
  const first = hidden[0], last = hidden.at(-1);
  if (first === undefined || last === undefined) return [];
  const on = (o: Span, d: number): boolean => o.start < addDays(d, 1) && o.end > d;
  return expandEvents(stored, { start: first, end: addDays(last, 1) }).filter((o) => hidden.some((d) => on(o.value, d)) && !shown.some((d) => on(o.value, d)) && keep(o));
}

export interface ViewChoice extends ViewOptions { change: (next: Partial<ViewOptions>) => void }
export function useViewOptions(): ViewChoice {
  const [options, setOptions] = useState(USUAL);
  // What is kept can arrive after a choice was made; the choice stands.
  const chosen = useRef(false), latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: VIEW_KEY })
      .then((r) => { if (alive && !chosen.current && r?.value !== undefined && r.value !== null) setOptions(readView(r.value)); })
      .catch(() => { /* nothing remembered, or no storage: as it usually is */ });
    return () => { alive = false; };
  }, []);
  const change = (next: Partial<ViewOptions>): void => {
    chosen.current = true;
    const value = { ...latest.current, ...next };
    latest.current = value;
    setOptions(value);
    mini.cap("storage.kv", "set", { key: VIEW_KEY, value }).catch(() => { /* it holds until Schedule closes */ });
  };
  return { ...options, change };
}
