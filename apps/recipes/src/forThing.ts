// "Run on this": another app opens Recipes with the thing on screen there (`params.forThing`), and Recipes offers the recipes
// that can take it (ui/PickRecipe.tsx). What arrives is only a name and where the thing is, never what is in it: it is checked
// field by field here, anything else is dropped, and nothing runs until the person presses Run in the recipe they chose.
//
// Pure: nothing is read, called or stored.
import { type InputType, type Recipe, type RecipeInput, EVENT_ID, NOTE_ID, TASK_ID, folderPath } from "./core";
import type { RecipeForm } from "./ui/Editor";

const KINDS = ["note", "page", "file", "folder", "event", "task"] as const;
export type ThingKind = (typeof KINDS)[number];

/** `value` is what goes into a recipe's input: a note's id, a page's address, or a path inside the workspace. */
export interface ForThing { kind: ThingKind; title: string; value: string }

const TITLE_MAX = 200;
const PLACE_MAX = 4000; // as much as a recipe's input holds (core.ts `resolveInputs`)
/** What a thing is called when it came without a name, and in sentences about it. */
export const THING_WORD: Record<ThingKind, string> = { note: "note", page: "page", file: "file", folder: "folder", event: "event", task: "task" };
/** The input a recipe needs to take a thing. */
export const INPUT_FOR: Record<ThingKind, InputType> = { note: "note", page: "url", file: "path", folder: "folder", event: "event", task: "task" };

const cut = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
const place = (v: unknown): string => (typeof v === "string" && v.length <= PLACE_MAX ? v.trim() : "");

/** The thing another app handed over, or null when it is not one Recipes knows, or does not say where the thing is. */
export function readForThing(raw: unknown): ForThing | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const kind = KINDS.find((k) => k === r.kind);
  if (!kind) return null;
  const value = kind === "page" ? pageOf(r.url) : kind === "file" || kind === "folder" ? pathOf(r.path, kind) : idOf(r.id, kind);
  if (!value) return null;
  return { kind, value, title: cut(r.title, TITLE_MAX) || (kind === "file" || kind === "folder" ? value.split("/").pop() ?? "" : "") || `This ${THING_WORD[kind]}` };
}
const idOf = (v: unknown, kind: "note" | "event" | "task"): string => { const id = place(v); return { note: NOTE_ID, event: EVENT_ID, task: TASK_ID }[kind].test(id) ? id : ""; };
const pageOf = (v: unknown): string => { const url = place(v); return /^https?:\/\/[^\s/]\S*$/i.test(url) ? url : ""; };
function pathOf(v: unknown, kind: "file" | "folder"): string {
  const given = place(v);
  if (!given && !(kind === "folder" && v === "")) return "";
  const p = folderPath(given);
  return p === null || (kind === "file" && p === ".") ? "" : p; // Files names the workspace itself ""
}

/** The input of `recipe` this thing goes into: a required one before an optional one. One for several is not for one (forThings.ts). */
export function inputFor(recipe: Recipe, thing: ForThing): RecipeInput | undefined {
  const fits = recipe.inputs.filter((i) => i.type === INPUT_FOR[thing.kind] && !i.multiline);
  return fits.find((i) => i.required) ?? fits[0];
}

/** The recipe's inputs with the thing filled in, or undefined when it can't take one. */
export function inputsWith(recipe: Recipe, thing: ForThing): Record<string, string> | undefined {
  const i = inputFor(recipe, thing);
  return i && { [i.name]: thing.value };
}

/** The recipes that can take this thing, best first: ready to run with it, about it, then your own before Mini's. */
export function recipesFor(recipes: readonly Recipe[], thing: ForThing, installed: ReadonlySet<string>): Recipe[] {
  const rank = (r: Recipe): number => {
    const into = inputFor(r, thing);
    const missing = installed.size > 0 && r.apps.some((a) => !installed.has(a));
    const asksMore = r.inputs.some((i) => i !== into && i.required && !i.default);
    return (missing ? 8 : 0) + (asksMore ? 4 : 0) + (r.inputs[0] === into ? 0 : 2) + (r.builtin ? 1 : 0);
  };
  return recipes.filter((r) => inputFor(r, thing)).map((r) => ({ r, at: rank(r) }))
    .sort((a, b) => a.at - b.at || a.r.title.localeCompare(b.r.title)).map((x) => x.r);
}

const STARTS: Record<ThingKind, { label: string; prompt: string }> = {
  note: { label: "Note", prompt: "Read the note {{note}}." },
  page: { label: "Page", prompt: "Read the page {{page}}." },
  file: { label: "File", prompt: "Read the file {{file}}." },
  folder: { label: "Folder", prompt: "Look in the folder {{folder}}." },
  task: { label: "Task", prompt: "Read the Board task {{task}} with teamboard.task.get.v1." },
  event: { label: "Event", prompt: "Read the event {{event}} on my Schedule with schedule.event.get.v1." },
};

/** What "Make one" starts the editor with: one input for a thing like this, and a first sentence that uses it. */
export function starterFor(thing: ForThing): RecipeForm {
  const type = INPUT_FOR[thing.kind], start = STARTS[thing.kind];
  return {
    title: "", description: "", icon: "wand", category: "other", mode: "ask", picked: [], steps: [], prompt: start.prompt,
    inputs: [{ name: thing.kind, label: start.label, type, required: true, optionsText: "" }],
  };
}

const NAME_MAX = 60;
/** What "New recipe" starts the editor with after a search that found nothing: the words looked for, as its name. */
export function starterFromWords(q: string): RecipeForm {
  const words = q.replace(/\s+/g, " ").trim(), cut = words.length > NAME_MAX ? words.slice(0, NAME_MAX + 1).replace(/\s+\S*$/, "").slice(0, NAME_MAX) : words;
  return { title: cut.charAt(0).toLocaleUpperCase() + cut.slice(1), description: "", icon: "wand", category: "other", mode: "ask", picked: [], steps: [], prompt: "", inputs: [] };
}
