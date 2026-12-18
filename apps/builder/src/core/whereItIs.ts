// Where this app is (Trail, Labs: Builder `labsTrail`, no switch of its own; docs/design/trail.md "Where this app is"). Builder
// already knows, from its own books and the `work.feedback` answers, where an app it made has gone: the board it was put on, the
// review session it was sent to, the sketch it was made from. The strip under the app's name says at most one thing about all of
// that; this gathers it in one quiet place instead, opened from the app's own chip at the end of the Trail path. One row per
// place, always in the same order (the board, the review session, the talk, the sketch), each with its name, its state in a short
// phrase and exactly one action: Update where this device sent that place an older version, else Open where Builder has a way
// back, else none.
//
// The talk (docs/design/trail.md "The talk in Where this app is"): when the frame the app was made from was talked over in Creative
// ("Talk it over" on the board), Canvas gives Builder that talk's key (`talk-key`, work.feedback 1.8) and Creative says how it is
// going and its way back (`talk` with `back`). It sits after the review session, so the two Creative sessions read together, and
// just before the sketch it compares the app with, the order Canvas's "Where this frame went" uses too.
//
// Say only what was confirmed (docs/design/trail.md): the board's and the session's version is what this device sent there ("Sent
// this version", "Sent an older version"), from Builder's own books, never a claim about what the other app shows now. The talk's
// state is Creative's answer, in the kit's shared words (trailSaid.ts) that Canvas uses for the same talk: "1 of 4 cards done",
// "Review started in Creative"; when a later ask gets no answer, the row keeps its Open and says "Creative review not confirmed"
// rather than the answer before (`talkAfter`).
//
// Live across apps (docs/design/trail.md "Live across apps"): while the sheet is open, Builder asks Creative how many people are in
// that talk right now (`talk-live`, work.feedback 1.10), by the key Canvas gave. With 1 or more the talk's row says "Live in
// Creative · 3 here" under its state (`liveOn`); with no one there, no answer, or a talk not confirmed now, it says nothing more.
//
// Live in the review too: an app made from a sketch that was reviewed in Creative keeps that sketch's key (core/reviewFollows.ts).
// While the sheet is open, Builder asks Creative how many are in that review now (`review-live`, work.feedback 1.11) with the key and
// the session its review row names (`reviewLiveAt`), so Creative counts only when the sketch's review is that row's session (a later
// Get feedback makes a newer session the row's). The row then says "Live in Creative · 2 here" under its state, as the talk's does.
//
// Every device knows where the app came from (docs/design/trail.md): on a device that neither sent the review nor made the app here,
// Builder keeps no sketch of it and no book of what it sent, so the review row comes from Creative's `notes` answer alone, which
// Creative there gives by the app the session's listing names. Nothing new is asked; the row says "Sent here" with its Open, and no
// live count, since only the device that made the app knows the sketch's key to ask by.
//
// Pure: which places, the words of each row, and which action.
import {
  TRAIL_APP_NAME, TRAIL_REVIEW_NOT_CONFIRMED, TRAIL_REVIEW_STARTED, TRAIL_TALK_NAME, TRAIL_TALK_OPEN, trailCardsDone, trailLiveHere, trailPlaceInSentence,
  trailStoryOrder, type TrailApp, type TrailStop,
} from "@mini/kit";
import { workTalkLiveHere, type WorkBoardUpdate, type WorkFeedback, type WorkFeedbackApp, type WorkTalk, type WorkTalkKey, type WorkTalkLive } from "@mini/sdk";
import { askedTo, waitingQuestions, type AskedQuestion } from "./ask";
import { isSketchNoteId, type SketchRecord } from "./arrivedSketch";
import { noteCount, noteOf, type HomeNote } from "./feedback";
import { readBack, type Back } from "./handoff";
import { ABSENT_WORDS, SENT_OLDER, SENT_THIS, SESSION_ABSENT_WORDS, updateLabel, type InStepTo, type SentTimes } from "./inStep";

/** The places, in the order the sheet lists them. */
export type WhereKind = "board" | "session" | "talk" | "sketch";
export const WHERE_ORDER: readonly WhereKind[] = ["board", "session", "talk", "sketch"];
/** The app each place lives in (its icon and the name in "Open … in Canvas"). */
export const WHERE_APP: Readonly<Record<WhereKind, WorkFeedbackApp>> = { board: "canvas", session: "creative", talk: "creative", sketch: "canvas" };

/** A row's one action: bring that place up to date, open it there, or nothing (Builder knows of it, but has no way back). */
export type WhereAction = "update" | "open" | null;

/** One row of the sheet. */
export interface WherePlace {
  kind: WhereKind;
  app: WorkFeedbackApp;
  /** The place's name there, in plain words ("Launch board"), else what it is ("The board"). */
  name: string;
  /** Its state in a short phrase: "Sent this version", "Sent an older version · 3 notes", "Sketched here". */
  state: string;
  action: WhereAction;
  /** The re-checked way back, when Builder would open it. */
  back?: Back;
  /** The notes that came back from there, and the questions asked there that nothing has answered yet. */
  notes: number;
  waiting: number;
}

/** What Builder knows of one place an app was sent to (the board, the review session). */
export interface WhereSent {
  /** This device sent the app there (Keeping the board and session in step keeps what it sent). */
  sent: boolean;
  /** What this device sent there is older than the app now. */
  behind: boolean;
  /** What that place answered for `notes` (its name and way back), or null when it has not (not open, or never sent). */
  answer: WorkFeedback | null | undefined;
}

/** What Creative said of the talk about the app's sketch: how its cards are going, when it could tell, and its way back. */
export interface WhereTalk {
  cards?: number;
  done?: number;
  /** The session's way back, read again by Builder's own rule; none when Creative gave none (an older Creative). */
  back?: Back;
  /** Creative gave no answer to the latest ask: this is what it said before, and the row says it is not confirmed now. */
  unconfirmed?: boolean;
}

export interface WhereInput {
  board: WhereSent;
  session: WhereSent;
  /** The talk about the frame the app was made from, once Creative said it was started; else nothing. */
  talk?: WhereTalk | null;
  /** The sketch the app was made from, kept on this device. */
  sketch: SketchRecord | null;
  /** The notes showing now (core/feedback.ts `homeNotes`, with the sketch's own note among them). */
  notes: readonly HomeNote[];
  /** The questions asked about this app here (core/ask.ts). */
  questions: readonly AskedQuestion[];
}

export const BOARD_NAME = "The board";
export const SESSION_NAME = "The review session";
/** What this device sent to a place, from its own books: the app as it is now, or an older version of it (the strip's words too). */
export const SHOWS_THIS = SENT_THIS;
export const SHOWS_OLDER = SENT_OLDER;
/** A place that answered but that this device did not send to (sent from another device): no version to compare. */
export const SENT_HERE = "Sent here";
export const SKETCHED_HERE = "Sketched here";
/** The talk's row: the same name Canvas gives it in "Where this frame went". */
export const TALK_NAME = TRAIL_TALK_NAME;
/** A talk Creative confirmed started but could not count yet (the kit's shared words). */
export const TALK_STARTED = TRAIL_REVIEW_STARTED;
/** A talk Creative said before, with no answer to the latest ask. */
export const TALK_NOT_CONFIRMED = TRAIL_REVIEW_NOT_CONFIRMED;
/** Its Open, read out. */
export const TALK_OPEN_LABEL = TRAIL_TALK_OPEN;
export const OPEN_WORDS = "Open";
/** The sheet's name for an app with no name yet; with one, its heading and name say "Where Tally is" (One look). */
export const WHERE_TITLE = "Where this app is";

/** "Where Tally is": the chip's name and the sheet's. */
export const whereLabel = (name: string): string => {
  const n = name.trim();
  return n ? `Where ${n} is` : WHERE_TITLE;
};

/** "1 question waiting", "2 questions waiting". */
export const waitingWords = (n: number): string => (n === 1 ? "1 question waiting" : `${n} questions waiting`);

/**
 * How the talk is going, in words: "1 of 4 cards done", "All 4 cards done", "1 of 1 card done"; "Review started in Creative" without
 * counts; "Creative review not confirmed" when the latest ask got no answer.
 */
export function talkState(t: Pick<WhereTalk, "cards" | "done" | "unconfirmed">): string {
  if (t.unconfirmed) return TALK_NOT_CONFIRMED;
  return (t.cards !== undefined && t.done !== undefined && trailCardsDone(t.cards, t.done)) || TALK_STARTED;
}

/**
 * The talk after an ask (`askTalk`'s answer): the answer as it is, a talk or none; with no answer, the talk Creative named before,
 * marked not confirmed, so its row keeps its Open but never shows the old counts as current; nothing when there was none.
 */
export function talkAfter(before: WhereTalk | null | undefined, answer: WhereTalk | null | undefined): WhereTalk | null {
  if (answer !== undefined) return answer;
  return before ? { ...before, unconfirmed: true } : null;
}

/**
 * Creative's answer to `talk` as the talk's row needs it: only a talk Creative says was started is a place; its way back only as
 * Builder's own rule reads it. Null for none started, no answer, or anything else.
 */
export function talkOf(answer: WorkTalk | null | undefined): WhereTalk | null {
  if (answer?.state !== "started") return null;
  const back = answer.back ? readBack("creative", answer.back) : undefined;
  return {
    ...(answer.cards !== undefined && answer.done !== undefined ? { cards: answer.cards, done: answer.done } : {}),
    ...(back ? { back } : {}),
  };
}

/** What asking about the talk needs of the feedback link (work.feedback 1.8): Canvas's `talk-key`, then Creative's `talk`. */
export interface TalkAsker {
  talkKey?(project: string): Promise<WorkTalkKey>;
  talk?(key: string, o?: { back?: boolean }): Promise<WorkTalk>;
  /** Live across apps (work.feedback 1.10): how many are in the talk now; only a Creative that says `talk-live` is asked. */
  talkLive?(key: string): Promise<WorkTalkLive>;
  /** Live in the review too (work.feedback 1.11): how many are in the sketch's review now; only a Creative that says `review-live` is asked. */
  reviewLive?(sketch: string, session?: string): Promise<WorkTalkLive>;
}

/**
 * Ask Canvas for the key of the talk about the app's sketch, then Creative how that talk is going and its way back. A talk (its
 * row), null when there is none (no talk from that frame, or Creative never started one, or it is gone), or undefined when either
 * app gave no answer (not there, older, late), so whoever asks keeps what it last knew. Only the talk's opaque key goes to Creative.
 */
export async function askTalk(s: TalkAsker, project: string, seen?: (key: string) => void): Promise<WhereTalk | null | undefined> {
  if (!s.talkKey || !s.talk) return undefined;
  const k = await s.talkKey(project).catch(() => ({ state: "absent" as const }));
  if (k.state === "none") return null;
  if (k.state !== "known") return undefined;
  // The key stays with whoever asked, so it can ask how many are in that talk now (`askTalkLive`) without asking Canvas again.
  seen?.(k.key);
  const t = await s.talk(k.key, { back: true }).catch(() => ({ state: "absent" as const }));
  if (t.state === "absent") return undefined;
  return talkOf(t);
}

/**
 * Live across apps: how many people Creative says are in the talk with this key right now, a whole number of 1 or more; null for
 * no one, no answer, an older Creative, or anything else (never "nobody is there": missing is not a fact).
 */
export async function askTalkLive(s: TalkAsker, key: string): Promise<number | null> {
  if (!s.talkLive) return null;
  return workTalkLiveHere(await s.talkLive(key).catch((): WorkTalkLive => ({ state: "absent" })));
}

/**
 * Live in the review too: how many people Creative says are in the review the sketch with this key was sent to, right now, when it
 * is the session the review row names; a whole number of 1 or more, else null (never "nobody is there").
 */
export async function askReviewLive(s: TalkAsker, sketch: string, session: string): Promise<number | null> {
  if (!s.reviewLive) return null;
  return workTalkLiveHere(await s.reviewLive(sketch, session).catch((): WorkTalkLive => ({ state: "absent" })));
}

/**
 * The sketch's key to ask about its review by: only for the app's own sketch, one reviewed in Creative before it was built, once
 * Creative was told the app was made from it (`reviewTold`). Null otherwise.
 */
export function reviewKeyOf(sketch: Pick<SketchRecord, "project" | "review" | "reviewTold"> | null | undefined, project: string | null | undefined): string | null {
  return project && sketch?.project === project && sketch.reviewTold ? sketch.review?.sketchKey ?? null : null;
}

/**
 * Which review to ask about: the sketch's key and the session the review row names now (its way back, from Creative's latest
 * answer). Null with no key, or no review row with a way back to say it on.
 */
export function reviewLiveAt(places: readonly Pick<WherePlace, "kind" | "back">[], sketch: string | null | undefined): { sketch: string; session: string } | null {
  const back = places.find((p) => p.kind === "session")?.back;
  return sketch && back?.app === "creative" ? { sketch, session: back.params.session } : null;
}

const count = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : null);

/**
 * The count a row shows under its state, only a whole number of 1 or more: the talk's row its talk's (`here`), the review session's
 * row its review's (`review`, Live in the review too); no other row.
 */
export function liveOn(p: Pick<WherePlace, "kind">, here: unknown, review?: unknown): number | null {
  return p.kind === "talk" ? count(here) : p.kind === "session" ? count(review) : null;
}

const isSketchNote = (n: HomeNote): boolean => { const k = noteOf(n.key); return !!k && isSketchNoteId(k.id); };

/** The place a note came back from: the review session (Creative), the sketch (its own note), else the board. */
export const placeOfNote = (n: HomeNote): WhereKind => (n.from === "creative" ? "session" : isSketchNote(n) ? "sketch" : "board");

/** The notes per place: the board's (not the sketch's own), the session's, and the sketch's. */
export function notesPerPlace(notes: readonly HomeNote[]): Record<WhereKind, number> {
  const out: Record<WhereKind, number> = { board: 0, session: 0, talk: 0, sketch: 0 };
  for (const n of notes) out[placeOfNote(n)]++;
  return out;
}

/** Notes from one place: a row's count opens the list showing these only (view state, never kept). */
export interface NotesFrom { kind: WhereKind; name: string }
/** The notes that came back from that one place, in the list's order. */
export const notesFrom = (notes: readonly HomeNote[], kind: WhereKind): HomeNote[] => notes.filter((n) => placeOfNote(n) === kind);
/** The line at the top of a list showing one place's notes: "Notes from Launch board", "Notes from the board" (the kit's rule for a name Builder gave). */
export const notesFromLine = (name: string): string => `Notes from ${trailPlaceInSentence(name)}`;
/** The link that clears it. */
export const SHOW_ALL_NOTES = "Show all notes";
/** The row's count, read out: "3 notes from Launch board", "3 notes from the review session". */
export const notesFromLabel = (count: number, name: string): string => `${count === 1 ? "1 note" : `${count} notes`} from ${trailPlaceInSentence(name)}`;

/**
 * A row's state split around its notes count, so the count can be a quiet link: "Sent an older version" and "3 notes". No count
 * part when the place has no notes, or its phrase does not end with them.
 */
export function stateParts(p: Pick<WherePlace, "state" | "notes">): { lead: string; count: string | null } {
  const count = p.notes > 0 ? noteCount(Array.from({ length: p.notes })) : null;
  if (!count || !p.state.endsWith(count)) return { lead: p.state, count: null };
  return { lead: p.state.slice(0, -count.length).replace(/ · $/, ""), count };
}

/** The questions still waiting for a first answer, per place they went to. */
export function waitingPerPlace(questions: readonly AskedQuestion[], notes: readonly HomeNote[]): Record<WhereKind, number> {
  const out: Record<WhereKind, number> = { board: 0, session: 0, talk: 0, sketch: 0 };
  for (const q of waitingQuestions(questions, notes)) out[askedTo(q) === "canvas" ? "board" : "session"]++;
  return out;
}

/**
 * A sent place's state: whether it shows this version (only when this device sent it, so there is something to compare), then the
 * notes from there, else the questions waiting there. Two short items at most.
 */
export function sentState(s: Pick<WhereSent, "sent" | "behind">, notes: number, waiting: number): string {
  const extra = notes > 0 ? noteCount(Array.from({ length: notes })) : waiting > 0 ? waitingWords(waiting) : null;
  const version = s.behind ? SHOWS_OLDER : s.sent ? SHOWS_THIS : extra ? null : SENT_HERE;
  return [version, extra].filter(Boolean).join(" · ");
}

/** The places Builder knows for this app, in their order; none when it knows of none. */
export function wherePlaces(i: WhereInput): WherePlace[] {
  const notes = notesPerPlace(i.notes);
  const waiting = waitingPerPlace(i.questions, i.notes);
  const out: WherePlace[] = [];
  const sent = (kind: "board" | "session", s: WhereSent, fallback: string) => {
    if (!s.sent && !s.behind && !s.answer) return;
    const app = WHERE_APP[kind];
    const back = s.answer ? readBack(app, s.answer.place.back) : undefined;
    const name = s.answer?.place.title.trim() || fallback;
    out.push({
      kind, app, name, state: sentState(s, notes[kind], waiting[kind]),
      action: s.behind ? "update" : back ? "open" : null, ...(back ? { back } : {}), notes: notes[kind], waiting: waiting[kind],
    });
  };
  sent("board", i.board, BOARD_NAME);
  sent("session", i.session, SESSION_NAME);
  // The talk: its cards stay in Creative (they are the board's talk, not the app's notes), so it has no count of notes.
  if (i.talk) {
    const back = i.talk.back;
    out.push({ kind: "talk", app: "creative", name: TALK_NAME, state: talkState(i.talk), action: back ? "open" : null, ...(back ? { back } : {}), notes: 0, waiting: 0 });
  }
  if (i.sketch) {
    const back: Back | undefined = i.sketch.back ? { app: "canvas", params: i.sketch.back } : undefined;
    const n = notes.sketch;
    out.push({
      kind: "sketch", app: "canvas", name: i.sketch.title, state: n > 0 ? `${SKETCHED_HERE} · ${noteCount(Array.from({ length: n }))}` : SKETCHED_HERE,
      action: back ? "open" : null, ...(back ? { back } : {}), notes: n, waiting: 0,
    });
  }
  return out;
}

/** The place in Keeping the board and session in step's words, for its Update. */
export const inStepPlace = (kind: WhereKind): InStepTo | null => (kind === "board" ? "canvas" : kind === "session" ? "creative" : null);

const APP_NAME: Readonly<Record<WorkFeedbackApp, string>> = { canvas: "Canvas", creative: "Creative" };

/**
 * The row's action, on screen ("Update", "Open") and read out ("Update the board", "Open Launch board in Canvas"). A name Builder gave
 * a place it knows no name for reads lower-case in the sentence ("Open the board in Canvas"); a place's own name keeps its case.
 */
export function actionWords(p: Pick<WherePlace, "kind" | "app" | "name" | "action">): { text: string; label: string } | null {
  if (p.action === "update") {
    const to = inStepPlace(p.kind);
    return to ? { text: "Update", label: updateLabel([to]) } : null;
  }
  if (p.action === "open") return { text: OPEN_WORDS, label: p.kind === "talk" ? TALK_OPEN_LABEL : `Open ${trailPlaceInSentence(p.name)} in ${APP_NAME[p.app]}` };
  return null;
}

/**
 * What a row's own Update did, said in that row: "Updated" or a refusal, from that place's answer; with no answer, the strip's and
 * the kit's "Canvas board not confirmed" / "Creative review not confirmed" (Say only what was confirmed).
 */
export function rowUpdated(kind: WhereKind, r: WorkBoardUpdate): { text: string; ok: boolean } {
  const app = APP_NAME[WHERE_APP[kind]];
  if (r.state === "updated") return { text: "Updated", ok: true };
  if (r.state === "refused") return { text: kind === "session" ? `${app} couldn't tell the review session` : `${app} couldn't update the board`, ok: false };
  return { text: kind === "session" ? SESSION_ABSENT_WORDS : ABSENT_WORDS, ok: false };
}

/** The Update's words while it is on its way: "Updating…", read out "Updating the board". */
export const UPDATING_WORDS = "Updating…";
export const updatingLabel = (label: string): string => label.replace(/^Update\b/, "Updating");

// ------------------------------------------------------------------ the story so far (docs/design/trail.md "The story so far")

/** One step of how the app got here: the kit's step, with Builder's re-checked way back in place of a press. */
export interface AppStoryStep {
  key: string;
  app: TrailApp;
  text: string;
  note?: string;
  at?: number;
  rank: number;
  live?: boolean;
  open: { label: string; back: Back } | null;
}

export interface AppStoryInput {
  /** The trail the app came with, as Builder keeps it on this device (oldest first; the sender is the last stop). */
  trail?: readonly TrailStop[] | null;
  /** The sketch the app was made from, kept on this device. */
  sketch?: SketchRecord | null;
  /** The rows of Where this app is now (`wherePlaces`): the board, the review session and the talk are steps too. */
  places: readonly WherePlace[];
  /** Who is in the talk and in the sketch's review now, as Creative counted them (`liveOn`); nothing for none or no answer. */
  live?: { talk?: unknown; review?: unknown };
  /**
   * When this device sent the app to the board (`canvas`) and the review session (`creative`), and the Updates there that place
   * confirmed (core/inStep.ts, kept with what was sent); nothing for a place this device never sent to, or an older book.
   */
  sent?: Partial<Record<InStepTo, SentTimes>> | null;
}

/** The steps' words for what Builder did or was told. */
export const STORY_TALK = "Talk about the differences started in Creative";
export const STORY_REVIEW = "Sketch sent to Creative for review";
/** A confirmed Update: "Updated Launch board in Canvas", "Updated the review session in Creative" (the row's own "Updated"). */
export const storyUpdated = (name: string, app: WorkFeedbackApp): string => `Updated ${trailPlaceInSentence(name)} in ${APP_NAME[app]}`;

const openTo = (back: Back | undefined, label: string): AppStoryStep["open"] => (back ? { label, back } : null);
const storyTime = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined);

/**
 * How the app got here, newest first, from what Builder already reads: each stop of the trail it came with (the time the work left
 * that place is the stop's own), said as the hand-off it was ("Sent from Launch board to Builder"; "Sketch sent from Launch board to
 * Builder" for the app's sketch), the review the sketch had in Creative before it was built (no time: Builder was only told), and
 * the places of Where this app is: the board it was put on and the review session it was sent to (dated when this device sent the
 * app there), each Update there that place confirmed ("Updated Launch board in Canvas", dated by its answer), and the talk about the
 * differences (in Creative's words only while Creative confirms it: "Creative review not confirmed" otherwise, as the row; untimed,
 * since Canvas started it and Builder only heard of it later). On top, who is in the talk or the review now, only when Creative
 * counted 1 or more. No time is invented: a step whose record has none (a place another device sent to, an older book) has none and
 * follows the trail in the story's own order. Each step with a way back opens it, re-checked, as the rows do.
 */
export function appStory(i: AppStoryInput): AppStoryStep[] {
  const trail = i.trail ?? [];
  const steps: AppStoryStep[] = [];
  const sender = trail.at(-1);
  const sketchStop = i.sketch && sender?.from === "canvas" ? sender : null;
  trail.forEach((stop, n) => {
    const name = trailPlaceInSentence(stop.title);
    const next = trail[n + 1]?.from ?? "builder";
    const back = stop.from === "builder" ? undefined : readBack(stop.from, stop.back);
    steps.push({
      key: `stop:${n}`, app: stop.from, text: stop === sketchStop ? `Sketch sent from ${name} to Builder` : `Sent from ${name} to ${TRAIL_APP_NAME[next]}`,
      at: stop.at, rank: n, open: openTo(back, `Open ${name} in ${TRAIL_APP_NAME[stop.from]}`),
    });
  });
  // An app made from a sketch with no trail kept: the sketch's own hand-off, dated as Builder kept it.
  let sketchRank = trail.length - 1;
  if (i.sketch && !sketchStop) {
    const back: Back | undefined = i.sketch.back ? { app: "canvas", params: i.sketch.back } : undefined;
    const at = storyTime(i.sketch.at);
    sketchRank = trail.length;
    steps.push({
      key: "sketch", app: "canvas", text: `Sketch sent from ${trailPlaceInSentence(i.sketch.title)} to Builder`, rank: sketchRank, ...(at === undefined ? {} : { at }),
      open: openTo(back, `Open ${trailPlaceInSentence(i.sketch.title)} in Canvas`),
    });
  }
  // The sketch was reviewed before it was built: just before it came here.
  if (i.sketch?.review) steps.push({ key: "review", app: "creative", text: STORY_REVIEW, rank: sketchRank - 0.5, open: null });
  const after = Math.max(trail.length, sketchRank + 1);
  const place = (kind: WhereKind) => i.places.find((p) => p.kind === kind);
  const board = place("board"), session = place("session"), talk = place("talk");
  // A place this device sent the app to: dated by that send, then each Update it confirmed since, after it in the story.
  const sentSteps = (p: WherePlace | undefined, to: InStepTo, key: string, text: (name: string) => string, rank: number) => {
    if (!p) return;
    const t = i.sent?.[to], at = storyTime(t?.sentAt), name = trailPlaceInSentence(p.name);
    const open = openTo(p.back, `Open ${name} in ${APP_NAME[p.app]}`);
    steps.push({ key, app: p.app, text: text(name), rank, ...(at === undefined ? {} : { at }), open });
    (t?.updatedAt ?? []).forEach((u, n) => {
      const when = storyTime(u);
      if (when !== undefined) steps.push({ key: `${key}:updated:${n}`, app: p.app, text: storyUpdated(p.name, p.app), rank: rank + 0.5, at: when, open });
    });
  };
  sentSteps(board, "canvas", "board", (name) => `Put on ${name}`, after);
  sentSteps(session, "creative", "session", (name) => `Sent to ${name} in Creative`, after + 1);
  if (talk) {
    steps.push({
      key: "talk", app: "creative", text: STORY_TALK, rank: after + 2, ...(talk.state === TALK_NOT_CONFIRMED ? { note: TALK_NOT_CONFIRMED } : {}),
      open: openTo(talk.back, TALK_OPEN_LABEL),
    });
  }
  const talkLive = talk ? liveOn(talk, i.live?.talk) : null;
  const reviewLive = talkLive === null && session ? liveOn(session, null, i.live?.review) : null;
  if (talk && talkLive !== null) {
    steps.push({ key: "live", app: "creative", text: trailLiveHere(talkLive), note: TALK_NAME, rank: after + 3, live: true, open: openTo(talk.back, TALK_OPEN_LABEL) });
  } else if (session && reviewLive !== null) {
    steps.push({
      key: "live", app: "creative", text: trailLiveHere(reviewLive), note: session.name, rank: after + 3, live: true,
      open: openTo(session.back, `Open ${trailPlaceInSentence(session.name)} in Creative`),
    });
  }
  return trailStoryOrder(steps);
}
