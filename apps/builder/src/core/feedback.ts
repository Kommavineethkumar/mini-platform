// Feedback comes home (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Feedback comes home"). An app sent to a board
// ("Send to… › Put on a board") or to a review session ("Get feedback in a session") gets back what people said there: Builder
// asks Canvas and Creative over `work.feedback` (@mini/sdk workFeedback.ts) while the app's working screen is on screen, and
// shows the notes as one quiet line that opens a short list. Each note can become a change request in the chat box ("Change
// this", which never runs the model by itself), be ticked off ("Done", kept on this device per app) or set aside ("Not now",
// for this visit).
//
// Closing the loop: Done also travels back. Builder tells the app the note came from (`answered`), which marks that comment or
// card "Changed in Builder" for everyone there; the line Done leaves offers Undo for a few seconds, which takes the mark back.
// A note the app already shows as changed (from this or another device) counts as done here too.
//
// Pure: what a note is here, which ones show, the words of the line and of a change request, and the book of notes ticked off.
import type { WorkFeedback, WorkFeedbackApp, WorkFeedbackBack } from "@mini/sdk";
import { readBack, type Back } from "./handoff";

/** Where this device keeps the notes ticked off, per app (project). */
export const FEEDBACK_DONE_KEY = "mini.builder.feedback.v1";
/** At most this many apps are remembered, the newest, and this many ticked-off notes each. */
export const FEEDBACK_DONE_LIMITS = { projects: 40, notes: 200 } as const;

export type FeedbackFrom = WorkFeedbackApp;
/** Where a note came from in words, for the line ("3 from the board"). */
export const FROM_WORDS: Readonly<Record<FeedbackFrom, string>> = { canvas: "the board", creative: "the review session" };
/** The app a note came from, by name. */
export const FROM_APP: Readonly<Record<FeedbackFrom, string>> = { canvas: "Canvas", creative: "Creative" };

/** A note as Builder shows it. `key` is `<app>:<the provider's opaque id>`. */
export interface HomeNote {
  key: string;
  from: FeedbackFrom;
  text: string;
  part?: string;
  at: number;
  /** Where it was written: its name there and, when Builder would open it, the way back, checked by Builder's own rule. */
  place: { title: string; back?: Back };
  /** Ask the board and the session (core/ask.ts): the id of the question this note answers, as the board or the session gave it. */
  answers?: string;
  /** A note Builder makes itself (core/arrivedSketch.ts): its one action's words in place of "Change this", and what it puts in the box. */
  act?: string;
  ask?: string;
}

const NOTE_KEY = /^(canvas|creative):[A-Za-z0-9._:-]{1,64}$/;

/** A note's key split back into the app it came from and that app's opaque id, or null for a key Builder did not make. */
export function noteOf(key: string): { from: FeedbackFrom; id: string } | null {
  if (!NOTE_KEY.test(key)) return null;
  const at = key.indexOf(":");
  return { from: key.slice(0, at) as FeedbackFrom, id: key.slice(at + 1) };
}

/**
 * The notes to show, newest first: each answer's place re-checked (a way back Builder would not open is left off, the notes
 * stay), resolved notes left out (they were closed where they were written), those already marked changed there left out
 * (Done on another device), and those ticked off or set aside left out. `undone` holds notes whose Done was undone on this
 * visit: they show even while the app still says changed.
 */
export function homeNotes(back: Partial<WorkFeedbackBack>, hidden: ReadonlySet<string> = new Set(), undone: ReadonlySet<string> = new Set()): HomeNote[] {
  const out: HomeNote[] = [];
  const seen = new Set<string>();
  for (const from of ["canvas", "creative"] as const) {
    const answer: WorkFeedback | null | undefined = back[from];
    if (!answer) continue;
    const way = readBack(from, answer.place.back);
    const place = { title: answer.place.title, ...(way ? { back: way } : {}) };
    for (const n of answer.notes) {
      const key = `${from}:${n.id}`;
      if (n.resolved || (n.answered && !undone.has(key)) || hidden.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, from, text: n.text, ...(n.part ? { part: n.part } : {}), at: n.at, place, ...(n.answers ? { answers: n.answers } : {}) });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

const notes = (n: number) => (n === 1 ? "1 note" : `${n} notes`);
/** The count the strip under the app's name shows (ui/AroundThisApp.tsx): "4 notes", "1 note". */
export const noteCount = (list: readonly unknown[]): string => notes(list.length);
/** The strip's action when notes are what waits: it opens the list. */
export const READ_WORDS = "Read";

/** "4 notes came back: 3 from the board, 1 from the review session", or "1 note came back from the board". */
export function feedbackLine(list: readonly Pick<HomeNote, "from">[]): string {
  const by = (["canvas", "creative"] as const).map((f) => ({ f, n: list.filter((x) => x.from === f).length })).filter((x) => x.n > 0);
  if (!by.length) return "";
  const [one] = by;
  if (by.length === 1 && one) return `${notes(one.n)} came back from ${FROM_WORDS[one.f]}`;
  return `${notes(list.length)} came back: ${by.map((x) => `${x.n} from ${FROM_WORDS[x.f]}`).join(", ")}`;
}

/**
 * The change request "Change this" puts in the chat box, plain enough for the person to read and edit before sending:
 * "On “Sign up”: make it say Join free" when the note is on a part, else where it came from.
 */
export function changeRequest(n: Pick<HomeNote, "from" | "text" | "part" | "ask">): string {
  if (n.ask) return n.ask;
  if (n.part) return `On “${n.part}”: ${n.text}`;
  return n.from === "canvas" ? `From the board: ${n.text}` : `From the review session: ${n.text}`;
}

// ------------------------------------------------------------------ the notes ticked off, kept per app

export type DoneBook = { project: string; notes: string[] }[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/** The book as stored: well-formed entries only, each app once (the last kept), the newest apps last. */
export function readDoneBook(stored: unknown): DoneBook {
  const list = Array.isArray((stored as { projects?: unknown } | null)?.projects) ? ((stored as { projects: unknown[] }).projects) : [];
  const by = new Map<string, string[]>();
  for (const e of list) {
    const o = e as { project?: unknown; notes?: unknown } | null;
    if (!o || typeof o.project !== "string" || !PROJECT.test(o.project) || !Array.isArray(o.notes)) continue;
    by.delete(o.project);
    by.set(o.project, o.notes.filter((k): k is string => typeof k === "string" && NOTE_KEY.test(k)).slice(-FEEDBACK_DONE_LIMITS.notes));
  }
  return [...by].map(([project, notes]) => ({ project, notes })).slice(-FEEDBACK_DONE_LIMITS.projects);
}

export const doneFor = (book: DoneBook, project: string | null | undefined): Set<string> =>
  new Set(project ? book.find((e) => e.project === project)?.notes ?? [] : []);

/** The book with `key` ticked off for `project`; that app becomes the newest. */
export function markDone(book: DoneBook, project: string, key: string): DoneBook {
  if (!PROJECT.test(project) || !NOTE_KEY.test(key)) return book;
  const had = book.find((e) => e.project === project)?.notes ?? [];
  const notes = [...had.filter((k) => k !== key), key].slice(-FEEDBACK_DONE_LIMITS.notes);
  return [...book.filter((e) => e.project !== project), { project, notes }].slice(-FEEDBACK_DONE_LIMITS.projects);
}

/** The book with `key` no longer ticked off for `project` (Done undone). */
export function unmarkDone(book: DoneBook, project: string, key: string): DoneBook {
  const e = book.find((x) => x.project === project);
  if (!e?.notes.includes(key)) return book;
  return book.map((x) => (x === e ? { project, notes: x.notes.filter((k) => k !== key) } : x));
}

/** How long the line Done leaves, with its Undo, stays. */
export const DONE_UNDO_MS = 5000;

/**
 * The line Done leaves: "Marked done.", and "Canvas will show it was changed." only once that app said it marked the note.
 */
export function doneLine(from: FeedbackFrom, marked: boolean): string {
  return marked ? `Marked done. ${FROM_APP[from]} will show it was changed.` : "Marked done.";
}

/** What is stored: a versioned record, so a later shape can be told apart. */
export const storedDone = (book: DoneBook) => ({ v: 1, projects: book });
