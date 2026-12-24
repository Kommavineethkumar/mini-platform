// The board comes back (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "The board comes back").
// A Creative session put on a board is worked on there: people add stickies to its frames and move cards between them. Creative
// asks over `work.feedback.canvas` 1.12 (`board`, @mini/sdk workFeedback.ts) with only the session's id, and Canvas answers with
// the stickies in that session's newest arrival's frames, so Creative can offer to bring what changed back into the session:
//
// - each sticky's words as a card would carry them (one line, without Creative's label word and vote count, `noteWords`);
// - the name of the frame it sits in, which is the lane the hand-off put it in (`laneName`);
// - an opaque id (the board and the sticky, hashed) and when the sticky was last written, where the room keeps it (else 0).
//
// Which board: the newest arrival of the session on a board Creative can open from here (sessionBoards.ts) that Canvas can read
// now: the board open here (shared or a copy), else the shared board read once without being seen (boardRead.ts). A copy that
// is not open here is not read. Nothing else leaves: no names of people, no votes, no colours, no other shapes, and nothing is
// kept on the device.
import type { TrailEntry } from "@mini/kit";
import { feedbackNoteId, type WorkBoardNote } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { BoardShapes } from "./boardRead";
import { buildTree, isBox, type BoxShape, type Doc, type ShapeId } from "./model";
import { boardsHere, sessionArrivalsOn } from "./sessionBoards";
import { laneName, noteWords, type SessionCardsRecord } from "./sessionInStep";

/** The stickies of one arrival's frames, as `board` answers them: the newest written first. */
export function arrivalNotes(board: string, doc: Doc, entry: Pick<TrailEntry, "ids">, record: SessionCardsRecord | undefined, editedAt?: (id: string) => number | undefined): WorkBoardNote[] {
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  // The arrival's frames: as recorded when it was put down, else its top-level frames as they are named now.
  const known = record?.frames.length ? record.frames : (entry.ids ?? []).flatMap((id): [string, string][] => (box(id)?.kind === "frame" ? [[id, ""]] : []));
  const tree = buildTree(doc);
  const out: WorkBoardNote[] = [];
  const seen = new Set<string>();
  for (const [frame] of known) {
    const f = box(frame);
    if (f?.kind !== "frame" || seen.has(frame)) continue;
    seen.add(frame);
    // The frame's name now: a lane renamed on the board comes back renamed.
    const lane = laneName(f.text);
    if (!lane) continue;
    for (const k of tree.children.get(frame as ShapeId) ?? []) {
      const s = box(k);
      if (s?.kind !== "sticky") continue;
      const text = noteWords(s.text);
      if (!text) continue;
      const at = editedAt?.(k);
      out.push({ id: feedbackNoteId(board, k), text, lane, at: typeof at === "number" && Number.isFinite(at) && at >= 0 ? at : 0 });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

/** What `readSessionBack` reads at the moment it is asked. */
export interface SessionBackPane {
  scope: () => Pick<CollabScope, "key" | "workspaceId" | "label"> | null;
  book: () => Promise<readonly TrailEntry[]>;
  records: () => Promise<readonly SessionCardsRecord[]>;
  /** The board open here (its key in Trail's book), its shapes and their last writes; null when no board is open. */
  open: () => ({ board: string } & BoardShapes) | null;
  /** The shared board read once without being seen; null when it cannot be read now. */
  shared: () => Promise<BoardShapes | null>;
}

/**
 * Answer `board` for `session`: the stickies of its newest arrival on a board Canvas can read now. An empty list when no board
 * here shows the session; null when nothing can be read (no scope, the book unreadable, the board not readable).
 */
export async function readSessionBack(session: string, pane: SessionBackPane): Promise<WorkBoardNote[] | null> {
  const scope = pane.scope();
  if (!scope) return null;
  const here = boardsHere(scope);
  let book: readonly TrailEntry[], records: readonly SessionCardsRecord[];
  try { [book, records] = await Promise.all([pane.book(), pane.records()]); } catch { return null; }
  const arrivals = sessionArrivalsOn(book, session, here);
  if (!arrivals.length) return [];
  const open = pane.open();
  for (const { board, entry } of arrivals) {
    let shapes: BoardShapes | null = open && open.board === board ? open : null;
    if (!shapes && board === here.shared) { try { shapes = await pane.shared(); } catch { shapes = null; } }
    if (!shapes) continue;
    // Undone or deleted on this board: it no longer shows the session, so the next board is asked.
    if (!(entry.ids ?? []).some((id) => shapes.doc.has(id as ShapeId))) continue;
    return arrivalNotes(board, shapes.doc, entry, records.find((r) => r.key === entry.key), shapes.editedAt);
  }
  return null;
}
