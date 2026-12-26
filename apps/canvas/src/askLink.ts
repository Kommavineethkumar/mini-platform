// Ask the board (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Ask the board and the session"). The person building an
// app in Builder can put one question to the board the app was put on ("Should sign-up come before the tour?") without leaving
// Builder: `work.feedback.canvas`, call `ask` (@mini/sdk workFeedback.ts 1.3). Canvas opens one comment thread on the newest
// arrival from that app, written by no person:
//
//     [puzzle] Question from Builder          2:14 PM
//     Should sign-up come before the tour?
//
// - Where it goes: on the arrival's first frame still on the board, pinned to the arrival's heading (the app's name) when that is
//   still there, so with Review round on its marker sits on the heading, and otherwise on the frame (`askAnchor`).
// - The thread names the app, never a person (`fromApp: { app: "builder", at, ask: true }` and no `author`; feedback.ts refuses
//   an app mark with any other key or value, and a thread with both an author and an app mark).
// - Answers: people answer by replying in that thread, the normal way. Each reply comes home to Builder as a note with
//   `answers: <the question's id>` (feedbackLink.ts); the question itself is never a note, and no name or person's id leaves.
//   Resolving the thread on the board is respected: its answers come home with `resolved: true`.
// - At most 3 open (unresolved) questions from Builder on one board; a fourth is refused.
// - Only the shared board open and editable here is asked: a view-only board or comments, the board's history, presenting, a
//   copy board, or nothing from that app on the board, and the answer is "not done".
// - The person who has the board open here sees "Builder asked: …" with Undo (one step) until someone replies; everyone sees
//   the thread fade in once (AskedMark.tsx; reduced motion or a hidden frame: it simply appears).
//
// Pure but for `askBoardRoom`, which is handed the comments room. App.tsx finds the arrival and checks the board.
import { feedbackNoteId } from "@mini/sdk";
import { noteId, roomHas, validNote, type Note, type Thread, type ThreadId } from "./feedback";
import { textOf, type Doc, type ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";

/** At most this many questions from Builder may stay open (unresolved) on one board. */
export const OPEN_BOARD_QUESTIONS_MAX = 3;

/** The opaque id Builder gets for a question: a hash of the board and the thread, never the thread's entry id. */
export const boardQuestionId = (board: string, thread: string): string => feedbackNoteId("canvas-ask", board, thread);

/** Whether a thread is a question an app put to the board. */
export const isBoardQuestion = (t: Pick<Thread, "fromApp">): boolean => t.fromApp?.ask === true;

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** What the person with the board open is told: "Builder asked: Should sign-up come before the tour?". */
export const askedText = (question: string): string => `Builder asked: ${cut(line(question), 80)}`;
/** What Undo says when someone already took the question up. */
const ASK_UNDO_REPLIED = "Someone already replied, so the question stays.";
const ASK_UNDO_UNCONFIRMED = "Undo wasn't confirmed. Check the question in Comments.";

/** The line an arrival writes under the app's name ("From Builder · <day>"): never taken for the heading. */
const SOURCE_LINE = /^From (Creative|Builder) · /;

/**
 * Where a question on this arrival goes: its first frame still on the board, pinned to its heading (the text that says the app's
 * name, else its first text that is not the "From Builder" line) when that is still there. Null with no frame left.
 */
export function askAnchor(doc: Pick<Doc, "get">, ids: readonly string[], title: string): { frame: ShapeId; shape?: ShapeId } | null {
  const kindOf = (id: string) => doc.get(id as ShapeId)?.kind;
  const frame = ids.find((id) => kindOf(id) === "frame") as ShapeId | undefined;
  if (!frame) return null;
  const words = (id: string) => line(textOf(doc.get(id as ShapeId) as never) ?? "");
  const texts = ids.filter((id) => kindOf(id) === "text");
  const heading = texts.find((id) => words(id) === line(title)) ?? texts.find((id) => words(id) !== "" && !SOURCE_LINE.test(words(id)));
  return { frame, ...(heading ? { shape: heading as ShapeId } : {}) };
}

/** The thread a question becomes: no author, Builder's mark, open. */
export function questionThread(anchor: { frame: ShapeId; shape?: ShapeId }, question: string, now: number): Thread {
  return {
    kind: "thread", frame: anchor.frame, text: question, created: now, resolved: null,
    ...(anchor.shape && anchor.shape !== anchor.frame ? { shape: anchor.shape } : {}), fromApp: { app: "builder", at: now, ask: true },
  };
}

type Entries = Iterable<{ id: string; value: unknown }>;

/** How many questions from Builder on this board are still open (not resolved). */
export function openBoardQuestions(entries: Entries): number {
  let open = 0;
  for (const e of entries) {
    if (validNote(e.id, e.value) !== null) continue;
    const t = e.value as Note;
    if (t.kind === "thread" && isBoardQuestion(t) && !t.resolved) open++;
  }
  return open;
}

/** Whether anyone replied in thread `id`. */
export const hasReplies = (entries: Entries, id: string): boolean => {
  for (const e of entries) {
    if (validNote(e.id, e.value) === null && (e.value as Note).kind === "reply" && (e.value as { thread: string }).thread === id) return true;
  }
  return false;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface AskBoardInput {
  /** The shared board's comments room, open here. */
  room: Pick<FeedbackRoom, "readOnly" | "status" | "entries" | "get" | "batch">;
  /** The shared board's key (feedbackLink.ts `sharedBoardKey`), which the question's id is made from. */
  board: string;
  doc: Pick<Doc, "get">;
  /** The newest arrival from that app: its top-level shapes and the app's name, as Trail's book kept them. */
  ids: readonly string[];
  title: string;
  question: string;
  /** Nothing is written once this (ms, by `clock`) has passed: the call has been answered "not done" by then. */
  until: number;
  clock: () => number;
  newId?: () => ThreadId;
  /** The person has this board open here. Undo can return a notice, not a guessed reason. */
  tell?: (said: string, undo: () => Promise<string | null>) => void;
}

/**
 * Open the question as a thread from Builder on the arrival. The question's opaque id when it went in; null for view-only or
 * closed comments, no frame of the arrival left, 3 open questions, a full room, a refused write, or once `until` has passed.
 */
export async function askBoardRoom(input: AskBoardInput): Promise<string | null> {
  const { room, clock } = input;
  if (room.readOnly || room.status === "loading" || room.status === "closed" || room.status === "access-removed") return null;
  const entries = room.entries();
  if (openBoardQuestions(entries) >= OPEN_BOARD_QUESTIONS_MAX || !roomHas(entries.length)) return null;
  const anchor = askAnchor(input.doc, input.ids, input.title);
  if (!anchor || clock() > input.until) return null;
  const id = input.newId ? input.newId() : noteId("t");
  const thread = questionThread(anchor, input.question, clock());
  if (validNote(id, thread) !== null) return null;
  let seq: number | undefined;
  try {
    await room.batch([{ op: "set", id, value: thread, ifSeq: 0 }], { onApplied: (_i, s) => { seq = s; } });
  } catch { return null; }
  // Offered back only once the room confirmed it: Undo must take back exactly what was written, and only while nobody replied.
  if (input.tell && seq !== undefined) {
    const undo = async (): Promise<string | null> => {
      const now = room.get(id);
      if (!now || now.pending || now.seq !== seq || !same(now.value, thread)) return ASK_UNDO_UNCONFIRMED;
      const replies = room.entries();
      if (room.readOnly || room.status === "closed" || room.status === "access-removed") return ASK_UNDO_UNCONFIRMED;
      // A pending reply still protects the question, but is not proof that someone replied.
      if (hasReplies(replies, id)) {
        return hasReplies(replies.filter(e => !e.pending && Number.isSafeInteger(e.seq) && e.seq > 0), id)
          ? ASK_UNDO_REPLIED : ASK_UNDO_UNCONFIRMED;
      }
      try { await room.batch([{ op: "del", id, ifSeq: seq ?? 0 }]); } catch { return ASK_UNDO_UNCONFIRMED; }
      return null;
    };
    input.tell(askedText(input.question), undo);
  }
  return boardQuestionId(input.board, id);
}
