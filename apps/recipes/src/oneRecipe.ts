// "Run a recipe": one recipe the person picked, always there, with its one button (`widgets[]` in the manifest). While it runs, however it
// was started, the button is Stop; after, the card says what came of it. A recipe that has something to ask, or a part for the agent,
// opens its page, which asks as it always does. Pure: worker.ts reads what it is given.
import { findWidgetChoices, type WidgetChoice, type WidgetData } from "@mini/types";
import { type Recipe, type RunRecord, whyFailed } from "./core";
import { runsAsIs } from "./launcherScreen";
import { resultLine } from "./resultWords";
import { isLive, type RunningMark } from "./sidebar";

export const ONE_WIDGET = "run";
const TITLE = "Run a recipe";
const open = (recipeId?: string) => ({ app: "dev.mini.recipes", view: "main", params: recipeId ? { recipeId } : { tab: "recipes" } });

/** A run told to stop ends after the step under way. One that says nothing for this long was cut off (Mini was closed): Run is back. */
const STOP_ENDS_MS = 2 * 60_000;

/** Why this recipe opens its page instead of running from the card, or "" when it runs from it. */
export function opensFirst(r: Recipe): string {
  if (runsAsIs(r)) return "";
  if (r.inputs.some((i) => i.required && !i.default)) return "Needs your answers first";
  return r.steps.some((s) => s.ask) ? "Asks you before a step" : "Goes on with the Agent";
}

/** The last run worth telling of: not one that was put off or passed over. */
export const lastRunOf = (runs: readonly RunRecord[], recipeId: string): RunRecord | undefined =>
  runs.filter((r) => r.recipeId === recipeId && !r.missed && r.status !== "skipped").sort((a, b) => b.at - a.at)[0];

/** What came of a run, in a line of its own. */
function came(run: RunRecord): { text: string; short: string; icon: string; tint?: "danger" | "warn" | "ok" } {
  if (run.undone) return { text: "Its changes were taken back", short: "Taken back", icon: "history" };
  if (run.stopped) return { text: "Stopped. What it did before is kept", short: "Last run stopped", icon: "stop" };
  if (run.status === "handoff") return { text: "Went on in Chat", short: "Went on in Chat", icon: "check" };
  if (run.status === "ok") return { text: resultLine(run), short: "Last run worked", icon: "check", tint: "ok" };
  return { text: `${run.status === "partial" ? "Finished in part" : "Failed"}. ${whyFailed(run)}`, short: run.status === "partial" ? "Finished in part" : "Last run failed", icon: "warn", tint: run.status === "partial" ? "warn" : "danger" };
}

export interface OneRecipeState {
  recipe?: Recipe;
  /** What was chosen, also when it is not there any more. */
  asked: boolean;
  /** Its runs, in any order, by hand and by its routines. */
  runs: readonly RunRecord[];
  marks: readonly RunningMark[];
  /** The runs somebody pressed Stop for, by `runId`, and when. */
  stopping?: ReadonlyMap<string, number>;
}

export function oneRecipeWidget({ recipe, asked, runs, marks, stopping }: OneRecipeState, now = Date.now()): WidgetData {
  if (!recipe) {
    return {
      kind: "empty", title: TITLE, updatedAt: now, empty: { text: "Choose a recipe, and it runs from here in one press." },
      chosen: { ask: "recipe", ...(asked ? { gone: "recipe" } : {}) }, footer: { text: "See all recipes", open: open() }, glance: { text: "No recipe chosen", icon: "wand" },
    };
  }
  const live = marks.filter((m) => m.recipeId === recipe.id && isLive(m, now) && now - (stopping?.get(m.runId) ?? now) < STOP_ENDS_MS).sort((a, b) => b.at - a.at)[0];
  const ending = !!live && !!stopping?.has(live.runId);
  const last = lastRunOf(runs, recipe.id), end = last && came(last), first = opensFirst(recipe);
  // Its name is the card's title (`title` on the option), so the row says the rest: what it does, or why it opens first.
  const row = { id: recipe.id, icon: /^[a-z0-9-]{1,40}$/.test(recipe.icon) ? recipe.icon : "wand", private: true, open: open(recipe.id) };
  const base = { kind: "list" as const, title: TITLE, updatedAt: now, value: "", chosen: { text: recipe.title || "Untitled recipe" } };
  if (live) {
    return {
      ...base, subtitle: ending ? "Stopping" : "Running",
      items: [{ ...row, title: ending ? "Stops after this step" : "Running now", time: live.at, tint: "accent" }],
      ...(ending ? {} : { actions: [{ id: "recipes.run.stop.v1", label: "Stop", icon: "stop", input: { runId: live.runId }, done: "Stopping after this step" }] }),
      glance: { text: ending ? "Stopping" : "Running", icon: "refresh", tint: "accent" },
    };
  }
  return {
    ...base, subtitle: end?.short ?? "Not run yet",
    items: [{ ...row, title: first || recipe.description.slice(0, 200) || "Ready to run", ...(first && recipe.description ? { subtitle: recipe.description.slice(0, 200) } : {}) }, ...(last && end ? [{ id: last.id, title: end.text, subtitle: "Last run", time: last.at, icon: end.icon, ...(end.tint ? { tint: end.tint } : {}), private: true, open: open(recipe.id) }] : [])],
    // It says itself how it went, on the row below, so the button says nothing more.
    ...(first ? { footer: { text: "Open it to run", open: open(recipe.id) } } : { actions: [{ id: "recipes.run.v1", label: "Run", icon: "play", input: { id: recipe.id, since: now } }] }),
    glance: { text: end?.short ?? "Not run yet", icon: end?.icon ?? "wand", ...(end?.tint ? { tint: end.tint } : {}) },
  };
}

/** What "Choose what it shows…" offers: the ones run lately, then one's own, then the ready-made, those that run from the card before those that open. */
export function recipeChoices(recipes: readonly Recipe[], recent: readonly RunRecord[], chosen?: string, find = ""): WidgetChoice[] {
  const ran = new Map<string, number>();
  for (const r of recent) ran.set(r.recipeId, Math.max(r.at, ran.get(r.recipeId) ?? 0));
  const rank = (r: Recipe) => (r.id === chosen ? 0 : ran.has(r.id) ? 1 : (r.builtin ? 3 : 2) + (runsAsIs(r) ? 0 : 2));
  const all = recipes.map((r) => ({ r, k: rank(r), at: ran.get(r.id) ?? 0 })).sort((a, b) => a.k - b.k || b.at - a.at)
    .map(({ r }) => { const first = opensFirst(r); return { value: r.id, label: r.title || "Untitled recipe", ...(first ? { hint: first } : {}) }; });
  return findWidgetChoices(all, find);
}
