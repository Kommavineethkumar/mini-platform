// "Plans that move with the day" (Labs, `labsPlansMove`, off by default): what has become of the time a person set aside, and where
// it could go. Pure: usePlansMove.ts keeps what was chosen and writes, PlansMoveLine.tsx draws the one line above the days.
//
// A meeting that lands on a block is landedOn.ts's to say, and running late in the middle of the day is "Move the rest of the day"
// (restOfDay.ts). What is left is the evening: the working day is ending and some of today's blocks passed with their tasks still
// open. They can go to the next working day.
// Only the person's own blocks are ever moved: time for a Board task or for to-dos in Notes, or "Focus time" that was held
// (blocksList.ts). Never any other event, never one that repeats, and never without a press. Where a block goes is worked out by fitTasks.ts, like a new one.
import { thingsOf, type Thing } from "./about";
import { isHeld } from "./blocksList";
import { GAP, nextOpen } from "./fitTasks";
import { keeping, leftOf, slippedBlocks, type PlanTask, type TaskBlock } from "./taskBlocks";
import { spacedTimes } from "./freeTime";
import { workDay } from "./lengths";
import { MINUTE, addDays, clock, dayKey, daysBetween, startOfDay, type Occurrence, type ScheduleEvent, type Span, type Stored } from "./model";
import type { WorkHours } from "./workHours";

/** One stretch of time this person set aside: for a Board task or to-dos from Notes, or as focus time (`of` empty). */
export interface OwnBlock { id: string; private: boolean; value: ScheduleEvent; of: Thing[] }
/** A block and the time it could have instead; null when no open time was found. */
export interface Move { block: OwnBlock; to: Span | null }

/** The person's own blocks that can be moved. `allMine`: a schedule of this person's alone. */
export function ownBlocks(stored: Stored[], allMine: boolean): OwnBlock[] {
  return stored.flatMap((s): OwnBlock[] => {
    if (!(s.private || allMine) || s.readOnly || (s.value.repeat ?? "none") !== "none") return [];
    const of = thingsOf(s.value);
    return of.length > 0 || isHeld(s.value) ? [{ id: s.id, private: s.private, value: s.value, of }] : [];
  }).sort((a, b) => a.value.start - b.value.start || (a.id < b.id ? -1 : 1));
}

/** What is known of everything a block is for. */
export const tasksFor = (b: OwnBlock, tasks: ReadonlyMap<string, PlanTask>): PlanTask[] => b.of.flatMap((t) => tasks.get(t.key) ?? []);

/** What is there around the blocks that are to move: other blocks of task time keep their distance, everything else is just taken. */
export interface Around { busy: Span[]; blocks: Span[]; now: number; hours?: WorkHours | undefined }
/** `taken`: the occurrences that take this person's time, their blocks among them. */
export function aroundOf(moving: OwnBlock[], blocks: OwnBlock[], taken: Occurrence[], now: number): Around {
  const gone = new Set(moving.map((b) => b.id));
  const task = new Set(blocks.filter((b) => b.of.length > 0).map((b) => b.id));
  return {
    busy: taken.filter((o) => !gone.has(o.eventId) && !task.has(o.eventId)).map((o) => o.value),
    blocks: blocks.filter((b) => b.of.length > 0 && !gone.has(b.id)).map((b) => b.value), now,
  };
}

// ------------------------------------------------------------------ the end of the day

/** The last working hour of today, and everything after it. On a day off that is the last of the usual hours. */
export const dayIsEnding = (now: number, hours?: WorkHours): boolean => now >= workDay(startOfDay(now), hours).to - 60 * MINUTE;

/** Today's blocks that passed with their tasks still open: the slipped ones of Fit my tasks, of this one day. A shared one is there for what is left of it. */
export function missedToday(blocks: OwnBlock[], tasks: PlanTask[], all: TaskBlock[], now: number): OwnBlock[] {
  const slipped = new Map(slippedBlocks(all, tasks, now).map((b) => [b.id, b])), today = dayKey(now);
  return blocks.flatMap((b) => {
    const was = dayKey(b.value.start) === today ? slipped.get(b.id) : undefined;
    if (!was) return [];
    const of = leftOf(was, all, tasks, now);
    return [{ ...b, of, value: keeping(was, of) }];
  });
}

/** The next open time from tomorrow on. */
export function laterDay(moving: OwnBlock[], around: Around): Move[] {
  // One after the other in the order they were in: the first of today is the first of tomorrow.
  const to = nextOpen({ lengths: moving.map((b) => b.value.end - b.value.start), busy: around.busy, blocks: around.blocks, now: addDays(startOfDay(around.now), 1), hours: around.hours });
  return moving.map((block, i) => ({ block, to: to[i] ?? null }));
}

/** How many other times a block is offered, and how many days are looked through for them. */
const OTHER_TIMES = 6, OTHER_DAYS = 28;
/** A few other open times for one block, around what is taken and ten minutes from the other blocks. Its own time now counts as taken. */
export function otherTimes(o: { at: Span; busy: Span[]; blocks: Span[]; from: number; now: number; hours?: WorkHours | undefined }): Span[] {
  const round = (s: Span): Span => ({ start: s.start - GAP * MINUTE, end: s.end + GAP * MINUTE });
  return spacedTimes({ busy: [...o.busy, o.at, ...o.blocks.map(round)], length: o.at.end - o.at.start, from: Math.max(startOfDay(o.now), o.from), now: o.now, days: OTHER_DAYS, most: OTHER_TIMES, hours: o.hours });
}

/** What "Leave it" is remembered by for a block that did not happen. */
export const passedKey = (why: "missed", b: { id: string; value: Span }): string => `${why} ${b.id} ${b.value.start}`;

// ------------------------------------------------------------------ remembered

/** The `storage.kv` key what was left as it is is kept under, on this device only. */
export const LEFT_KEY = "schedule:plansLeft";
const LEFT_KEPT = 200;
export const parseLeft = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 2000).slice(-LEFT_KEPT) : []);
export const withLeft = (was: readonly string[], keys: readonly string[]): string[] => [...was.filter((k) => !keys.includes(k)), ...keys].slice(-LEFT_KEPT);

// ------------------------------------------------------------------ words

/** "3 PM" on the block's own day, "tomorrow, 9 AM", "Thu, 9 AM" within a week, else with the date. */
export function whereSaid(to: Span, from: Span, now: number, hour12: boolean): string {
  const time = clock(to.start, hour12), n = daysBetween(now, to.start);
  if (dayKey(to.start) === dayKey(from.start)) return time;
  return n === 0 ? `today, ${time}` : n === 1 ? `tomorrow, ${time}`
    : `${new Date(to.start).toLocaleDateString(undefined, n < 7 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}

/** "“Write the report” did not happen today.", "2 things did not happen today." */
export const missedSaid = (list: OwnBlock[]): string => (list.length === 1 ? `“${list[0]?.value.title ?? ""}” did not happen today.` : `${list.length} things did not happen today.`);

/** "Move to tomorrow", "Move to Monday"; with more than one day among them, "Move to open times". */
export function missedPress(moves: Move[], now: number): string {
  const days = [...new Set(moves.flatMap((m) => (m.to ? [startOfDay(m.to.start)] : [])))], [day] = days;
  if (day === undefined || days.length > 1) return "Move to open times";
  const n = daysBetween(now, day);
  return n === 1 ? "Move to tomorrow" : n < 7 ? `Move to ${new Date(day).toLocaleDateString(undefined, { weekday: "long" })}` : "Move to open times";
}
