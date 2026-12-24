// "Plans that move with the day" (Labs, `labsPlansMove`, off by default): what has become of the time a person set aside, and where
// it could go. Pure: usePlansMove.ts keeps what was chosen and writes, PlansMoveLine.tsx draws the one line above the days.
//
// Three things make a plan untrue, and each has its answer:
//  - an event that takes the person's time now lies on a block that is still ahead: the block can go to the next open time;
//  - a block has started and nothing came of it yet: the rest of today can move down, around the meetings;
//  - the working day is ending and some of today's blocks passed with their tasks still open: they can go to the next working day.
// Only the person's own blocks are ever moved: time for a Board task or for to-dos in Notes, or "Focus time" that was held (blocksList.ts). Never any other
// event, never one that repeats, and never without a press. Where a block goes is worked out by fitTasks.ts, like a new one.
import { thingsOf, type Thing } from "./about";
import { isHeld } from "./blocksList";
import { FIT_DAYS, GAP, deadlineOf, nextOpen, placeEach, type Look } from "./fitTasks";
import { keeping, leftOf, slippedBlocks, type PlanTask, type TaskBlock } from "./taskBlocks";
import { overlaps, quarterFrom } from "./freeTime";
import { workDay } from "./lengths";
import { MINUTE, addDays, clock, dayKey, daysBetween, minuteOfDay, startOfDay, type Occurrence, type ScheduleEvent, type Span, type Stored } from "./model";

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

/** Everything it was set aside for is finished. */
export const isDone = (b: OwnBlock, done: ReadonlySet<string>): boolean => b.of.length > 0 && b.of.every((t) => done.has(t.key));
/** What is known of everything a block is for. */
export const tasksFor = (b: OwnBlock, tasks: ReadonlyMap<string, PlanTask>): PlanTask[] => b.of.flatMap((t) => tasks.get(t.key) ?? []);
/** What is to be done first of what a block is for: the soonest date that is still ahead, else the last one that passed. */
function dueFor(b: OwnBlock, tasks: ReadonlyMap<string, PlanTask>, now: number): PlanTask | undefined {
  const dated = tasksFor(b, tasks).flatMap((task) => { const by = deadlineOf(task); return by !== null ? [{ task, by }] : []; }).sort((x, y) => x.by - y.by);
  return (dated.find((x) => x.by > now) ?? dated[dated.length - 1])?.task;
}

/** What is there around the blocks that are to move: other blocks of task time keep their distance, everything else is just taken. */
interface Around { busy: Span[]; blocks: Span[]; now: number }
/** `taken`: the occurrences that take this person's time, their blocks among them. */
export function aroundOf(moving: OwnBlock[], blocks: OwnBlock[], taken: Occurrence[], now: number): Around {
  const gone = new Set(moving.map((b) => b.id));
  const task = new Set(blocks.filter((b) => b.of.length > 0).map((b) => b.id));
  return {
    busy: taken.filter((o) => !gone.has(o.eventId) && !task.has(o.eventId)).map((o) => o.value),
    blocks: blocks.filter((b) => b.of.length > 0 && !gone.has(b.id)).map((b) => b.value), now,
  };
}

// ------------------------------------------------------------------ something lies on a block

/** An entry from midnight to midnight says something about the day (a birthday, a trip); it is not a meeting that landed on a block. */
export const isWholeDay = (s: Span): boolean => minuteOfDay(s.start) === 0 && minuteOfDay(s.end) === 0;

export interface Covered { block: OwnBlock; by: [Occurrence, ...Occurrence[]] }

/** The blocks that are not over yet and share time with an event, with those events. Two blocks of the person's own are no clash. */
export function coveredBlocks(blocks: OwnBlock[], taken: Occurrence[], now: number): Covered[] {
  const own = new Set(blocks.map((b) => b.id));
  const events = taken.filter((o) => !own.has(o.eventId) && !isWholeDay(o.value) && thingsOf(o.value).length === 0);
  return blocks.flatMap((block): Covered[] => {
    if (block.value.end <= now) return [];
    const [first, ...rest] = events.filter((o) => overlaps(o.value, block.value)).sort((a, b) => a.value.start - b.value.start);
    return first ? [{ block, by: [first, ...rest] }] : [];
  });
}

/**
 * Those worth an offer: still ahead, their task not finished, and the event got there after the block did. A block that was last
 * written after every event on it was put there by the person with the event in sight, so it is left where it is.
 */
export function toOffer(covered: Covered[], o: { done: ReadonlySet<string>; now: number; writtenAt: (id: string, isPrivate: boolean) => number | undefined }): Covered[] {
  return covered.filter(({ block, by }) => {
    if (block.value.start <= o.now || isDone(block, o.done)) return false;
    const mine = o.writtenAt(block.id, block.private);
    return mine === undefined || by.some((e) => (o.writtenAt(e.eventId, e.private) ?? Infinity) >= mine);
  });
}

/** What "Leave it" is remembered by: this block at this time under these events. Another event, or another time, is a new question. */
export const coveredKey = ({ block, by }: Covered): string =>
  `on ${block.id} ${block.value.start}-${block.value.end} ${by.map((o) => `${o.id}@${o.value.start}`).sort().join(" ")}`;

/** On its own day, later first and then earlier; then before its task is due; and only then after that. */
function looksFor(b: OwnBlock, task: PlanTask | undefined, now: number): Look {
  const day = startOfDay(b.value.start), next = addDays(day, 1), last = addDays(startOfDay(now), FIT_DAYS);
  const by = task ? deadlineOf(task) : null;
  const due = by !== null && by > next ? Math.min(by, last) : next;
  const windows: Look["windows"] = [{ start: Math.max(now, b.value.start), end: next, own: true }, { start: Math.max(now, day), end: next, own: true }, { start: next, end: due }, { start: by === null ? next : due, end: last }];
  return { length: b.value.end - b.value.start, windows: windows.filter((w) => w.end > w.start) };
}

/** A time for each of these blocks, all of them at once, so that no two are offered the same. */
export function movesFor(moving: OwnBlock[], tasks: ReadonlyMap<string, PlanTask>, around: Around): Move[] {
  const to = placeEach({ ...around, looks: moving.map((b) => looksFor(b, dueFor(b, tasks, around.now), around.now)) });
  return moving.map((block, i) => ({ block, to: to[i] ?? null }));
}

// ------------------------------------------------------------------ running late

/** How late: from now on, or so many minutes after the first block was to start. */
export const DELAYS = ["now", "15", "30", "60"] as const;
export type Delay = (typeof DELAYS)[number];
/** A block has to have been waiting this long, in minutes, before it is brought up. */
export const LATE_AFTER = 10;

/** What is left of today: blocks that are not over, and those that `passed` with their task still open (`missedToday`). Finished tasks need no time. */
export function restOfToday(blocks: OwnBlock[], passed: OwnBlock[], done: ReadonlySet<string>, now: number): OwnBlock[] {
  const today = dayKey(now), open = new Map(passed.map((b) => [b.id, b]));
  return blocks.flatMap((b) => (dayKey(b.value.start) !== today ? [] : b.value.end > now ? (isDone(b, done) ? [] : [b]) : open.get(b.id) ?? []));
}

/** What a delay counts from: the block that has started, or now when the last one is over already, or the first one ahead. */
function lateFrom(rest: OwnBlock[], now: number): number {
  const going = rest.find((b) => b.value.start <= now && b.value.end > now);
  return going ? going.value.start : Math.max(rest[0]?.value.start ?? now, now);
}
/** Where the first block would start with a delay. */
const firstStart = (rest: OwnBlock[], by: Delay, now: number): number => Math.max(quarterFrom(now), by === "now" ? 0 : quarterFrom(lateFrom(rest, now) + Number(by) * MINUTE));

/** The delays that make a difference, none twice: a meeting right ahead can make them all the same. "Start from now" only once a time has come. */
export function delaysFor(rest: OwnBlock[], around: Around): Delay[] {
  const { now } = around, seen = new Set<string>(), [first] = rest;
  return DELAYS.filter((by) => {
    if (!first || (by === "now" && first.value.start > now)) return false;
    const l = runLate(rest, by, around), what = [...l.moves, ...l.over].map((m) => `${m.block.id}@${m.to?.start}`).join();
    if (seen.has(what)) return false;
    seen.add(what);
    return true;
  });
}

export interface Late {
  /** Blocks that get another time today, in order. */
  moves: { block: OwnBlock; to: Span }[];
  /** Blocks with no room left today, and the next open time from the next day on. */
  over: Move[];
}

/**
 * The rest of today with its first block that much later. The order stays, meetings stay, and a block that is not pushed keeps its
 * time: running half an hour late in the morning says nothing about four o'clock when there is an open hour in between.
 */
export function runLate(rest: OwnBlock[], by: Delay, around: Around): Late {
  const { now } = around, end = addDays(startOfDay(now), 1);
  const moves: Late["moves"] = [], over: OwnBlock[] = [];
  let free = now, before: number | null = null;
  for (const [i, block] of rest.entries()) {
    const { start, end: was } = block.value, length = was - start;
    // Blocks that stood back to back still do; else there is the usual moment between two.
    const gap = before === null ? 0 : Math.min(GAP * MINUTE, Math.max(0, start - before));
    const from = i === 0 ? firstStart(rest, by, now) : Math.max(free + gap, start);
    before = was;
    // Not pushed: it stays as it is, even one the person put after hours or on an event (that is `coveredBlocks`' to say).
    if (from <= start) { free = was; continue; }
    const [to] = placeEach({ busy: around.busy, blocks: around.blocks, now, looks: [{ length, windows: [{ start: from, end, own: true }] }] });
    if (to) { moves.push({ block, to }); free = to.end; }
    else over.push(block);
  }
  return { moves, over: laterDay(over, around) };
}

// ------------------------------------------------------------------ the end of the day

/** The last working hour of today, and everything after it. */
export const dayIsEnding = (now: number): boolean => now >= workDay(startOfDay(now)).to - 60 * MINUTE;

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
  const from = addDays(startOfDay(around.now), 1);
  // One after the other in the order they were in: the first of today is the first of tomorrow.
  const to = nextOpen({ lengths: moving.map((b) => b.value.end - b.value.start), busy: around.busy, blocks: around.blocks, now: around.now, from });
  return moving.map((block, i) => ({ block, to: to[i] ?? null }));
}

/** What "Leave it" is remembered by for a block that is late, or did not happen. */
export const passedKey = (why: "late" | "missed", b: { id: string; value: Span }): string => `${why} ${b.id} ${b.value.start}`;

// ------------------------------------------------------------------ remembered

/** The `storage.kv` key what was left as it is is kept under, on this device only. */
export const LEFT_KEY = "schedule:plansLeft";
const LEFT_KEPT = 200;
export const parseLeft = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 2000).slice(-LEFT_KEPT) : []);
export const withLeft = (was: readonly string[], keys: readonly string[]): string[] => [...was.filter((k) => !keys.includes(k)), ...keys].slice(-LEFT_KEPT);

// ------------------------------------------------------------------ words

/** "your time for “Write the report”", or "your focus time". */
export const blockName = (b: OwnBlock): string => (b.of.length === 0 ? "your focus time" : `your time for “${b.value.title}”`);

/** "3 PM" on the block's own day, "tomorrow, 9 AM", "Thu, 9 AM" within a week, else with the date. */
export function whereSaid(to: Span, from: Span, now: number, hour12: boolean): string {
  const time = clock(to.start, hour12), n = daysBetween(now, to.start);
  if (dayKey(to.start) === dayKey(from.start)) return time;
  return n === 0 ? `today, ${time}` : n === 1 ? `tomorrow, ${time}`
    : `${new Date(to.start).toLocaleDateString(undefined, n < 7 ? { weekday: "short" } : { weekday: "short", month: "short", day: "numeric" })}, ${time}`;
}

const dayWords = (at: number, now: number): string => { const n = daysBetween(now, at); return n === 0 ? "" : n === 1 ? " tomorrow" : ` on ${new Date(at).toLocaleDateString(undefined, n < 7 ? { weekday: "long" } : { weekday: "long", month: "short", day: "numeric" })}`; };

/** "“Design review” now covers your time for “Write the report” tomorrow." */
export function coveredSaid({ block, by }: Covered, now: number): string {
  const [first, ...more] = by;
  const all = first.value.start <= block.value.start && first.value.end >= block.value.end;
  const who = `“${first.value.title}”${more.length > 0 ? ` and ${more.length} more` : ""}`;
  return `${who} now ${all ? (more.length > 0 ? "cover" : "covers") : more.length > 0 ? "overlap" : "overlaps"} ${blockName(block)}${dayWords(block.value.start, now)}.`;
}
/** What a covered block says of itself in the grid. */
export const coveredMark = ({ by: [first, ...more] }: Covered): string => `Overlaps ${first.value.title}${more.length > 0 ? ` and ${more.length} more` : ""}`;

/** "Your time for “Write the report” started at 10 AM." */
export const lateSaid = (b: OwnBlock, hour12: boolean): string => { const name = blockName(b); return `${name.charAt(0).toUpperCase()}${name.slice(1)} started at ${clock(b.value.start, hour12)}.`; };

/** What a delay does, before it is done. */
export function runLateSaid(l: Late, off: ReadonlySet<string>): string {
  const n = l.moves.length, takenOff = l.over.filter((m) => off.has(m.block.id)).length, days = l.over.filter((m) => m.to && !off.has(m.block.id)).length;
  if (n + takenOff + days === 0) return "Nothing has to move.";
  const parts = [n > 0 ? `${n} ${n === 1 ? "block moves" : "blocks move"} later today` : "", days > 0 ? `${days} ${days === 1 ? "goes" : "go"} to another day` : "", takenOff > 0 ? `${takenOff} ${takenOff === 1 ? "comes" : "come"} off` : ""].filter(Boolean);
  return `${parts.join(", ")}. Meetings stay where they are.`;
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
