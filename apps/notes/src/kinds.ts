// A note's kind as the list and the editor show it (core.ts `NoteKind`): one name, one plural and one kit icon per kind,
// and which kinds the list offers as filters. Pure: no UI, no SDK.
import { NOTE_KINDS, kindOf, type NoteKind } from "./core";

/** What one thing of the kind is called: the row marker's label, the editor's kind button, the "Change kind" menu. */
export const KIND_LABEL: Readonly<Record<NoteKind, string>> = {
  note: "Note", clip: "Clip", bookmark: "Bookmark", transcript: "Transcript", recipe: "Recipe", notebook: "Notebook",
};

/** The filter chip of the kind. */
export const KIND_PLURAL: Readonly<Record<NoteKind, string>> = {
  note: "Notes", clip: "Clips", bookmark: "Bookmarks", transcript: "Transcripts", recipe: "Recipes", notebook: "Notebooks",
};

/** The filter that shows every kind. */
export const ALL_KINDS_LABEL = "All";

/** Names from the kit's icon set (ui/kit/src/icons.ts). */
export const KIND_ICON: Readonly<Record<NoteKind, string>> = {
  note: "note", clip: "globe", bookmark: "bookmark", transcript: "mic", recipe: "wand", notebook: "book",
};

/** A `kind` view param: the kind it names, or null (every kind) for anything else. */
export function kindParam(v: unknown): NoteKind | null {
  return typeof v === "string" && (NOTE_KINDS as readonly string[]).includes(v) ? (v as NoteKind) : null;
}

export interface KindFilter { kind: NoteKind; label: string; icon: string; count: number }

/**
 * The kinds the list offers as filters, after "All": plain notes, then each other kind the library holds, in
 * `NOTE_KINDS` order. A library of plain notes only offers none, so nothing is drawn for it. `active` (the filter in use,
 * from a deep link say) is always offered, even with nothing of its kind, so it can be seen and switched off.
 */
export function kindFilters(notes: readonly { kind?: unknown }[], active: NoteKind | null = null): KindFilter[] {
  const counts = new Map<NoteKind, number>();
  for (const n of notes) { const k = kindOf(n); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const others = NOTE_KINDS.filter((k) => k !== "note" && (counts.has(k) || k === active));
  if (!others.length) return [];
  return (["note", ...others] as NoteKind[]).map((kind) => ({ kind, label: KIND_PLURAL[kind], icon: KIND_ICON[kind], count: counts.get(kind) ?? 0 }));
}
