// "Search recipes" and "Show my routines" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher
// screens"): each with what can be done with it. Data only: Mini draws it. Pure.
import type { LauncherAnswer, LauncherItem } from "@mini/types";
import { answerParams, isQuestion, waitingIn } from "./question";
import { CATEGORIES, describeSchedule, describeWhen, formatWhen, nextRuns, runsFrom, type Recipe, type Routine, type RunRecord } from "./core";

/** Rows on a screen. With the text limits below, a screen of them stays under Mini's limit whatever they are written in. */
export const LAUNCHER_ROWS = 150;

/** One line without control characters, at most `max` long: what a row may hold. */
const oneLine = (s: string | undefined, max: number): string => (s ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max);
/** A recipe's icon is what its author wrote; one Mini could not name is left to the default. */
const iconOf = (icon: string): string => (/^[a-z0-9-]{1,40}$/.test(icon) ? icon : "wand");

/**
 * Can it run from a row: all of it is steps, and nothing has to be asked? A recipe with a part for the agent, a box to fill or a
 * step that asks (first, or a question) is opened instead.
 */
export const runsAsIs = (r: Recipe): boolean => r.steps.length > 0 && !r.prompt.trim() && !r.steps.some((s) => s.ask || isQuestion(s)) && r.inputs.every((i) => !i.required || !!i.default);

function recipeItem(r: Recipe): LauncherItem {
  const about = oneLine(r.description, 300), category = CATEGORIES.find((c) => c.value === r.category)?.label;
  return {
    id: r.id, title: oneLine(r.title, 200) || "Untitled recipe", ...(about ? { subtitle: about } : {}), icon: iconOf(r.icon),
    tags: [...(r.builtin ? [] : [{ text: "Mine" }]), ...(category ? [{ text: category }] : [])],
    actions: [
      { do: "open", title: "Open recipe", icon: "wand", view: "main", params: { recipeId: r.id } },
      ...(runsAsIs(r) ? [{ do: "run" as const, title: "Run recipe", icon: "play", key: "Mod+Shift+R", action: "recipes.run.v1", input: { id: r.id } }] : []),
      ...(r.builtin ? [] : [{ do: "run" as const, title: "Delete recipe", icon: "trash", tone: "danger" as const, action: "recipes.delete.v1", input: { id: r.id }, after: "refresh" as const }]),
    ],
  };
}

export function recipesScreen(recipes: readonly Recipe[]): LauncherAnswer {
  // One's own first: a person looks for what they made.
  const mine = recipes.filter((r) => !r.builtin), rest = recipes.filter((r) => r.builtin);
  return { screen: "list", placeholder: "Search recipes", items: [...mine, ...rest].slice(0, LAUNCHER_ROWS).map(recipeItem), empty: { title: "No recipes yet", text: "Open Recipes to make one." } };
}

function routineItem(r: Routine & { history?: RunRecord[] }, titleOf: (recipeId: string) => string | undefined, now: number): LauncherItem {
  const next = r.enabled ? nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), 1)[0] : undefined;
  const waits = waitingIn(r.history, now);
  const last = r.history?.[0], failed = last?.status === "error" || last?.status === "partial";
  return {
    id: r.id, title: oneLine(r.label || titleOf(r.recipeId), 200) || "Routine", subtitle: oneLine(r.schedule.kind === "cron" ? "Custom schedule" : r.schedule.kind === "event" ? describeWhen(r) : describeSchedule(r.schedule), 300), icon: r.note ? "note" : "clock",
    tags: [
      ...(waits ? [{ text: "Waiting for your answer", tone: "warn" as const }] : []),
      ...(failed ? [{ text: "Last run failed", tone: "danger" as const }] : []),
      ...(!r.enabled ? [{ text: "Paused" }] : next !== undefined ? [{ text: formatWhen(next, r.tzOffsetMinutes, now, r.schedule.timeZone) }] : []),
    ],
    actions: [
      ...(waits ? [{ do: "open" as const, title: "Answer its question", icon: "hand", view: "main", params: answerParams(waits) }] : []),
      { do: "open", title: "Open routine", icon: "clock", view: "main", params: { tab: "routines", routineId: r.id } },
      { do: "run", title: "Run now", icon: "play", key: "Mod+Shift+R", action: "recipes.routine.run.v1", input: { id: r.id }, after: "stay" },
      r.enabled
        ? { do: "run", title: "Pause routine", icon: "pause", key: "Mod+Shift+P", action: "recipes.routine.pause.v1", input: { id: r.id }, after: "refresh" }
        : { do: "run", title: "Resume routine", icon: "refresh", key: "Mod+Shift+P", action: "recipes.routine.resume.v1", input: { id: r.id }, after: "refresh" },
      { do: "run", title: "Delete routine", icon: "trash", tone: "danger", action: "recipes.routine.delete.v1", input: { id: r.id }, after: "refresh" },
    ],
  };
}

export function routinesScreen(routines: readonly (Routine & { history?: RunRecord[] })[], titleOf: (recipeId: string) => string | undefined, now = Date.now()): LauncherAnswer {
  // What runs next leads; paused ones are last.
  const at = (r: Routine) => (r.enabled ? nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), 1)[0] ?? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER);
  const rows = routines.map((r) => ({ r, at: at(r) })).sort((a, b) => a.at - b.at || a.r.createdAt - b.r.createdAt).slice(0, LAUNCHER_ROWS);
  return { screen: "list", placeholder: "Search routines", items: rows.map(({ r }) => routineItem(r, titleOf, now)), empty: { title: "No routines yet", text: "Schedule a recipe and it runs on its own." } };
}
