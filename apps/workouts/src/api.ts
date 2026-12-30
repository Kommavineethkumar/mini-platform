// What the parts of the view share: the calls to the worker, what App does for them, and getting text out of the window.
import { mini } from "@mini/sdk";
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkoutOut } from "./answers";
import type { Units } from "./sets";
import type { Actions, CurrentOut, ExerciseOut, LastOut, PlanItemInput, SetupOut, Undo } from "./worker";
import type { Last } from "./workout";

const actions = mini.typed<Actions>();
export const call = actions.call;
export type { CurrentOut, ExerciseOut, PlanItemInput, SetupOut, Undo };

export const messageOf = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";
/** What was asked for is not there any more: asking again would not help. */
export const isGone = (e: unknown): boolean => (e as { code?: string } | null)?.code === "not_found";
export const lastMap = (last: readonly LastOut[]): Map<string, Last> => new Map(last.map((l) => [l.exercise, l]));

/** What a form changed, with what it showed before: a change made elsewhere meanwhile stays, and the same thing changed twice is said, never written over. */
export function changedIn<T extends object>(was: T, now: T): Partial<T> & { expected?: Record<string, unknown> } {
  const pick = (of: T): Partial<T> => Object.fromEntries(Object.entries(of).filter(([k]) => !isStill(leftAs({ [k]: was[k as keyof T] }), { [k]: now[k as keyof T] }))) as Partial<T>;
  const changed = pick(now);
  return Object.keys(changed).length ? { ...changed, expected: leftAs(pick(was)) } : {};
}

/** Exercises asked about after one workout, and the most named. */
const ASK_MAX = 12, NAME_MOST = 3;
/** What was the best ever in a workout just written down: "Bench press 62.5 kg × 8". Nothing for an exercise done for the first time,
 *  nor for as good as before. Empty when it cannot be read: the workout is saved either way. */
export async function newBests(w: WorkoutOut): Promise<string> {
  const ids = [...new Set(w.exercises.map((e) => e.id))].slice(0, ASK_MAX);
  const found = await Promise.all(ids.map(async (id) => {
    const h = await call("workouts.exercise.history.v1", { id, limit: 1 }), best = h.count > 1 ? h.best.find((b) => b.workout === w.id) : undefined;
    return best ? [`${h.exercise.name} ${best.text}`] : [];
  })).catch(() => []);
  const all = found.flat();
  return all.length ? ` New best: ${all.length > NAME_MOST ? `${all.slice(0, NAME_MOST).join(", ")} and ${all.length - NAME_MOST} more` : all.join(", ")}.` : "";
}

/** Where a workout begins: a plan, one of the starters, a workout done before, or nothing. */
export interface StartFrom { plan?: string; starter?: string; workout?: string }
export type TakeBack = Undo | (() => unknown);

/** What a part of the view asks App for. */
export interface Desk {
  today: string;
  units: Units;
  setup: SetupOut;
  /** The person's own exercises, the last used first. */
  exercises: readonly ExerciseOut[];
  /** Whether a workout is under way: then no other one can begin. */
  busy: boolean;
  /** Says what was done, with a way back. */
  tell: (message: string, undo?: TakeBack) => void;
  /** The same for a screen reader alone, where the page shows it already. */
  say: (message: string) => void;
  /** What stands beside the app's name in the title of its pane, or null for how things are. */
  band: (text: string | null) => void;
  /** Says what went wrong. */
  fail: (e: unknown) => void;
  refresh: () => Promise<void>;
  /** Whether a form holds something that is not saved. */
  typing: (on: boolean) => void;
  start: (from: StartFrom) => void;
  openWorkout: (id: string) => void;
  openExercise: (id: string) => void;
  edit: (w: WorkoutOut) => void;
  remove: (w: WorkoutOut) => void;
}

/** Hands the person a file to save. A table begins with the mark by which a spreadsheet knows its letters: without it "Übung" opens as "Ãœbung". False when this window cannot. */
export function saveFile(name: string, text: string, type = "text/csv"): boolean {
  try {
    const url = URL.createObjectURL(new Blob([type === "text/csv" ? "\ufeff" : "", text], { type: `${type};charset=utf-8` })), a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}
