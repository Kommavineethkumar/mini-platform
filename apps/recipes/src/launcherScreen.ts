// "Search recipes" and "Show my routines" in Mini's launcher (`launcher.commands` in the manifest, CONTRACT § 5 "Launcher
// screens"): each with what can be done with it. Data only: Mini draws it. Pure.
import type { LauncherAction, LauncherAnswer, LauncherItem } from "@mini/types";
import { answerParams, isQuestion, waitingIn } from "./question";
import { CATEGORIES, appInfo, describeSchedule, describeWhen, formatWhen, lastRan, nextRuns, runsFrom, type Recipe, type Routine, type RunRecord } from "./core";
import { missingApps, searchRecipes } from "./gallery";
import { onceOver } from "./once";
import { TURN_ON_ACTION } from "./pauseAll";
import { type HereFrom, recipesUsing } from "./usesApp";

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

// ---------------------------------------------------------------- Labs, "Recipes for the app you're in"

/** This many show before "See all". */
export const HERE_ROWS = 5;
const NAME_MAX = 30, TAG_MAX = 40;

/** The recipes that use one app (usesApp.ts), the ones run last first: a few with the way to all of them, every one, or what `query` finds among them. */
export function hereScreen(from: HereFrom, appId: string, { all = false, query = "" }: { all?: boolean; query?: string } = {}): LauncherAnswer {
  const known = oneLine(from.actions.find((a) => a.appId === appId && typeof a.appName === "string")?.appName as string | undefined, NAME_MAX), plain = appInfo(appId).name;
  const app = known || plain.charAt(0).toUpperCase() + plain.slice(1, NAME_MAX) || "this app";
  const using = recipesUsing(from, appId), installed = new Set(from.actions.flatMap((a) => (typeof a.appId === "string" ? [a.appId] : [])));
  const item = ({ recipe }: { recipe: Recipe }): LauncherItem => {
    const needs = missingApps(recipe, installed);
    return { ...recipeItem(recipe), tags: [...(needs.length ? [{ text: `Needs ${needs.join(" and ")}`.slice(0, TAG_MAX), tone: "warn" as const }] : []), ...(recipe.builtin ? [{ text: "Ready-made" }] : [])] };
  };
  const placeholder = `Search recipes for ${app}`;
  if (all) return { screen: "list", title: `All recipes for ${app}`, placeholder, items: using.slice(0, LAUNCHER_ROWS).map(item) };
  // Mini would only look through the few that were sent, so with more than those Recipes looks itself.
  const more = using.length > HERE_ROWS, search = more ? { search: "app" as const } : {};
  if (query.trim() && more) {
    const found = new Set(searchRecipes(using.map((u) => u.recipe), query));
    return { screen: "list", placeholder, ...search, items: [...found].slice(0, LAUNCHER_ROWS).map((recipe) => item({ recipe })) };
  }
  const few = using.slice(0, HERE_ROWS), ran = few.filter((u) => u.ranAt !== undefined), rest = few.filter((u) => u.ranAt === undefined);
  const seeAll: LauncherItem = { id: "all:recipes", title: `See all ${using.length}`, icon: "list", actions: [{ do: "screen", title: "See all", action: "recipes.launcher.recipes.v1", input: { app: appId, all: true } }] };
  return {
    screen: "list", placeholder, ...search,
    sections: [
      ...(ran.length ? [{ title: "Run lately", items: ran.map(item) }] : []),
      ...(rest.length ? [{ ...(ran.length ? { title: "Others" } : {}), items: rest.map(item) }] : []),
      ...(more ? [{ items: [seeAll] }] : []),
    ],
    empty: { title: `No recipe uses ${app} yet`, text: `Open Recipes to make one with what ${app} can do.` },
  };
}

type Row = Routine & { history?: RunRecord[]; /** All routines are paused (pauseAll.ts). */ held?: { until?: number } };
/** While all routines are paused, the first row ends that. */
const TURN_ON: LauncherItem = { id: "all:on", title: "Turn all routines back on", subtitle: "They are paused now", icon: "play", actions: [{ do: "run", title: "Turn back on", icon: "play", action: TURN_ON_ACTION, input: {}, after: "refresh" }] };

function routineItem(r: Row, titleOf: (recipeId: string) => string | undefined, now: number): LauncherItem {
  const next = r.enabled ? nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), 1).find((t) => t < (r.endsAt ?? Infinity)) : undefined;
  const waits = waitingIn(r.history, now);
  const last = lastRan(r.history), failed = last?.status === "error" || last?.status === "partial";
  return {
    id: r.id, title: oneLine(r.label || titleOf(r.recipeId), 200) || "Routine", subtitle: oneLine(r.schedule.kind === "cron" ? "Custom schedule" : r.schedule.kind === "event" ? describeWhen(r) : describeSchedule(r.schedule), 300), icon: r.note ? "note" : "clock",
    tags: [
      ...(waits ? [{ text: "Waiting for your answer", tone: "warn" as const }] : []),
      ...(failed ? [{ text: "Last run failed", tone: "danger" as const }] : []),
      ...(!r.enabled ? [{ text: r.ranOnce !== undefined ? "Ran once" : "Paused" }] : r.held && next === undefined ? [{ text: "Waits while all are paused" }] : next !== undefined ? [{ text: formatWhen(next, r.tzOffsetMinutes, now, r.schedule.timeZone) }] : []),
    ],
    actions: [
      ...(waits ? [{ do: "open" as const, title: "Answer its question", icon: "hand", view: "main", params: answerParams(waits) }] : []),
      { do: "open", title: "Open routine", icon: "clock", view: "main", params: { tab: "routines", routineId: r.id } },
      { do: "run", title: "Run now", icon: "play", key: "Mod+Shift+R", action: "recipes.routine.run.v1", input: { id: r.id }, after: "stay" },
      // A one-time routine whose day is over has nothing to resume: it takes a new date, in its sheet.
      ...(!r.enabled && onceOver(r, now) ? [] : [(r.enabled
        ? { do: "run", title: "Pause routine", icon: "pause", key: "Mod+Shift+P", action: "recipes.routine.pause.v1", input: { id: r.id }, after: "refresh" }
        : { do: "run", title: "Resume routine", icon: "play", key: "Mod+Shift+P", action: "recipes.routine.resume.v1", input: { id: r.id }, after: "refresh" }) as LauncherAction]),
      { do: "run", title: "Delete routine", icon: "trash", tone: "danger", action: "recipes.routine.delete.v1", input: { id: r.id }, after: "refresh" },
    ],
  };
}

export function routinesScreen(routines: readonly Row[], titleOf: (recipeId: string) => string | undefined, now = Date.now(), paused = false): LauncherAnswer {
  // What runs next leads; paused ones are last.
  const at = (r: Row) => (r.enabled ? nextRuns(r.schedule, r.tzOffsetMinutes, runsFrom(r, now), 1)[0] ?? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER);
  const rows = routines.map((r) => ({ r, at: at(r) })).sort((a, b) => a.at - b.at || a.r.createdAt - b.r.createdAt).slice(0, paused ? LAUNCHER_ROWS - 1 : LAUNCHER_ROWS);
  return { screen: "list", placeholder: "Search routines", items: [...(paused && rows.length ? [TURN_ON] : []), ...rows.map(({ r }) => routineItem(r, titleOf, now))], empty: { title: "No routines yet", text: "Schedule a recipe and it runs on its own." } };
}
