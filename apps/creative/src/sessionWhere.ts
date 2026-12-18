// Where this session is (Trail, Labs: Creative `labsTrail`, no switch of its own; docs/design/trail.md "Where this session is").
// Builder has "Where this app is" and Canvas "Where this frame went"; a review session in Creative had no one place that says
// where it connects. What it knows was scattered: the board it came from is a chip in the Trail path, the Builder app it reviews
// is only in the sketch's line, the app a sketch review followed into is in a record nobody sees, and the frame a talk is about
// is nowhere at all. This is the pure part of one quiet panel that lists them, opened from the session's own chip at the end of
// its Trail path (SessionWhereChip.tsx):
//
// - One row per place, always in this order: the board, the Builder app, the frame a talk is about. Each is the place's app
//   (Canvas or Builder), its name in words, its state in a short phrase, and at most one action, Open, through the way back
//   this device already keeps (Trail's book, the sketch reviews' record), checked again by Creative's own rule when it was kept.
// - Rows only for places this device knows: a stop in the session's Trail path, or the app a sketch's review followed into (by the
//   session's listing, which every device syncs, else this device's record: Every device knows where the app came from).
//   What the session's own room says (a sketch from the board, the app Builder last described, cards marked "Changed in
//   Builder", how the talk's cards are going) only gives those rows their words; it never makes a row by itself.
// - A talk session (Talk over the differences) is about one frame on the board it came from, so that stop is the talk's row
//   rather than a board row: the same place is never listed twice.
// - The boards the session was put on ("Put on a board") are Canvas's to know: Canvas keeps which of its boards show which
//   session. With the lab on, Creative asks Canvas once (`boards`, `work.feedback.canvas` 1.7, SessionWhereChip.tsx) and each
//   board in the answer is a row in the board position: its name, "Shows this session" or "Older version on the board", and
//   Open, through the way back Canvas gave, read again by Creative's rule. A board that is also the board the session came from
//   is that one row, its state saying both.
// - Update from the session: a board row that shows an older version offers Update in place of Open. Creative still cannot bring
//   a board in step itself (Put on a board would draw the session a second time); Update opens the board exactly as Open does,
//   with one small hint on Canvas's own link (`inStep: { v: 1, session }`, the id Canvas already keeps for the session), so
//   Canvas shows its own "Bring them in" offer for this session at once, with the focus on it. Nothing changes on the board
//   until the person presses it there. An older Canvas, or one with its lab off, ignores the hint and just opens the board.
// - Say only what was confirmed (docs/design/trail.md): the board, app and talk rows say what this device knows itself (the path,
//   its records, the session's own room). A board row's "Shows this session" or "Older version on the board" is Canvas's answer to
//   the latest ask; when Canvas gave none since (not there, older, its lab off, late), a board it named before keeps its row and
//   Open, and says "Canvas board not confirmed" (the kit's shared words, trailSaid.ts) instead of the remembered answer. Update
//   needs Canvas to have said the board is older, so such a row offers Open.
// - The talk finds its board everywhere (talkBoard.ts): a talk's session is listed with the talk's key, but the frame it is about is
//   a stop of the Trail path only on the device that started it. Where the path does not know that board, Creative asks Canvas
//   (`talk-board`, 1.9) which board holds a frame carrying the key, and the talk row is that board, "The frame this talk is about",
//   with Open through Canvas's way back. With no answer since, a board Canvas named before keeps its row and Open and says "Canvas
//   board not confirmed" in place of "The frame this talk is about"; with none, no row. The listing's key also marks a session as a
//   talk where this device's own record does not, so the path's board stop is then the talk's row.
//
// Words only: the names the places had, counts of cards. No people, ids or votes.
import { TRAIL_APP_NAME, TRAIL_BOARD_NOT_CONFIRMED, trailCardsDone, trailPlaceInSentence, trailStoryOrder, type TrailApp, type TrailStop } from "@mini/kit";
import { appOutlineId, isAppOutline, type Card, type Kind } from "./model";
import { keptSketch } from "./sketchSession";
import { talkProgress } from "./talkAgain";
import type { KnownTalkBoard } from "./talkBoard";

/** The panel's name and the chip's: "Where Spring launch is". */
export const whereLabel = (title: string): string => `Where ${title.trim() || "this session"} is`;

export const BOARD_SKETCH = "The sketch came from here";
export const STARTED_HERE = "This session started here";
export const WAS_HERE = "The work was here before";
export const REVIEWING = "Reviewing this app";
export const MADE_FROM_SKETCH = "Made from the reviewed sketch";
/** The app's name when neither the session's room nor this device names it (one of the kit's default place names). */
export const MADE_APP = "The app";
export const TALK_FRAME = "The frame this talk is about";
export const SHOWS_SESSION = "Shows this session";
export const OLDER_ON_BOARD = "Older version on the board";
export const UPDATE = "Update";

/** The view param that asks Canvas to offer a session's new cards as the board opens (Update from the session). */
export const IN_STEP_PARAM = "inStep";
/** The hint itself: a version and the session's id, as Creative asks `boards` with it. Nothing else travels. */
export const inStepHint = (session: string): { v: 1; session: string } => ({ v: 1, session });

export type SessionPlaceKind = "board" | "app" | "talk";

/** One row: the place, its app's mark, its name and state in words, and its one action (null: words only). */
export interface SessionPlace {
  kind: SessionPlaceKind;
  app: Extract<TrailApp, "canvas" | "builder">;
  name: string;
  state: string;
  open: { label: string; title: string; to: "canvas" | "builder"; params: Record<string, unknown>; name?: string } | null;
}

/** What the session's own room says about where it connects (`sessionFacts`). */
export interface SessionFacts {
  /** The room keeps a sketch drawn on the board (Review a sketch before it's built). */
  sketched: boolean;
  /** The Builder app's name as Builder last described it to this session, when it did. */
  appName: string | null;
  /** Cards people wrote that are marked "Changed in Builder". */
  changed: number;
  /** How the cards about a part are going (Talk over the differences), counts only. */
  progress: { cards: number; done: number };
}

/** What this device knows of the session, beside what its room says. */
export interface SessionWhereInput extends Partial<SessionFacts> {
  /** The session's id, as Creative asks Canvas `boards` with it: with it, a board that shows an older version offers Update. */
  session?: string;
  /** The session's Trail path as kept on this device, oldest first; the sender is the last stop. */
  trail?: readonly TrailStop[] | null;
  /**
   * The app a sketch's review followed into (The review follows the sketch into the app): the one the session's listing names, else
   * this device's record (reviewFollows.ts `madeHere`); `name` is "" when only the listing knows it.
   */
  made?: { project: string; name: string } | null;
  /**
   * The session is a talk over a frame's differences: this device's record says it started it (Pick the talk up again), or the list
   * of sessions carries its key (The talk travels with the board).
   */
  talk?: boolean;
  /**
   * The boards Canvas says show this session (`boards`), newest first, each way back already read by Creative's rule; `older`
   * only when Canvas could tell.
   */
  boards?: readonly SessionBoard[] | null;
  /** False when Canvas gave no answer to the latest ask, so `boards` is only what it said before (`boardsAfter`). */
  boardsConfirmed?: boolean;
  /**
   * The talk finds its board everywhere: the board Canvas says holds the frame this talk is about (`talk-board`), for a talk whose
   * frame the path does not know; `confirmed` false when Canvas gave no answer to the latest ask (`talkBoardAfter`).
   */
  talkBoard?: Pick<KnownTalkBoard, "name" | "back" | "confirmed"> | null;
}

/** One board Canvas says shows the session: its name, whether it shows an older version (when known), and how to open it. */
export interface SessionBoard { name: string; older?: boolean; back: Record<string, unknown> }

/** "Shows this session" or "Older version on the board". */
export const boardWords = (b: Pick<SessionBoard, "older">): string => (b.older ? OLDER_ON_BOARD : SHOWS_SESSION);

/** The boards Canvas named for a session, and whether they are its answer to the latest ask. */
export interface KnownBoards { session: string; list: SessionBoard[]; confirmed: boolean }

/**
 * What is known after an ask about `session`: Canvas's answer as it is; with no answer, the boards it named before for this same
 * session, no longer confirmed; nothing when it never named one.
 */
export function boardsAfter(prev: KnownBoards | null | undefined, session: string, answer: SessionBoard[] | null): KnownBoards | null {
  if (answer) return { session, list: answer, confirmed: true };
  if (!prev || prev.session !== session || !prev.list.length) return null;
  return { session, list: prev.list, confirmed: false };
}

/** The board a Canvas way back opens: a copy's name, or "" for the shared board. */
const boardOfBack = (back: Record<string, unknown> | undefined): string => (typeof back?.board === "string" ? back.board : "");

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What a session's room says about where it connects, read from its entries. Anything that cannot be read says nothing. */
export function sessionFacts(kind: Kind, entries: readonly { id: string; value: unknown }[]): SessionFacts {
  const outline = entries.find((e) => e.id === appOutlineId("builder"))?.value;
  const appName = isAppOutline(outline) ? outline.outline.title.trim() || null : null;
  let changed = 0;
  for (const e of entries) {
    const c = rec(e.value) as Partial<Card> | null;
    if (c?.t === "card" && !c.fromApp && rec(c.changed)) changed++;
  }
  return { sketched: keptSketch(entries) !== null, appName, changed, progress: talkProgress(kind, entries) };
}

/** "2 cards changed in Builder", or nothing for none. */
export const changedWords = (n: number): string => (n > 0 ? `${n} ${n === 1 ? "card" : "cards"} changed in Builder` : "");

/** "3 of 5 cards done", "All 5 cards done", "1 of 1 card done" (the kit's shared words; "all 5 cards done" after a " · "). */
export const progressWords = (p: { cards: number; done: number } | undefined, after = false): string => (p ? trailCardsDone(p.cards, p.done, after) : "");

const joined = (...parts: string[]): string => parts.filter(Boolean).join(" · ");

/** The way back to a stop as Open's target; null when the stop has none. */
function openOf(app: "canvas" | "builder", name: string, back: Record<string, unknown> | undefined): SessionPlace["open"] {
  if (!back) return null;
  const where = app === "canvas" ? "Canvas" : "Builder";
  return { label: "Open", title: `Open ${trailPlaceInSentence(name)} in ${where}`, to: app, params: back };
}

/**
 * Update from the session: the board opened as Open opens it, with the hint that has Canvas offer the session's new cards at
 * once. Named "Update Launch board in Canvas"; its title says what it does. Without the session's id it is a plain Open.
 */
function updateOf(name: string, back: Record<string, unknown> | undefined, session: string | undefined): SessionPlace["open"] {
  if (!back || !session) return openOf("canvas", name, back);
  const said = trailPlaceInSentence(name);
  return {
    label: UPDATE, name: `Update ${said} in Canvas`, title: `Opens ${said} in Canvas, ready to bring in the session's new cards`,
    to: "canvas", params: { ...back, [IN_STEP_PARAM]: inStepHint(session) },
  };
}

/** The newest stop of `app` in a path, or undefined. */
const newestOf = (trail: readonly TrailStop[], app: TrailApp): TrailStop | undefined => [...trail].reverse().find((s) => s.from === app);

/**
 * A talk is about a frame on the board that sent it: the path's stop for that board, which is the talk's row rather than a board
 * row; null when the path does not know it (no path, or not sent from a board), or the session is not a talk.
 */
export function talkStopOf(trail: readonly TrailStop[] | null | undefined, talk: boolean): TrailStop | null {
  const t = trail ?? [];
  const board = newestOf(t, "canvas");
  return talk && board && board === t.at(-1) ? board : null;
}

/** The talk row's Open, from Canvas's way back to the frame: named for what it opens, the frame, on that board. */
function talkOpenOf(board: string, back: Record<string, unknown>): SessionPlace["open"] {
  const title = `Open the frame this talk is about, on ${trailPlaceInSentence(board)} in Canvas`;
  return { label: "Open", name: title, title, to: "canvas", params: back };
}

/** The rows, in their one order, for the places this device knows. */
export function sessionWhere(i: SessionWhereInput): SessionPlace[] {
  const trail = i.trail ?? [];
  const sender = trail.at(-1);
  const board = newestOf(trail, "canvas");
  const builder = newestOf(trail, "builder");
  const rows: SessionPlace[] = [];
  // A talk is about a frame on the board that sent it: that stop is the talk's row, not a board row.
  const talkStop = talkStopOf(trail, !!i.talk);
  // The boards the session was put on: the board it came from is the same row, so it is never listed twice.
  const shown = [...(i.boards ?? [])];
  // Canvas's words only for its answer to the latest ask; a board it named before is not confirmed now, and offers Open.
  const confirmed = i.boardsConfirmed !== false;
  const said = (b: SessionBoard): string => (confirmed ? boardWords(b) : TRAIL_BOARD_NOT_CONFIRMED);
  const older = (b: SessionBoard | undefined): boolean => confirmed && !!b?.older;
  if (board && !talkStop) {
    const state = board !== sender ? WAS_HERE : i.sketched ? BOARD_SKETCH : STARTED_HERE;
    const same = shown.findIndex((b) => boardOfBack(b.back) === boardOfBack(board.back));
    const also = same >= 0 ? shown.splice(same, 1)[0] : undefined;
    const open = older(also) ? updateOf(board.title, board.back, i.session) : openOf("canvas", board.title, board.back);
    rows.push({ kind: "board", app: "canvas", name: board.title, state: also ? joined(state, said(also)) : state, open });
  }
  for (const b of shown) rows.push({ kind: "board", app: "canvas", name: b.name, state: said(b), open: older(b) ? updateOf(b.name, b.back, i.session) : openOf("canvas", b.name, b.back) });
  const changed = changedWords(i.changed ?? 0);
  if (i.made) {
    const name = i.appName || i.made.name || MADE_APP;
    rows.push({ kind: "app", app: "builder", name, state: joined(MADE_FROM_SKETCH, changed), open: openOf("builder", name, { project: i.made.project }) });
  } else if (builder) {
    const name = i.appName || builder.title;
    const state = i.appName ? REVIEWING : builder === sender ? STARTED_HERE : WAS_HERE;
    rows.push({ kind: "app", app: "builder", name, state: joined(state, changed), open: openOf("builder", name, builder.back) });
  }
  if (talkStop) {
    rows.push({ kind: "talk", app: "canvas", name: talkStop.title, state: joined(TALK_FRAME, progressWords(i.progress, true)), open: openOf("canvas", talkStop.title, talkStop.back) });
  } else if (i.talk && i.talkBoard) {
    // The path does not know the board: Canvas named it. Its words only for its answer to the latest ask; the counts are the session's own.
    const tb = i.talkBoard;
    rows.push({ kind: "talk", app: "canvas", name: tb.name, state: joined(tb.confirmed === false ? TRAIL_BOARD_NOT_CONFIRMED : TALK_FRAME, progressWords(i.progress, true)), open: talkOpenOf(tb.name, tb.back) });
  }
  return rows;
}

// ------------------------------------------------------------------ the story so far (docs/design/trail.md "The story so far")

/** One step of how the session got here: the kit's step, with this panel's Open in place of a press. */
export interface SessionStoryStep {
  key: string;
  app: TrailApp;
  text: string;
  note?: string;
  at?: number;
  rank: number;
  open: SessionPlace["open"];
}

/** When the app a sketch's review followed into was made, where this device's record of it says (`made.at`), for that same app. */
export interface SessionStoryInput extends SessionWhereInput {
  madeAt?: number;
}

const storyTime = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined);

/**
 * How the session got here, newest first, from the same records as the rows: each stop of its Trail path, with the time the work left
 * that place (the stop's own `at`), said as the hand-off it was ("Sent from Launch board to Builder"; the last one as what came here:
 * "Sketch sent from Launch board for review", "Differences sent from Launch board to talk over"); the app a sketch's review followed
 * into; and the boards Canvas says show the session, in Canvas's words only for its answer to the latest ask ("Canvas board not
 * confirmed" otherwise, as the rows). No time is invented: only the path's stops and this device's record of the app carry one.
 * Each step with a way back opens it as the rows do (a Creative stop of the path is this app's own, and opens nothing here).
 */
export function sessionStory(i: SessionStoryInput): SessionStoryStep[] {
  const trail = i.trail ?? [];
  const talkStop = talkStopOf(trail, !!i.talk);
  const steps: SessionStoryStep[] = [];
  trail.forEach((stop, n) => {
    const name = trailPlaceInSentence(stop.title);
    const last = n === trail.length - 1;
    const next = trail[n + 1]?.from ?? "creative";
    const text = stop === talkStop ? `Differences sent from ${name} to talk over`
      : last && stop.from === "canvas" && i.sketched ? `Sketch sent from ${name} for review`
      : `Sent from ${name} to ${TRAIL_APP_NAME[next]}`;
    const open = stop.from === "creative" ? null : stop === talkStop ? openOf("canvas", stop.title, stop.back) : openOf(stop.from, stop.title, stop.back);
    steps.push({ key: `stop:${n}`, app: stop.from, text, at: stop.at, rank: n, open });
  });
  const after = trail.length;
  if (i.made) {
    const name = i.appName || i.made.name || MADE_APP;
    const at = storyTime(i.madeAt);
    steps.push({
      key: "made", app: "builder", text: `App made in Builder from the reviewed sketch · ${name}`, rank: after, ...(at === undefined ? {} : { at }),
      open: openOf("builder", name, { project: i.made.project }),
    });
  }
  // Canvas names the boards newest first; in the story the oldest of them comes first.
  const confirmed = i.boardsConfirmed !== false;
  const boards = i.boards ?? [];
  boards.forEach((b, n) => {
    steps.push({
      key: `board:${n}`, app: "canvas", text: `Put on ${trailPlaceInSentence(b.name)}`, rank: after + 1 + (boards.length - 1 - n),
      ...(confirmed ? {} : { note: TRAIL_BOARD_NOT_CONFIRMED }), open: openOf("canvas", b.name, b.back),
    });
  });
  if (!talkStop && i.talk && i.talkBoard) {
    // The path does not know the talk's board: Canvas named it. It is where the talk began, so it comes first.
    const tb = i.talkBoard;
    steps.push({
      key: "talk", app: "canvas", text: `Differences sent from ${trailPlaceInSentence(tb.name)} to talk over`, rank: -1,
      ...(tb.confirmed === false ? { note: TRAIL_BOARD_NOT_CONFIRMED } : {}), open: talkOpenOf(tb.name, tb.back),
    });
  }
  return trailStoryOrder(steps);
}
