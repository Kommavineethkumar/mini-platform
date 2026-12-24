// A file or folder another app hands over to run a recipe on: the `recipe.run` intent (CONTRACT § 3.8; Files' "Run a recipe on
// this…"). An app that may open Recipes itself passes `params.forThing`; Files may not, so what it sent becomes the same param
// here. Only a place inside the workspace is taken, and nothing runs: the person picks a recipe and presses Run.
// Several picked together come as `{ kind: "several", things, more, left }` and become `params.forThings` (../forThings.ts).
// With `recipeId`, a recipe that comes with Mini and takes such a thing, it opens as a routine to save, that thing filled in
// ("Do this every week?" after a folder was tidied in Files). Anything else in `recipeId` counts for nothing.
// `{ kind: "recipe", recipeId, inputs?, routine }` names a recipe of Mini's that needs no such thing.
import { BUILTIN } from "../core";
import { inputsWith, readForThing } from "../forThing";
import { type RoutineStart, readInputs, readRoutineStart } from "../offer";

export const RUN_ON_INTENT = "recipe.run";
// biome-ignore lint/suspicious/noTemplateCurlyInString: Mini's name for the workspace folder, not a template
export const ROOT = "${workspace}";
const PATH_MAX = 4096, TITLE_MAX = 200;

export interface IntentThing { kind: "file" | "folder"; path: string; title: string }

/** What an intent's `data` names, or undefined when it is not a workspace file or folder. */
export function thingOf(data: unknown): IntentThing | undefined {
  if (!data || typeof data !== "object") return undefined;
  const { kind, path, title } = data as Record<string, unknown>;
  if ((kind !== "file" && kind !== "folder") || typeof path !== "string" || path.length > PATH_MAX || /\p{Cc}/u.test(path)) return undefined;
  if (path !== ROOT && !path.startsWith(`${ROOT}/`)) return undefined;
  const parts = path.split("/").slice(1);
  if (parts.includes("..") || (kind === "file" && !parts.at(-1))) return undefined;
  const name = typeof title === "string" ? title.replace(/[\s\p{Cc}]+/gu, " ").trim() : "";
  return { kind, path, title: (name || parts.at(-1) || "Workspace").slice(0, TITLE_MAX) };
}

const SEVERAL_SENT = 1000;
/** Several files and folders at once (Files' picked rows): each is checked as one alone is; the ones that are not one are counted. */
function severalOf(data: unknown): { things: (IntentThing | null)[]; more?: IntentThing[]; left?: unknown } | undefined {
  const d = data && typeof data === "object" ? data as Record<string, unknown> : {};
  if (d.kind !== "several" || !Array.isArray(d.things)) return undefined;
  return { things: d.things.slice(0, SEVERAL_SENT).map((t) => thingOf(t) ?? null), ...(Array.isArray(d.more) ? { more: d.more.slice(0, SEVERAL_SENT).flatMap((t) => thingOf(t) ?? []) } : {}), ...(d.left === undefined ? {} : { left: d.left }) };
}

/** The routine an intent asks to set up for its thing, as view params; undefined when it names no recipe of Mini's that takes it. */
function routineFor(thing: IntentThing, data: unknown): { recipeId: string; inputs: Record<string, string>; routine: RoutineStart } | undefined {
  const { recipeId, inputs, routine } = data as Record<string, unknown>;
  const recipe = BUILTIN.find((r) => r.id === recipeId), read = readForThing(thing), into = recipe && read && inputsWith(recipe, read);
  const start = readRoutineStart(routine);
  return recipe && into && start ? { recipeId: recipe.id, inputs: { ...readInputs(inputs), ...into }, routine: start } : undefined;
}

/** A recipe of Mini's handed over by itself, to set up as a routine ("Tell me when Mini takes too much…" in System Monitor): nothing it runs on comes along. */
function recipeOf(data: unknown): { recipeId: string; inputs: Record<string, string>; routine: RoutineStart } | undefined {
  const { kind, recipeId, inputs, routine } = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const recipe = kind === "recipe" ? BUILTIN.find((r) => r.id === recipeId) : undefined, start = readRoutineStart(routine);
  if (!recipe || !start) return undefined;
  const given = readInputs(inputs) ?? {};
  // Only a choice the recipe has: text for a box could come from anywhere.
  const chosen = Object.fromEntries(recipe.inputs.flatMap((i) => { const v = given[i.name]; return v !== undefined && i.type === "choice" && i.options?.includes(v) ? [[i.name, v]] : []; }));
  return { recipeId: recipe.id, inputs: chosen, routine: start };
}

/** View params with a handed-over thing as `forThing`; any others as they came. An intent never brings params of its own. */
export function withIntentThing<T extends object>(params: T): T {
  const p = params as { intent?: unknown; data?: unknown };
  if (p.intent !== RUN_ON_INTENT) return params;
  const forThings = severalOf(p.data);
  if (forThings) return { forThings } as T;
  const alone = recipeOf(p.data);
  if (alone) return alone as T;
  const forThing = thingOf(p.data);
  return (forThing ? routineFor(forThing, p.data) ?? { forThing } : {}) as T;
}
