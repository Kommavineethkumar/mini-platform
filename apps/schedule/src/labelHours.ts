// The hours of a week by the person's labels, beside the hours a week they want to give each ("Where the week went", weekWent.ts).
// Counted as the rest of that window is: only this person's own time, up to now in the week that is going on, and time under two
// events of one label once. Pure: LabelWeek.tsx draws it.
import { takesTimeOf } from "./freeTime";
import { GOAL_MAX, labelOf, type Kept, type Label } from "./labels";
import { shortLength } from "./lengths";
import { MINUTE, addDays, type Occurrence, type Span } from "./model";
import { covered, takes, type WeekState, type WentArgs } from "./weekWent";
import { COMMON } from "./workHours";

export interface LabelTime { /** Undefined: the events without a label. */ label: Label | undefined; /** Spent up to the point the week is counted to; for a week ahead, planned. */ ms: number; /** What is still planned after that. */ left: number; goal: number | null }

/** Each label with time or a goal, most time first, and the time without a label last. Nothing while there are no labels. */
export function labelWeek({ occurrences, week, me, declined, hours = COMMON, until, kept }: Omit<WentArgs, "now"> & { until: number; kept: Kept }): LabelTime[] {
  if (kept.labels.length === 0) return [];
  const end = addDays(week, 7), spans = new Map<string, Span[]>();
  const mine = (o: Occurrence) => (me === null || takesTimeOf(o, me, me)) && !declined(o);
  for (const o of occurrences) if (mine(o)) { const id = labelOf(kept, o.eventId)?.id ?? ""; spans.set(id, [...(spans.get(id) ?? []), ...takes(o.value, hours)]); }
  const row = (label: Label | undefined): LabelTime => {
    const all = spans.get(label?.id ?? "") ?? [], ms = covered(all, week, until);
    return { label, ms, left: covered(all, week, end) - ms, goal: label?.goal === undefined ? null : label.goal * MINUTE };
  };
  const some = (t: LabelTime) => t.ms + t.left >= MINUTE;
  const rows = kept.labels.map(row).filter((t) => some(t) || t.goal !== null).sort((a, b) => b.ms + b.left - a.ms - a.left), none = row(undefined);
  return rows.length > 0 && some(none) ? [...rows, none] : rows;
}

const long = (ms: number): string => (ms >= MINUTE / 2 ? shortLength(ms) : "No time");
/** "3 hr of 8 hr, 2 hr still planned". */
export function timeSaid(t: LabelTime, state: WeekState): string {
  const spent = t.goal === null ? long(t.ms) : `${long(t.ms)} of ${shortLength(t.goal)}`;
  return state === "now" && t.left >= MINUTE ? `${spent}, ${shortLength(t.left)} still planned` : state === "ahead" && t.goal === null ? `${spent} planned` : spent;
}
/** How it stands beside the goal, in words; null without one. */
export function goalSaid(t: LabelTime, state: WeekState): string | null {
  if (t.goal === null) return null;
  const short = t.goal - t.ms, open = short - t.left;
  if (short < MINUTE / 2) return state === "ahead" ? "Planned in full" : "Goal reached";
  if (state === "now") return open < MINUTE / 2 ? "What is planned reaches the goal" : `${shortLength(open)} to plan`;
  return state === "over" ? `${shortLength(short)} short` : `${shortLength(short)} to plan`;
}
/** The parts of the bar, from 0 to 1: of the goal, or beside the longest where there is none. */
export function barOf(t: LabelTime, most: number): { done: number; planned: number } {
  const of = t.goal ?? most, part = (ms: number) => (of > 0 ? Math.min(1, ms / of) : 0);
  return { done: part(t.ms), planned: part(t.ms + t.left) };
}

/** Minutes a week from the hours that were typed ("7.5" or "7,5"): 0 for an empty box, which takes the goal away, null when it is no such number. */
export function goalFrom(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return 0;
  const minutes = /^\d{1,3}(?:\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 60) : Number.NaN;
  return minutes >= 15 && minutes <= GOAL_MAX ? minutes : null;
}
export const goalText = (minutes: number | undefined): string => (minutes === undefined ? "" : String(Math.round((minutes / 60) * 100) / 100));
