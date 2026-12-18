// New cards from the session (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "New cards from the session"). A Creative
// session put on this board ("Put on a board") keeps growing after it was sent, while the board shows it as it was. With the
// lab on, while such a board is on screen and can be changed here, Canvas asks Creative for the session's cards as they are now
// (`work.cards.creative`, @mini/sdk workCards.ts) and, when some are new, shows one quiet line where the arrival's notice
// shows: "3 new cards in Spring launch · Bring them in". Pressing it puts them on the board as one step of Undo:
//
// - each new card becomes a sticky at the end of its lane's frame, laid out as the arrival laid them out (one column, two once
//   the frame is that wide), the frame growing to hold it; a lane the arrival had no frame for gets one beside the others;
// - nothing else changes: no sticky people made, moved or wrote over is touched, and a card taken out of the session stays on
//   the board as it is, with no mark (people may have moved it on);
// - the ids of the cards the board has are kept on this device beside Trail's book (`mini.canvas.sessioncards.v1`), so a card
//   is offered once. The arrival keeps the ids Creative sent with it; an arrival from before that is matched by its words.
//
// Pure but for `useSessionNews`, which asks; App.tsx reads the board, commits the ops and keeps the record.
import { useEffect, useRef, useState } from "preact/hooks";
import { frameHidden, type TrailEntry } from "@mini/kit";
import { WORK_CARDS_POLL_MS, type WorkCard, type WorkCards, type WorkCardsSource } from "@mini/sdk";
import { between } from "./fractional";
import { BOARD_LIMITS, HANDOFF_KEY, withoutVotes } from "./handoff";
import { DEFAULT_FILL } from "./kinds";
import { edgePos, isBox, type BoxShape, type Doc, type DocOp, type Rect, type ShapeId, type Tree } from "./model";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

/** Where this device keeps which of a session's cards each arrival from it has on the board, by the arrival's key in Trail's book. */
export const SESSION_CARDS_KEY = "mini.canvas.sessioncards.v1";
/** The newest this many arrivals are kept, each with at most this many frames and card ids; at most this many sessions are asked. */
export const SESSION_CARDS_LIMITS = { arrivals: 20, frames: 16, cards: 400, sessions: 3 } as const;

/** What one arrival from a session has on the board: its frames by lane, and the ids of the session's cards it put down. */
export interface SessionCardsRecord { key: string; frames: [id: string, lane: string][]; cards: string[] }

const SHAPE_ID = /^[a-z0-9]{1,16}:\d{1,9}$/;
const CARD_ID = /^[A-Za-z0-9._:-]{1,40}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** A lane's name as a frame carries it: one line, cut as the hand-off cuts a group's title. */
export const laneName = (s: unknown): string => (typeof s === "string" ? cut(line(s), BOARD_LIMITS.groupTitle) : "");
/** A note's words as they are compared with a card's: one line, without Creative's label word ("Idea: ") and vote count. */
export const noteWords = (s: unknown): string =>
  typeof s === "string" ? line(withoutVotes(s)).replace(/^(Idea|Question|Risk|Action): /, "") : "";

/** The records as stored, read strictly: well-formed entries only, each key once (the last kept), the newest last. */
export function readSessionCards(stored: unknown): SessionCardsRecord[] {
  const list = Array.isArray(rec(stored)?.arrivals) ? (rec(stored)?.arrivals as unknown[]) : [];
  const by = new Map<string, SessionCardsRecord>();
  for (const raw of list) {
    const o = rec(raw);
    if (!o || typeof o.key !== "string" || !o.key || o.key.length > 200) continue;
    const frames = (Array.isArray(o.frames) ? o.frames : []).flatMap((p): [string, string][] =>
      Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && SHAPE_ID.test(p[0]) && laneName(p[1]) ? [[p[0], laneName(p[1])]] : []).slice(-SESSION_CARDS_LIMITS.frames);
    const cards = [...new Set((Array.isArray(o.cards) ? o.cards : []).filter((c): c is string => typeof c === "string" && CARD_ID.test(c)))].slice(-SESSION_CARDS_LIMITS.cards);
    by.delete(o.key);
    by.set(o.key, { key: o.key, frames, cards });
  }
  return [...by.values()].slice(-SESSION_CARDS_LIMITS.arrivals);
}

/** The records with this one kept (replacing one with the same key), newest last, as stored. */
export const keepSessionCards = (list: readonly SessionCardsRecord[], r: SessionCardsRecord) =>
  ({ v: 1, arrivals: [...list.filter((x) => x.key !== r.key), r].slice(-SESSION_CARDS_LIMITS.arrivals) });
/** The records as stored with this one put back as it was (or taken out, when there was none), for the notice's Undo. */
export const restoreSessionCards = (list: readonly SessionCardsRecord[], key: string, was: SessionCardsRecord | null) =>
  (was ? keepSessionCards(list, was) : { v: 1, arrivals: list.filter((x) => x.key !== key) });

/**
 * The card ids a "Put on a board" from Creative carried (`handoff.cards`, sent only with Creative's lab on): one list per group,
 * lined up with the group's notes. Null when there are none, or when they do not line up exactly (the board then falls back to
 * matching by words).
 */
export function arrivalCardIds(params: unknown): string[][] | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  if (h?.from !== "creative" || !Array.isArray(h.cards) || !Array.isArray(h.groups) || h.cards.length !== h.groups.length) return null;
  const out: string[][] = [];
  for (let i = 0; i < h.cards.length; i++) {
    const ids = h.cards[i], items = rec(h.groups[i])?.items;
    if (!Array.isArray(ids) || !Array.isArray(items) || ids.length !== items.length) return null;
    if (!ids.every((id) => typeof id === "string" && CARD_ID.test(id))) return null;
    out.push(ids as string[]);
  }
  return out;
}

/** What an arrival from a session put down, from its create ops, with the card ids it came with. */
export function sessionArrivalRecord(key: string, ops: readonly DocOp[], ids: readonly (readonly string[])[]): SessionCardsRecord {
  const frames: [string, string][] = [];
  for (const op of ops) if (op.op === "create" && isBox(op.shape) && op.shape.kind === "frame" && op.shape.parent.id === "root" && laneName(op.shape.text)) frames.push([op.id, laneName(op.shape.text)]);
  return { key, frames: frames.slice(-SESSION_CARDS_LIMITS.frames), cards: [...new Set(ids.flat())].slice(-SESSION_CARDS_LIMITS.cards) };
}

/** One arrival from a Creative session on this board, as Trail's book kept it. */
export interface SessionArrival { entry: TrailEntry; session: string; title: string; back: Record<string, unknown> }

/** The arrivals on `board` that came from a Creative session: the newest one per session, newest first, the newest three. */
export function sessionArrivals(book: readonly TrailEntry[], board: string | null): SessionArrival[] {
  if (!board) return [];
  const out: SessionArrival[] = [];
  const seen = new Set<string>();
  for (let i = book.length - 1; i >= 0 && out.length < SESSION_CARDS_LIMITS.sessions; i--) {
    const e = book[i];
    const last = e?.trail.at(-1);
    const session = last?.back?.session;
    if (!e?.key.startsWith(`${board}#`) || !e.ids?.length || last?.from !== "creative" || typeof session !== "string" || !last.back || seen.has(session)) continue;
    seen.add(session);
    out.push({ entry: e, session, title: last.title, back: { ...last.back } });
  }
  return out;
}

export interface NewCardsInput {
  doc: Doc;
  tree: Tree;
  /** The arrival's top-level shapes, as Trail's book kept them. */
  ids: readonly string[];
  record: SessionCardsRecord | null;
  answer: WorkCards;
}
export interface NewCards {
  /** The new cards by lane, in the session's order. */
  lanes: { title: string; cards: WorkCard[] }[];
  count: number;
  /** The session's cards the board has already (by id, or by words for an arrival with no record), for the record. */
  known: string[];
}

const boxOf = (doc: Doc) => (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };

/** The arrival's frames by lane: as recorded, else its top-level frames by their names now. Only frames still on the board. */
function laneFrames(doc: Doc, ids: readonly string[], record: SessionCardsRecord | null): Map<string, ShapeId> {
  const box = boxOf(doc);
  const known = record?.frames.length ? record.frames : ids.flatMap((id): [string, string][] => (box(id)?.kind === "frame" ? [[id, laneName(box(id)?.text)]] : []));
  const out = new Map<string, ShapeId>();
  for (const [id, lane] of known) if (lane && box(id)?.kind === "frame" && !out.has(lane)) out.set(lane, id as ShapeId);
  return out;
}

/**
 * The cards in `answer` the board does not have yet, or null when nothing of the arrival is left on the board. With a record,
 * a card is new when its id is not in it. Without one (an arrival from before ids were sent), a card is on the board when a
 * sticky in one of the arrival's frames has its words (as the hand-off wrote them, label word and vote count aside).
 */
export function newCards(input: NewCardsInput): NewCards | null {
  const { doc, tree, record, answer } = input;
  const box = boxOf(doc);
  if (!input.ids.some((id) => doc.has(id as ShapeId))) return null;
  let has: (c: WorkCard) => boolean;
  if (record) {
    const ids = new Set(record.cards);
    has = (c) => ids.has(c.id);
  } else {
    const words = new Set<string>();
    for (const f of laneFrames(doc, input.ids, null).values()) for (const k of tree.children.get(f) ?? []) { const s = box(k); if (s?.kind === "sticky") words.add(noteWords(s.text)); }
    has = (c) => words.has(noteWords(c.text));
  }
  const known: string[] = [];
  const lanes: NewCards["lanes"] = [];
  let count = 0;
  for (const l of answer.lanes) {
    const fresh = l.cards.filter((c) => { const on = has(c); if (on) known.push(c.id); return !on; });
    if (fresh.length) { lanes.push({ title: l.title, cards: fresh }); count += fresh.length; }
  }
  return { lanes, count, known };
}

/** The same layout as an arrival (handoff.ts `arrivalOps`): sticky width, its least height, the gaps. */
const NOTE_W = 200;
const NOTE_MIN = 120;
const GAP = 24;
const FRAME_GAP = 40;
const HEAD_GAP = 48;

export interface BringInInput {
  doc: Doc;
  tree: Tree;
  bounds(id: ShapeId): Rect | undefined;
  ids: readonly string[];
  key: string;
  record: SessionCardsRecord | null;
  news: NewCards;
  nextId: () => ShapeId;
}
export interface BringInPlan {
  /** One list of ops: one step of the board's Undo. */
  ops: DocOp[];
  /** The new stickies. */
  added: ShapeId[];
  /** Frames made for a lane the arrival had none for. */
  frames: ShapeId[];
  /** How many shapes the ops create. */
  creates: number;
  /** The lanes the cards went into, in order. */
  lanes: string[];
  /** What the arrival has on the board once the ops are in. */
  record: SessionCardsRecord;
}

/**
 * The ops that put `news` on the board: at the end of each lane's frame, or in a new frame beside the arrival's others. Only
 * creates, and the frames a card goes into growing to hold it: no sticky already on the board is changed.
 */
export function bringInPlan(input: BringInInput): BringInPlan {
  const { doc, tree, news } = input;
  const box = boxOf(doc);
  const frameOf = laneFrames(doc, input.ids, input.record);
  const ops: DocOp[] = [];
  const added: ShapeId[] = [], frames: ShapeId[] = [], lanes: string[] = [];
  const sticky = (parent: ShapeId, pos: string, x: number, y: number, h: number, text: string) => {
    const id = input.nextId();
    ops.push({ op: "create", id, shape: { kind: "sticky", parent: { id: parent, pos }, x, y, w: NOTE_W, h, rot: 0, ...DEFAULT_FILL.sticky, text } as BoxShape });
    added.push(id);
  };
  /** Lays `items` out in rows of `cols` from `y`, after the child at `lastPos`; returns the bottom of the last row. */
  const lay = (frame: ShapeId, items: readonly string[], cols: number, y: number, lastPos: string | null): number => {
    let pos = lastPos, ry = y;
    for (let r = 0; r * cols < items.length; r++) {
      const row = items.slice(r * cols, r * cols + cols);
      const hs = row.map((t) => quoteStickyHeight(t, NOTE_W, NOTE_MIN, TEXT_SIZE));
      row.forEach((t, c) => { pos = between(pos, null); sticky(frame, pos, GAP + c * (NOTE_W + GAP), ry, hs[c] ?? NOTE_MIN, t); });
      ry += Math.max(...hs) + GAP;
    }
    return ry;
  };
  const own = [...frameOf.values()].map((id) => input.bounds(id)).filter((b): b is Rect => !!b);
  const top = input.ids.filter((id) => box(id));
  const heads = top.filter((id) => box(id)?.kind === "text").map((id) => input.bounds(id as ShapeId)).filter((b): b is Rect => !!b);
  let nextX = own.length ? Math.max(...own.map((b) => b.x + b.w)) + FRAME_GAP : heads.length ? Math.min(...heads.map((b) => b.x)) : 0;
  const nextY = own.length ? Math.min(...own.map((b) => b.y)) : heads.length ? Math.max(...heads.map((b) => b.y + b.h)) + HEAD_GAP : 0;
  let rootPos: string | null = null;
  const keptFrames: [string, string][] = [...frameOf].map(([lane, id]) => [id, lane]);
  for (const l of news.lanes) {
    const items = l.cards.map((c) => cut(c.text, BOARD_LIMITS.item)).filter((t) => t !== "");
    if (!items.length) continue;
    const lane = laneName(l.title) || "Cards";
    lanes.push(lane);
    const at = frameOf.get(lane);
    const f = at ? box(at) : undefined;
    if (at && f) {
      const kids = (tree.children.get(at) ?? []).map((id) => box(id)).filter((s): s is BoxShape => !!s);
      const bottom = kids.length ? Math.max(...kids.map((k) => k.y + k.h)) + GAP : GAP + 8;
      const cols = f.w >= 2 * NOTE_W + 3 * GAP ? 2 : 1;
      const last = tree.children.get(at)?.at(-1);
      const end = lay(at, items, cols, bottom, last ? doc.get(last)?.parent.pos ?? null : null);
      const w = Math.max(f.w, cols * NOTE_W + (cols + 1) * GAP), h = Math.max(f.h, Math.round(end));
      if (w !== f.w || h !== f.h) ops.push({ op: "update", id: at, patch: { w, h } });
      continue;
    }
    // A lane the arrival had no frame for: a new frame beside the others, as the arrival would have drawn it.
    const id = input.nextId();
    const cols = items.length > 6 ? 2 : 1;
    rootPos = rootPos ? between(rootPos, null) : edgePos(doc, tree, "root", "front");
    const shape: BoxShape = { kind: "frame", parent: { id: "root", pos: rootPos }, x: Math.round(nextX), y: Math.round(nextY), w: cols * NOTE_W + (cols + 1) * GAP, h: NOTE_MIN + 2 * GAP, rot: 0, ...DEFAULT_FILL.frame, text: lane };
    ops.push({ op: "create", id, shape });
    frames.push(id);
    frameOf.set(lane, id);
    keptFrames.push([id, lane]);
    const end = lay(id, items, cols, GAP + 8, null);
    // The op holds the same object, so the frame is created as tall as its notes need.
    shape.h = Math.max(shape.h, Math.round(end));
    nextX += shape.w + FRAME_GAP;
  }
  const cards = [...new Set([...(input.record?.cards ?? []), ...news.known, ...news.lanes.flatMap((l) => l.cards.map((c) => c.id))])].slice(-SESSION_CARDS_LIMITS.cards);
  return {
    ops, added, frames, lanes, creates: added.length + frames.length,
    record: { key: input.key, frames: keptFrames.slice(-SESSION_CARDS_LIMITS.frames), cards },
  };
}

const cardsWord = (n: number) => (n === 1 ? "1 card" : `${n} cards`);
/** The quiet line: "3 new cards in Spring launch". */
export const newsText = (count: number, title: string) => `${count === 1 ? "1 new card" : `${count} new cards`} in ${title}`;
/** The notice after: "Brought in 3 cards from Spring launch". */
export const broughtText = (count: number, title: string) => `Brought in ${cardsWord(count)} from ${title}`;
/** The notice's second line: where they went, "At the end of Ideas and Shortlist". */
export function broughtWhere(lanes: readonly string[]): string {
  const names = [...new Set(lanes)];
  if (!names.length) return "";
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return `At the end of ${shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`}`;
}
/** The new stickies to outline for a moment: none with reduced motion (the Settings choice, else the system's) or in a hidden frame. */
export const litOnArrival = (ids: readonly ShapeId[], reduced: boolean, hidden: boolean): ShapeId[] => (reduced || hidden ? [] : [...ids]);

/** What the line offers: the arrival, the session's name, how many cards are new, and the answer they were found in. */
export interface SessionNews { key: string; title: string; count: number; answer: WorkCards }

const focused = () => { try { return typeof document === "undefined" || typeof document.hasFocus !== "function" || document.hasFocus(); } catch { return true; } };

/**
 * Asks while there is a source (the lab on), a board and nothing that blocks a change (view only, history, presenting): at
 * once, when the window gets focus, when the frame comes on screen, and every minute while it has focus. `find` reads the board
 * and asks; it is read at each ask. Hidden, it asks nothing and closes the link. `clear` takes the line away; `ask` asks again.
 */
export function useSessionNews(
  source: WorkCardsSource | null, board: string | null, blocked: boolean,
  find: (source: WorkCardsSource) => Promise<SessionNews | null>,
  onActive?: (cb: (active: boolean) => void) => () => void,
): { news: SessionNews | null; clear: () => void; ask: () => void } {
  const [news, setNews] = useState<SessionNews | null>(null);
  const findRef = useRef(find);
  findRef.current = find;
  const askRef = useRef<() => void>(() => {});
  useEffect(() => {
    setNews(null);
    askRef.current = () => {};
    if (!source || !board || blocked) return;
    let alive = true, active = !frameHidden(), asking = false, again = false;
    const ask = () => {
      if (!alive || !active) return;
      // An ask while one is out (an Update's hint, sessionUpdate.ts) waits for it, so it is never lost.
      if (asking) { again = true; return; }
      asking = true;
      findRef.current(source).then((n) => { if (alive) setNews(n && n.count > 0 ? n : null); }, () => {}).finally(() => { asking = false; if (again) { again = false; ask(); } });
    };
    askRef.current = ask;
    ask();
    const timer = setInterval(() => { if (focused()) ask(); }, WORK_CARDS_POLL_MS);
    const onFocus = () => ask();
    if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
    const offActive = onActive?.((a) => { active = a; if (a) ask(); else source.rest(); });
    return () => {
      alive = false;
      clearInterval(timer);
      if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
      offActive?.();
      source.rest();
    };
  }, [source, board, blocked]);
  return { news: source && board && !blocked ? news : null, clear: () => setNews(null), ask: () => askRef.current() };
}
