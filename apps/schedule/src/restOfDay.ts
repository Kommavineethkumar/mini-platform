// "Move the rest of the day" (Labs, `labsRestOfDay`, off by default): where what is left of today goes when the day has slipped.
// Pure: useRestOfDay.ts keeps what the person chose, RestPanel.tsx and the grid draw it, and nothing is written until they press Move.
//
// What may move is narrow: only an event this person alone sees, that is on once, today, with nobody else on it and no call. A
// meeting, a series, an event from a calendar file and one this role cannot change are never offered. Of the rest, time set aside
// (`isPlanned`, as in landedOn.ts) goes along; any other may be an appointment somebody else keeps, so it stays unless it is ticked.
//
// Where it goes:
//  - never before now, never over anything that takes this person's time, and never cut in two;
//  - in the order it was planned in, and only as far as it has to: a break is used up before the next block is touched, and one that
//    has to move keeps at most ten minutes of it. One that would not fit any more goes into a gap between the others when there is one;
//  - in the person's working hours and not over lunch, or before midnight for a block that was planned past them.
// What has no place left today is named, and goes to the next open time from tomorrow, or stays.
import { thingsOf } from "./about";
import { nextOpen, overWhat } from "./fitTasks";
import { overlaps, samePerson } from "./freeTime";
import { isAllDay, isPlanned } from "./landedOn";
import { MINUTE, addDays, startOfDay, type Occurrence, type Person, type Span, type Stored } from "./model";
import { workSpans, type WorkHours } from "./workHours";

/** By how much later, in minutes, or everything again from now. */
export const LATER = [15, 30, 45, 60] as const;
export type Later = (typeof LATER)[number] | "now";
export const DEFAULT_LATER = 30;
/** What stays of the break before a block that has to move, in minutes; a shorter one stays as it is. */
const BREAK_LEAST = 10;
/** Times this file finds are on five minutes: "11:10" and not "11:07". */
const STEP = 5 * MINUTE;

const fiveFrom = (ts: number): number => Math.ceil(ts / STEP) * STEP;

/** `planned`: time set aside for something, or held for focus. `tasks`: what it is for, by the ids Focus knows. */
export interface Mine extends Span { id: string; title: string; private: boolean; planned: boolean; tasks: string[] }

/** Whether an event may be moved here at all. `allMine`: a schedule of this person's alone, where only the event itself says whether others are on it. */
export function mayMove(s: Stored, allMine: boolean, me: Person): boolean {
  const e = s.value;
  if (!(s.private || allMine) || s.readOnly || (e.repeat ?? "none") !== "none") return false;
  if (e.link || e.live || e.attendees.some((p) => !samePerson(p, e.host))) return false;
  // From a calendar file (ics.ts): its own calendar says when it is, and importing that again would not find it here.
  return !s.id.startsWith("ics-") && (isPlanned(s, allMine) || samePerson(e.host, me));
}

/** The person's own events that start today, and one from last night that is still on; soonest first. */
export function mineToday(stored: Stored[], o: { allMine: boolean; me: Person; now: number }): Mine[] {
  const day = startOfDay(o.now), next = addDays(day, 1);
  return stored.flatMap((s): Mine[] => {
    const { start, end, title } = s.value;
    if (start >= next || end <= day || (start < day && end <= o.now) || isAllDay(s.value) || !mayMove(s, o.allMine, o.me)) return [];
    return [{ id: s.id, title, start, end, private: s.private, planned: isPlanned(s, o.allMine), tasks: thingsOf(s.value).map((t) => t.key) }];
  }).sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1));
}

/** Something that stays where it is. */
export interface Fixed extends Span { title: string }

/**
 * What takes this person's time today and is not one of `moving`, with what they have on in their other workspaces (`away`). An
 * event of the whole day is not in the way of anything at a time in it.
 */
export function fixedToday(taken: Occurrence[], away: readonly Fixed[], moving: ReadonlySet<string>, now: number): Fixed[] {
  const day = startOfDay(now), next = addDays(day, 1);
  return [...taken.filter((o) => !moving.has(o.eventId)).map((o) => o.value), ...away].filter((s) => s.end > day && s.start < next && !isAllDay(s))
    .map(({ title, start, end }) => ({ title, start, end })).sort((a, b) => a.start - b.start || a.end - b.end);
}

// ------------------------------------------------------------------ where everything goes

export interface Placed {
  block: Mine;
  /** Where it goes today: its own time when it stays. Null when there is no room left for it today. */
  to: Span | null;
  /** It is on now and goes on for longer: its start is not changed. */
  goesOn?: true;
  /** It goes on for less than was asked, because this starts. */
  until?: string;
}

export interface LayAsk {
  /** What moves, in the order of the day. One that has passed may be among them. */
  blocks: Mine[];
  fixed: Fixed[];
  now: number;
  later: Later;
  /** The block Focus is running, though its time may be over; null when Focus runs something else. Left out, the clock says which is on. */
  on?: string | null | undefined;
  /** The person's own working hours; the common ones when left out. */
  hours?: WorkHours | undefined;
}

/** The first time today for a block, from `from` on, over nothing that stays; null when there is none. */
function firstFree(from: number, b: Span, fixed: Fixed[], now: number, hours?: WorkHours): Span | null {
  const day = startOfDay(now), work = workSpans(day, hours, true), closes = work.at(-1)?.end ?? day;
  const lunch = work.slice(1).map((w, i): Span => ({ start: work[i]?.end ?? w.start, end: w.start }));
  const length = b.end - b.start;
  let start = fiveFrom(from);
  for (const f of [...fixed, ...lunch].sort((x, y) => x.start - y.start)) if (overlaps(f, { start, end: start + length })) start = fiveFrom(Math.max(start, f.end));
  return start + length <= (b.end <= closes ? closes : addDays(day, 1)) ? { start, end: start + length } : null;
}

/** The block that is on: the one Focus names, else the last one that began and is not over. */
export function onNow(blocks: Mine[], now: number, on?: string | null): Mine | undefined {
  return on === undefined ? blocks.filter((b) => b.start <= now && b.end > now).pop() : blocks.find((b) => b.id === on);
}

/** The rest of the day, later, in the order it is done in. */
export function layOut({ blocks, fixed, now, later, on: named, hours }: LayAsk): Placed[] {
  const on = onNow(blocks, now, named), out: Placed[] = [];
  let at = now, before: Mine | undefined;
  for (const b of on ? [on, ...blocks.filter((x) => x !== on)] : blocks) {
    if (b === on && later !== "now") {
      // The time it has had is not written over: it goes on, until something else starts.
      const wanted = Math.min(b.end + later * MINUTE, addDays(startOfDay(now), 1));
      const stop = fixed.find((f) => f.end > b.end && f.start < wanted);
      const end = Math.max(b.end, stop?.start ?? wanted);
      out.push({ block: b, to: { start: b.start, end }, goesOn: true, ...(stop && stop.start >= b.end ? { until: stop.title } : {}) });
      at = Math.max(now, end);
      before = b;
      continue;
    }
    const gap = before ? Math.min(BREAK_LEAST * MINUTE, Math.max(0, b.start - before.end)) : 0;
    const from = out.length === 0 ? (later === "now" ? now : Math.max(now, b.start + later * MINUTE)) : b.start >= at ? b.start : at + gap;
    // Where it is already, and nothing in the way: it is not touched, not even to stand on five minutes or to leave lunch free.
    const to = from === b.start && !overWhat(b, fixed) ? { start: b.start, end: b.end } : firstFree(from, b, fixed, now, hours);
    out.push({ block: b, to });
    if (to) { at = to.end; before = b; }
  }
  // One that no longer fits at the end takes a time that stayed open between the others, once the first of them is done.
  const from = out[0]?.to?.end;
  for (const p of out) {
    if (p.to || from === undefined) continue;
    const taken = [...fixed, ...out.flatMap((x): Fixed[] => (x.to ? [{ title: x.block.title, ...x.to }] : []))];
    p.to = firstFree(from, p.block, taken, now, hours);
  }
  return out;
}

/** The next open time from tomorrow on for each block with no room today, by the block's id. `busy` and `held` hold the days ahead without what is moving. */
export function fromTomorrow(o: { blocks: Mine[]; busy: Span[]; held: Span[]; now: number; hours?: WorkHours | undefined }): Map<string, Span> {
  const found = nextOpen({ lengths: o.blocks.map((b) => b.end - b.start), busy: o.busy, blocks: o.held, now: addDays(startOfDay(o.now), 1), hours: o.hours });
  return new Map(o.blocks.flatMap((b, i) => { const s = found[i]; return s ? [[b.id, s] as const] : []; }));
}

/** Whether something ends up at another time than it has. */
export const moves = (b: Span, to: Span): boolean => to.start !== b.start || to.end !== b.end;

// ------------------------------------------------------------------ when Focus goes on into the next block

/** What Focus says is running, as far as this needs it. */
export interface Running { title: string; task?: string; start: number; until: number }
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** `focus.session.status.v1`, read strictly: null when no block runs, or the answer is not one. A paused block ends as much later as it is paused. */
export function readRunning(answer: unknown, now: number): Running | null {
  const s = isRecord(answer) && (answer.status === "active" || answer.status === "paused") && isRecord(answer.session) ? answer.session : null;
  if (!s || !isRecord(answer) || typeof s.title !== "string") return null;
  const start = Date.parse(String(s.startedAt)), left = typeof s.remainingMs === "number" ? s.remainingMs : Number(answer.remainingSeconds) * 1000;
  const until = answer.status === "paused" ? now + left : Date.parse(String(s.endsAt));
  if (!Number.isFinite(start) || !Number.isFinite(until) || until <= now || until - now > 12 * 60 * MINUTE) return null;
  return { title: s.title, start, until, ...(typeof s.linkedTaskId === "string" && s.linkedTaskId ? { task: s.linkedTaskId } : {}) };
}

const plainWords = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
/** The block a Focus session is for: the one for its task, else the one it is named after. Of several, the last that had begun when the session will end. */
export function blockOfRunning(blocks: Mine[], r: Running): Mine | undefined {
  return blocks.filter((b) => b.planned && b.start < r.until && (r.task && b.tasks.length > 0 ? b.tasks.includes(r.task) : plainWords(b.title) === plainWords(r.title))).pop();
}

export interface Overrun { block: Mine | undefined; next: Mine; until: number; later: (typeof LATER)[number] }
/** Focus goes on into the next block of the plan, by a minute or more. Null while everything still fits: a block that runs over into open time changes nothing. */
export function overrun(blocks: Mine[], block: Mine | undefined, r: Running, now: number): Overrun | null {
  const next = blocks.find((b) => b.planned && b !== block && b.end > now && b.start < r.until - MINUTE && b.start >= (block?.start ?? r.start));
  if (!next || (block && block.end >= r.until - MINUTE)) return null;
  const short = (r.until - (block?.end ?? next.start)) / MINUTE;
  return { block, next, until: r.until, later: LATER.find((m) => m >= short) ?? 60 };
}
