// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when a paste or drop lands
// in Notes (the note being written, the search field), by kind only, never the words. The shell records it as a seam only
// when another Mini pane copied it or dragged it; a paste from another program is not one.
import { mini, type SeamUi } from "@mini/sdk";

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  // `landing` lets the seam's ledger offer Undo for what lands in the note (see "Undo one item" below); only a token leaves.
  return seam?.watch?.(undefined, { landing: seamLanding }) ?? (() => {});
}

/**
 * Round fifteen: say which note a copy or drag in Notes comes from (`{ noteId }`, the id only, never the words), so the
 * seam's ledger can open that note again with "Go to where it came from" (through `view.params`, which Notes already takes).
 * `noteId` is asked at each copy or drag start; null when no note is open. Returns a function that stops it.
 */
export function placeSeams(noteId: () => string | null, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam): () => void {
  return seam?.place?.(() => { const id = noteId(); return id ? { noteId: id } : null; }) ?? (() => {});
}

// ---------------------------------------------------------------- Undo one item (the seam's ledger)
//
// When a paste or drop from another pane lands in the note being written, Notes keeps, in its own memory and only for this
// session, what changed and where (`Landing`), and tells the shell only a token for it (`seam.crossed` `landing`). The
// person's press of Undo in the seam's ledger sends `seam.undo { landing }` back; Notes then takes it back out, through the
// same path as typing, only while the note is open here and the text is still as it landed. The words never leave Notes.

export { SEAM_UNDO } from "@mini/types/seam";

/** What a paste or drop changed in a note: at `at`, `replaced` (the selection it replaced, often empty) became `inserted`. */
export interface Landing { noteId: string; at: number; inserted: string; replaced: string }

/** How many landings Notes keeps; the oldest go first. */
export const LANDINGS_KEPT = 20;

/** The edit that turned `before` into `after`, as the span between what they share at the start and at the end; null when nothing was added. */
export function landedEdit(before: string, after: string): { at: number; inserted: string; replaced: string } | null {
  if (before === after) return null;
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (q < max - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const inserted = after.slice(p, after.length - q);
  if (!inserted) return null;
  return { at: p, inserted, replaced: before.slice(p, before.length - q) };
}

/**
 * `draft` with the landing taken back out (what it replaced put back), or null when it is no longer there as it landed: at
 * its place, or else anywhere exactly once (an edit before it moved it). Twice or more, Notes cannot tell which, so null.
 */
export function undoLanding(draft: string, l: Pick<Landing, "at" | "inserted" | "replaced">): string | null {
  if (!l.inserted) return null;
  let at = draft.slice(l.at, l.at + l.inserted.length) === l.inserted ? l.at : -1;
  if (at < 0) {
    const first = draft.indexOf(l.inserted);
    if (first < 0 || draft.indexOf(l.inserted, first + 1) >= 0) return null;
    at = first;
  }
  return draft.slice(0, at) + l.replaced + draft.slice(at + l.inserted.length);
}

/** The session's landings, by token, at most `cap`. */
export function createLandings(cap = LANDINGS_KEPT) {
  const by = new Map<string, Landing>();
  let n = 0;
  return {
    add(l: Landing): string {
      const token = `n${++n}`;
      by.set(token, l);
      while (by.size > cap) { const oldest = by.keys().next().value; if (oldest === undefined) break; by.delete(oldest); }
      return token;
    },
    get: (token: unknown): Landing | undefined => (typeof token === "string" ? by.get(token) : undefined),
    drop: (token: string): void => { by.delete(token); },
    get size() { return by.size; },
  };
}

/** Why Notes cannot take something back out now, in words the seam's ledger shows, or null when it can. */
export function seamUndoRefusal(s: { readOnly: boolean; conflict: boolean; trash: boolean; locked: boolean; openNote: string | null }, noteId: string): string | null {
  if (s.trash) return "Notes is showing Trash.";
  if (s.openNote !== noteId) return "Open the note it went into in this pane, then try again.";
  if (s.readOnly) return "This note is view only.";
  if (s.conflict) return "Notes is waiting for you to settle two versions of this note.";
  if (s.locked) return "This note is being deleted.";
  return null;
}

/** The app's landing provider (App.tsx sets it): asked at each paste or drop the watch reports, before Notes takes it. */
let landingNow: ((e: Event) => (() => string | null | undefined) | null | undefined) | null = null;

/** Set where a paste or drop lands, for Undo; returns a function that stops it. */
export function landSeams(fn: (e: Event) => (() => string | null | undefined) | null | undefined): () => void {
  landingNow = fn;
  return () => { if (landingNow === fn) landingNow = null; };
}

/** The watch's `landing` option: asks the provider App.tsx set, if any. */
export const seamLanding = (e: Event) => landingNow?.(e) ?? null;
