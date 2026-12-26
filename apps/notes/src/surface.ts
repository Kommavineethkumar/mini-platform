// One surface (labs `surface`, a core setting the shell follows; CONTRACT § 5 "One surface"): a note can be the same object as a
// sticky on a Canvas board and a card on the Team board's personal board. The shell keeps the link on this device and tells Notes the object's text (`surface.state`); Notes
// keeps its note as always, follows the object (surfaceSteps in @mini/types/oneSurface) and shows where else it lives. Only
// notes on this device: a team note would carry the canvas's words to the team, and a canvas edit into a team note.
import { SURFACE_TEXT_MAX } from "@mini/types/oneSurface";

export const NOTES_APP = "dev.mini.notes";
export const CANVAS_APP = "dev.mini.canvas";
export const BOARD_APP = "dev.mini.teamboard";
/** What a note's place is called on the other side ("Also in Notes"). */
export const NOTES_WHERE = "Notes";

export interface SurfaceNoteState { onDevice: boolean; readOnly: boolean; conflict: boolean; trash: boolean; locked: boolean }

/** Why the open note cannot be put on a canvas (or follow one) now, in words for the strip, or null when it can. */
export function surfaceRefusal(s: SurfaceNoteState): string | null {
  if (!s.onDevice) return "Only notes on this device can be on a canvas or a board: a team note would carry their words to the team.";
  if (s.readOnly) return "This note is view only.";
  if (s.trash) return "This note is in Trash.";
  if (s.conflict) return "Choose which version to keep first.";
  if (s.locked) return "This note is being deleted.";
  return null;
}

export interface SurfaceTakeState { onDevice: boolean; readOnly: boolean; loaded: boolean }

/**
 * Why Notes cannot take a sticky or a card the person put in Notes from its side, in words the shell shows, or null when it
 * can: only as a note on this device, never in a team's notes (that would carry the sticky's words to the team).
 */
export function takeRefusal(s: SurfaceTakeState): string | null {
  if (!s.onDevice) return "These are your team's notes, and a linked note stays on this device. Only notes on this device can hold one.";
  if (s.readOnly) return "These notes are view only.";
  if (!s.loaded) return "Notes is not open yet.";
  return null;
}

/** What Notes says when it took a sticky or a card as a note. */
export const takenWords = (title: string): string => `${title || "A new note"} is in Notes now, the same as on its board, not a copy. Edit it in either place.`;

/** The note is longer than a sticky holds: the strip says so and nothing is sent until it is shorter. */
export const tooLongForSticky = (text: string): boolean => text.length > SURFACE_TEXT_MAX;
export const TOO_LONG = `Too long for a sticky or a card (${SURFACE_TEXT_MAX.toLocaleString("en")} characters at most): the other places keep the last version that fit until this is shorter.`;
/** The same limit, for a note the person is putting somewhere for the first time: why not, and what to do. */
export const TOO_LONG_TO_PUT = `Not put there: a sticky or a card holds ${SURFACE_TEXT_MAX.toLocaleString("en")} characters at most, and this note is longer. Shorten it, or put part of it in a new note first.`;

/** What "Make a separate copy" says: the other places keep their words and stop following this note. */
export function separateWords(where: readonly string[]): string {
  if (where.length <= 1) return `Separate now: ${where[0] ?? "the other place"} keeps its own copy and no longer follows this note.`;
  return `Separate now: ${listOf(where)} keep their own copy and no longer follow this note.`;
}

/** What the delete dialog says about the other places: they stay, and stop following. */
export function deleteWords(where: readonly string[]): string {
  if (!where.length) return "";
  return `It stays on ${listOf(where)}, which no longer ${where.length === 1 ? "follows" : "follow"} this note.`;
}

/** "A", "A and B", "A, B and C". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
