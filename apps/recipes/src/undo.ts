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

// Ways back for making and deleting (agent.html#replay, "an inverse per action class"): a routine is the change an Agent
// run leaves behind that keeps acting after the run, so Replay's Rewind and the bar's Undo can take it back on a press.
//
// - Create a routine: delete it again, only while it is as made (`expectedRoutine`).
// - Delete a routine: put it back as it was, with its run history. Its text is never in the hint: the worker keeps the
//   deleted routine in its own storage for `KEPT_DAYS` (`KEY.kept`), and the hint names only its id and when it was kept.
//   Only the person, or the caller that deleted it, may put it back, and only while nothing has its id.
// - Save a new recipe: delete it again, only while it is as saved (`expectedUpdatedAt`). Saving over a recipe that was
//   there and deleting a recipe answer with none.

/** How long a deleted routine stays kept for its way back. */
export const KEPT_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** A deleted routine as the worker keeps it, for `recipes.routine.restore.v1`. */
export interface KeptRoutine<R = unknown, H = unknown> {
  routine: R;
  history: H[];
  keptAt: number;
  /** Who deleted it, as Recipes names callers ("you", "agent", "app:<id>"). */
  deletedBy: string;
}

/** A routine just made: delete it again, only while it is as made. */
export function undoCreate(made: RoutineState): RecipesUndo {
  return { action: "recipes.routine.delete.v1", input: { id: made.id, expectedRoutine: expectedOf(made) }, title: `Delete ${routineName(made.label)} again` };
}

/** A routine just deleted and kept at `keptAt`: put it back as it was. */
export function undoDelete(deleted: RoutineState, keptAt: number): RecipesUndo {
  return { action: "recipes.routine.restore.v1", input: { id: deleted.id, keptAt }, title: `Put ${routineName(deleted.label)} back` };
}

/** A recipe just saved where none was: delete it again, only while it is as saved. */
export function undoRecipeSaved(saved: { id: string; title?: string; updatedAt?: number }): RecipesUndo {
  return { action: "recipes.delete.v1", input: { id: saved.id, expectedUpdatedAt: saved.updatedAt ?? 0 }, title: `Delete the recipe ${routineName(saved.title)} again` };
}

/** Why a recipe must not be deleted because it is no longer as saved, or null when it may (also when nothing is expected). */
export function recipeChangedProblem(expected: unknown, stored: { updatedAt?: number } | null): string | null {
  if (expected === undefined) return null;
  if (typeof expected !== "number" || !stored || (stored.updatedAt ?? 0) !== expected) return "That recipe changed since, so it was left as it is.";
  return null;
}

/** A kept routine is past its time. */
export const keptExpired = (k: Pick<KeptRoutine, "keptAt">, now: number) => now - k.keptAt > KEPT_DAYS * DAY;

/**
 * Why a kept routine must not be put back for `caller`, or null when it may: nothing kept (or kept at another time, so the
 * hint is not for this deletion), past its time, a routine with its id there now, or a caller other than the person or
 * the one that deleted it.
 */
export function restoreProblem(kept: KeptRoutine | null, keptAt: unknown, caller: string, existsNow: boolean, now: number): { code: string; message: string } | null {
  if (!kept || typeof keptAt !== "number" || kept.keptAt !== keptAt) return { code: "not_found", message: "That routine is no longer kept, so it can't be put back." };
  if (keptExpired(kept, now)) return { code: "not_found", message: `That routine was deleted more than ${KEPT_DAYS} days ago, so it can't be put back.` };
  if (existsNow) return { code: "conflict", message: "A routine with that id is there now, so nothing was put back." };
  if (caller !== "you" && kept.deletedBy !== caller) return { code: "forbidden", message: "Only the person can put back a routine they deleted (Recipes, or Bot Studio in Agent)." };
  return null;
}
