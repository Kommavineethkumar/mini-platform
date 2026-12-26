// Pick the talk up again (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "Pick the talk up again").
// "Talk it over" (talkOver.ts) starts a Creative review session about a frame, with one card per difference between the saved
// sketch and this frame. Pressed again for the same frame, it used to start a second session with the same cards, and the first
// talk was lost. Now Canvas remembers, on this device, that the frame was talked over, and the next press picks that talk up.
//
// How Canvas reaches the same session. Canvas never learns which session Creative started (the hand-off is one-way), so it does
// what "The review follows the sketch into the app" does (sketchReview.ts): the first "Talk it over" for a frame makes a fresh
// random key (`newSketchKey`, 16 letters and digits, saying nothing about the board, the frame or anyone) and sends it as
// `talk: { v: 1, key }`. Creative, starting the session, notes that key against the session on this device
// (apps/creative/src/talkAgain.ts). A later press sends the same key with `add`, the words of the cards that are new since:
//
// - `talk: { v: 1, key, add: [] }`: "Open the talk". Creative opens that session again and adds nothing.
// - `talk: { v: 1, key, add: ["…", "…"] }`: "Add 2 new differences". Creative opens it and adds just those cards (from
//   `seeded`, each still about its part), leaving out any whose words a card in the session already has.
//
// `seeded` still carries every difference, as before, so when Creative cannot find the session any more (deleted, another
// workspace, a stale record) it offers a new session with all of them, and an older Creative that does not read `talk` starts a
// new session as it always did.
//
// - Kept per device in `mini.canvas.talks.v1`: `{ v: 1, talks: [{ board, frame, key, sent, at }] }`, the newest 40, one per board
//   and frame. `sent` is the words of every card sent for this talk (at most 48, the newest last), so "new" means not sent before,
//   compared by words (case and spacing aside). Read strictly: another version, an unknown key, or a field off the rules drops
//   the entry. Words and keys only; nothing new travels to other people.
// - Lab off: "Talk it over" is not offered, so nothing is kept or sent.
//
// The talk in Where this app is (docs/design/trail.md "The talk in Where this app is"): Builder asks, over `work.feedback.canvas`
// (`talk-key`, 1.8), with the project of the app it made from a frame, for the key of the talk about that frame. Canvas answers only
// for a frame it keeps as that app's sketch on this device (sketchMade.ts: Trail's book files it under `madeKey(board, project)`),
// the newest such talk; never which board or frame, or anything about anyone. Builder then asks Creative how that talk is going.
//
// The talk travels with the board (docs/design/trail.md "The talk travels with the board"): the device record above is only this
// device's, so a person on another device saw no talk, pressed Talk it over again and started a second session. Now the frame
// itself carries the talk's key, `talk: { key }` on the board (model.ts), which the board syncs to everyone on it: the key alone,
// no card words, no session, no person. Canvas reads the frame's key first and falls back to the device record:
//
// - The board's key wins. When the frame names a key, that is the talk, on every device; a device record with another key (two
//   people pressed Talk it over before the board synced) is left behind, and its session stays in Creative's list. The key is
//   written on the frame only when it carries none yet, so the first key the board holds stays; two first writes at once are
//   settled by the board's own room, the same answer for everyone. Nothing ever starts a third talk.
// - What was sent stays on this device. `sent` (the card words) is never put on the board. A device that knows the talk only from
//   the board cannot tell which differences were sent, so it offers "Open the talk" and adds nothing (nothing people took out of
//   the session comes back); opening it there notes the differences the frame shows then as seen, so a difference that turns up
//   later reads as new on that device too. The device that sent them still offers "Add N new differences" for any not sent.
// - A key on the board is what the board says, not a confirmation from Creative: the line in the list still comes only from
//   Creative's answer to `talk {key}` (talkGoing.ts), "Creative review not confirmed" when there is none.
// - Builder's `talk-key` answers from the frame's key too (`talkKeyFor` with the board read), so Where this app is finds a talk
//   started on another device.
//
// Pure, but for `talkAgainIn`, `readTalksIn`, `readTalkKeyIn` and `markTalkInRoom`, which are handed this device's kv or the
// board's room, and the `onTalked` signal.
import { TRAIL_REVIEW_STARTED, type TrailEntry } from "@mini/kit";
import type { Kv, WorkTalkKeyAnswer } from "@mini/sdk";
import type { CanvasRoom } from "./collab";
import { isBox, type Doc, type DocOp, type Shape, type ShapeId } from "./model";
import { madeKey } from "./sketchMade";
import { newSketchKey } from "./sketchReview";
import { TALK_LABEL, type TalkCard } from "./talkOver";
import { readBook, TRAIL_BOOK_KEY } from "./trail";

export const TALKS_KEY = "mini.canvas.talks.v1";
export const TALKS_LIMITS = { entries: 40, board: 200, sent: 48, text: 500 } as const;
export const TALK_AGAIN_V = 1;

/** One frame talked over in Creative: the board's key (App.tsx `boardKey`), the frame's id, the talk's key, the cards sent, when. */
export interface TalkRecord { board: string; frame: string; key: string; sent: string[]; at: number }
/** The hand-off's `talk` field: the talk's key and, when picking it up again, the words of the cards to add (none to just open it). */
export interface TalkMark { v: typeof TALK_AGAIN_V; key: string; add?: string[] }

/** The line in the list when Creative confirms a review started but has no progress to show. */
export const TALKED_LINE = TRAIL_REVIEW_STARTED;
export const OPEN_TALK_LABEL = "Open the talk";
export const addTalkLabel = (n: number): string => (n === 1 ? "Add 1 new difference" : `Add ${n} new differences`);

/** What the action in the list does now. */
export type TalkAction = { kind: "start" } | { kind: "open" } | { kind: "add"; cards: TalkCard[] };

const FRAME = /^[a-z0-9]{1,16}:\d{1,9}$/;
const KEY = /^[A-Za-z0-9]{16}$/;
const KEYS = ["board", "frame", "key", "sent", "at"];
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A card's words as compared: spacing and case aside. */
export const talkWords = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

const goodText = (t: unknown): t is string => typeof t === "string" && t.trim().length > 0 && t.length <= TALKS_LIMITS.text;

/** One entry, read strictly: exactly its own keys, each within the rules. */
function readTalk(v: unknown): TalkRecord | null {
  const o = rec(v);
  if (!o || Object.keys(o).length !== KEYS.length || !KEYS.every((k) => k in o)) return null;
  const { board, frame, key, sent, at } = o;
  if (typeof board !== "string" || !board || board.length > TALKS_LIMITS.board) return null;
  if (typeof frame !== "string" || !FRAME.test(frame) || typeof key !== "string" || !KEY.test(key)) return null;
  if (!Array.isArray(sent) || sent.length > TALKS_LIMITS.sent || !sent.every(goodText)) return null;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return null;
  return { board, frame, key, sent: [...sent], at: Math.round(at) };
}

/** The record as stored: well-formed entries only, one per board and frame (the last kept), the newest last. */
export function readTalks(stored: unknown): TalkRecord[] {
  const o = rec(stored);
  if (o?.v !== 1 || !Array.isArray(o.talks)) return [];
  const by = new Map<string, TalkRecord>();
  for (const raw of o.talks.slice(-TALKS_LIMITS.entries * 2)) {
    const r = readTalk(raw);
    if (!r) continue;
    const k = `${r.board}\u0000${r.frame}`;
    by.delete(k);
    by.set(k, r);
  }
  return [...by.values()].slice(-TALKS_LIMITS.entries);
}

/** The record with `r` kept as the newest, replacing any for the same board and frame. A bad entry is not kept. */
export function keepTalk(list: readonly TalkRecord[], r: TalkRecord): TalkRecord[] {
  const read = readTalk(r);
  if (!read) return [...list];
  return [...list.filter((e) => e.board !== read.board || e.frame !== read.frame), read].slice(-TALKS_LIMITS.entries);
}
export const storedTalks = (list: readonly TalkRecord[]) => ({ v: 1 as const, talks: [...list] });

/** A frame's talk as this device knows it: its key, and the words this device sent for it, or null when only the board names it. */
export interface TalkHere { key: string; sent: string[] | null }

/** The talk key a frame carries on the board (`talk: { key }`), read strictly: only a frame's, exactly `{ key }`. Null otherwise. */
export function frameTalkKey(s: Shape | undefined): string | null {
  if (!isBox(s) || s.kind !== "frame") return null;
  const t = rec((s as { talk?: unknown }).talk);
  if (!t || Object.keys(t).length !== 1 || typeof t.key !== "string" || !KEY.test(t.key)) return null;
  return t.key;
}

/**
 * The frame's talk: the board's key when the frame carries one (the words sent only when this device sent them for that very key),
 * else this device's record. Null when neither names a talk.
 */
export function talkHere(mine: TalkRecord | null | undefined, onBoard: string | null | undefined): TalkHere | null {
  const board = onBoard && KEY.test(onBoard) ? onBoard : null;
  if (board) return { key: board, sent: mine?.key === board ? [...mine.sent] : null };
  return mine ? { key: mine.key, sent: [...mine.sent] } : null;
}

/** The frame's talk on this board, or null. */
export function talkFor(list: readonly TalkRecord[], board: string | null | undefined, frame: string | null | undefined): TalkRecord | null {
  if (!board || !frame) return null;
  return list.find((e) => e.board === board && e.frame === frame) ?? null;
}

/** The cards whose words were not sent for this talk before, in their order. */
export function newTalkCards(cards: readonly TalkCard[], sent: readonly string[]): TalkCard[] {
  const had = new Set(sent.map(talkWords));
  const out: TalkCard[] = [];
  for (const c of cards) {
    const w = talkWords(c.text);
    if (had.has(w)) continue;
    had.add(w);
    out.push(c);
  }
  return out;
}

/**
 * The action in the list: start a talk when the frame has none here (only with differences to talk over), open it again when
 * nothing new differs, or add just the new differences. Null when there is nothing to offer.
 */
export function talkAction(cards: readonly TalkCard[], talked: Pick<TalkHere, "sent"> | null | undefined): TalkAction | null {
  if (!talked) return cards.length ? { kind: "start" } : null;
  // Known only from the board: what was sent is not known here, so open the talk and add nothing.
  if (talked.sent === null) return { kind: "open" };
  const fresh = newTalkCards(cards, talked.sent);
  return fresh.length ? { kind: "add", cards: fresh } : { kind: "open" };
}

/** The action's words. */
export function talkActionLabel(a: TalkAction): string {
  return a.kind === "start" ? TALK_LABEL : a.kind === "open" ? OPEN_TALK_LABEL : addTalkLabel(a.cards.length);
}
/** What pressing it does, in a sentence (the button's title). */
export function talkActionTitle(a: TalkAction): string {
  return a.kind === "start" ? "Start a review session in Creative about these differences"
    : a.kind === "open" ? "Open the review session in Creative about this frame"
    : "Open the review session in Creative and add the new differences as cards";
}

/** The words `sent` keeps after sending `cards`: those already kept and the new ones, the newest last, at most 48. */
export function sentAfter(sent: readonly string[], cards: readonly TalkCard[]): string[] {
  const now = new Set(cards.map((c) => talkWords(c.text)));
  const keep = sent.filter((t) => !now.has(talkWords(t)));
  return [...keep, ...cards.map((c) => c.text).filter(goodText)].slice(-TALKS_LIMITS.sent);
}

// ------------------------------------------------------------------ this device's kv

const listeners = new Set<() => void>();
/** Called whenever a talk is kept on this device, so the list can say so. */
export function onTalked(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The talks kept on this device; none when there is no kv or it cannot be read. */
export async function readTalksIn(kv: Pick<Kv, "get"> | undefined): Promise<TalkRecord[]> {
  if (!kv) return [];
  try { return readTalks(await kv.get(TALKS_KEY)); } catch { return []; }
}

/**
 * What "Talk it over" sends for `frame` on `board` with these cards: a fresh key the first time, else the talk's key with the words
 * of the cards new since. `onBoard` is the key the frame carries on the board (`frameTalkKey`), which wins over this device's record
 * (`talkHere`); with it alone nothing is added. `keep` notes the send on this device; call it once the hand-off went (and put the key
 * on the frame, `markTalkInRoom`). Null without a kv or a board: the talk then starts as a new session, as before. `open` (Where
 * this frame went, FrameWhereMark.tsx) only opens a talk already known: nothing is added (`add: []`), though `seeded` still carries
 * every difference for a talk Creative no longer has.
 */
export async function talkAgainIn(kv: Pick<Kv, "get" | "set"> | undefined, board: string | null, frame: string, cards: readonly TalkCard[], random?: () => number, open = false, onBoard: string | null = null): Promise<{ mark: TalkMark; keep: () => Promise<void> } | null> {
  if (!kv || !board) return null;
  const was = talkHere(talkFor(await readTalksIn(kv), board, frame), onBoard);
  const key = was?.key ?? newSketchKey(random);
  const fresh = was ? (open || was.sent === null ? [] : newTalkCards(cards, was.sent)) : [...cards];
  const mark: TalkMark = { v: TALK_AGAIN_V, key, ...(was ? { add: fresh.map((c) => c.text) } : {}) };
  const keep = async () => {
    try {
      const now = await readTalksIn(kv);
      const still = talkFor(now, board, frame);
      // Known only from the board: the differences the frame shows now count as seen in the talk from here on.
      const base = still?.key === key ? still.sent : was?.sent ?? (was ? cards.map((c) => c.text) : []);
      const sent = sentAfter(base, fresh);
      await kv.set(TALKS_KEY, storedTalks(keepTalk(now, { board, frame, key, sent, at: Date.now() })));
    } catch { return; /* the next talk starts a new session */ }
    for (const fn of [...listeners]) fn();
  };
  return { mark, keep };
}

// ------------------------------------------------------------------ the talk in Where this app is

/** The frames this device keeps as the sketch of Builder app `project`: each board's one frame (`madeKey(board, project)`), when. */
export function madeFramesFor(book: readonly TrailEntry[], project: string): { board: string; frame: string; at: number }[] {
  const out: { board: string; frame: string; at: number }[] = [];
  const tail = madeKey("", project);
  for (const e of book) {
    if (!e.key.endsWith(tail)) continue;
    const board = e.key.slice(0, e.key.length - tail.length), frame = e.ids?.[0], last = e.trail.at(-1);
    if (!board || e.key !== madeKey(board, project) || !frame || last?.from !== "builder" || last.back?.project !== project) continue;
    out.push({ board, frame, at: last.at });
  }
  return out;
}

/**
 * The key of the newest talk about a frame this device keeps as the sketch of Builder app `project`: a frame whose board this
 * device's book files under `madeKey(board, project)` (one frame per app and board). Each frame's talk is the key it carries on the
 * board when `onBoard` can read it (the board's key wins, `talkHere`), else this device's record. Newest by this device's talk,
 * else by when the app was made. Null when there is none.
 */
export function talkKeyFor(book: readonly TrailEntry[], talks: readonly TalkRecord[], project: string, onBoard?: (board: string, frame: string) => string | null): string | null {
  let best: { key: string; at: number } | null = null;
  for (const m of madeFramesFor(book, project)) {
    const mine = talkFor(talks, m.board, m.frame);
    const here = talkHere(mine, onBoard?.(m.board, m.frame) ?? null);
    if (!here) continue;
    const at = mine?.key === here.key ? mine.at : m.at;
    if (!best || at >= best.at) best = { key: here.key, at };
  }
  return best?.key ?? null;
}

/**
 * `talk-key` on `work.feedback.canvas` (1.8): `{ key }`, `{}` when there is no talk, null when this device cannot be read. `boards`
 * reads the board a frame is on, for the key it carries (null when that board cannot be read here: this device's record answers).
 */
export async function readTalkKeyIn(kv: Pick<Kv, "get"> | undefined, project: string, boards?: (board: string) => Promise<((frame: string) => string | null) | null>): Promise<WorkTalkKeyAnswer | null> {
  if (!kv) return null;
  try {
    const book = readBook(await kv.get(TRAIL_BOOK_KEY));
    const read = new Map<string, ((frame: string) => string | null) | null>();
    for (const m of boards ? madeFramesFor(book, project) : []) {
      if (!read.has(m.board)) read.set(m.board, await boards?.(m.board).catch(() => null) ?? null);
    }
    const key = talkKeyFor(book, readTalks(await kv.get(TALKS_KEY)), project, (board, frame) => read.get(board)?.(frame) ?? null);
    return key ? { key } : {};
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the talk on the board

/**
 * Put the talk's key on `frame` in the board's `room`, over the frame as stored and merged with whatever else changed there (not a
 * step of Undo, as the made mark is written, madeIn.ts): only on a live board this person can write to, only on a frame, and only
 * when the frame carries no talk yet, so the first key the board holds stays. True when the frame carries this key now.
 */
export async function markTalkInRoom(room: Pick<CanvasRoom, "get" | "batch" | "status" | "readOnly"> | null | undefined, frame: string, key: string): Promise<boolean> {
  if (!room || !KEY.test(key)) return false;
  const seen = room.get(frame);
  if (room.status !== "live" || room.readOnly || !seen || seen.pending || !isBox(seen.value) || seen.value.kind !== "frame") return false;
  if ("talk" in seen.value) return frameTalkKey(seen.value) === key;
  try {
    await room.batch([{ op: "set", id: frame, value: { ...seen.value, talk: { key } } as Shape, base: seen.value }]);
  } catch {
    return false;
  }
  return true;
}

/** The op that puts the talk's key on `frame` in `doc` when it carries none (the same rule as `markTalkInRoom`), or none. */
export function talkOps(doc: Doc, frame: ShapeId, key: string): DocOp[] {
  const s = doc.get(frame);
  if (!KEY.test(key) || !isBox(s) || s.kind !== "frame" || "talk" in s) return [];
  return [{ op: "update", id: frame, patch: { talk: { key } } as Partial<Shape> }];
}
