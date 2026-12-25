// Speaker notes (Labs, `labsSpeakerNotes`, off by default): what to say over each slide, kept on its frame. A deck of
// frames already presents (slides.ts); this gives the person presenting the words beside it, the way a slide app does,
// and goes a step further with what a board can know for free: how long the notes take to say, so the presenter sees
// the pace of each slide while they talk and the length of the whole talk before they start.
//
// The notes are the board's (`BoxShape.notes`, on a frame only), so everyone who presents the deck has them and they
// are still there after a reload. They are shown only to the person presenting, never to people following along: a
// follower sees the slide, as an audience would. Whether the notes strip is open is this device's own choice.
//
// Pure: no board, no clipboard, no clock. The panel that writes them is NotesPanel.tsx; the strip that shows them while
// presenting is PresenterNotes.tsx.
import { isBox, MAX_TEXT, type Doc, type DocOp, type ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsSpeakerNotes`): only an explicit `true` turns it on. */
export const speakerNotesLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsSpeakerNotes === true;

/** The longest notes a frame keeps: the same as any text on the board. */
export const NOTES_MAX = MAX_TEXT;
/** A calm speaking pace, in words a minute, used to say how long notes take to say. */
export const WORDS_A_MINUTE = 130;
/** Where this device keeps whether the notes strip is open while presenting. */
export const NOTES_SHOWN_KEY = "canvas.speakerNotesShown";

/** The frame's notes as stored, or "" when it has none (or is no frame). */
export function notesOf(doc: Doc, id: ShapeId | null | undefined): string {
  if (!id) return "";
  const s = doc.get(id);
  return s && isBox(s) && s.kind === "frame" && typeof s.notes === "string" ? s.notes : "";
}

/** Whether any frame has notes: a copy or a file of the board then carries them too, and says so. */
export const hasNotes = (doc: Doc): boolean => [...doc.keys()].some((id) => notesOf(doc, id).trim() !== "");

/** Notes as they are kept: line endings made plain, spaces at the end of each line and blank lines at either end gone, and no longer than `NOTES_MAX`. */
export function cleanNotes(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join("\n").slice(0, NOTES_MAX);
}

/**
 * The change that gives the frame `id` these notes: one undo step. Empty notes take the field off, so a frame without
 * notes is stored exactly as before. None when nothing changes or `id` is no frame.
 */
export function setNotesOps(doc: Doc, id: ShapeId, text: string): DocOp[] {
  const s = doc.get(id);
  if (!s || !isBox(s) || s.kind !== "frame") return [];
  const next = cleanNotes(text), was = typeof s.notes === "string" ? s.notes : "";
  if (next === was) return [];
  return [{ op: "update", id, patch: { notes: next ? next : undefined } }];
}

/** How many words the notes hold. */
export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Roughly how long the notes take to say aloud, in whole seconds: 0 for none, and never under 5 for any. */
export function sayingSeconds(text: string): number {
  const words = wordCount(text);
  if (!words) return 0;
  return Math.max(5, Math.round((words / WORDS_A_MINUTE) * 60 / 5) * 5);
}

/** A length of time as a person says it: "about 40 seconds", "about 1 minute", "about 3 and a half minutes". */
export function aboutWords(seconds: number): string {
  if (seconds <= 0) return "no time";
  if (seconds < 60) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
  const halves = Math.round(seconds / 30), whole = Math.floor(halves / 2), half = halves % 2 === 1;
  if (whole === 0) return "about half a minute";
  const unit = whole === 1 && !half ? "minute" : "minutes";
  return `about ${whole}${half ? " and a half" : ""} ${unit}`;
}

/** A clock reading for the pace line: "0:07", "1:30", "12:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** How a slide is going against its notes: how far through, in parts of one (more than 1 when over), and what to say. */
export interface Pace {
  /** Seconds on this slide so far, and the time its notes take to say (0: no notes, so no pace to keep). */
  spent: number;
  planned: number;
  /** How far through the planned time, 0 and up; 0 when nothing is planned. */
  part: number;
  over: boolean;
  /** The pace line: "0:32 of about 1:00", "Over by 0:12", or the time alone when the slide has no notes. */
  words: string;
}

/** The pace of a slide `spent` seconds in, for notes that take `planned` seconds to say. */
export function paceOf(spent: number, planned: number): Pace {
  const s = Math.max(0, Math.floor(spent));
  if (planned <= 0) return { spent: s, planned: 0, part: 0, over: false, words: clock(s) };
  const over = s > planned;
  return { spent: s, planned, part: s / planned, over, words: over ? `Over by ${clock(s - planned)}` : `${clock(s)} of about ${clock(planned)}` };
}

/** What the deck's notes add up to, for the line shown as the show starts and in the panel. */
export interface DeckNotes {
  slides: number;
  withNotes: number;
  seconds: number;
}

/** The deck's notes, slide by slide, added up. */
export function deckNotes(doc: Doc, slides: readonly ShapeId[]): DeckNotes {
  let withNotes = 0, seconds = 0;
  for (const id of slides) {
    const n = notesOf(doc, id);
    if (!n.trim()) continue;
    withNotes++;
    seconds += sayingSeconds(n);
  }
  return { slides: slides.length, withNotes, seconds };
}

/** The deck in a sentence: "3 of 8 slides have notes, about 4 minutes to say." */
export function deckWords(d: DeckNotes): string {
  if (!d.slides) return "This board has no slides yet.";
  if (!d.withNotes) return d.slides === 1 ? "The slide has no notes yet." : `None of the ${d.slides} slides has notes yet.`;
  const which = d.withNotes === d.slides ? (d.slides === 1 ? "The slide has notes" : `All ${d.slides} slides have notes`)
    : `${d.withNotes} of ${d.slides} slides ${d.withNotes === 1 ? "has" : "have"} notes`;
  return `${which}, ${aboutWords(d.seconds)} to say.`;
}

/**
 * The whole talk as text, to rehearse from or paste elsewhere: each slide's number and name, then its notes, with a
 * blank line between slides. Slides without notes are listed by name only, so the order is still clear. Null when no
 * slide has notes.
 */
export function notesScript(doc: Doc, slides: readonly ShapeId[], name: (id: ShapeId) => string): string | null {
  if (!slides.some((id) => notesOf(doc, id).trim())) return null;
  return slides.map((id, i) => {
    const n = notesOf(doc, id);
    return n ? `${i + 1}. ${name(id)}\n${n}` : `${i + 1}. ${name(id)}`;
  }).join("\n\n");
}

/**
 * The slide the notes panel writes for, from the selection: a slide is a top-level frame, so it is the selected shape's
 * outermost frame (the shape itself when it is one). None for no selection, more than one shape, or a shape on no frame.
 */
export function notesFrame(doc: Doc, selection: readonly ShapeId[]): ShapeId | null {
  if (selection.length !== 1) return null;
  let id: ShapeId | "root" = selection[0], top: ShapeId | null = null;
  for (let guard = 0; id !== "root" && guard < 64; guard++) {
    const s = doc.get(id);
    if (!s) return null;
    top = id;
    id = s.parent.id;
  }
  if (!top) return null;
  const t = doc.get(top);
  return t && isBox(t) && t.kind === "frame" ? top : null;
}
