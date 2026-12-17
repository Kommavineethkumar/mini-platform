// Feedback comes home (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Feedback comes home"). When a Builder app was
// put on this board ("Send to… › Put on a board"), the comments people leave on the frames it put down go back to that app:
// Canvas serves `work.feedback.canvas` and answers Builder's `notes` for one project. It finds the arrivals from that project
// in Trail's book on this device (kept against the frames they put down), and reads the comments from the board's own comments
// room: the one this pane already has open, or one it opens just to read, with presence off, so nobody is shown on the board.
//
// What leaves: each comment's words, the words of the frame or sticky it is on, when, and whether it was resolved; and the
// board's frames as the way back. Never who wrote it, a reply, a person's id or the thread's own id. Off, nothing answers.
//
// Closing the loop (1.1, `answered`): when the person presses Done on a note in Builder, the thread it came from is marked
// "Changed in Builder" in the comments room, where everyone on the board sees it; done: false takes the mark off. The mark is
// one field on the thread (as resolved is), holding when and the Builder app's name, never who. It does not resolve the thread:
// the people who wrote it decide that.
//
// Keeping the board in step (1.2, `update`): Builder sends the app as it is now, and the board this pane has open brings that
// project's newest arrival up to date in place (boardInStep.ts, done by App.tsx, which holds the board's edits). Only the
// shared board that is open and editable here can be updated; anything else is answered "not done".
//
// Ask the board (1.3, `ask`; askLink.ts): Builder's question becomes a comment thread from Builder (no author) on that project's
// newest arrival, done by App.tsx for the board open here. The replies in that thread come home as answers, each a note with
// `answers: <the question's id>`; the question itself is never a note, and a reply carries its words and when, never who.
import { useEffect, useRef } from "preact/hooks";
import type { TrailEntry } from "@mini/kit";
import {
  feedbackNoteId, fitFeedback, mini, serveWorkFeedback, type FeedbackAnswer, type FeedbackNote, type Kv, type LinkProvider, type MiniCollab, type MiniLink,
  type WorkFeedback, type WorkOutlineUpdate, type WorkQuestion, type WorkUpdateCounts,
} from "@mini/sdk";
import { boardQuestionId, isBoardQuestion } from "./askLink";
import { FEEDBACK_ROOM, MAX_CHANGED_APP, validNote, type Note, type Thread, type ThreadId } from "./feedback";
import { isMiniReceipt } from "./nextVersion";
import { LINK_RULES } from "./links";
import { textOf, type Doc, type ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";
import { checkBack, readBook, TRAIL_BOOK_KEY } from "./trail";

/** The key Trail's book files an arrival on the shared board of a scope under (App.tsx `boardKey` with no copy board). */
export const sharedBoardKey = (scopeKey: string): string => `${scopeKey}|`;

/** The arrivals on this board that came from this Builder project, oldest first: the sender is the last stop of each. */
export function arrivalsFrom(book: readonly TrailEntry[], board: string, project: string): TrailEntry[] {
  return book.filter((e) => {
    if (!e.key.startsWith(`${board}#`) || !e.ids?.length) return false;
    const last = e.trail.at(-1);
    return last?.from === "builder" && last.back?.project === project;
  });
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export interface BoardFeedbackInput {
  book: readonly TrailEntry[];
  /** The shared board's key in the scope asked about. */
  board: string;
  /** The comments room's entries. */
  entries: Iterable<{ id: string; value: unknown }>;
  /** The shared board's shapes, when this pane has that board open; else parts are left out and nothing is known to be gone. */
  doc?: Doc | null;
}

/**
 * What came back for `project` on this board: the open comment threads (and resolved ones, marked) on the frames its arrivals
 * put down, each with the words of the sticky or frame it is pinned to. Null when nothing from that project arrived here.
 */
export function boardFeedback(project: string, input: BoardFeedbackInput): WorkFeedback | null {
  const arrivals = arrivalsFrom(input.book, input.board, project);
  const newest = arrivals.at(-1);
  if (!newest) return null;
  const doc = input.doc ?? null;
  const frames = new Set<string>(arrivals.flatMap((e) => e.ids ?? []));
  const notes: FeedbackNote[] = [];
  // Ask the board: the questions from Builder on these frames, by thread, so their replies come home as answers.
  const questions = new Map<string, Thread>();
  const replies: { id: string; thread: string; text: string; at: number }[] = [];
  for (const e of input.entries) {
    if (validNote(e.id, e.value) !== null) continue;
    const t = e.value as Note;
    if (t.kind === "reply") {
      // A Mini receipt or a version's revision note is the board's own bookkeeping, not anyone's answer.
      if (!t.reviewRevision && !isMiniReceipt(t.author)) replies.push({ id: e.id, thread: t.thread, text: t.text, at: t.created });
      continue;
    }
    if (!frames.has(t.frame)) continue;
    // A frame no longer on the board (the arrival was undone or deleted) has nothing left to say.
    if (doc && !doc.has(t.frame)) continue;
    // The question itself is never a note: it is Builder's own words.
    if (isBoardQuestion(t)) { questions.set(e.id, t); continue; }
    const on = doc ? (t.shape && doc.get(t.shape)) || doc.get(t.frame) : undefined;
    const part = on ? oneLine(textOf(on) ?? "") : "";
    notes.push({
      id: feedbackNoteId("canvas", input.board, e.id), text: t.text, ...(part ? { part } : {}), at: t.created,
      ...(t.resolved ? { resolved: true } : {}), ...(t.changed ? { answered: true } : {}),
    });
  }
  // Each reply to a question is an answer: its words and when, never who wrote it or the reply's own id.
  for (const r of replies) {
    const q = questions.get(r.thread);
    if (!q) continue;
    notes.push({
      id: feedbackNoteId("canvas", input.board, r.id), text: r.text, at: r.at, answers: boardQuestionId(input.board, r.thread),
      ...(q.resolved ? { resolved: true } : {}),
    });
  }
  // The way back: the newest arrival's frames still on the board (or all of them when the board is not open here), as a link.
  const ids = (newest.ids ?? []).filter((id) => !doc || doc.has(id as ShapeId)).slice(0, 24);
  if (doc && !ids.length) return null;
  const go = ids.join(",");
  const back = LINK_RULES.go.test(go) ? checkBack("canvas", { go }) : undefined;
  const title = newest.trail.at(-1)?.title ?? "Board";
  if (!back) return null;
  return fitFeedback(notes, { title, back });
}

/** Wait for a room that is still loading, at most `ms`. */
function settled(room: Pick<FeedbackRoom, "status" | "subscribe">, ms = 1500): Promise<void> {
  if (room.status !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const timer = setTimeout(() => { off(); resolve(); }, ms);
    off = room.subscribe("status", ({ status }) => { if (status !== "loading") { clearTimeout(timer); off(); resolve(); } });
  });
}

/** What the provider reads of the pane at the moment it is asked. */
export interface BoardFeedbackPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** The comments room this pane has open (the shared board's), or null. */
  feedbackRoom: FeedbackRoom | null;
  /** The shared board's shapes when it is the board open here, else null. */
  doc: Doc | null;
  /** Keeping the board in step: bring that project's arrival on the board open here up to date; null when it would not. */
  update?: (u: WorkOutlineUpdate, until: number) => Promise<WorkUpdateCounts | null>;
  /** Ask the board (askLink.ts): open the question on that project's arrival on the board open here; its id, or null. */
  ask?: (q: WorkQuestion, until: number) => Promise<string | null>;
}

/**
 * Use the shared board's comments room: the one this pane has open, or one opened just for this with presence off (so nobody
 * is shown on the board) and closed after. Null when there is no such room to use.
 */
async function withCommentsRoom<R>(pane: BoardFeedbackPane, scope: string, use: (room: FeedbackRoom) => R | Promise<R>): Promise<R | null> {
  const open = pane.feedbackRoom && pane.feedbackRoom.scope.key === scope && pane.feedbackRoom.status !== "closed" ? pane.feedbackRoom : null;
  if (open) return use(open);
  if (!pane.collab) return null;
  const room = await pane.collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
  try {
    await settled(room);
    if (room.scope.key !== scope || room.status === "access-removed") return null;
    return await use(room);
  } finally {
    room.close();
  }
}

/** Where the provider looks: the shared board of the current scope and Trail's book, or null without a host to read. */
async function boardOf(pane: BoardFeedbackPane): Promise<{ scope: string; board: string; book: TrailEntry[] } | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  let scope: string;
  try { scope = collab.scope().key; } catch { return null; }
  return { scope, board: sharedBoardKey(scope), book: readBook(await kv.get(TRAIL_BOOK_KEY)) };
}

/** Read what came back for `project`, from Trail's book and the comments room, without joining any room's presence. */
export async function readBoardFeedback(project: string, pane: BoardFeedbackPane): Promise<WorkFeedback | null> {
  const at = await boardOf(pane);
  if (!at || !arrivalsFrom(at.book, at.board, project).length) return null;
  const { book, board } = at;
  return withCommentsRoom(pane, at.scope, (room) => boardFeedback(project, { book, board, entries: room.entries(), doc: pane.doc }));
}

// ------------------------------------------------------------------ closing the loop

/** A thread one of that project's notes came from, with the Builder app's name its arrival kept. */
export interface BoardNote { id: ThreadId; value: Thread; app?: string }

/**
 * The thread behind note `id` among those `project` sent out to this board (on the frames its arrivals put down), or null. The
 * id is matched as `boardFeedback` made it, so no thread outside that project's frames can ever be reached.
 */
export function findBoardNote(project: string, id: string, input: Omit<BoardFeedbackInput, "doc">): BoardNote | null {
  const arrivals = arrivalsFrom(input.book, input.board, project);
  for (const e of input.entries) {
    if (validNote(e.id, e.value) !== null) continue;
    const t = e.value as Note;
    if (t.kind !== "thread" || isBoardQuestion(t) || feedbackNoteId("canvas", input.board, e.id) !== id) continue;
    // The newest arrival that put this frame down names the app.
    const from = [...arrivals].reverse().find((a) => a.ids?.includes(t.frame));
    if (!from) return null;
    const app = oneLine(from.trail.at(-1)?.title ?? "").slice(0, MAX_CHANGED_APP);
    return { id: e.id as ThreadId, value: t, ...(app ? { app } : {}) };
  }
  return null;
}

/** The one field Done (or its undo) changes on a thread: when and the app, never who. */
export const changedField = (done: boolean, app: string | undefined, now: number): Pick<Thread, "changed"> =>
  ({ changed: done ? { at: now, ...(app ? { app } : {}) } : null });

/**
 * Mark the thread behind note `id` "Changed in Builder" (done) or take the mark off (not done). True when the board now says
 * what was asked, including when it already did; false when the note is not one of that project's, the board is view only,
 * or the change was not confirmed.
 */
export async function markBoardNote(a: FeedbackAnswer, pane: BoardFeedbackPane, now: () => number = Date.now): Promise<boolean> {
  const at = await boardOf(pane);
  if (!at || !arrivalsFrom(at.book, at.board, a.project).length) return false;
  const { book, board } = at;
  const out = await withCommentsRoom(pane, at.scope, async (room) => {
    const found = findBoardNote(a.project, a.id, { book, board, entries: room.entries() });
    if (!found) return false;
    if (!!found.value.changed === a.done) return true;
    if (room.readOnly || room.status === "access-removed" || room.status === "closed") return false;
    try {
      const wrote = await room.patch(found.id, changedField(a.done, found.app, now()), found.value);
      return !wrote.pending;
    } catch {
      return false;
    }
  });
  return out === true;
}

const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };

/** Serve `work.feedback.canvas` while Canvas's Trail lab is on. `pane` is read at each call, so it always sees the board as it is. */
export function useServeBoardFeedback(on: boolean, pane: () => BoardFeedbackPane): void {
  const now = useRef(pane);
  now.current = pane;
  useEffect(() => {
    const link = linkApi();
    if (!on || !link) return;
    let served: LinkProvider | null = null;
    try {
      served = serveWorkFeedback(link, "canvas", {
        notes: (project) => readBoardFeedback(project, now.current()),
        answered: (a) => markBoardNote(a, now.current()),
        update: (u, until) => now.current().update?.(u, until) ?? null,
        ask: (q, until) => now.current().ask?.(q, until) ?? null,
        // A sketch of the screen: `update` takes the app's parts in page order (1.4 feature `screen`).
        screen: true,
      });
    } catch { return; }
    return () => served?.close();
  }, [on]);
}
