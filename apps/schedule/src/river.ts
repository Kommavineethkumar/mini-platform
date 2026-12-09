// The day as a river (Labs, Schedule's own `labsRiver` setting, off by default). One day drawn as a single vertical river:
// events are stones, free time is open water, "now" drifts down it, and a Team board task dropped into open water becomes a
// block of time. Everything here is pure: RiverView.tsx draws from it and App.tsx writes the block.
//
// The river is a skin unless it says something a grid does not, so the value is in words: each stretch of open water is
// labelled in plain words ("45 minutes free before Design review"), and where events overlap the river narrows and says
// which ones and for how long. A planned block is an ordinary "Only me" event with nobody else on it: it never leaves this
// device, invites nobody, and the river never changes an event that is already there.
import { DAY_MINUTES, addDays, atMinute, dayFromKey, dayKey, minuteOfDay, spanInDay, startOfDay, type Person, type ScheduleEvent } from "./model";
import { isTimed, type OpenTarget, type OverlayItem } from "./overlays";

/** Schedule's own Labs switch (manifest setting `labsRiver`). */
export const RIVER_LAB = "labsRiver";

/** Whether the River is switched on in Schedule's settings. Anything but a plain `true` reads as off. */
export function riverLab(settings: unknown): boolean {
  return typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[RIVER_LAB] === true;
}

/** Minutes of one day. `to` is exclusive. */
export interface Reach { from: number; to: number }
/** Something that takes time on the day: an event, clipped to the day. */
export interface Stone extends Reach { id: string; title: string }
/** A stretch of open water, with the stones on either side of it (by title) when there are any. */
export interface Stretch extends Reach { before?: string; after?: string }
/** Where two or more events overlap: the river narrows here. */
export interface Narrow extends Reach { titles: string[] }

const HOUR = 60;
/** The part of the day drawn when nothing asks for more. */
export const DEFAULT_WINDOW: Reach = { from: 8 * HOUR, to: 18 * HOUR };

/** The stones of a day: each event's part of that day, in minutes. */
export function stonesOf(events: { id: string; value: { title: string; start: number; end: number } }[], dayStart: number): Stone[] {
  return events.flatMap((e) => {
    const s = spanInDay(e.value, dayStart);
    return s ? [{ id: e.id, title: e.value.title, from: s.from, to: s.to }] : [];
  });
}

/**
 * Where "now" is on a day, in minutes: the minute of the clock on today, the whole day on a day that has passed, and null on
 * a day still to come (nothing on it is past yet).
 */
export function nowOnDay(dayStart: number, now: number): number | null {
  const today = startOfDay(now);
  if (dayStart < today) return DAY_MINUTES;
  if (dayStart > today) return null;
  return minuteOfDay(now);
}

/**
 * The part of the day the river shows: 8 AM to 6 PM, widened to whole hours so that every stone and "now" fit in it.
 * `nowMinute` is only counted when it falls inside the day (null or the whole day is ignored).
 */
export function riverWindow(stones: Reach[], nowMinute: number | null, base: Reach = DEFAULT_WINDOW): Reach {
  let from = base.from, to = base.to;
  for (const s of stones) { from = Math.min(from, s.from); to = Math.max(to, s.to); }
  if (nowMinute !== null && nowMinute < DAY_MINUTES) { from = Math.min(from, nowMinute); to = Math.max(to, nowMinute + 1); }
  return { from: Math.max(0, Math.floor(from / HOUR) * HOUR), to: Math.min(DAY_MINUTES, Math.ceil(to / HOUR) * HOUR) };
}

const byTitle = (a: Stone, b: Stone) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The open water and the narrows of a window. Open water is every stretch where no stone lies; a narrow is every stretch
 * where two or more stones lie at once (a chain of overlaps reads as one narrow naming them all).
 */
export function reachesOf(stones: Stone[], win: Reach): { open: Stretch[]; narrows: Narrow[] } {
  const inWin = stones
    .map((s) => ({ ...s, from: Math.max(s.from, win.from), to: Math.min(s.to, win.to) }))
    .filter((s) => s.to > s.from);
  const cuts = [...new Set([win.from, win.to, ...inWin.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
  const open: Stretch[] = [];
  const narrows: Narrow[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!, b = cuts[i + 1]!;
    const here = inWin.filter((s) => s.from < b && s.to > a);
    if (here.length === 0) {
      const last = open[open.length - 1];
      if (last && last.to === a) last.to = b; else open.push({ from: a, to: b });
    } else if (here.length >= 2) {
      const last = narrows[narrows.length - 1];
      const titles = [...here].sort(byTitle).map((s) => s.title);
      if (last && last.to === a) { last.to = b; for (const t of titles) if (!last.titles.includes(t)) last.titles.push(t); }
      else narrows.push({ from: a, to: b, titles });
    }
  }
  // Name the stones on either side, from all of the day's stones: an event that started before the window still borders it.
  for (const w of open) {
    const above = stones.filter((s) => s.to === w.from).sort(byTitle)[0];
    const below = stones.filter((s) => s.from === w.to).sort(byTitle)[0];
    if (above) w.before = above.title;
    if (below) w.after = below.title;
  }
  return { open, narrows };
}

// ------------------------------------------------------------------ words

/** "45 minutes", "1 hour", "1 hour 30 minutes", "2 hours". */
export function durationWords(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / HOUR), r = m % HOUR;
  const hours = h === 1 ? "1 hour" : `${h} hours`;
  const mins = r === 1 ? "1 minute" : `${r} minutes`;
  if (h === 0) return mins;
  return r === 0 ? hours : `${hours} ${mins}`;
}

/** "A", "A and B", "A, B and C". */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The part of a stretch that is still ahead, or null when all of it has passed. */
export function aheadOf(s: Reach, nowMinute: number | null): Reach | null {
  const from = nowMinute === null ? s.from : Math.max(s.from, nowMinute);
  return s.to - from >= 1 ? { from, to: s.to } : null;
}

/**
 * A stretch of open water in plain words, counting only the part still ahead: "45 minutes free before Design review",
 * "2 hours free after Standup", "10 hours free, nothing planned". Null when the stretch has passed.
 */
export function freeLabel(s: Stretch, nowMinute: number | null): string | null {
  const ahead = aheadOf(s, nowMinute);
  if (!ahead) return null;
  const d = durationWords(ahead.to - ahead.from);
  if (s.after) return `${d} free before ${s.after}`;
  if (s.before) return `${d} free after ${s.before}`;
  return `${d} free, nothing planned`;
}

/** "Design review and Standup overlap for 15 minutes". */
export function narrowLabel(n: Narrow): string {
  return `${listWords(n.titles)} overlap for ${durationWords(n.to - n.from)}`;
}

// ------------------------------------------------------------------ planning a task into open water

/** Blocks start on a quarter hour (or where the water opens), last at least this long and at most an hour. */
export const PLAN_STEP = 15;
export const PLAN_MIN = 15;
export const PLAN_LENGTH = 60;

/**
 * The block a task dropped at `minute` of a stretch becomes: it starts on the quarter hour at or before the drop, never before
 * the water opens or before now, and runs for an hour or until the next stone, whichever comes first. Null when too little of
 * the stretch is left ahead to hold a block.
 */
export function planSpan(s: Reach, minute: number, nowMinute: number | null): Reach | null {
  const nowStep = nowMinute === null ? -Infinity : Math.ceil(nowMinute / PLAN_STEP) * PLAN_STEP;
  const earliest = Math.max(s.from, nowStep);
  if (s.to - earliest < PLAN_MIN) return null;
  const at = Math.floor(minute / PLAN_STEP) * PLAN_STEP;
  const from = Math.min(Math.max(at, earliest), s.to - PLAN_MIN);
  return { from, to: Math.min(from + PLAN_LENGTH, s.to) };
}

/** What a block planned in the River says in its notes, so the River can tell its own blocks from other events. */
export const PLANNED_NOTE = "Planned in the River from a Team board task.";

/** The ordinary event a planned task becomes: an hour of build time with nobody else on it. */
export function taskBlock(task: { title: string }, me: Person, dayStart: number, span: Reach): ScheduleEvent {
  return {
    title: task.title.trim().slice(0, 120) || "Planned task",
    kind: "build",
    start: atMinute(dayStart, span.from),
    end: atMinute(dayStart, span.to),
    host: me,
    attendees: [],
    notes: PLANNED_NOTE,
  };
}

/**
 * Where a planned block is written, so that it stays on this device: the Only me room when there is one this person can
 * write to, else the schedule itself only when it is a local (personal) one. Null when neither is possible: then nothing is
 * planned, rather than put on a schedule other people see.
 */
export function planTarget(o: { hasPrivate: boolean; privateReadOnly: boolean; scopeKind: string; roomReadOnly: boolean }): "private" | "room" | null {
  if (o.hasPrivate && !o.privateReadOnly) return "private";
  if (o.scopeKind === "personal" && !o.roomReadOnly) return "room";
  return null;
}

// ------------------------------------------------------------------ the task list

export interface RiverTask {
  id: string;
  title: string;
  /** `YYYY-MM-DD`. */
  due: string;
  /** Measured from the day the river shows. */
  when: "overdue" | "due" | "soon";
  open: OpenTarget;
}

/** Open Team board tasks with a due date: due on the day, then overdue (oldest first), then due within `aheadDays`. */
export function riverTasks(items: OverlayItem[], dayStart: number, aheadDays = 7, limit = 30): RiverTask[] {
  const today = dayKey(dayStart);
  const last = dayKey(addDays(dayStart, aheadDays));
  const rank = { due: 0, overdue: 1, soon: 2 } as const;
  return items
    .filter((i) => i.source === "board" && !isTimed(i) && dayFromKey(i.day) !== null && i.day <= last)
    .map((i): RiverTask => ({ id: i.id, title: i.title, due: i.day, when: i.day === today ? "due" : i.day < today ? "overdue" : "soon", open: i.open }))
    .sort((a, b) => rank[a.when] - rank[b.when] || (a.due < b.due ? -1 : a.due > b.due ? 1 : a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
    .slice(0, limit);
}

/** The block this River already planned for a task on the day, if any (matched by title and the River's own note). */
export function plannedFor<E extends { value: ScheduleEvent }>(task: { title: string }, onDay: E[]): E | undefined {
  const title = task.title.trim().slice(0, 120);
  return onDay.find((e) => e.value.notes === PLANNED_NOTE && e.value.title === title && e.value.attendees.length === 0);
}
