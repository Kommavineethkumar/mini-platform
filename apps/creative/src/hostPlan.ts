// Session plan (Labs): the few steps a live session goes through, which whoever hosts moves the room along.
//
// The reference is an old prototype of Vinny's, "Apps made together" (people building live, with a host and a room to
// "hop in" to), and the classic facilitator's agenda: diverge, converge, decide. Nothing is copied. What is Mini's own:
// - a step is not only a name and some minutes: it names a lane of the board, so "Pick a shortlist" calls the Shortlist
//   lane, everyone sees that lane lit, and the step's invitation is the lane's own hint ("The ideas worth keeping.");
// - everyone sees the whole path, as a few stones on a thread under the live bar: the steps done, the one on now with its
//   time draining along the thread, and the ones still to come, so nobody has to ask "where are we?";
// - the step's clock is the live session's own countdown (the SDK timer, named after the step), so the live bar shows the
//   time left in the same place it always does, and a step that runs long turns warm ("2 min over"), never red;
// - the host moves on with one button that says where to ("Next: Decide"), and the room hears the move once.
// "Only the host moves it" is a courtesy, as everything about the host is in the live layer: nothing hangs on it.
import { LANES, type Entry, type Item, type Kind, type Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const PLAN_SETTING = "labsHostPlan";
/** The lab is on only when the setting is exactly `true`. */
export function planLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[PLAN_SETTING] === true;
}

/** The one place in a session that holds its plan. */
export const PLAN_ID = "plan";
export const PLAN_LIMITS = { steps: 8, name: 40, minutes: 60 } as const;
/** The lengths a step can be given, in minutes. */
export const STEP_MINUTES = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60] as const;

/** One step: what it is called, how long it should take and which lane of the board it calls (or none). */
export interface PlanStep { name: string; minutes: number; lane: string | null }

/**
 * The session's plan. `now` is the step on now: -1 before the first, `steps.length` once the last is done. `since` is
 * when that step began (or when the plan was set, before the first). Written whole each time.
 */
export interface Plan { t: "plan"; steps: PlanStep[]; now: number; since: number; by: Person; at: number }

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const PLAN_KEYS = new Set(["t", "steps", "now", "since", "by", "at"]);
// Read on first use: model.ts imports this file, so LANES is not there yet while this file loads.
let laneIds: Set<string> | null = null;
function isLaneId(x: string): boolean {
  if (!laneIds) laneIds = new Set(Object.values(LANES).flatMap((ls) => ls.map((l) => l.id)));
  return laneIds.has(x);
}

/** A step's name, read strictly: words on one line, not blank, at most 40 characters. */
export const stepNameOk = (x: unknown): x is string =>
  typeof x === "string" && x.trim() !== "" && x.length <= PLAN_LIMITS.name && !/[\n\r]/.test(x);

function isStep(x: unknown): x is PlanStep {
  if (!isRecord(x) || Object.keys(x).length !== 3) return false;
  if (!stepNameOk(x.name)) return false;
  if (typeof x.minutes !== "number" || !Number.isSafeInteger(x.minutes) || x.minutes < 1 || x.minutes > PLAN_LIMITS.minutes) return false;
  return x.lane === null || (typeof x.lane === "string" && isLaneId(x.lane));
}

/** Why a value cannot be stored as a plan; null when it can. Only its own keys: nothing else rides along. The person who
 *  wrote it is checked with every other item's, in model.ts. */
export function planProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !PLAN_KEYS.has(k))) return "The session plan cannot be read.";
  if (!Array.isArray(x.steps) || x.steps.length === 0 || x.steps.length > PLAN_LIMITS.steps || !x.steps.every(isStep)) {
    return `A plan has 1 to ${PLAN_LIMITS.steps} steps, each with a short name and 1 to ${PLAN_LIMITS.minutes} minutes.`;
  }
  if (typeof x.now !== "number" || !Number.isSafeInteger(x.now) || x.now < -1 || x.now > x.steps.length) return "The plan's current step cannot be read.";
  if (!isTime(x.since)) return "The plan's times cannot be read.";
  return null;
}

/** The session's plan, read from its room: null when there is none. */
export function planOf(entries: Iterable<Entry<Item>>): Plan | null {
  for (const e of entries) if (e.id === PLAN_ID && e.value.t === "plan") return e.value;
  return null;
}

/** The usual plan for each kind: one step for each lane, in the board's order, at a pace that suits the kind. */
const USUAL: Record<Kind, readonly [string, number][]> = {
  brainstorm: [["Write ideas", 5], ["Pick a shortlist", 5], ["Decide", 5]],
  meeting: [["Go through the agenda", 15], ["Note what we found", 10], ["Agree the actions", 5]],
  build: [["Choose what to build", 5], ["Build it", 30], ["Show what is done", 10]],
  review: [["Say what works", 5], ["Ask questions", 5], ["List what to change", 5]],
};
export function usualSteps(kind: Kind): PlanStep[] {
  return USUAL[kind].map(([name, minutes], i) => ({ name, minutes, lane: LANES[kind][i]?.id ?? null }));
}

/** A plan of `steps`, not begun. */
export const newPlan = (steps: PlanStep[], by: Person, now: number): Plan => ({ t: "plan", steps, now: -1, since: now, by, at: now });

/** The same plan with other steps. The step on now keeps its place and its clock when it is still there under the same
 *  name; otherwise the step in its place starts its own clock (or the plan is done, when fewer steps are left). */
export function withSteps(p: Plan, steps: PlanStep[], by: Person, now: number): Plan {
  const at = p.now < 0 ? -1 : Math.min(p.now, steps.length);
  const same = at === p.now && at >= 0 && at < steps.length && steps[at]?.name === p.steps[p.now]?.name;
  return { ...p, steps, now: at, since: same || at < 0 ? p.since : now, by, at: now };
}

/** The plan moved to step `index` (-1: not begun; `steps.length`: all done), starting its clock now. */
export function goTo(p: Plan, index: number, by: Person, now: number): Plan {
  const at = Math.max(-1, Math.min(p.steps.length, index));
  return { ...p, now: at, since: now, by, at: now };
}

/** Where the plan is at `now`: the step on, how long it has run and how long it was meant to. */
export interface PlanWhere {
  /** -1 before the first step, `count` when all are done. */
  index: number;
  count: number;
  step: PlanStep | null;
  next: PlanStep | null;
  /** How long the step on has run, in ms. */
  ran: number;
  /** How long it was meant to run, in ms. */
  meant: number;
  /** How much of its time has gone, 0 to 1. */
  share: number;
  /** How long it has run over its time, in ms (0 while it has time left). */
  over: number;
}
export function whereOf(p: Plan, now: number): PlanWhere {
  const count = p.steps.length;
  const step = p.now >= 0 && p.now < count ? p.steps[p.now] ?? null : null;
  const next = p.now + 1 < count ? p.steps[p.now + 1] ?? null : null;
  const ran = step ? Math.max(0, now - p.since) : 0;
  const meant = step ? step.minutes * 60_000 : 0;
  return { index: p.now, count, step, next, ran, meant, share: meant > 0 ? Math.min(1, ran / meant) : 0, over: Math.max(0, ran - meant) };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The time left in a step, or how far over it is, in words: "4 min left", "40 sec left", "2 min over". */
export function stepTimeText(w: PlanWhere): string {
  if (!w.step) return "";
  if (w.over > 0) return w.over < 60_000 ? "Time is up" : `${Math.floor(w.over / 60_000)} min over`;
  const left = w.meant - w.ran;
  if (left <= 50_000) return `${Math.max(10, Math.ceil(left / 10_000) * 10)} sec left`;
  return `${Math.ceil(left / 60_000)} min left`;
}

/** The whole plan in one line for its summary: "3 steps · 15 min". */
export function planSummary(steps: readonly PlanStep[]): string {
  return `${plural(steps.length, "step", "steps")} · ${steps.reduce((n, s) => n + s.minutes, 0)} min`;
}

/** What the room hears when the host moves the plan: "Now step 2 of 3: Pick a shortlist, 5 minutes." */
export function movedText(p: Plan): string {
  const w = whereOf(p, p.since);
  if (w.index < 0) return "";
  if (!w.step) return "That was the last step of the plan.";
  return `Now step ${w.index + 1} of ${w.count}: ${w.step.name}, ${plural(w.step.minutes, "minute", "minutes")}.`;
}

/** The path's words for a screen reader, at the step on now. */
export function pathLabel(p: Plan, now: number): string {
  const w = whereOf(p, now);
  if (w.index < 0) return `Session plan, ${planSummary(p.steps)}. Not started.`;
  if (!w.step) return `Session plan, ${planSummary(p.steps)}. All steps done.`;
  return `Session plan. Step ${w.index + 1} of ${w.count}: ${w.step.name}. ${stepTimeText(w)}.`;
}

/** The name of a lane of `kind`, or null when the step calls none (or a lane this kind does not have). */
export function laneName(kind: Kind, lane: string | null): string | null {
  return lane === null ? null : LANES[kind].find((l) => l.id === lane)?.title ?? null;
}
/** The step's invitation: the hint of the lane it calls, as the board says it. */
export function laneHint(kind: Kind, lane: string | null): string | null {
  return lane === null ? null : LANES[kind].find((l) => l.id === lane)?.hint ?? null;
}
