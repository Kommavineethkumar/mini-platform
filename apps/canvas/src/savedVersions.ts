// Versions of a board that were given a name. They live in a room of their own beside the history's, and each entry holds the
// board itself, written the way a moment is (history.ts). So a name keeps its version for good: the history thins itself as it
// grows, a named version never goes with it, and a build from before names never opens this room and so never thins or
// misreads it. Boards made before names simply have none.
//
// Taking a name off only marks the entry hidden, so Undo is taking the mark back; thinning drops it later.
// Pure, but for the few writes at the end, which take the room.
import { chatSaved, isChatBoard } from "./chatBoard";
import { COPY_PREFIX } from "./duplicate";
import {
  HISTORY_LIMITS, VERSION_NAME_MAX, chain, deltaOf, momentBytes, momentId, readTimeline,
  type Delta, type HistoryLimits, type Moment, type MomentId, type MomentInfo, type Timeline,
} from "./history";
import type { Doc } from "./model";
import { besideBoard, isTeamBoard } from "./teamBoards";
import { cutText } from "./textLayout";

export const SAVED_ROOM = "canvas-saved";
export const SAVED_COPY_PREFIX = "canvas.saved.";
/** Named versions a board keeps. Past it one has to go first: nothing somebody named goes by itself. */
export const MAX_SAVED = 60;
/** The room of named versions never thins what is on it: it only tidies what was already taken off. */
export const SAVED_LIMITS: HistoryLimits = { ...HISTORY_LIMITS, moments: Infinity, entries: Infinity, bytes: Infinity };

/** The room of a board's named versions, or null when it has none (as `historyRoomName`). */
export function savedRoomName(board: string | null): string | null {
  if (board === null) return SAVED_ROOM;
  if (isTeamBoard(board)) return besideBoard(SAVED_ROOM, board);
  if (isChatBoard(board)) return chatSaved(board);
  return board.startsWith(COPY_PREFIX) && board.length > COPY_PREFIX.length ? `${SAVED_COPY_PREFIX}${board.slice(COPY_PREFIX.length)}` : null;
}

/** One line, no space around it, as long as a name may be. "" when there is nothing in it. */
export const cleanName = (text: string): string => cutText(text.replace(/\s+/g, " ").trim(), VERSION_NAME_MAX).trim();

/** The entries that keep `doc` under a name, in the order to write them. */
export function savedEntries(
  saved: Timeline, doc: Doc,
  o: { name: string; at: number; by: readonly string[]; of?: MomentId; saved: { by: string; at: number }; id: (n: number) => MomentId },
): { id: MomentId; value: Moment }[] {
  // Written on top of the named version nearest in time when that saves room, else whole.
  const whole: Delta = { set: Object.fromEntries(doc), del: [] };
  let base: MomentId | null = null, delta = whole;
  const near = [...saved.moments].sort((a, b) => Math.abs(a.at - o.at) - Math.abs(b.at - o.at))[0];
  const under = near && saved.docAt(near.id);
  if (near && under) {
    const step = deltaOf(under, doc);
    if (JSON.stringify(step).length * 2 < JSON.stringify(whole).length) { base = near.id; delta = step; }
  }
  return chain(delta, base, { at: o.at, by: [...o.by], name: cleanName(o.name), saved: o.saved, ...(o.of ? { of: o.of } : {}) }, o.id, HISTORY_LIMITS.entryBytes);
}

const nameOf = (saved: Timeline, id: MomentId): string => saved.entries.get(id)?.value.name ?? "";

/**
 * The timeline somebody looks at: the history's moments, the named ones carrying their names, and among them the named
 * versions whose moment the history has let go of. Everything else about the history is as it was.
 */
export function withSaved(history: Timeline, saved: Timeline): Timeline {
  if (!saved.moments.length) return history;
  const byMoment = new Map<MomentId, MomentInfo>(), alone: MomentInfo[] = [];
  const there = new Set(history.moments.map((m) => m.id));
  for (const m of saved.moments) {
    const of = saved.entries.get(m.id)?.value.of, info: MomentInfo = { ...m, name: nameOf(saved, m.id), saved: m.id };
    // Two people who named one moment at the same time: both names stand, the second as a version of its own.
    if (of && there.has(of) && !byMoment.has(of)) byMoment.set(of, info); else alone.push(info);
  }
  const moments = [
    ...history.moments.map((m) => { const s = byMoment.get(m.id); return s ? { ...m, ...(s.name ? { name: s.name } : {}), ...(s.saved ? { saved: s.saved } : {}) } : m; }),
    ...alone,
  ].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return { ...history, moments, docAt: (id) => (saved.entries.has(id) ? saved.docAt(id) : history.docAt(id)) };
}

/** What a version in the room of names costs is counted as a moment's is: this many bytes for these entries. */
export const savedCost = (entries: readonly { value: Moment }[]): number => entries.reduce((n, e) => n + momentBytes(e.value), 0);
export { momentId, readTimeline };
