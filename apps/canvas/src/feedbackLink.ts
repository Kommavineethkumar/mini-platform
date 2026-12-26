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
//
// Changes drawn on the sketch come home (sketchChanges.ts): what people drew on the newest arrival's sketch of the screen (added,
// renamed, taken off, moved), read from the board open here or, as the comments are, from the shared board's room opened just to
// read with presence off (boardRead.ts), comes home beside the comments, one note per change, the comments first when the answer
// is full. Done on one of those marks nothing on the board: it is kept on this device, so it comes back as answered, and the
// answer says not marked, so Builder promises nothing that Canvas will show.
//
// The board knows the session (1.7, `boards`; sessionBoards.ts): Creative asks, with a session's id, which boards on this device
// show that session's cards; Canvas answers each board's name, whether it shows an older version when it can tell, and its way back.
//
// The talk in Where this app is (1.8, `talk-key`; talkAgain.ts): Builder asks, with the project of an app made from a frame here,
// for the key of the talk about that frame, and Canvas answers that opaque key alone: the key the frame carries on the board, else
// this device's record (The talk travels with the board).
//
// The talk finds its board everywhere (1.9, `talk-board`; talkBoard.ts): Creative asks, with a talk's key, which board here holds the
// frame that talk is about, and Canvas answers the board's name and its way back to the frame alone, read as `talk-key` reads.
//
// The board comes back (1.12, `board`; sessionBack.ts): Creative asks, with a session's id, for the stickies in that session's
// frames on the board; Canvas answers their words, each frame's name and when each was last written, and nothing else.
import { useEffect, useRef } from "preact/hooks";
import type { TrailEntry } from "@mini/kit";
import { collabScopeKey } from "@mini/types";
import {
  feedbackNoteId, mini, serveWorkFeedback, workCardsSource, type FeedbackAnswer, type FeedbackNote, type Kv, type LinkProvider, type MiniCollab, type MiniLink,
  type WorkFeedback, type WorkOutlineUpdate, type WorkQuestion, type WorkUpdateCounts,
} from "@mini/sdk";
import { boardQuestionId, isBoardQuestion } from "./askLink";
import { readBoardShapes, readRoomOnce } from "./boardRead";
import { FEEDBACK_ROOM, MAX_CHANGED_APP, validNote, type Note, type Thread, type ThreadId } from "./feedback";
import { isMiniReceipt } from "./nextVersion";
import { LINK_RULES } from "./links";
import { textOf, type Doc, type ShapeId, type SketchedPart } from "./model";
import type { FeedbackRoom } from "./panelHooks";
import { INSTEP_KEY, readInStep, type InStepRecord } from "./boardInStep";
import { fitBoardNotes, keepSketchDone, readSketchDone, SKETCH_DONE_KEY, sketchChanges } from "./sketchChanges";
import { keepMade } from "./sketchMade";
import { readSessionBack, type SessionBackPane } from "./sessionBack";
import { readSessionBoards, type SessionBoardsPane } from "./sessionBoards";
import { readSessionCards, SESSION_CARDS_KEY } from "./sessionInStep";
import { frameTalkKey, readTalkKeyIn, readTalksIn } from "./talkAgain";
import { readTalkBoard, type TalkBoardPane } from "./talkBoard";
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
  /** The shared board's shapes for the sketch alone, when they were read without this pane having the board open. */
  sketchDoc?: Doc | null;
  /** What this device kept of the arrivals (boardInStep.ts): with the doc, what people drew on a sketch comes home too. */
  records?: readonly InStepRecord[];
  /** When a shape was last written, as the board's room keeps it: the time of a change drawn on the sketch. */
  editedAt?: (id: string) => number | undefined;
  /** The sketch-change notes Builder marked done, by id. */
  sketchDone?: ReadonlySet<string>;
}

/** The changes drawn on the newest arrival's sketch, as notes: nothing without the board's shapes or a record of the sketch. */
function sketchNotes(newest: TrailEntry, input: BoardFeedbackInput): FeedbackNote[] {
  const doc = input.doc ?? input.sketchDoc;
  if (!doc || !input.records) return [];
  return sketchChanges({
    doc, record: input.records.find((r) => r.key === newest.key), board: input.board, at: newest.trail.at(-1)?.at ?? 0,
    ...(input.editedAt ? { editedAt: input.editedAt } : {}), ...(input.sketchDone ? { done: input.sketchDone } : {}),
  });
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
  return fitBoardNotes(notes, sketchNotes(newest, input), { title, back });
}

/** What the provider reads of the pane at the moment it is asked. */
export interface BoardFeedbackPane {
  collab: MiniCollab | undefined;
  kv: Kv | undefined;
  /** The comments room this pane has open (the shared board's), or null. */
  feedbackRoom: FeedbackRoom | null;
  /** The shared board's shapes when it is the board open here, else null. */
  doc: Doc | null;
  /** When a shape of that board was last written (its room entry's time), for the changes drawn on a sketch. */
  editedAt?: (id: string) => number | undefined;
  /** Keeping the board in step: bring that project's arrival on the board open here up to date; null when it would not. */
  update?: (u: WorkOutlineUpdate, until: number) => Promise<WorkUpdateCounts | null>;
  /** Ask the board (askLink.ts): open the question on that project's arrival on the board open here; its id, or null. */
  ask?: (q: WorkQuestion, until: number) => Promise<string | null>;
  /** The sketch knows its app (sketchMade.ts): a copy board open here, by its name, for a `made` that names it. */
  copy?: { board: string; doc: Doc } | null;
  /**
   * Everyone sees the made mark (madeIn.ts): mark `frame` on the board open here as made into the app called `name`, when that is
   * the board `board` names (undefined: the shared board). Null when it is not the board open here; false when it could not be written.
   * `sketched`: the frame's parts as drawn, kept on it with a first mark (The board remembers the sketch, sketchKept.ts).
   */
  mark?: (frame: ShapeId, name: string, board: string | undefined, sketched?: readonly SketchedPart[]) => Promise<boolean> | null;
}

/**
 * Use the shared board's comments room: the one this pane has open, or one opened just for this with presence off (so nobody
 * is shown on the board) and closed after. Null when there is no such room to use.
 */
async function withCommentsRoom<R>(pane: BoardFeedbackPane, scope: string, use: (room: FeedbackRoom) => R | Promise<R>): Promise<R | null> {
  const open = pane.feedbackRoom && pane.feedbackRoom.scope.key === scope && pane.feedbackRoom.status !== "closed" ? pane.feedbackRoom : null;
  if (open) return use(open);
  if (!pane.collab) return null;
  return readRoomOnce<Note, never, R>(pane.collab, FEEDBACK_ROOM, validNote, scope, use);
}

/** Where the provider looks: the shared board of the current scope and Trail's book, or null without a host to read. */
async function boardOf(pane: BoardFeedbackPane): Promise<{ scope: string; board: string; book: TrailEntry[] } | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  let scope: string;
  try { scope = collab.scope().key; } catch { return null; }
  return { scope, board: sharedBoardKey(scope), book: readBook(await kv.get(TRAIL_BOOK_KEY)) };
}

/**
 * For the newest arrival's sketch: what this device kept of the arrivals, the sketch-change notes marked done, and the board's
 * shapes: the board open here, else the shared board's room opened just to read (boardRead.ts). Nothing without a sketch to
 * compare, or when that room cannot be read: then only the comments come home.
 */
async function sketchBook(pane: BoardFeedbackPane, scope: string, newest: TrailEntry): Promise<Pick<BoardFeedbackInput, "records" | "editedAt" | "sketchDone" | "sketchDoc">> {
  if (!pane.kv) return {};
  try {
    const records = readInStep(await pane.kv.get(INSTEP_KEY));
    if (!records.some((r) => r.key === newest.key && r.sketch)) return {};
    const shapes = pane.doc ? { doc: pane.doc, editedAt: pane.editedAt } : pane.collab ? await readBoardShapes(pane.collab, scope) : null;
    if (!shapes) return {};
    const done = readSketchDone(await pane.kv.get(SKETCH_DONE_KEY));
    return { records, sketchDone: new Set(done), sketchDoc: shapes.doc, ...(shapes.editedAt ? { editedAt: shapes.editedAt } : {}) };
  } catch {
    return {};
  }
}

/** Read what came back for `project`, from Trail's book and the comments room, without joining any room's presence. */
export async function readBoardFeedback(project: string, pane: BoardFeedbackPane): Promise<WorkFeedback | null> {
  const at = await boardOf(pane);
  const newest = at && arrivalsFrom(at.book, at.board, project).at(-1);
  if (!at || !newest) return null;
  const { book, board } = at;
  const sketch = await sketchBook(pane, at.scope, newest);
  return withCommentsRoom(pane, at.scope, (room) => boardFeedback(project, { book, board, entries: room.entries(), doc: pane.doc, ...sketch }));
}

// Done on sketch changes: one read-modify-write at a time, so two quick presses both hold.
let sketchDoneQueue: Promise<unknown> = Promise.resolve();

/**
 * Done (or its undo) on a change drawn on the sketch: kept on this device, nothing on the board changes. Null when `id` is not
 * one of that project's sketch changes (a comment's, then); else whether the board shows the mark, which it never does.
 */
async function markSketchNote(a: FeedbackAnswer, pane: BoardFeedbackPane, { scope, book, board }: { scope: string; book: readonly TrailEntry[]; board: string }): Promise<false | null> {
  const kv = pane.kv;
  const newest = arrivalsFrom(book, board, a.project).at(-1);
  if (!kv || !newest) return null;
  const run = sketchDoneQueue.then(async () => {
    const done = readSketchDone(await kv.get(SKETCH_DONE_KEY));
    // Undo takes back only what was marked; Done marks only a change that is on the sketch now.
    const known = a.done
      ? sketchNotes(newest, { book, board, entries: [], ...(await sketchBook(pane, scope, newest)) }).some((n) => n.id === a.id)
      : done.includes(a.id);
    if (!known) return null;
    await kv.set(SKETCH_DONE_KEY, keepSketchDone(done, a.id, a.done));
    return false as const;
  });
  sketchDoneQueue = run.catch(() => null);
  return run.catch(() => null);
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
 * or the change was not confirmed. A change drawn on the sketch is kept as done on this device and answers false: nothing on
 * the board shows it.
 */
export async function markBoardNote(a: FeedbackAnswer, pane: BoardFeedbackPane, now: () => number = Date.now): Promise<boolean> {
  const at = await boardOf(pane);
  if (!at || !arrivalsFrom(at.book, at.board, a.project).length) return false;
  const { book, board } = at;
  // A change drawn on the sketch has no thread to mark.
  if ((await markSketchNote(a, pane, at)) === false) return false;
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

// ------------------------------------------------------------------ the board knows the session

/** What `boards` reads of the pane: Trail's book, the session arrivals' card ids, and the board open here (shared or a copy). */
export function sessionBoardsPane(pane: BoardFeedbackPane, cards: SessionBoardsPane["cards"]): SessionBoardsPane {
  const scope = () => { try { return pane.collab?.scope() ?? null; } catch { return null; } };
  return {
    scope,
    book: async () => (pane.kv ? readBook(await pane.kv.get(TRAIL_BOOK_KEY)) : []),
    records: async () => (pane.kv ? readSessionCards(await pane.kv.get(SESSION_CARDS_KEY)) : []),
    open: () => {
      const s = scope();
      if (!s) return null;
      if (pane.copy) { const doc = pane.copy.doc; return { board: `${collabScopeKey("personal", { workspaceId: s.workspaceId })}|${pane.copy.board}`, has: (id) => doc.has(id as ShapeId) }; }
      const doc = pane.doc;
      return doc ? { board: `${s.key}|`, has: (id) => doc.has(id as ShapeId) } : null;
    },
    cards,
  };
}

/**
 * The talk travels with the board (talkAgain.ts): for `talk-key`, the talk keys the frames carry on the shared board of the current
 * scope, read from the board open here or, as the comments are, from its room opened just to read with presence off. Null for any
 * other board (a copy is this device's alone, so its record answers) or when the board cannot be read.
 */
export const talkBoardsOf = (pane: BoardFeedbackPane) => async (board: string): Promise<((frame: string) => string | null) | null> => {
  const { collab } = pane;
  if (!collab) return null;
  let scope: string;
  try { scope = collab.scope().key; } catch { return null; }
  if (board !== sharedBoardKey(scope)) return null;
  const doc = pane.doc ?? (await readBoardShapes(collab, scope))?.doc ?? null;
  return doc ? (frame) => frameTalkKey(doc.get(frame as ShapeId)) : null;
};

/**
 * What `talk-board` reads of the pane (talkBoard.ts): the shared board as `talkBoardsOf` reads it (open here, or its room opened just
 * to read with presence off), the copy board open here, and this device's record of the talks it sent.
 */
export function talkBoardPane(pane: BoardFeedbackPane): TalkBoardPane {
  const scope = () => { try { return pane.collab?.scope() ?? null; } catch { return null; } };
  return {
    scope,
    shared: async (key) => pane.doc ?? (pane.collab ? (await readBoardShapes(pane.collab, key))?.doc ?? null : null),
    copy: () => {
      const s = scope();
      return s && pane.copy ? { board: `${collabScopeKey("personal", { workspaceId: s.workspaceId })}|${pane.copy.board}`, doc: pane.copy.doc } : null;
    },
    talks: () => readTalksIn(pane.kv),
  };
}

/** What `board` reads of the pane: the same book and records, the board open here with its shapes, and the shared board read once. */
export function sessionBackPane(pane: BoardFeedbackPane): SessionBackPane {
  const boards = sessionBoardsPane(pane, null);
  return {
    scope: boards.scope,
    book: boards.book,
    records: boards.records,
    open: () => {
      const s = boards.scope();
      if (!s) return null;
      if (pane.copy) return { board: `${collabScopeKey("personal", { workspaceId: s.workspaceId })}|${pane.copy.board}`, doc: pane.copy.doc };
      return pane.doc ? { board: sharedBoardKey(s.key), doc: pane.doc, editedAt: pane.editedAt } : null;
    },
    shared: async () => {
      const s = boards.scope();
      return s && pane.collab ? readBoardShapes(pane.collab, s.key) : null;
    },
  };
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
    // The board knows the session: Creative's cards, asked only while a `boards` call is being answered, then the link rests.
    const cards = workCardsSource(link);
    let asking = 0;
    const boards = async (session: string, until: number) => {
      asking++;
      try { return await readSessionBoards(session, sessionBoardsPane(now.current(), cards), until); } finally { if (--asking === 0) cards.rest(); }
    };
    try {
      served = serveWorkFeedback(link, "canvas", {
        notes: (project) => readBoardFeedback(project, now.current()),
        answered: (a) => markBoardNote(a, now.current()),
        update: (u, until) => now.current().update?.(u, until) ?? null,
        ask: (q, until) => now.current().ask?.(q, until) ?? null,
        // A sketch of the screen: `update` takes the app's parts in page order (1.4 feature `screen`).
        screen: true,
        // The sketch knows its app (1.5 feature `made`, sketchMade.ts): the frame a Builder app was made from becomes its sketch.
        made: (m, until) => keepMade(m, now.current(), until),
        // The board knows the session (1.7 feature `boards`, sessionBoards.ts): which boards here show a Creative session.
        boards,
        // The talk in Where this app is (1.8 feature `talk-key`, talkAgain.ts): the key of the talk about an app's sketch.
        // The talk travels with the board: the key the frame carries on the shared board answers too.
        talkKey: (project) => readTalkKeyIn(now.current().kv, project, talkBoardsOf(now.current())),
        // The talk finds its board everywhere (1.9 feature `talk-board`, talkBoard.ts): which board here holds a talk's frame.
        talkBoard: (key) => readTalkBoard(key, talkBoardPane(now.current())),
        // The board comes back (1.12 feature `board`, sessionBack.ts): the stickies in a Creative session's frames on the board.
        board: (session) => readSessionBack(session, sessionBackPane(now.current())),
      });
    } catch { return; }
    return () => { served?.close(); cards.rest(); };
  }, [on]);
}
