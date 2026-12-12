// "The bar knows the pane", one undo in Recipes (CONTRACT "Undo from the bar"; hub command.html#bar: "one undo, ⌘Z, for 10
// minutes, is the safety net instead of a confirm dialog"). Pausing and resuming a routine change only Recipes' own routine
// and the host's schedule entry for it, so the bar runs them on Return with no confirm step. Each answers with an `undo`
// hint: one of Recipes' own actions and its input. The shell keeps the newest for 10 minutes in the window's memory and runs
// it only on the person's press.
//
// - Pause: turn it back on. Resume: pause it again (the note on why Mini had paused it does not come back).
// - Each carries the routine as the change left it (`expectedRoutine`: its `updatedAt` and whether it is on), and the
//   action refuses once that differs, so a routine changed, edited, paused by Mini or switched since is left alone.
// - None when nothing changed (pausing a paused routine, resuming one that was on). Running a recipe or a routine offers
//   none: its steps may have reached other apps, and a run can't be taken back.
// Pure: the hint carries the routine's id, its time and on state, and its label in the title, nothing else.

export interface RecipesUndo { action: string; input: Record<string, unknown>; title: string }

/** The part of a routine the hint needs. */
export interface RoutineState { id: string; label?: string; enabled: boolean; updatedAt?: number }

/** The routine as the change left it, which the undo's own check compares. */
export interface ExpectedRoutine { updatedAt: number; enabled: boolean }

const NAME_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

/** The routine as the title names it: its label in quotes, cut past 40 characters, or "the routine". */
export function routineName(label: string | undefined): string {
  const t = (label ?? "").replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (!t) return "the routine";
  const chars = [...t];
  return `“${chars.length <= NAME_MAX ? t : `${chars.slice(0, NAME_MAX - 1).join("").trimEnd()}…`}”`;
}

const expectedOf = (r: RoutineState): ExpectedRoutine => ({ updatedAt: r.updatedAt ?? 0, enabled: r.enabled });

/** A routine just paused, from `wasOn`: turn it back on, or nothing when it was already paused. */
export function undoPause(paused: RoutineState, wasOn: boolean): RecipesUndo | undefined {
  if (!wasOn || paused.enabled) return undefined;
  return { action: "recipes.routine.resume.v1", input: { id: paused.id, expectedRoutine: expectedOf(paused) }, title: `Turn ${routineName(paused.label)} back on` };
}

/** A routine just resumed, from `wasOff`: pause it again, or nothing when it was already on. */
export function undoResume(resumed: RoutineState, wasOff: boolean): RecipesUndo | undefined {
  if (!wasOff || !resumed.enabled) return undefined;
  return { action: "recipes.routine.pause.v1", input: { id: resumed.id, expectedRoutine: expectedOf(resumed) }, title: `Pause ${routineName(resumed.label)} again` };
}

/**
 * Why the change must not run because the routine is no longer as `expected` says, or null when it may (also when nothing
 * is expected, as for every caller but an undo). A malformed expectation refuses: it can only have come from a bad hint.
 */
export function expectedProblem(expected: unknown, r: RoutineState): string | null {
  if (expected === undefined) return null;
  const e = expected as Partial<ExpectedRoutine> | null;
  if (!e || typeof e !== "object" || typeof e.updatedAt !== "number" || typeof e.enabled !== "boolean") return "That routine changed since, so it was left as it is.";
  if (e.enabled !== r.enabled || e.updatedAt !== (r.updatedAt ?? 0)) return "That routine changed since, so it was left as it is.";
  return null;
}
