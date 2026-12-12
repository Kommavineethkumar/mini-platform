// Recipes as the engine of a recipe note (Notes kind `recipe`): the note's text is the recipe, read with the shared form
// (@mini/sdk/runs) and checked with Recipes' own `validateRecipe` on every run, so it runs exactly as a recipe kept here.
// Nothing here keeps the recipe: only its runs are kept, by note, in Recipes' storage. And the kept.items provider rows.
// Pure: the worker passes the reads in.
import { KEPT_LIMITS, type KeptItem, type KeptList, type KeptListInput, type KeptSource } from "@mini/sdk/kept";
import { NOTE_ID, RUN_KEY, mayRunNote, parseRecipeNote } from "@mini/sdk/runs";
import { APP_ID, type Recipe, validateRecipe } from "./core";

/** Why a note may not be run by this caller, in plain words. */
export const NOT_YOURS = "Only you can run a recipe note, from Notes or Recipes. An agent can run a kept recipe with recipes.run.v1.";

const bad = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });

/** The caller may run, stop or read a note's runs (the person, Notes' view or Recipes' own; never an agent run). */
export function checkNoteCaller(actor: unknown, task: unknown): void {
  if (!mayRunNote(actor as { kind?: unknown; appId?: unknown }, task, APP_ID)) throw bad(NOT_YOURS, "forbidden");
}

export function noteIdOf(v: unknown): string {
  if (typeof v !== "string" || !NOTE_ID.test(v)) throw bad('"noteId" must be the id of the note.');
  return v;
}

export function runKeyOf(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !RUN_KEY.test(v)) throw bad('"runKey" must be 8 to 64 letters, digits, "_" or "-".');
  return v;
}

/** The recipe id a note's runs are kept under: `note-` and the note id in Recipes' id letters. */
export function noteRecipeId(noteId: string): string {
  return `note-${noteId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(0, 48).replace(/-+$/, "");
}

/**
 * The recipe a note's text defines, checked as a recipe kept in Recipes is. Throws in plain words, naming the line, when
 * the text is not a recipe yet.
 */
export function recipeFromNote(text: unknown, noteId: string): Recipe {
  const { recipe, problems } = parseRecipeNote(text);
  if (problems.length) {
    const p = problems[0]!;
    const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
    throw bad(`${p.line ? `Line ${p.line}: ` : ""}${p.message}${more}.`);
  }
  return validateRecipe({
    id: noteRecipeId(noteId), title: recipe.title, description: recipe.description, icon: "note", category: "other",
    inputs: recipe.inputs, prompt: recipe.prompt, mode: recipe.mode, actions: recipe.actions, apps: [],
    steps: recipe.steps.map(({ line: _line, ...s }) => s),
  });
}

// ---------------------------------------------------------------- kept.items (provider side)

export const KEPT_SOURCE = "recipes";
const LIST_DEFAULT = 50;
const LIST_MAX = 100;

/** One line of plain text within `max`, or "" (the shared parser's rules: no control or invisible characters). */
function line(raw: unknown, max: number): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = String(raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * `recipes.kept.list.v1`: the recipes Recipes keeps (built-in ones not hidden, then your own, newest first), as rows Notes
 * shows and opens here (`main` with `{ recipeId }`, the view's own param). Title and description only: never a prompt, a
 * step's input or a run. The same recipes `recipes.list.v1` answers any caller, so no caller gets more here.
 */
export function keptList(recipes: readonly Recipe[], input: KeptListInput | undefined): KeptList {
  const source: KeptSource = { id: KEPT_SOURCE, label: "Recipes", icon: "wand", count: recipes.length };
  if (input?.source !== undefined && input.source !== KEPT_SOURCE) return { sources: [source], items: [], total: 0 };
  const limit = typeof input?.limit === "number" && Number.isFinite(input.limit) ? Math.min(LIST_MAX, Math.max(1, Math.floor(input.limit))) : LIST_DEFAULT;
  const from = typeof input?.cursor === "string" && /^\d{1,6}$/.test(input.cursor) ? Number(input.cursor) : 0;
  const words = line(input?.query, KEPT_LIMITS.query).toLowerCase().split(" ").filter(Boolean).slice(0, 8);
  const mine = recipes.filter((r) => !r.builtin);
  const builtin = recipes.filter((r) => r.builtin);
  const ordered = [...mine, ...builtin].filter((r) => {
    const hay = `${r.title} ${r.description}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const page = ordered.slice(from, from + limit);
  const items: KeptItem[] = page.flatMap((r) => {
    const title = line(r.title, KEPT_LIMITS.title);
    if (!title || !r.id || r.id.length > KEPT_LIMITS.itemId) return [];
    const snippet = line(r.description, KEPT_LIMITS.snippet);
    return [{
      id: r.id, source: KEPT_SOURCE, title,
      ...(snippet ? { snippet } : {}),
      badge: r.builtin ? "Built in" : "Yours",
      ...(typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) && r.updatedAt >= 0 ? { updatedAt: r.updatedAt } : {}),
      open: { view: "main", params: { recipeId: r.id } },
    }];
  });
  return { sources: [source], items, total: ordered.length, ...(from + limit < ordered.length ? { nextCursor: String(from + limit) } : {}) };
}
