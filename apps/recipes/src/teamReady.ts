// The newest result of a shared recipe that this person said they run for the team (teamRuns.ts), while they have not shared it: the
// app says that it is ready, and nothing goes before they press Share in the dialog that shows it. Which run made what is known
// on this device only, and so is up to when the runs of a recipe were shared or put away. Pure, but for that one mark.
import type { Kv } from "@mini/sdk";
import { definitionDigest } from "@mini/sdk/runs";
import { type Recipe, type Routine, type RunRecord, KEY, runFailed } from "./core";
import { isRecord } from "./suggestions";
import type { TeamRecipe } from "./teamRecipes";
import { type TeamResult, madeBy, seriesOf } from "./teamResults";
import type { TeamRunner } from "./teamRuns";

export interface ReadyResult { item: TeamRecipe; /** The person's own recipe, or their copy. */ recipe: Recipe; run: RunRecord }
/** By shared recipe: runs up to then are dealt with, shared or put away. */
export type DealtWith = ReadonlyMap<string, number>;

/** For each shared recipe that this person told the team from this device that they run: the newest result still to share, newest first. */
export function readyResults(o: {
  items: readonly TeamRecipe[]; runners: readonly TeamRunner[]; told: ReadonlySet<string>; dealt: DealtWith; results: readonly TeamResult[];
  recipes: readonly Recipe[]; routines: readonly (Pick<Routine, "recipeId"> & { history: readonly RunRecord[] })[];
  /** The shared recipe that a result of this recipe would lead to. */
  sharedAs: (recipe: Recipe) => TeamRecipe | undefined;
}): ReadyResult[] {
  return o.items.flatMap((item): ReadyResult[] => {
    if (!o.told.has(item.key) || !o.runners.some((r) => r.mine && r.item === item.key)) return [];
    const own = new Map(o.recipes.filter((r) => o.sharedAs(r)?.key === item.key).map((r) => [r.id, r]));
    // With no mark yet, what the person shared from it last stands for one: that can have been before there were marks.
    const after = o.dealt.get(item.key) ?? seriesOf(o.results, item.key).find((r) => r.mine)?.at ?? 0;
    const run = o.routines.flatMap((r) => (own.has(r.recipeId) ? r.history : [])).filter((h) => own.has(h.recipeId) && h.at > after && !h.missed && !runFailed(h))
      .sort((a, b) => b.at - a.at).find((h) => madeBy(h) !== null);
    const recipe = run && own.get(run.recipeId);
    return run && recipe ? [{ item, recipe, run }] : [];
  }).sort((a, b) => b.run.at - a.run.at);
}

/** Which day a run was, after "The result from": "this morning", "yesterday", "Monday", "Dec 3". */
export function fromWhen(at: number, now = Date.now()): string {
  const day = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
  const ago = day(now) - day(at), then = new Date(at), hour = then.getHours();
  if (ago <= 0) return hour < 12 ? "this morning" : hour < 18 ? "this afternoon" : "this evening";
  if (ago === 1) return "yesterday";
  return then.toLocaleDateString(undefined, ago < 7 ? { weekday: "long" } : { month: "short", day: "numeric", ...(then.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}

// ---------------------------------------------------------------- kept on this device

const dealtKey = (scope: string, item: string): string => KEY.teamDealt + definitionDigest(`${scope} ${item}`);

/** The runs of a shared recipe up to `at` are shared or put away. An earlier one, dealt with later, changes nothing. */
export async function keepDealt(kv: Pick<Kv, "get" | "set">, scope: string, item: string, at: number, workspace?: string): Promise<void> {
  const key = dealtKey(scope, item), was = await kv.get<unknown>(key, workspace);
  if (!(isRecord(was) && typeof was.at === "number" && was.at >= at)) await kv.set(key, { scope, item, at }, workspace);
}
export async function readDealt(kv: Pick<Kv, "get" | "list">, scope: string, workspace?: string): Promise<DealtWith> {
  const rows = await Promise.all((await kv.list(KEY.teamDealt, workspace)).map((k) => kv.get<unknown>(k, workspace)));
  return new Map(rows.flatMap((v) => (isRecord(v) && v.scope === scope && typeof v.item === "string" && typeof v.at === "number" ? [[v.item, v.at] as const] : [])));
}
