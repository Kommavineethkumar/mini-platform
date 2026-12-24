// "New recipe" and "New notebook": a note of that kind that already holds a definition that runs (@mini/sdk/runs), so the
// person sees the form and edits it. And which note kinds run, and in which engine.
import { NOTEBOOK_STARTER, RECIPE_STARTER, type RunKind } from "@mini/sdk/runs";
import type { NoteKind } from "../core";

export const RUN_STARTERS: readonly { kind: RunKind & NoteKind; label: string; icon: string; text: string }[] = [
  { kind: "recipe", label: "New recipe", icon: "wand", text: RECIPE_STARTER },
  { kind: "notebook", label: "New notebook", icon: "book", text: NOTEBOOK_STARTER },
];

/** The engine kind of a note kind that runs, or null for a kind that does not. */
export const runKindOf = (kind: NoteKind): RunKind | null => (kind === "recipe" || kind === "notebook" ? kind : null);
