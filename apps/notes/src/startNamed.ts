// `openView` params `{ startWith: "note", title }` (a goal such as "Read a PDF and keep notes", which opens Notes beside something
// else): a new note already named for what it is for. It is only drawn until the person types, so an untouched one leaves nothing.
import { type NoteView, titleOf } from "./core";

/** The name asked for: one plain line, or null. */
export function startTitle(params: { startWith?: unknown; title?: unknown }): string | null {
  if (params.startWith !== "note" || typeof params.title !== "string") return null;
  return params.title.replace(/\s+/g, " ").trim().slice(0, 80) || null;
}

export const startText = (title: string): string => `${title}\n\n`;

/** The note this name was started as before: asked for again (a restart, a second press), it is that note, never a second one. */
export const startedAs = (title: string, notes: readonly NoteView[]): NoteView | undefined => notes.find((n) => titleOf(n.text) === title);
