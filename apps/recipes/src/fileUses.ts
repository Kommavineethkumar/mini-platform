// `file.uses` v1 (@mini/sdk/fileUses, docs/design/file-uses.md), Recipes' side: the routines whose saved answers name a file or a
// folder, and those answers following it when the person renames or moves it in Files. A routine that lost its folder fails on
// its next run, long after the rename, so it is worth more here than in most apps.
//
// Only an answer to a question of the type "path" or "folder" is one (ui/ThingField.tsx), and the folder a routine waits for files
// in (when.ts): words that happen to look like a path are the person's own and stay. Only Files, acting for the person, is answered. Pure but for the store it is handed (worker.ts).
import { FILE_USES_LIMITS, NO_FILE_USES, fileMovesInvalid, filePathCovers, isFilesActor, movedPath, notFiles, parseFileMoves, parseFilePath, parseFileUsedInput, type FileMove, type FileMoved, type FileUse, type FileUses } from "@mini/sdk/fileUses";
import { folderPath, type Recipe, type Routine } from "./core";

export const NOUN = { one: "routine", many: "routines" } as const;

type Asks = Pick<Recipe, "inputs">;
type Runs = Pick<Routine, "id" | "label" | "recipeId" | "inputs" | "when">;

/** The answers of a routine that name something in the workspace: the question, the answer as saved, and the path it is. */
function answers(routine: Runs, recipe: Asks | undefined): { name: string; label: string; value: string; path: string }[] {
  return (recipe?.inputs ?? []).flatMap((i) => {
    const value = i.type === "path" || i.type === "folder" ? routine.inputs?.[i.name] : undefined;
    const path = typeof value === "string" ? parseFilePath(folderPath(value)) : null;
    return value && path && path !== "." ? [{ name: i.name, label: i.label, value, path }] : [];
  });
}

/** The folder a routine waits for files in, unless it is the whole workspace, which has no other place. */
const watched = (routine: Runs): string | null => {
  const path = routine.when?.on === "file" ? parseFilePath(routine.when.folder) : null;
  return path === "." ? null : path;
};

/** The same routine with those answers, and the folder it waits in, after `moves`, or null when none of them concerns it. How the path was begun ("${workspace}/", "./") stays. */
export function followRoutine<R extends Runs>(routine: R, recipe: Asks | undefined, moves: readonly FileMove[]): R | null {
  const next: Record<string, string> = {};
  for (const a of answers(routine, recipe)) {
    const to = movedPath(a.path, moves);
    if (to) next[a.name] = `${/^\s*(?:\$\{workspace\}\/|\.\/)/.exec(a.value)?.[0].trim() ?? ""}${to}`;
  }
  const waits = watched(routine), folder = waits ? movedPath(waits, moves) : null;
  if (!folder && !Object.keys(next).length) return null;
  return { ...routine, inputs: { ...routine.inputs, ...next }, ...(folder && routine.when?.on === "file" ? { when: { ...routine.when, folder } } : {}) };
}

export interface RoutineStore {
  routines(): Promise<Routine[]>;
  recipes(): Promise<Recipe[]>;
  get(id: string): Promise<Routine | null>;
  /** `watch`: the folder it waits in is another one now, so the host has to be told. */
  save(routine: Routine, watch: boolean): Promise<unknown>;
}
type Caller = { actor?: { kind?: string; appId?: string }; task?: unknown };

const byId = (recipes: readonly Recipe[]) => { const map = new Map(recipes.map((r) => [r.id, r])); return (id: string) => map.get(id); };

export async function filesUsed(input: unknown, ctx: Caller, store: RoutineStore): Promise<FileUses> {
  const ask = isFilesActor(ctx.actor, ctx.task) ? parseFileUsedInput(input) : null;
  if (!ask) return NO_FILE_USES;
  const [routines, recipes] = await Promise.all([store.routines(), store.recipes()]);
  const recipe = byId(recipes), uses: FileUse[] = [];
  let total = 0;
  for (const r of routines) {
    const waits = watched(r), named = answers(r, recipe(r.recipeId)).map((a) => ({ path: a.path, line: `${a.label}: ${a.path}` }));
    const mine = [...(waits ? [{ path: waits, line: `Starts when a file arrives in ${waits}` }] : []), ...named]
      // One row for each file or folder, however often the routine names it.
      .filter((a, i, all) => ask.paths.some((p) => filePathCovers(p, a.path)) && all.findIndex((b) => b.path === a.path) === i);
    if (!mine.length) continue;
    total++;
    for (const a of mine) uses.push({ path: a.path, id: r.id, title: r.label || recipe(r.recipeId)?.title || "Routine", how: "runs", line: a.line, open: { view: "main", params: { tab: "routines", routineId: r.id } } });
  }
  return { uses: uses.slice(0, FILE_USES_LIMITS.uses), total, noun: NOUN };
}

export async function filesMoved(input: unknown, ctx: Caller, store: RoutineStore, now: () => number = Date.now): Promise<FileMoved> {
  if (!isFilesActor(ctx.actor, ctx.task)) throw notFiles();
  const moves = parseFileMoves(input);
  if (!moves) throw fileMovesInvalid();
  const [routines, recipes] = await Promise.all([store.routines(), store.recipes()]), recipe = byId(recipes);
  let changed = 0;
  for (const listed of routines) {
    if (!followRoutine(listed, recipe(listed.recipeId), moves)) continue;
    // Read again right before it is saved: a run that ended meanwhile keeps its own marks on the routine.
    const fresh = await store.get(listed.id), next = fresh && followRoutine(fresh, recipe(fresh.recipeId), moves);
    if (!next) continue;
    await store.save({ ...next, updatedAt: now() }, !!watched(fresh) && watched(next) !== watched(fresh));
    changed++;
  }
  return { changed, noun: NOUN };
}
