// Trail (Labs, Canvas setting `labsTrail`, off by default; docs/design/trail.md). Work remembers every app it passed
// through. A "Put on a board" that arrives with the lab on is kept on this device with the trail it came with (and its sender
// as the last stop), against the shapes it put down; a later "Make an app from this" or "Start a session about this" from
// those shapes carries that trail onward. Off, Canvas reads no trail, keeps none and sends none.
import { arrivedTrail, keepTrail, readTrailBook, type TrailBackCheck, type TrailEntry, type TrailStop } from "@mini/kit";
import { workHereOf, type CollabRoom, type WorkHere } from "@mini/sdk";
import { BOARD_LIMITS, HANDOFF_KEY, readBack } from "./handoff";
import { LINK_RULES } from "./links";
import { isTeamBoard } from "./teamBoards";

/** The Canvas's own Labs switch (manifest setting `labsTrail`, off by default). */
export const TRAIL_SETTING = "labsTrail";
export const trailLab = (settings: unknown): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[TRAIL_SETTING] === true;

/** Where this device keeps the trails of what arrived, by board and hand-off. */
export const TRAIL_BOOK_KEY = "mini.canvas.trails.v1";

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/**
 * The way back to a stop, by the rules Canvas already uses: a Canvas link (`go`, maybe `board`, as links.ts takes it), and a
 * Creative session or Builder app as a hand-off's own `back` is read (handoff.ts).
 */
export const checkBack: TrailBackCheck = (from, v) => {
  if (from === "canvas") {
    const b = rec(v);
    if (!b || typeof b.go !== "string" || !LINK_RULES.go.test(b.go)) return undefined;
    if (b.board !== undefined && (typeof b.board !== "string" || !LINK_RULES.board.test(b.board))) return undefined;
    return { go: b.go, ...(typeof b.board === "string" ? { board: b.board } : {}) };
  }
  return readBack(from, v)?.params;
};

/** The trail a "Put on a board" came with, its sender last; null when the params carry no hand-off. */
export function boardTrail(params: unknown): TrailStop[] | null {
  const p = rec(params);
  return p && HANDOFF_KEY in p ? arrivedTrail(p[HANDOFF_KEY], checkBack, BOARD_LIMITS.title) : null;
}

export const readBook = (stored: unknown): TrailEntry[] => readTrailBook(stored, checkBack);

/** The book with what just arrived on `board` kept against the top-level shapes it added. */
export const keepArrival = (book: readonly TrailEntry[], board: string, handoff: string, shapes: readonly string[], trail: TrailStop[]): TrailEntry[] =>
  keepTrail(book, { key: `${board}#${handoff}`, trail, ids: [...shapes] });

/**
 * The trail of what a selection was made from: the newest arrival on this board that put down any selected shape or a frame
 * or group it sits in (`chain`: the selected shapes and everything they are inside). Empty when none did.
 */
export function selectionTrail(book: readonly TrailEntry[], board: string | null, chain: ReadonlySet<string>): TrailStop[] {
  if (!board) return [];
  for (let i = book.length - 1; i >= 0; i--) {
    const e = book[i];
    if (e?.key.startsWith(`${board}#`) && e.ids?.some((id) => chain.has(id))) return e.trail;
  }
  return [];
}

/** What `boardHere` reads of the open room: its state and the presence it already holds. */
export type HereRoom = Pick<CollabRoom<unknown, unknown>, "status" | "presence" | "freshPresence" | "scope">;

/**
 * Who else has this stop's board open now (`work.here.canvas`, docs/design/trail.md "Who is there now"), from the presence of
 * the room this Canvas already has open: the shared canvas of its workspace or project. The stop's way back is read again by
 * Canvas's own rule first. Null (nobody, as far as anyone asking can tell) for a way back Canvas would not open, for a copy
 * board (it lives on one device, so nobody else is ever on it), and while that board is not the one open here.
 * The person asking is never counted.
 */
export function boardHere(back: unknown, open: { room: HereRoom | null; board: string | null | undefined }, now: number): WorkHere | null {
  const b = checkBack("canvas", back);
  const board = b?.board ?? null;
  if (!b || (board !== null && !isTeamBoard(board))) return null;
  const r = open.room;
  // An explicitly offline room can still hold cached peers; that is not a "now" answer.
  if (!r || open.board !== board || r.status !== "live") return null;
  return workHereOf(r.freshPresence?.() ?? r.presence(), r.scope.self?.id, now);
}
