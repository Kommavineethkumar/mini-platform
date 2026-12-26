// Make an app from a sketch (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Make an app from a sketch"). A person draws a
// screen on a board (a frame of texts and boxes) and picks "Make an app from this"; with Canvas's lab on, the hand-off carries
// the parts in the order they sit (`screen`, read in handoff.ts `readPromptArrival`). Start shows them as a small sketch under
// the arrival note (ui/ArrivedSketch.tsx). After Make it, the new app keeps the sketch on this device, and once the app is built
// its parts are compared with the sketch's: what the sketch has that the app does not comes back as ONE note in the notes list,
// "From the sketch: 2 parts aren't in the app yet: …", with Add them, which fills the chat box with a plain request to add
// those parts where the sketch has them (it never sends). The note counts like any other, Done keeps it away for that app on
// this device (the same Done book as every note), and it goes by itself once the app has every sketched part.
//
// Pure: the book of sketches, the matching, and the words of the note and of its request.
import { compareWorkScreens, feedbackNoteId, readWorkScreen, workWordsKey, type WorkScreen, type WorkScreenKind, type WorkScreenPart } from "@mini/sdk";
import type { Part } from "./app/changes";
import { readBack, TAKE_LIMITS, type Back } from "./handoff";
import type { HomeNote } from "./feedback";
import { readSketchReview, type SketchReviewRef } from "./reviewFollows";

/** Where this device keeps the sketch each app was made from, per app (project). */
export const SKETCHES_KEY = "mini.builder.sketches.v1";
/** At most this many apps are remembered, the newest; each sketch is at most 40 parts of 60 characters. */
export const SKETCHES_LIMITS = { projects: 20 } as const;

/**
 * The sketch an app was made from: when it arrived, the board's name for it, its parts in page order, and the way back. `told`:
 * Canvas has been told which app the sketch's frame became (The sketch knows its app, `made`), so it is not told again.
 */
export interface SketchRecord {
  project: string; at: number; title: string; screen: WorkScreen; back?: Extract<Back, { app: "canvas" }>["params"]; told?: true;
  /**
   * The review follows the sketch into the app (core/reviewFollows.ts): the key of the Creative review the sketch had before it was
   * made, and `reviewTold` once Creative was told that this app was made from it.
   */
  review?: SketchReviewRef; reviewTold?: true;
}
export type SketchBook = SketchRecord[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** One record, read strictly: a project id, a time, a name, a screen (`readWorkScreen`) and, optionally, a Canvas way back. */
function readRecord(v: unknown): SketchRecord | null {
  const o = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (!o || typeof o.project !== "string" || !PROJECT.test(o.project) || typeof o.at !== "number" || !Number.isFinite(o.at) || typeof o.title !== "string") return null;
  const title = cut(line(o.title), TAKE_LIMITS.title);
  const screen = readWorkScreen(o.screen);
  if (!title || !screen) return null;
  const back = o.back === undefined ? undefined : readBack("canvas", o.back);
  // `told` is exactly true or left off: anything else reads as not told, and Canvas, which keeps a frame once, is told again.
  // A review that does not read is left off (never the whole record); `reviewTold` is exactly true or left off, as `told`.
  const review = o.review === undefined ? null : readSketchReview(o.review);
  return {
    project: o.project, at: Math.round(o.at), title, screen, ...(back?.app === "canvas" ? { back: back.params } : {}), ...(o.told === true ? { told: true as const } : {}),
    ...(review ? { review } : {}), ...(review && o.reviewTold === true ? { reviewTold: true as const } : {}),
  };
}

/** The book as stored (`{ v: 1, projects }`): well-formed records only, each app once (the last kept), the newest last. */
export function readSketches(stored: unknown): SketchBook {
  const o = stored as { v?: unknown; projects?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.projects)) return [];
  const by = new Map<string, SketchRecord>();
  for (const e of o.projects) {
    const r = readRecord(e);
    if (!r) continue;
    by.delete(r.project);
    by.set(r.project, r);
  }
  return [...by.values()].slice(-SKETCHES_LIMITS.projects);
}

/** The book with `r` as the sketch of its app; that app becomes the newest. A record that does not read is not kept. */
export function keepSketch(book: SketchBook, r: SketchRecord): SketchBook {
  const read = readRecord(r);
  return read ? [...book.filter((e) => e.project !== read.project), read].slice(-SKETCHES_LIMITS.projects) : book;
}
export const storedSketches = (book: SketchBook) => ({ v: 1 as const, projects: book });
export const sketchFor = (book: SketchBook, project: string | null | undefined): SketchRecord | null =>
  (project ? book.find((e) => e.project === project) ?? null : null);

// ------------------------------------------------------------------ the sketch against the app

/** Words as compared: case folded, inner space as one, and the punctuation around them left off ("Name:", "“Save”", "Add…"). */
export const partWordsKey = (s: string): string => workWordsKey(s);

/**
 * The sketched parts the app does not have yet, in the sketch's order: the same answer as the Sketch panel beside the preview
 * (core/sketchDiff.ts, its rows "not in the app yet"; the matching is the SDK's `compareWorkScreens`). A part is in the app when
 * the app has it with the same kind and words (`partWordsKey`, repeats counted) or, renamed, with the same kind in its place
 * between the parts both have; so a part the app gave other words is not missing. A part whose words read as nothing ("", "+")
 * is never missing: the SDK leaves it out of the comparison, so the note and the Sketch panel agree. Both lists are read strictly: a sketch or an app that does not read has nothing missing.
 */
export function missingParts(screen: readonly WorkScreenPart[], parts: readonly Part[]): WorkScreenPart[] {
  const d = compareWorkScreens(screen, parts.map((p) => ({ k: p.kind, t: p.text })));
  return d ? d.rows.flatMap((r) => { const p = r.state === "missing" ? d.sketch[r.at] : undefined; return p && partWordsKey(p.t) ? [p] : []; }) : [];
}

/** A part's kind, as the note names it. */
export const SKETCH_PART_WORD: Readonly<Record<WorkScreenKind, string>> = { heading: "Heading", button: "Button", field: "Field" };
const named = (p: WorkScreenPart) => `${SKETCH_PART_WORD[p.k]} “${p.t}”`;
const lower = (p: WorkScreenPart) => `the ${p.k} “${p.t}”`;
/** At most this many parts are named in the note's words; the rest are counted. */
export const SKETCH_NOTE_NAMES = 6;

/** "From the sketch: 2 parts aren't in the app yet: Button “Export”, Field “Due date”" (or "1 part isn't …"). */
export function sketchNoteText(missing: readonly WorkScreenPart[]): string {
  const n = missing.length;
  const shown = missing.slice(0, SKETCH_NOTE_NAMES).map(named);
  const rest = n - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
  return `From the sketch: ${n === 1 ? "1 part isn't" : `${n} parts aren't`} in the app yet: ${list}`;
}

/**
 * What Add them puts in the chat box: a plain request to add each missing part where the sketch has it, after the part before it
 * in the sketch (else before the one after it). "Add the parts from the sketch that aren't in the app yet, where the sketch has
 * them: a button “Export” after the field “Name”, and a field “Due date” before the button “Add”."
 */
export function addThemRequest(screen: readonly WorkScreenPart[], missing: readonly WorkScreenPart[]): string {
  const left = [...missing];
  const at: string[] = [];
  screen.forEach((p, i) => {
    const j = left.findIndex((m) => m.k === p.k && m.t === p.t);
    if (j < 0) return;
    left.splice(j, 1);
    const before = screen[i - 1], after = screen[i + 1];
    const where = before ? ` after ${lower(before)}` : after ? ` before ${lower(after)}` : "";
    at.push(`a ${p.k} “${p.t}”${where}`);
  });
  const list = at.length > 1 ? `${at.slice(0, -1).join(", ")}, and ${at[at.length - 1]}` : at[0] ?? "";
  return at.length === 1
    ? `Add the part from the sketch that isn't in the app yet, where the sketch has it: ${list}.`
    : `Add the parts from the sketch that aren't in the app yet, where the sketch has them: ${list}.`;
}

/** The note's key: Canvas's, so it counts as from the board, with an id Canvas never makes (its ids start with "n"). */
export const SKETCH_NOTE_PREFIX = "sketch.";
export const isSketchNoteId = (id: string): boolean => id.startsWith(SKETCH_NOTE_PREFIX);
export const sketchNoteKey = (r: Pick<SketchRecord, "project" | "at">): string => `canvas:${SKETCH_NOTE_PREFIX}${feedbackNoteId("sketch", r.project, String(r.at))}`;

/** The words of the note's one action. */
export const ADD_THEM_WORDS = "Add them";

/**
 * The note for the app's sketch, or null: no sketch kept, the app not built yet (`parts` null), or every sketched part in the
 * app. Its place is the board the sketch came from, so its chip opens it there.
 */
export function sketchNote(r: SketchRecord | null, parts: readonly Part[] | null): HomeNote | null {
  if (!r || !parts) return null;
  const missing = missingParts(r.screen, parts);
  if (!missing.length) return null;
  return {
    key: sketchNoteKey(r), from: "canvas", text: sketchNoteText(missing), at: r.at,
    place: { title: r.title, ...(r.back ? { back: { app: "canvas" as const, params: r.back } } : {}) },
    act: ADD_THEM_WORDS, ask: addThemRequest(r.screen, missing),
  };
}

// ------------------------------------------------------------------ the sketch knows its app (`made`, work.feedback 1.5)

/** The app's name as `made` carries it: one line, at most 120 characters (as a hand-off's title). */
export const MADE_NAME_MAX = 120;

/**
 * What Builder tells Canvas once the app made from a sketch is built: which frame (the sketch's way back) became which app. Null
 * when there is nothing to tell: no sketch kept, no way back to a frame, already told, or no name yet. Only the app's words and
 * the board's own ids: no person.
 */
export function madeArgs(r: SketchRecord | null, name: string): { frame: string; board?: string; project: string; name: string } | null {
  const n = cut(line(name), MADE_NAME_MAX);
  if (!r || r.told || !r.back || !n) return null;
  return { frame: r.back.go, ...(r.back.board ? { board: r.back.board } : {}), project: r.project, name: n };
}

/** The book with the sketch of `project` marked as told; the same book when there is none or it already was. */
export function markTold(book: SketchBook, project: string): SketchBook {
  const r = sketchFor(book, project);
  return !r || r.told ? book : book.map((e) => (e.project === project ? { ...e, told: true as const } : e));
}
