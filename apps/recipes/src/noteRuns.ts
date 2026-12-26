// Recipes as the engine of a recipe note (Notes kind `recipe`): the note's text is the recipe, read with the shared form
// (@mini/sdk/runs) and checked with Recipes' own `validateRecipe` on every run, so it runs exactly as a recipe kept here.
// Nothing here keeps the recipe: only its runs are kept, by note, in Recipes' storage. And the kept.items provider rows.
// Pure: the worker passes the reads in.
import { KEPT_LIMITS, type KeptItem, type KeptList, type KeptListInput, type KeptSource } from "@mini/sdk/kept";
import { NOTE_ID, RUN_KEY, mayRunNote, parseRecipeNote, parseScheduleForm, type NoteScheduleForm, type NoteScheduleView } from "@mini/sdk/runs";
import { NOT_IN_NOTES, isQuestion } from "./question";
import { APP_ID, type Recipe, type Routine, type ScheduleForm, validateRecipe } from "./core";

/** Why a note may not be run by this caller, in plain words. */
export const NOT_YOURS = "Only you can run a recipe note, from Notes or Recipes. An agent can run a kept recipe with recipes.run.v1.";

const bad = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });

/** The same for stopping any run, a recipe's or a routine's too. */
export const NOT_YOURS_TO_STOP = "Only you can stop a run, from Recipes or Notes. An agent can keep a routine from running by itself with recipes.routine.pause.v1.";

/** The caller may run, stop or read a note's runs (the person, Notes' view or Recipes' own; never an agent run). */
export function checkNoteCaller(actor: unknown, task: unknown, no = NOT_YOURS): void {
  if (!mayRunNote(actor as { kind?: unknown; appId?: unknown }, task, APP_ID)) throw bad(no, "forbidden");
}

export function noteIdOf(v: unknown): string {
  if (typeof v !== "string" || !NOTE_ID.test(v)) throw bad('"noteId" must be the id of the note.');
  return v;
}

export function runKeyOf(v: unknown, field = "runKey"): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !RUN_KEY.test(v)) throw bad(`"${field}" must be 8 to 64 letters, digits, "_" or "-".`);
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
  const p = problems[0];
  if (p) {
    const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
    throw bad(`${p.line ? `Line ${p.line}: ` : ""}${p.message}${more}.`);
  }
  const asks = recipe.steps.find(isQuestion);
  if (asks) throw bad(`Line ${asks.line}: this step ${NOT_IN_NOTES}.`);
  return validateRecipe({
    id: noteRecipeId(noteId), title: recipe.title, description: recipe.description, icon: "note", category: "other",
    inputs: recipe.inputs, prompt: recipe.prompt, mode: recipe.mode, actions: recipe.actions, apps: [],
    steps: recipe.steps.map(({ line: _line, ...s }) => s),
  });
}

// ---------------------------------------------------------------- a recipe note's schedule

/**
 * The schedule Notes asked for, as Recipes' own form, or a plain-words refusal. Notes offers every day, weekdays, some
 * days (at a time) and every few hours; never minutes or cron, so a note cannot be made to run every minute.
 */
export function scheduleOfNote(v: unknown): ScheduleForm {
  const f = parseScheduleForm(v);
  if (!f) throw bad('"schedule" must be every day, every weekday or some days at a time like 08:00, or every 1 to 24 hours.');
  switch (f.kind) {
    case "hours": return { kind: "hours", every: f.every ?? 1 };
    case "days": return { kind: "days", at: f.at, days: f.days ?? [] };
    default: return { kind: f.kind, at: f.at };
  }
}

/** A routine's schedule as Notes draws it; null for a form Notes does not offer (minutes, cron). */
export function noteFormOf(f: ScheduleForm): NoteScheduleForm | null {
  return parseScheduleForm(f.kind === "hours" ? { kind: "hours", every: Number(f.every) } : { kind: f.kind, at: f.at, ...(f.kind === "days" ? { days: f.days ?? [] } : {}) });
}

/** The note routine that runs this note, if any (one per note). */
export const noteRoutineOf = <R extends Pick<Routine, "kind" | "note">>(routines: readonly R[], noteId: string): R | undefined =>
  routines.find((r) => r.kind === "note" && r.note?.noteId === noteId);

/** What Notes shows of a note's schedule (`recipes.note.runs.v1` `schedule`): never the copy's text. */
export function noteScheduleView(r: Routine, nextAt: number | null | undefined): NoteScheduleView | null {
  const form = noteFormOf(r.schedule);
  if (!form || !r.note) return null;
  return {
    routineId: r.id, form, enabled: r.enabled, digest: r.note.digest, savedAt: r.note.savedAt, mode: r.note.mode, inputs: { ...r.inputs },
    ...(r.schedule.timeZone ? { timeZone: r.schedule.timeZone } : {}),
    ...(r.pausedReason ? { pausedReason: r.pausedReason } : {}),
    ...(r.enabled && typeof nextAt === "number" && nextAt > 0 ? { nextAt } : {}),
  };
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

/**
 * Why a note routine set up from Notes is off: the host lets only Recipes itself (its view, its own firing) put an entry on
 * its schedule, never Recipes' worker answering another app (schedule.rs `ScheduleCap`). So the person turns it on here,
 * in the app that will run it; Resume in Routines does that as Recipes.
 */
export const NOTE_TURN_ON = "Waiting for you to turn it on in Recipes";
