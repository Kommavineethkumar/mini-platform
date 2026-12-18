// How long a memory may be: one sentence per note, and an episode's outcome a little shorter. Kept apart from the
// engine's helpers so the Agent's UI can bound what the person types (the Customs note) without loading the engine.
export const MAX_TEXT = 500;
export const MAX_DETAIL = 400;

/** A pasted import: at most this many notes are read at once, so Suggested stays reviewable and one paste cannot fill Memory. */
export const IMPORT_MAX_NOTES = 50;
/** ...and at most this many characters in one paste. */
export const IMPORT_MAX_CHARS = 30_000;
