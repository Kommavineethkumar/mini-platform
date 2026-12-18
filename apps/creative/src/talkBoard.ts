// The talk finds its board everywhere (Trail, Labs: Creative `labsTrail`, no switch of its own; docs/design/trail.md "The talk finds
// its board everywhere"). A session started from "Talk it over" is listed with the talk's key (The talk travels with the board,
// talkAgain.ts), so every device finds it. But "Where this session is" built its talk row, "The frame this talk is about" with the
// board and a way back, from the session's Trail path, which only the device that started the talk keeps. On another device that
// row was missing.
//
// Now, when the session's listing carries a talk key and this device's path does not know the board, Creative asks Canvas over
// `work.feedback.canvas` 1.9 (`talk-board`, @mini/sdk workFeedback.ts) with the key alone which board holds a frame carrying it,
// and the row shows that board with Open, from Canvas's answer (SessionWhereChip.tsx asks; sessionWhere.ts draws the row):
//
// - Canvas's answer is read strictly, and its way back again by Creative's own rule for a Canvas link (`readBack`): a way back
//   Creative would not open is no answer.
// - Say only what was confirmed: Canvas's answer to the latest ask names the board. With no answer since (Canvas not there, older,
//   its lab off, late), a board Canvas named before for this same session and key keeps its row and Open, saying the kit's "Canvas
//   board not confirmed" where it would claim what Canvas holds; with none named before, no row. Canvas saying no board here holds
//   it is an answer too: no row.
//
// The list of sessions is App's (its `sessions` room, the one Home lists); the session screen reads a listing's talk key through
// `listedTalkKey`, which App keeps pointed at the list it has open (`keepSessionListing`). Words only: the board's name and Canvas's
// way back. Nothing is stored.
import type { WorkTalkBoard } from "@mini/sdk";
import { readBack } from "./handoff";
import { talkKeyOf } from "./talkAgain";

/** The board Canvas says holds a talk's frame: its name in words and the way back to the frame, as Creative's rule reads it. */
export interface TalkBoard { name: string; back: Record<string, unknown> }
/** What is known of a talk's board after an ask: for which session and key, the board, and whether it is the latest ask's answer. */
export interface KnownTalkBoard extends TalkBoard { session: string; key: string; confirmed: boolean }

let listing: ((session: string) => unknown) | null = null;

/** App says which list of sessions it has open (a listing by id), and, by the function it gets back, that it closed. */
export function keepSessionListing(read: (session: string) => unknown): () => void {
  listing = read;
  return () => { if (listing === read) listing = null; };
}

/** `session`'s listing in the list of sessions open here, as stored (read it strictly), or undefined. */
export function listedSession(session: string): unknown {
  try { return listing?.(session); } catch { return undefined; }
}

/** The talk key the list of sessions carries for `session` (`talk` on its listing, read strictly), or null. */
export function listedTalkKey(session: string): string | null {
  try { return talkKeyOf(listing?.(session)); } catch { return null; }
}

/**
 * Canvas's `talk-board` answer as Creative takes it: the board (its way back read again by Creative's rule for a Canvas link),
 * null when Canvas says no board here holds the talk, undefined for no answer (absent, or a way back Creative would not open).
 */
export function talkBoardOf(answer: WorkTalkBoard): TalkBoard | null | undefined {
  if (answer.state === "none") return null;
  if (answer.state !== "known") return undefined;
  const back = readBack("canvas", answer.board.back)?.params;
  return back ? { name: answer.board.name, back } : undefined;
}

/**
 * What is known after an ask about `session`'s talk `key`: Canvas's board, confirmed; no board (Canvas said none); with no answer,
 * the board Canvas named before for this same session and key, no longer confirmed; else nothing.
 */
export function talkBoardAfter(prev: KnownTalkBoard | null | undefined, session: string, key: string, answer: TalkBoard | null | undefined): KnownTalkBoard | null {
  if (answer) return { session, key, name: answer.name, back: answer.back, confirmed: true };
  if (answer === null || !prev || prev.session !== session || prev.key !== key) return null;
  return { ...prev, confirmed: false };
}
