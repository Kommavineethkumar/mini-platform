// What the parts of the view share: the calls to the worker, what App does for them, and getting text out of the window.
import { mini } from "@mini/sdk";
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

/** Copies text; false when this window cannot. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the frame may not use it: the older way below */ }
  const back = document.activeElement as HTMLElement | null, box = document.createElement("textarea");
  box.value = text;
  box.className = "sr-only";
  document.body.append(box);
  box.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { box.remove(); back?.focus(); }
}

/** Hands the person a file to save. False when this window cannot. */
export function saveFile(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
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
