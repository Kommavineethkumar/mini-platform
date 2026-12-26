// "The bar knows the pane", one undo in Recipes (CONTRACT "Undo from the bar"; hub command.html#bar: "one undo, ⌘Z, for 10
// minutes, is the safety net instead of a confirm dialog"). Pausing and resuming a routine change only Recipes' own routine
// and the host's schedule entry for it, so the bar runs them on Return with no confirm step. Each answers with an `undo`
// hint: one of Recipes' own actions and its input. The shell keeps the newest for 10 minutes in the window's memory and runs
// it only on the person's press.
//
// - Pause: turn it back on. Resume: pause it again (the note on why Mini had paused it does not come back).
// - Each carries the routine as the change left it (`expectedRoutine`: its `updatedAt` and whether it is on), and the
//   action refuses once that differs, so a routine changed, edited, paused by Mini or switched since is left alone.
// - Several changes can be taken back one after the other, the last first: a change that was taken back leaves the routine
//   standing as it was before it (`stands`), and there the way back of the change before that one fits again.
// - None when nothing changed (pausing a paused routine, resuming one that was on). What a run
//   answers the bar with is in typedResult.ts: its steps' own ways back.
// Pure: the hint carries the routine's id, its time and on state, and its label in the title, nothing else.

export interface RecipesUndo { action: string; input: Record<string, unknown>; title: string }

/** The part of a routine the hint needs. */
export interface RoutineState { id: string; label?: string; enabled: boolean; updatedAt?: number; stands?: Stands }
/** After an undo: the routine written `at` is as it was at `as`. Any later write has another `updatedAt`, so then it says nothing. */
export interface Stands { at: number; as: number }

/** The routine as the change left it, which the undo's own check compares. */
export interface ExpectedRoutine { updatedAt: number; enabled: boolean; /** What it was before that change (`standsAt`), for the way back alone. */ was?: number }

const NAME_MAX = 40;
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;

/** The routine as the title names it: its label in quotes, cut past 40 characters, or "the routine". */
export function routineName(label: string | undefined): string {
  const t = (label ?? "").replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  if (!t) return "the routine";
  const chars = [...t];
  return `“${chars.length <= NAME_MAX ? t : `${chars.slice(0, NAME_MAX - 1).join("").trimEnd()}…`}”`;
}

/** The `updatedAt` a routine is as it was at: its own, or an earlier one when what came after was taken back. */
export const standsAt = (r: Pick<RoutineState, "updatedAt" | "stands">): number => (r.stands && r.stands.at === r.updatedAt ? r.stands.as : r.updatedAt ?? 0);
/** The routine as a change leaves it: after an undo it stands as it was before the change that was taken back. */
export function stoodBack<R extends RoutineState>(next: R, expected: unknown): R {
  const was = (expected as Partial<ExpectedRoutine> | null | undefined)?.was, { stands: _, ...rest } = next;
  return { ...rest, ...(typeof was === "number" ? { stands: { at: next.updatedAt ?? 0, as: was } } : {}) } as R;
}
const expectedOf = (r: RoutineState, before?: RoutineState): ExpectedRoutine => ({ updatedAt: r.updatedAt ?? 0, enabled: r.enabled, ...(before ? { was: standsAt(before) } : {}) });

/** A routine just paused: turn it back on, or nothing when it was already paused. */
export function undoPause(paused: RoutineState, before: RoutineState): RecipesUndo | undefined {
  if (!before.enabled || paused.enabled) return undefined;
  return { action: "recipes.routine.resume.v1", input: { id: paused.id, expectedRoutine: expectedOf(paused, before) }, title: `Turn ${routineName(paused.label)} back on` };
}

/** A routine just resumed: pause it again, or nothing when it was already on. */
export function undoResume(resumed: RoutineState, before: RoutineState): RecipesUndo | undefined {
  if (before.enabled || !resumed.enabled) return undefined;
  return { action: "recipes.routine.pause.v1", input: { id: resumed.id, expectedRoutine: expectedOf(resumed, before) }, title: `Pause ${routineName(resumed.label)} again` };
}

/** A routine whose next run is now skipped, or is not any more: the other way round, from the time it was skipped until before. */
export function undoSkip(changed: RoutineState, before: RoutineState, was: number | undefined): RecipesUndo {
  return {
    action: "recipes.routine.skip.v1", input: { id: changed.id, ...(was === undefined ? { skip: false } : { until: was }), expectedRoutine: expectedOf(changed, before) },
    title: was === undefined ? `Run ${routineName(changed.label)} as planned` : `Skip the runs of ${routineName(changed.label)} again`,
  };
}

/**
 * Why the change must not run because the routine is no longer as `expected` says, or null when it may (also when nothing
 * is expected, as for every caller but an undo). A malformed expectation refuses: it can only have come from a bad hint.
 */
export function expectedProblem(expected: unknown, r: RoutineState): string | null {
  if (expected === undefined) return null;
  const e = expected as Partial<ExpectedRoutine> | null;
  if (!e || typeof e !== "object" || typeof e.updatedAt !== "number" || typeof e.enabled !== "boolean") return "That routine changed since, so it was left as it is.";
  if (e.enabled !== r.enabled || (e.updatedAt !== (r.updatedAt ?? 0) && e.updatedAt !== standsAt(r))) return "That routine changed since, so it was left as it is.";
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
  /** A note routine's copy of the note's text (kept apart from the routine), so it comes back with it. */
  definition?: string;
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

// Ways back for deleting a recipe and saving over one (agent.html#replay, "an inverse per action class"; round sixty-two's
// not built). The recipe's text is never in the hint: the worker keeps the recipe as it was in its own storage for
// `KEPT_DAYS` (`kept-recipe:<id>:<keptAt>`), and the hint names only its id, when it was kept and, for a save over one, the
// time of the save it would undo.
//
// - Delete a recipe of one's own: put it back as it was, only while no recipe has its id.
// - Hide a built-in recipe: show it again (with the changes saved over it, if any), only while it is still hidden.
// - Save over a recipe of one's own: put back the version it replaced, only while the recipe is as that save left it. The
//   put back keeps the version it replaces in turn, so its own answer can put that back again.
// - Only the person, or the caller that deleted or saved over it, may put it back. Saving over a built-in recipe answers
//   with none.

/** A recipe as the worker keeps it for `recipes.restore.v1`. */
export interface KeptRecipe<R = unknown> {
  id: string;
  /** The recipe as it was: one's own, or the changes saved over a built-in one. Null for a built-in one with none. */
  recipe: R | null;
  keptAt: number;
  /** Who deleted or saved over it, as Recipes names callers. */
  by: string;
  /** Deleted (or hidden, when built in), or replaced by a later save. */
  kind: "deleted" | "replaced";
  builtin?: boolean;
}

/** The part of a recipe the hint needs. */
export interface RecipeState { id: string; title?: string; updatedAt?: number }

/** Where kept recipes are stored, and the storage key of one. */
export const KEPT_RECIPE = "kept-recipe:";
export const keptRecipeKey = (id: string, keptAt: number) => `${KEPT_RECIPE}${id}:${keptAt}`;
/** The most earlier versions kept per recipe; a save past them lets go of the oldest, whose way back then says so. */
export const KEPT_VERSIONS = 5;

/** A recipe just deleted (or a built-in one just hidden) and kept at `keptAt`: put it back. */
export function undoRecipeDeleted(deleted: RecipeState, keptAt: number): RecipesUndo {
  return { action: "recipes.restore.v1", input: { id: deleted.id, keptAt }, title: `Put the recipe ${routineName(deleted.title)} back` };
}

/** A recipe just saved over (`saved` as that save left it), its earlier version kept at `keptAt`: put that version back. */
export function undoRecipeReplaced(earlier: RecipeState, saved: RecipeState, keptAt: number): RecipesUndo {
  return { action: "recipes.restore.v1", input: { id: saved.id, keptAt, expectedUpdatedAt: saved.updatedAt ?? 0 }, title: `Put the recipe ${routineName(earlier.title)} back as it was before` };
}

/** What is there now under the kept recipe's id: whether a recipe shows with it, and its `updatedAt` if stored. */
export interface RecipeNow { shown: boolean; updatedAt?: number }

/**
 * Why a kept recipe must not be put back for `caller`, or null when it may: nothing kept at that time, past its time, a
 * caller other than the person or the one that changed it, and then by kind: a deleted recipe whose id shows again, or a
 * replaced one whose recipe changed since the save (`expectedUpdatedAt`) or is gone.
 */
export function recipeRestoreProblem(kept: KeptRecipe | null, keptAt: unknown, expectedUpdatedAt: unknown, caller: string, now: RecipeNow, at: number): { code: string; message: string } | null {
  if (!kept || typeof keptAt !== "number" || kept.keptAt !== keptAt) return { code: "not_found", message: "That recipe is no longer kept, so it can't be put back." };
  if (keptExpired(kept, at)) return { code: "not_found", message: `That recipe was changed more than ${KEPT_DAYS} days ago, so it can't be put back.` };
  if (caller !== "you" && kept.by !== caller) return { code: "forbidden", message: "Only the person can put back a recipe they changed (Recipes)." };
  if (kept.kind === "deleted") return now.shown ? { code: "conflict", message: "A recipe with that id is there now, so nothing was put back." } : null;
  if (!now.shown || typeof expectedUpdatedAt !== "number" || (now.updatedAt ?? 0) !== expectedUpdatedAt) return { code: "conflict", message: "That recipe changed since, so it was left as it is." };
  return null;
}
