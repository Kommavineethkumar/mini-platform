// "Pause all routines": one press stops everything that starts by itself, until the person turns it back on or until a day they
// choose. It is one record beside the routines, not a change to each of them: every start looks at it (worker.ts), and nothing of
// a routine is touched. So turning back on brings back exactly the ones that were on, an off one stays off, and what a routine
// may do, or asks before doing, is what it was. A pause until a day ends when the clock says so, whether Mini was open then or
// not. A time that came during the pause is not run afterwards, however late the host gets to it. Pure: no DOM, no storage.
import { sayDate } from "@mini/sdk/days";
import { saidAt } from "./saidClock";
import { DAY_NAMES, MONTH_NAMES, dayWords } from "./calendar";
import { type Creator, type PausedNow, type Routine, type RoutinesWidget, type RunRecord, effectiveZone, localParts, prevRun, validZone, zonedParts } from "./core";
import { type Clock, SKIP_MAX_DAYS, dayStart } from "./skip";
import type { RecipesUndo } from "./undo";

/** Where it is kept: one record for all the routines of this workspace. */
export const PAUSE_KEY = "routines-paused";
export const PAUSE_ACTION = "recipes.routines.pause.v1";
export const TURN_ON_ACTION = "recipes.routines.resume.v1";
/** The note on what did not run because of it. Several in a row keep one line. */
export const HELD_NOTE = "Skipped while all routines were paused";

export interface PauseAll {
  /** When it began. */
  from: number;
  /** The first moment routines run again; absent: until somebody turns them back on. */
  until?: number;
  /** When they were turned back on. */
  ended?: number;
  /** Who paused them. */
  by: Creator;
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The record as it was kept, or nothing when it can't be one. */
export function readPause(raw: unknown): PauseAll | null {
  const p = raw as Partial<PauseAll> | null;
  if (!p || typeof p !== "object" || !isTime(p.from)) return null;
  return { from: p.from, by: typeof p.by === "string" ? p.by : "you", ...(isTime(p.until) ? { until: p.until } : {}), ...(isTime(p.ended) ? { ended: p.ended } : {}) };
}

const goesOn = (p: PauseAll, now: number): boolean => p.ended === undefined && (p.until === undefined || now < p.until);
/** Are all routines paused now? */
export const isPaused = (p: PauseAll | null, now: number): p is PauseAll => !!p && goesOn(p, now);

/**
 * Does it keep back a start now? `due`: the time on the schedule it is for, when it has one: a time that came during the pause
 * is not made up for once the pause is over.
 */
export function holds(p: PauseAll | null, now: number, due?: number): boolean {
  if (!p) return false;
  return goesOn(p, now) || (due !== undefined && due >= p.from && due < Math.min(p.ended ?? Infinity, p.until ?? Infinity));
}

/** What a listed routine that is on says of the pause, for whatever shows when it runs next. Never stored with it. */
export interface Held { until?: number }
export const heldOf = (p: PauseAll | null, now: number): Held | undefined => (isPaused(p, now) ? { ...(p.until !== undefined ? { until: p.until } : {}) } : undefined);

/** The routine with that on it when it is on, or as it is. */
export const withHeld = <T extends Pick<Routine, "enabled">>(r: T, held: Held | undefined): T & { held?: Held } => (held && r.enabled ? { ...r, held } : r);

/** Why `until` can't be the end of a pause, or null when it can. */
export function untilProblem(until: unknown, now: number): string | null {
  if (until === undefined) return null;
  return isTime(until) && until > now && until <= now + (SKIP_MAX_DAYS + 1) * 86_400_000 ? null : '"until" must be a time from now to a year ahead, in milliseconds.';
}

// ---------------------------------------------------------------- the choices

export type PauseId = "back" | "tomorrow" | "monday" | "date";
export interface PauseChoice { id: Exclude<PauseId, "date" | "back">; until: number }

const partsOf = (c: Clock, at: number) => (validZone(c.zone) ? zonedParts(at, c.zone) : localParts(at, c.tz));

/** Tomorrow, and next Monday when that is another day. Each begins at midnight on this device's clock. */
export function pauseChoices(c: Clock, now: number): PauseChoice[] {
  const wd = partsOf(c, now).wd, toMonday = ((8 - wd) % 7) || 7;
  return [{ id: "tomorrow", until: dayStart(c, now, 1) }, ...(toMonday > 1 ? [{ id: "monday" as const, until: dayStart(c, now, toMonday) }] : [])];
}

/** The day a pause ends, as a sentence has it: "tomorrow", "Monday 4 January". With the time when it is not the start of a day here. */
export function untilWords(until: number, c: Clock, now: number): string {
  const p = partsOf(c, until), today = partsOf(c, now);
  const days = Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(today.y, today.m - 1, today.d)) / 86_400_000);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : sayDate(p.d, MONTH_NAMES[p.m - 1] ?? "", p.y !== today.y && days > 180 ? p.y : undefined, DAY_NAMES[p.wd]);
  // The clocks may have no midnight on that day, so its first moment is what counts, not 00:00.
  const startOfDay = dayStart(c, until, 0) === until;
  return startOfDay && days > 0 ? day : `${day} at ${saidAt(`${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`)}`;
}

/** The calm line on top of the list. */
export const pausedLine = (p: Pick<PauseAll, "until">, c: Clock, now: number): string => `All routines are paused${p.until === undefined ? "" : ` until ${untilWords(p.until, c, now)}`}`;

/** What a routine made or changed now waits for, in a sentence of its own. */
export const waitsToo = (p: Pick<PauseAll, "until">, c: Clock, now: number, who = "this one starts"): string =>
  `All routines are paused, so ${who} ${p.until === undefined ? "when you turn them back on" : `from ${untilWords(p.until, c, now)}`}.`;

// ---------------------------------------------------------------- one-time routines

type OnceRow = Pick<Routine, "label" | "enabled" | "schedule" | "tzOffsetMinutes">;

/** The routines that are on whose one date comes before `until` (or at all, with none): the pause makes them miss it. */
export function missedBy<T extends OnceRow & { host?: { nextAt?: number | null } }>(routines: readonly T[], until: number | undefined, onceAt: (r: T) => number | undefined): T[] {
  return routines.filter((r) => { const at = r.enabled && r.schedule.kind === "once" ? onceAt(r) : undefined; return at !== undefined && (until === undefined || at < until); });
}

/** Why a one-time routine is off when its day came during the pause. */
export function onceHeldWords(r: Pick<Routine, "schedule" | "tzOffsetMinutes">, now: number): string {
  const at = prevRun(r.schedule, r.tzOffsetMinutes, now + 1000), zone = effectiveZone(r.schedule);
  const when = at === undefined ? "on its day" : `on ${dayWords(zone ? zonedParts(at, zone) : localParts(at, r.tzOffsetMinutes))} at ${saidAt(r.schedule.at)}`;
  return `Missed: all routines were paused ${when}. Choose a new date to run it.`;
}

// ---------------------------------------------------------------- history and undo

/** A history with one line for what the pause kept from running, the latest of several in a row. */
export const addHeld = (past: readonly RunRecord[], line: RunRecord, max: number): RunRecord[] => [line, ...(past[0]?.note === HELD_NOTE ? past.slice(1) : past)].slice(0, max);

/** The pause as a change left it, for an undo that must not touch a later one. */
export const pausedAs = (p: PauseAll): string => [p.from, p.until ?? "", p.ended ?? ""].join(":");

/** All routines just paused: turn them back on, or, when they were paused already, as they were paused. */
export function undoPauseAll(p: PauseAll, was: PauseAll | null, now: number): RecipesUndo {
  if (isPaused(was, now)) return { action: PAUSE_ACTION, input: { ...(was.until !== undefined ? { until: was.until } : {}), expected: pausedAs(p) }, title: "Pause all routines as before" };
  return { action: TURN_ON_ACTION, input: { expected: pausedAs(p) }, title: "Turn all routines back on" };
}
/** All routines just turned back on: pause them again as they were. */
export const undoTurnOn = (p: PauseAll): RecipesUndo => ({ action: PAUSE_ACTION, input: { ...(p.until !== undefined ? { until: p.until } : {}), expected: pausedAs(p) }, title: "Pause all routines again" });

// ---------------------------------------------------------------- the widget

/** "Next routines" while all are paused: it says so, and its one button turns them back on. What needs a look still leads. */
export function pausedWidget(w: RoutinesWidget, p: PausedNow | undefined, c: Clock, now: number): RoutinesWidget {
  if (!p || w.kind !== "list") return w;
  const look = w.glance?.tint === "danger";
  return {
    ...w,
    ...(look ? {} : { subtitle: `${w.value === 1 ? "routine" : "routines"} paused${p.until === undefined ? "" : ` until ${untilWords(p.until, c, now)}`}`, glance: { text: "All paused", icon: "pause" } }),
    actions: [{ id: TURN_ON_ACTION, label: "Turn back on", icon: "play", input: {}, done: "Routines are back on", undo: { id: PAUSE_ACTION, input: p.until === undefined ? {} : { until: p.until } } }],
  };
}
