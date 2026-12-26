// "Recently deleted": the recipes and routines Recipes still keeps after a delete (undo.ts, `KEPT_DAYS`), so one that went by
// mistake, or that the agent deleted, can be found and put back by hand. What storage holds is only picked out here, and
// checked, since it may be from an older version. Pure: no DOM, no storage.
import { BUILTIN, describeSchedule, formatWhen, type Routine } from "./core";
import { type KeptRecipe, type KeptRoutine, keptExpired } from "./undo";

export interface DeletedItem {
  kind: "recipe" | "routine";
  id: string;
  title: string;
  keptAt: number;
  /** Who deleted it, as Recipes names callers ("you", "agent", "app:<id>"). */
  by: string;
  /** When a routine ran, in words. */
  when?: string;
}

/** The label of the Undo button on the toast after a delete; the shell sends it back as `command toast.action`. */
export const UNDO = "Undo";

/** The reason on a routine paused because its recipe was deleted: putting the recipe back turns exactly those on again. */
export const deletedReason = (title: string) => `The recipe "${title}" was deleted.`;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
const words = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const when = (r: Routine): string | undefined => { try { return describeSchedule(r.schedule) || undefined; } catch { return undefined; } };

/** What can be put back now, latest first. `there`: the ids in use, whose deleted copy can't come back beside them. */
export function deletedItems(recipes: readonly unknown[], routines: readonly unknown[], there: { recipes: ReadonlySet<string>; routines: ReadonlySet<string> }, now: number): DeletedItem[] {
  const out: DeletedItem[] = [];
  for (const v of recipes) {
    const k = obj(v) as Partial<KeptRecipe<{ title?: string }>> | null;
    if (k?.kind !== "deleted" || typeof k.id !== "string" || typeof k.keptAt !== "number" || there.recipes.has(k.id)) continue;
    const builtin = BUILTIN.find((b) => b.id === k.id);
    if (!k.recipe && !builtin) continue;
    out.push({ kind: "recipe", id: k.id, title: words(k.recipe?.title) || builtin?.title || "A recipe", keptAt: k.keptAt, by: words(k.by) || "you" });
  }
  for (const v of routines) {
    const k = obj(v) as Partial<KeptRoutine<Routine>> | null;
    const r = k?.routine;
    if (!r || typeof r.id !== "string" || typeof k.keptAt !== "number" || there.routines.has(r.id)) continue;
    const at = when(r);
    out.push({ kind: "routine", id: r.id, title: words(r.label) || "A routine", keptAt: k.keptAt, by: words(k.deletedBy) || "you", ...(at ? { when: at } : {}) });
  }
  const seen = new Set<string>();
  return out.filter((d) => !keptExpired(d, now)).sort((a, b) => b.keptAt - a.keptAt)
    .filter((d) => { const key = `${d.kind}:${d.id}`; return !seen.has(key) && !!seen.add(key); }); // the same one deleted twice: only as it was last
}

/** When something in the last weeks happened, inside a sentence: "today 14:02", "Tue 09:10", and past a week its date, since a weekday alone would be any of four. */
export function pastWhen(ms: number, tz: number, now: number): string {
  if (now - ms > 6 * 24 * 60 * 60 * 1000) return `on ${new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  return formatWhen(ms, tz, now).replace(/^Today/, "today");
}
