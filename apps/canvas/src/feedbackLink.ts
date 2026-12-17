// Feedback comes home (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Feedback comes home"). When a Builder app was
// put on this board ("Send to… › Put on a board"), the comments people leave on the frames it put down go back to that app:
// Canvas serves `work.feedback.canvas` and answers Builder's `notes` for one project. It finds the arrivals from that project
// in Trail's book on this device (kept against the frames they put down), and reads the comments from the board's own comments
// room: the one this pane already has open, or one it opens just to read, with presence off, so nobody is shown on the board.
//
// What leaves: each comment's words, the words of the frame or sticky it is on, when, and whether it was resolved; and the
// board's frames as the way back. Never who wrote it, a reply, a person's id or the thread's own id. Off, nothing answers.
import { useEffect, useRef } from "preact/hooks";
import type { TrailEntry } from "@mini/kit";
import { feedbackNoteId, fitFeedback, mini, serveWorkFeedback, type FeedbackNote, type Kv, type LinkProvider, type MiniCollab, type MiniLink, type WorkFeedback } from "@mini/sdk";
import { FEEDBACK_ROOM, validNote, type Note } from "./feedback";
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
  for (const e of input.entries) {
    if (validNote(e.id, e.value) !== null) continue;
    const t = e.value as Note;
    if (t.kind !== "thread" || !frames.has(t.frame)) continue;
    // A frame no longer on the board (the arrival was undone or deleted) has nothing left to say.
    if (doc && !doc.has(t.frame)) continue;
    const on = doc ? (t.shape && doc.get(t.shape)) || doc.get(t.frame) : undefined;
    const part = on ? oneLine(textOf(on) ?? "") : "";
    notes.push({ id: feedbackNoteId("canvas", input.board, e.id), text: t.text, ...(part ? { part } : {}), at: t.created, ...(t.resolved ? { resolved: true } : {}) });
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
}

/** Read what came back for `project`, from Trail's book and the comments room, without joining any room's presence. */
export async function readBoardFeedback(project: string, pane: BoardFeedbackPane): Promise<WorkFeedback | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  let scope: string;
  try { scope = collab.scope().key; } catch { return null; }
  const board = sharedBoardKey(scope);
  const book = readBook(await kv.get(TRAIL_BOOK_KEY));
  if (!arrivalsFrom(book, board, project).length) return null;
  const open = pane.feedbackRoom && pane.feedbackRoom.scope.key === scope && pane.feedbackRoom.status !== "closed" ? pane.feedbackRoom : null;
  if (open) return boardFeedback(project, { book, board, entries: open.entries(), doc: pane.doc });
  // Presence off: reading the comments must never show this person on the board.
  const room = await collab.room<Note, never>(FEEDBACK_ROOM, { validate: validNote, presenceMs: 0 });
  try {
    await settled(room);
    if (room.scope.key !== scope || room.status === "access-removed") return null;
    return boardFeedback(project, { book, board, entries: room.entries(), doc: pane.doc });
  } finally {
    room.close();
  }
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
    try { served = serveWorkFeedback(link, "canvas", (project) => readBoardFeedback(project, now.current())); } catch { return; }
    return () => served?.close();
  }, [on]);
}
