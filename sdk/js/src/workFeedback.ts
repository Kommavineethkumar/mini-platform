// `work.feedback` v1 (docs/design/trail.md, "Feedback comes home"): the notes people left on work a Builder app sent out, so they
// can come back to that app. A frame link (docs/INTEGRATION.md), relayed by the shell: Canvas answers with the comments on the
// frames a "Send to… › Put on a board" put down, Creative with the cards of the review session a "Get feedback in a session"
// started. The one call, `notes`, takes the Builder project the hand-off's `back` named; the provider finds what it recorded
// from that project (Trail's book on its own device) and reads its own storage, without joining a room (no presence).
//
// The shell binds a consumer to one provider per link id, so each providing app has its own id with the same shape:
// `work.feedback.canvas` (Canvas) and `work.feedback.creative` (Creative). Builder only asks.
//
// 1.1 ("Closing the loop") adds a second call, `answered` with `{ project, id, done }`: Builder's Done on a note travels back,
// and the provider marks that comment or card "Changed in Builder" where everyone there can see it (done: false takes the mark
// off). The answer is `{ ok }` and nothing else. A note that carries the mark comes back with `answered: true`. A 1.0 provider
// does not know the call and answers nothing, which Builder reads as not marked: its own Done still holds.
//
// 1.2 ("Keeping the board in step") adds `update` with `{ project, outline }`: the app as it is now in Builder (its name and its
// headings, buttons and fields, as "Put on a board" sends them), so the board that shows an older version can catch up. Canvas
// adds the new parts, dims the ones no longer in the app and never deletes anything. The answer is `{ ok, added, gone }`, counts
// only. A provider that serves it says so with the feature `update`; a 1.0 or 1.1 provider answers nothing, which Builder reads
// as "not open". Canvas serves it for the board; Creative ("What changed, in the session") for the newest review session started
// from that app, which gets one card written by no person, "What changed in <app>", with the same args and the same answer.
//
// 1.3 ("Ask the session") adds `ask` with exactly `{ project, question }`: one line of at most 140 characters that the person
// building the app puts to its review session. Creative only (feature `ask`): it adds the question as a card written by no
// person in the newest review session started from that app and answers `{ ok, id }`, `id` an opaque hash of that card. The
// cards people put right under it (or stack on it) come back from `notes` with `answers: <that id>`; the question card itself
// is not a note. A provider without the feature is never asked, so an older Creative simply has no field in Builder.
// "Ask the board" serves the same call on `work.feedback.canvas` (feature `ask`): Canvas pins the question as a comment thread
// from Builder (no person) on the newest arrival from that app, and the replies in that thread come back with `answers`.
//
// 1.4 ("A sketch of the screen") lets `update` carry one more optional key, `screen`: the app's parts in page order, each
// exactly `{ k, t }` (`k` "heading", "button" or "field", `t` its words, at most 60 characters), at most 40. Canvas, which draws
// a Builder app as a sketch of its screen, says so with the feature `screen` and keeps the sketch in page order with it; so does
// Creative, which keeps the screen with the review session for its small sketch of the app ("The screen in the session"). A
// consumer sends `screen` only to a provider that says `screen`; a provider without it refuses a call that carries it.
//
// 1.5 ("The sketch knows its app") adds `made` with exactly `{ frame, board?, project, name }`: a screen drawn on a board went to
// Builder with "Make an app from this", and Builder made an app from it; this says which frame became which app (the frame as the
// hand-off's way back named it, the board only for a copy board, and the app's name, words only). Canvas only (feature `made`):
// it checks the frame is on that board and is a frame, keeps it on this device as that app's sketch (so Update keeps it in step
// and its comments come home), and answers `{ ok }` and nothing else. A provider without the feature is never asked.
// Creative serves `made` too (1.5, "The review follows the sketch into the app"), with its own args, exactly
// `{ sketchKey, project, name, screen? }`: the frame was first reviewed in a Creative session ("Start a session about this", which
// carried a random `sketchKey`), and the app made from it now takes that session as its review session. Creative finds the
// session on its device by the key, keeps the app (its name and screen) in it, and answers `{ ok }`. Only words travel.
//
// 1.6 ("How the talk is going") adds `talk` with exactly `{ key }`, Creative only (feature `talk`): the random key Canvas gave a
// "Talk it over" hand-off (Pick the talk up again). Creative answers from this device's record of which session that key started:
// `{ ok: true, started: false }` when none was started or it is no longer listed in this workspace, else `{ ok: true, started:
// true }` with, when it could read the session, `cards` and `done`: how many of the session's cards people wrote about a part of
// the screen there are, and how many of those are done. Counts only: no words, names, ids, votes or people. `{ ok: false }` when it
// cannot tell. Canvas asks only a Creative that says `talk`; an older one leaves Canvas as it was.
//
// 1.7 ("The board knows the session") adds `boards` with exactly `{ session }`, Canvas only (feature `boards`): the id of a Creative
// session, as Canvas already keeps it with what a "Put on a board" from that session put down (Trail's book). Canvas answers
// `{ ok: true, boards: [{ name, older?, back }] }` for the boards on this device that show that session's cards, at most 8: each
// board's name in words (at most 120), `older` when Canvas could tell whether the session has cards the board does not
// (true: an older version is on the board; left out when it cannot tell), and the board's way back (a Canvas link, as `notes`'
// place carries one), which Creative reads again by its own rule. Nothing else: no names of people, card words, ids of people or
// votes. `{ ok: false }` when it cannot tell. Creative asks only a Canvas that says `boards`; an older one leaves Creative as it was.
//
// 1.8 ("The talk in Where this app is") lets Builder find and open a talk about the frame its app was made from, in two strict
// additions. On Canvas, `talk-key` with exactly `{ project }` (feature `talk-key`): Canvas answers the key of the newest "Talk it over"
// this device sent about a frame it keeps as that app's sketch (The sketch knows its app), `{ ok: true, key }`, or `{ ok: true }`
// when there is none; `{ ok: false }` when it cannot tell. Only the talk's opaque key travels. On Creative, `talk` may carry
// `back: true` (feature `talk-back`): exactly `{ key, back: true }`, and a started talk's answer then also carries `back`, the
// session's way back (words only, as `notes`' place carries one), which Builder reads again by its own rule before it opens
// anything. A consumer sends `back` only to a Creative that says `talk-back`, and a reply carries `back` only when it was asked for,
// so a 1.6 consumer (Canvas) reads exactly what it read before.
//
// 1.9 ("The talk finds its board everywhere") adds `talk-board` with exactly `{ key }`, Canvas only (feature `talk-board`): the
// opaque key of a "Talk it over", as Creative's list of sessions carries it beside the talk's session. Canvas answers which board it
// can read here holds a frame carrying that key (The talk travels with the board): `{ ok: true, board: { name, back } }`, the board's
// name in words (at most 120) and Canvas's own way back to the frame (words only, as `boards` gives one), `{ ok: true }` when no
// board it can read holds it, `{ ok: false }` when it cannot tell. Nothing else: no frame contents, card words, people or ids beyond
// what the way back carries. Creative asks only a Canvas that says `talk-board`, and reads the way back again by its own rule.
//
// 1.10 ("Live across apps") adds `talk-live` with exactly `{ key }`, Creative only (feature `talk-live`): the same opaque talk key.
// Creative answers how many people are in that talk's session right now, `{ ok: true, here }`, a whole number from 0 to 999, read
// only from the presence of a session room this Creative already has open (it never opens a room to look, which would put the person
// in it), or `{ ok: true }` when it cannot see who is there (the session is not open here, not live, or there is no such session).
// `{ ok: false }` when it cannot tell at all. A count and nothing else: no names, ids, colours, cursors, cards or votes. It is a
// call of its own, not part of `talk`, because the asker repeats it while its mark is on screen, and `talk` opens the session's room
// to count cards; `talk-live` only looks at what is already open, so asking it again is cheap. Creative asks nobody for it, and a
// consumer asks only a Creative that says `talk-live`. Missing `here` never means nobody is there: it means Creative cannot see.
//
// 1.11 ("Live in the review too") adds `review-live`, Creative only (feature `review-live`): the same count for the review a sketch
// was sent to before it was built, asked by the sketch's key (the 16-letter key Canvas sent with the sketch and Builder keeps with
// the app, 1.5's `made`). Exactly `{ sketch }` (Canvas: the review of its frame's sketch), or exactly `{ sketch, session }` (Builder:
// its review row names the newest session from the app, which is the sketch's review only until the app gets another; with
// `session`, Creative counts only when the sketch's review is that session, else `{ ok: true }`). The answer is `talk-live`'s, read
// by the same parser. A call of its own rather than `talk-live` with another shape, because the two keys name different things (a
// talk, a sketch) found in different records, and a Creative that knows one need not know the other: each has its feature.
//
// 1.12 ("The board comes back") adds `board` with exactly `{ session }`, Canvas only (feature `board`): the same session id. Canvas
// answers `{ ok: true, notes: [{ id, text, lane, at }] }`: the sticky notes in the frames the newest "Put on a board" from that
// session put down on the board Creative would open (the shared board, or a copy open here), each its words (one line, without
// the label word and vote count the hand-off wrote), the name of the frame it sits in, when it was last written and an opaque id
// that is the same for the same sticky every time; the most recently written first, at most 120, the whole answer within the
// link's 8 KB. Creative compares them with its own cards: a sticky whose words no card has was added on the board, a card's
// words in another lane's frame were moved there. Nothing else: no names of people, ids of people, cursors, comments or votes.
// `{ ok: false }` when Canvas cannot tell. Creative asks only a Canvas that says `board`; an older one leaves Creative as it was.
//
//   // a provider (Canvas), only while its own Trail lab is on
//   const served = serveWorkFeedback(mini.link, "canvas", (project) => notesFor(project));
//
//   // the consumer (Builder), only while the app's working screen is on screen
//   const source = workFeedbackSource(mini.link);
//   const back = await source.ask("p1");     // { canvas: WorkFeedback | null, creative: WorkFeedback | null }
//   const ok = await source.answer("p1", "canvas", note.id, true);  // marked there, or false
//   source.rest();
//
// What leaves the provider is text: each note's words, the label of the part it is on, when, and whether it was resolved; and
// one place (a title and a way back). Never a name, a person's id, a vote, a count of votes or anything a veil hides. The
// parsers are the boundary (INTEGRATION rule 4): they never throw and drop what cannot be trusted.
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";

export const WORK_FEEDBACK_VERSION = "1.12.0";
export const WORK_FEEDBACK_RANGE = "^1.0.0";
/** The link each providing app serves. */
export const WORK_FEEDBACK_LINKS = { canvas: "work.feedback.canvas", creative: "work.feedback.creative" } as const;
export type WorkFeedbackApp = keyof typeof WORK_FEEDBACK_LINKS;
export const WORK_FEEDBACK_APPS: readonly WorkFeedbackApp[] = ["canvas", "creative"];
/** The call that reads what came back. */
export const WORK_FEEDBACK_CALL = "notes";
/** 1.1: the call that says a note was dealt with in Builder (or, with done: false, that it was not after all). */
export const WORK_FEEDBACK_ANSWER_CALL = "answered";
/** The feature a 1.1 provider that marks notes says it has. */
export const WORK_FEEDBACK_ANSWER_FEATURE = "answered";
/** 1.2: the call that brings a board (Canvas) or a review session (Creative) up to date with the app as it is now. */
export const WORK_FEEDBACK_UPDATE_CALL = "update";
/** The feature a 1.2 provider that serves `update` says it has. */
export const WORK_FEEDBACK_UPDATE_FEATURE = "update";
/** 1.3: the call that puts one question to the review session (Creative) or the board (Canvas). */
export const WORK_FEEDBACK_ASK_CALL = "ask";
/** The feature a 1.3 provider that takes questions says it has. */
export const WORK_FEEDBACK_ASK_FEATURE = "ask";
/** 1.4: the feature a provider whose `update` takes the app's parts in page order (`screen`) says it has. */
export const WORK_FEEDBACK_SCREEN_FEATURE = "screen";
/** 1.5: the call that says which frame on a board became which Builder app (Canvas). */
export const WORK_FEEDBACK_MADE_CALL = "made";
/** The feature a 1.5 provider that takes `made` says it has. */
export const WORK_FEEDBACK_MADE_FEATURE = "made";
/** The longest question, in characters: one line, a sentence. */
export const WORK_QUESTION_MAX = 140;
/** How often a consumer asks while the app's working screen is on screen and focused. */
export const WORK_FEEDBACK_POLL_MS = 60_000;
/** How long one ask may take (the shell answers a provider's command within the same time). */
export const WORK_FEEDBACK_TIMEOUT_MS = 2500;
/**
 * What one answer may hold: at most 50 notes of 500 characters, a part's label of 80, a place's title of 120, and the whole
 * answer within the link's state size (`LINK_LIMITS.stateChars`, 8 KB of JSON): the newest notes that fit are kept.
 */
export const WORK_FEEDBACK_LIMITS = { notes: 50, text: 500, part: 80, title: 120, id: 64, answerChars: LINK_LIMITS.stateChars } as const;

/** A Builder project id, as Builder's `projectParam` takes it. */
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const NOTE_ID = /^[A-Za-z0-9._:-]{1,64}$/;

export interface FeedbackNote {
  /** Opaque and stable for the same note: never an entry id or a person's id. */
  id: string;
  text: string;
  /** The label of the part the note is on (a frame's or a sticky's words), when there is one. */
  part?: string;
  /** When it was written (ms). */
  at: number;
  /** Closed where it was written (a resolved thread). */
  resolved?: boolean;
  /** 1.1: marked "Changed in Builder" where it was written, from this or another device. */
  answered?: boolean;
  /** 1.3: the note answers the question with this id (as `ask` gave it). */
  answers?: string;
}
export interface FeedbackPlace { title: string; back: Record<string, unknown> }
export interface WorkFeedback { notes: FeedbackNote[]; place: FeedbackPlace }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The call's args, as a provider reads them: `{ project }`, a Builder project id. Null otherwise. */
export function parseWorkFeedbackAsk(args: unknown): string | null {
  const p = rec(args)?.project;
  return typeof p === "string" && PROJECT.test(p) ? p : null;
}

/** What `answered` carries: the Builder project, the note's opaque id, and whether it is done (false takes the mark back). */
export interface FeedbackAnswer { project: string; id: string; done: boolean }

/**
 * The `answered` call's args, as a provider reads them: exactly `{ project, id, done }`, a Builder project id, a note id as
 * `notes` gives them and a boolean. Null otherwise; never throws.
 */
export function parseWorkFeedbackAnswer(args: unknown): FeedbackAnswer | null {
  const o = rec(args);
  if (!o || Object.keys(o).length !== 3) return null;
  const { project, id, done } = o;
  if (typeof project !== "string" || !PROJECT.test(project) || typeof id !== "string" || !NOTE_ID.test(id) || typeof done !== "boolean") return null;
  return { project, id, done };
}

/** A provider's reply to `answered`, as the consumer reads it: true only for `{ ok: true }`. */
export const parseWorkFeedbackAnswered = (v: unknown): boolean => rec(v)?.ok === true;

/** One note, read strictly: unknown keys dropped, words on one line and cut to size. Null when it cannot be used. */
export function readFeedbackNote(v: unknown): FeedbackNote | null {
  const o = rec(v);
  if (!o || typeof o.id !== "string" || !NOTE_ID.test(o.id) || typeof o.text !== "string") return null;
  const text = cut(line(o.text), WORK_FEEDBACK_LIMITS.text);
  if (!text || typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < 0) return null;
  const part = typeof o.part === "string" ? cut(line(o.part), WORK_FEEDBACK_LIMITS.part) : "";
  return {
    id: o.id, text, ...(part ? { part } : {}), at: Math.round(o.at),
    ...(o.resolved === true ? { resolved: true } : {}), ...(o.answered === true ? { answered: true } : {}),
    ...(typeof o.answers === "string" && NOTE_ID.test(o.answers) ? { answers: o.answers } : {}),
  };
}

/**
 * An answer's notes, newest first, at most `WORK_FEEDBACK_LIMITS.notes`, each id once, and only as many as fit in the answer's
 * size with the place beside them.
 */
export function fitFeedback(notes: readonly FeedbackNote[], place: FeedbackPlace): WorkFeedback {
  const seen = new Set<string>();
  const sorted = [...notes].sort((a, b) => b.at - a.at).filter((n) => !seen.has(n.id) && seen.add(n.id)).slice(0, WORK_FEEDBACK_LIMITS.notes);
  const kept: FeedbackNote[] = [];
  let size = jsonLen({ notes: [], place });
  for (const n of sorted) {
    const add = jsonLen(n) + 1;
    if (size + add > WORK_FEEDBACK_LIMITS.answerChars) break;
    size += add;
    kept.push(n);
  }
  return { notes: kept, place };
}

/** A provider's answer, as a consumer reads it. Never throws; anything it cannot trust is null (nothing came back). */
export function parseWorkFeedback(v: unknown): WorkFeedback | null {
  const o = rec(v);
  const p = rec(o?.place);
  if (!o || !p || !Array.isArray(o.notes) || jsonLen(o) > WORK_FEEDBACK_LIMITS.answerChars) return null;
  const title = typeof p.title === "string" ? cut(line(p.title), WORK_FEEDBACK_LIMITS.title) : "";
  const back = rec(p.back);
  if (!title || !back || jsonLen(back) > LINK_LIMITS.callArgsChars) return null;
  const notes = o.notes.slice(0, WORK_FEEDBACK_LIMITS.notes * 2).map(readFeedbackNote).filter((n): n is FeedbackNote => n !== null);
  return fitFeedback(notes, { title, back: { ...back } });
}

/**
 * A short, stable, opaque id for a note, from what the provider keys it by (a thread's or a card's entry id, with the place):
 * so the consumer can tick a note off without learning the provider's ids.
 */
export function feedbackNoteId(...parts: readonly string[]): string {
  // Two FNV-1a passes with different seeds: 16 hex digits, enough to tell a place's notes apart.
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (const s of parts) for (let i = 0; i <= s.length; i++) { h ^= i < s.length ? s.charCodeAt(i) : 0x1f; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  };
  return `n${fnv(0x811c9dc5)}${fnv(0x2f6b1a3d)}`;
}

// ------------------------------------------------------------------ 1.2: keeping the board in step

/**
 * What `update` may carry: the app's name (120 characters, as the hand-off's title), at most 8 groups ("Headings", "Buttons",
 * "Fields") named in 80 characters, 40 items a group (as the hand-off), each item's words on one line and cut to 120, and the
 * whole call within the link's call size (`LINK_LIMITS.callArgsChars`).
 */
export const WORK_OUTLINE_LIMITS = { title: 120, groups: 8, groupTitle: 80, items: 40, item: 120, argsChars: LINK_LIMITS.callArgsChars } as const;
/** The most a provider may say it added or dimmed: more than a board takes from one hand-off is not believed. */
const COUNT_MAX = 1000;

/** The app as it is now: its name and its parts by group, in the order they appear. Text only. */
export interface WorkOutline { title: string; groups: { title: string; items: string[] }[] }
/** What `update` carries; 1.4: with the app's parts in page order when the provider says `screen`. */
export interface WorkOutlineUpdate { project: string; outline: WorkOutline; screen?: WorkScreen }
/** What a provider did: how many parts it added (or brought back) and how many it marked as no longer in the app. */
export interface WorkUpdateCounts { added: number; gone: number }

const exactly = (o: Record<string, unknown>, keys: readonly string[]) => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => own.includes(k));
};

/** An outline, read strictly: exactly `{ title, groups }`, each group exactly `{ title, items }`, words cut. Null otherwise. */
export function parseWorkOutline(v: unknown): WorkOutline | null {
  try {
    const o = rec(v);
    if (!o || !exactly(o, ["title", "groups"]) || typeof o.title !== "string" || !Array.isArray(o.groups)) return null;
    const title = cut(line(o.title), WORK_OUTLINE_LIMITS.title);
    if (!title || o.groups.length > WORK_OUTLINE_LIMITS.groups) return null;
    const groups: WorkOutline["groups"] = [];
    for (const raw of o.groups) {
      const g = rec(raw);
      if (!g || !exactly(g, ["title", "items"]) || typeof g.title !== "string" || !Array.isArray(g.items)) return null;
      if (g.items.length > WORK_OUTLINE_LIMITS.items || !g.items.every((i) => typeof i === "string")) return null;
      const gt = cut(line(g.title), WORK_OUTLINE_LIMITS.groupTitle);
      if (!gt || groups.some((x) => x.title === gt)) return null;
      groups.push({ title: gt, items: (g.items as string[]).map((i) => cut(line(i), WORK_OUTLINE_LIMITS.item)).filter((i) => i !== "") });
    }
    return { title, groups };
  } catch {
    return null;
  }
}

/**
 * The `update` call's args, as a provider reads them: exactly `{ project, outline }`, or (1.4) `{ project, outline, screen }`
 * with a screen `parseWorkScreenStrict` takes, within the call size. Null otherwise.
 */
export function parseWorkFeedbackUpdate(args: unknown): WorkOutlineUpdate | null {
  const o = rec(args);
  if (!o || !(exactly(o, ["project", "outline"]) || exactly(o, ["project", "outline", "screen"])) || jsonLen(o) > WORK_OUTLINE_LIMITS.argsChars) return null;
  const { project } = o;
  if (typeof project !== "string" || !PROJECT.test(project)) return null;
  const outline = parseWorkOutline(o.outline);
  if (!outline) return null;
  if (!("screen" in o)) return { project, outline };
  const screen = parseWorkScreenStrict(o.screen);
  return screen ? { project, outline, screen } : null;
}

// ------------------------------------------------------------------ 1.4: a sketch of the screen

/** The kinds of part a screen sketch knows: what Builder's `partsOf` finds. */
export const WORK_SCREEN_KINDS = ["heading", "button", "field"] as const;
export type WorkScreenKind = (typeof WORK_SCREEN_KINDS)[number];
/** One part of the app's screen: its kind and its words. */
export interface WorkScreenPart { k: WorkScreenKind; t: string }
/** The app's parts in page order. */
export type WorkScreen = WorkScreenPart[];
/** At most 40 parts, each part's words at most 60 characters (as Builder's `partsOf` cuts them). */
export const WORK_SCREEN_LIMITS = { parts: 40, text: 60 } as const;

const screenKind = (k: unknown): k is WorkScreenKind => typeof k === "string" && (WORK_SCREEN_KINDS as readonly string[]).includes(k);
/** One part, read strictly: exactly `{ k, t }`, a known kind and words on one line, cut to fit. Null otherwise. */
function readScreenPart(v: unknown): WorkScreenPart | null {
  const o = rec(v);
  if (!o || !exactly(o, ["k", "t"]) || !screenKind(o.k) || typeof o.t !== "string") return null;
  const t = cut(line(o.t), WORK_SCREEN_LIMITS.text);
  return t ? { k: o.k, t } : null;
}

/**
 * A screen as a hand-off carries it, read gently: a list, of which a part that cannot be read is left out (any key but `k` and
 * `t`, an unknown kind, no words) and the rest cut to the limits, in their order. Null for anything but a list, or when no part
 * is left. Never throws.
 */
export function readWorkScreen(v: unknown): WorkScreen | null {
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, WORK_SCREEN_LIMITS.parts * 4).map(readScreenPart).filter((p): p is WorkScreenPart => p !== null).slice(0, WORK_SCREEN_LIMITS.parts);
  return out.length ? out : null;
}

/**
 * A screen as `update` carries it, read strictly: a list of 1 to 40 parts, each exactly `{ k, t }` with a known kind and words
 * (cut to 60 characters). Null otherwise, so the whole call is refused rather than a board changed from half a screen.
 */
export function parseWorkScreenStrict(v: unknown): WorkScreen | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > WORK_SCREEN_LIMITS.parts) return null;
  const out = v.map(readScreenPart);
  return out.every((p): p is WorkScreenPart => p !== null) ? out : null;
}

/**
 * What a consumer sends in one `update` with a screen, cut so the call fits the link with any project id: the outline as
 * `fitWorkOutline` makes it and the screen's words cut shorter step by step, down to 16 characters (a provider matches a cut
 * part by its start); when that still does not fit, the outline's words are cut shorter too, down to 16. When even that does
 * not fit, or there is no screen, the outline goes alone, rather than with half a screen. Pure and stable.
 */
export function fitWorkUpdate(outline: WorkOutline, screen: readonly WorkScreenPart[] | null | undefined): { outline: WorkOutline; screen?: WorkScreen } {
  const fitted = fitWorkOutline(outline);
  const parts = (screen ?? []).slice(0, WORK_SCREEN_LIMITS.parts).flatMap((p) => {
    const t = p && screenKind(p.k) && typeof p.t === "string" ? cut(line(p.t), WORK_SCREEN_LIMITS.text) : "";
    return t ? [{ k: p.k, t }] : [];
  });
  if (!parts.length) return { outline: fitted };
  const fits = (o: WorkOutline, x: WorkScreen) => jsonLen({ project: "p".repeat(80), outline: o, screen: x }) <= WORK_OUTLINE_LIMITS.argsChars;
  const steps = [WORK_SCREEN_LIMITS.text, 48, 40, 32, 24, 16];
  for (const o of [fitted, ...[48, 40, 32, 24, 16].map((max) => ({ title: fitted.title, groups: fitted.groups.map((g) => ({ title: g.title, items: g.items.map((i) => cut(i, max)) })) }))]) {
    for (const max of steps) {
      const out = parts.map((p) => ({ k: p.k, t: cut(p.t, max) }));
      if (fits(o, out)) return { outline: o, screen: out };
    }
  }
  return { outline: fitted };
}

/**
 * The outline a consumer sends, cut so the call fits the link with any project id: words on one line and cut to the limits;
 * when that is still too big, each item's words are cut shorter, step by step, down to 16 characters, and only then the last
 * items of the biggest group are left out. Pure and stable, so the same app always gives the same outline.
 */
export function fitWorkOutline(o: WorkOutline): WorkOutline {
  const title = cut(line(o.title), WORK_OUTLINE_LIMITS.title) || "Untitled app";
  const seen = new Set<string>();
  const groups = o.groups.slice(0, WORK_OUTLINE_LIMITS.groups).map((g) => ({
    title: cut(line(g.title), WORK_OUTLINE_LIMITS.groupTitle) || "Group",
    items: g.items.slice(0, WORK_OUTLINE_LIMITS.items).map((i) => cut(line(i), WORK_OUTLINE_LIMITS.item)).filter((i) => i !== ""),
  })).filter((g) => !seen.has(g.title) && seen.add(g.title));
  const fits = (x: WorkOutline) => jsonLen({ project: "p".repeat(80), outline: x }) <= WORK_OUTLINE_LIMITS.argsChars;
  let out: WorkOutline = { title, groups };
  for (const max of [96, 80, 64, 48, 40, 32, 24, 16]) {
    if (fits(out)) return out;
    out = { title, groups: groups.map((g) => ({ title: g.title, items: g.items.map((i) => cut(i, max)) })) };
  }
  const left = out.groups.map((g) => ({ title: g.title, items: [...g.items] }));
  while (!fits({ title, groups: left })) {
    const big = left.reduce((a, b) => (b.items.length > a.items.length ? b : a));
    if (!big.items.length) break;
    big.items.pop();
  }
  return { title, groups: left };
}

/** Whether two outlines say the same thing (same name, same groups, same items in the same order). */
export const sameWorkOutline = (a: WorkOutline | null | undefined, b: WorkOutline | null | undefined): boolean =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** What came of an `update`: done (with counts), refused by the app, or no answer (the app not open, or older). */
export type WorkBoardUpdate = { state: "updated"; added: number; gone: number } | { state: "refused" } | { state: "absent" };

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= COUNT_MAX ? v : null);

/** A provider's reply to `update`, as the consumer reads it: counts only, and anything it cannot trust is no answer. */
export function parseWorkFeedbackUpdated(v: unknown): WorkBoardUpdate {
  const o = rec(v);
  if (!o || typeof o.ok !== "boolean") return { state: "absent" };
  if (!o.ok) return { state: "refused" };
  const added = count(o.added), gone = count(o.gone);
  return added === null || gone === null ? { state: "absent" } : { state: "updated", added, gone };
}

// ------------------------------------------------------------------ 1.3: ask the session

/** What `ask` carries: a Builder project and one question. */
export interface WorkQuestion { project: string; question: string }

/**
 * A question as it may travel: one line (no line break, tab or other control character), spaces at either end dropped, not
 * empty, at most WORK_QUESTION_MAX characters. Null otherwise; never throws. Strict on purpose: nothing is cut or joined, so the
 * question people read is the one that was written.
 */
export function parseWorkQuestion(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(v)) return null;
  const q = v.trim();
  return q && q.length <= WORK_QUESTION_MAX ? q : null;
}

/** The `ask` call's args, as a provider reads them: exactly `{ project, question }`. Null otherwise; never throws. */
export function parseWorkFeedbackQuestion(args: unknown): WorkQuestion | null {
  try {
    const o = rec(args);
    if (!o || !exactly(o, ["project", "question"])) return null;
    const { project } = o;
    if (typeof project !== "string" || !PROJECT.test(project)) return null;
    const question = parseWorkQuestion(o.question);
    return question ? { project, question } : null;
  } catch {
    return null;
  }
}

/** What came of an `ask`: put to the session (with the question's opaque id), refused by Creative, or no answer. */
export type WorkAsked = { state: "asked"; id: string } | { state: "refused" } | { state: "absent" };

/** A provider's reply to `ask`, as the consumer reads it: `{ ok: true, id }` with a well-formed id, `{ ok: false }`, else nothing. */
export function parseWorkFeedbackAsked(v: unknown): WorkAsked {
  const o = rec(v);
  if (!o || typeof o.ok !== "boolean") return { state: "absent" };
  if (!o.ok) return { state: "refused" };
  return typeof o.id === "string" && NOTE_ID.test(o.id) ? { state: "asked", id: o.id } : { state: "absent" };
}

// ------------------------------------------------------------------ 1.5: the sketch knows its app

/** What `made` carries: the frame a sketch was drawn in (Canvas shape ids, as a link's `go`), its copy board when it is on one, the Builder project made from it and the app's name. */
export interface WorkMade { frame: string; board?: string; project: string; name: string }
/** The app's name, at most 120 characters (as a hand-off's title); the whole call well within the link. */
export const WORK_MADE_LIMITS = { name: 120, argsChars: 1024 } as const;
/** Canvas shape ids as a link's `go` takes them (apps/canvas/src/links.ts `LINK_RULES.go`), and a copy board's name. */
const MADE_FRAME = /^[a-z0-9]{1,16}:\d{1,9}(,[a-z0-9]{1,16}:\d{1,9}){0,23}$/;
const MADE_BOARD = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * The app's name as it may travel: one line (no line break, tab or other control character), spaces at either end dropped, not
 * empty, at most 120 characters. Null otherwise; never throws. Nothing is cut, so the name people read is the app's.
 */
function madeName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(v)) return null;
  const n = v.trim();
  return n && n.length <= WORK_MADE_LIMITS.name ? n : null;
}

/**
 * The `made` call's args, as a provider reads them: exactly `{ frame, project, name }` or `{ frame, board, project, name }`,
 * within 1 KB: shape ids as a Canvas link takes them, a copy board's name, a Builder project id and the app's name. Null
 * otherwise (an unknown key, a bad id, a name with a line break or too long); never throws.
 */
export function parseWorkFeedbackMade(args: unknown): WorkMade | null {
  try {
    const o = rec(args);
    if (!o || !(exactly(o, ["frame", "project", "name"]) || exactly(o, ["frame", "board", "project", "name"])) || jsonLen(o) > WORK_MADE_LIMITS.argsChars) return null;
    const { frame, board, project } = o;
    if (typeof frame !== "string" || !MADE_FRAME.test(frame) || typeof project !== "string" || !PROJECT.test(project)) return null;
    if ("board" in o && (typeof board !== "string" || !MADE_BOARD.test(board))) return null;
    const name = madeName(o.name);
    return name ? { frame, ...(typeof board === "string" ? { board } : {}), project, name } : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 1.5 on Creative: the review follows the sketch into the app

/**
 * What `made` carries on `work.feedback.creative`: the key Canvas gave the sketch when it started a review session about it, the
 * Builder project made from that sketch, the app's name, and (when it has parts) its screen in page order.
 */
export interface WorkReviewMade { sketchKey: string; project: string; name: string; screen?: WorkScreen }
/** A sketch's key: 16 random letters and digits, made by Canvas for one "Start a session about this". */
export const WORK_SKETCH_KEY = /^[A-Za-z0-9]{16}$/;
/** The whole call within the link's call size. */
export const WORK_REVIEW_MADE_LIMITS = { argsChars: LINK_LIMITS.callArgsChars } as const;

/** A sketch's key as it may travel: exactly 16 letters and digits. Null otherwise; never throws. */
export const parseWorkSketchKey = (v: unknown): string | null => (typeof v === "string" && WORK_SKETCH_KEY.test(v) ? v : null);

/**
 * Creative's `made` args, as it reads them: exactly `{ sketchKey, project, name }` or `{ sketchKey, project, name, screen }`, within
 * the call size: a sketch's key, a Builder project id, the app's name (one line, at most 120, as for Canvas's `made`) and a screen
 * `parseWorkScreenStrict` takes. Null otherwise (an unknown key, a bad key or id, a bad name or screen); never throws.
 */
export function parseWorkFeedbackReviewMade(args: unknown): WorkReviewMade | null {
  try {
    const o = rec(args);
    if (!o || !(exactly(o, ["sketchKey", "project", "name"]) || exactly(o, ["sketchKey", "project", "name", "screen"])) || jsonLen(o) > WORK_REVIEW_MADE_LIMITS.argsChars) return null;
    const sketchKey = parseWorkSketchKey(o.sketchKey);
    const { project } = o;
    if (!sketchKey || typeof project !== "string" || !PROJECT.test(project)) return null;
    const name = madeName(o.name);
    if (!name) return null;
    if (!("screen" in o)) return { sketchKey, project, name };
    const screen = parseWorkScreenStrict(o.screen);
    return screen ? { sketchKey, project, name, screen } : null;
  } catch {
    return null;
  }
}

/**
 * What a consumer sends in Creative's `made`, cut so the call fits the link: the screen's words cut shorter step by step, down to
 * 16 characters, and when even that does not fit, no screen rather than half of one. Null when the args do not read.
 */
export function fitWorkReviewMade(m: WorkReviewMade): WorkReviewMade | null {
  const base = parseWorkFeedbackReviewMade({ sketchKey: m.sketchKey, project: m.project, name: m.name });
  if (!base) return null;
  const parts = (m.screen ?? []).slice(0, WORK_SCREEN_LIMITS.parts).flatMap((p) => {
    const t = p && screenKind(p.k) && typeof p.t === "string" ? cut(line(p.t), WORK_SCREEN_LIMITS.text) : "";
    return t ? [{ k: p.k, t }] : [];
  });
  if (!parts.length) return base;
  for (const max of [WORK_SCREEN_LIMITS.text, 48, 40, 32, 24, 16]) {
    const out = parseWorkFeedbackReviewMade({ ...base, screen: parts.map((p) => ({ k: p.k, t: cut(p.t, max) })) });
    if (out) return out;
  }
  return base;
}

/** What came of a `made`: kept by Canvas, refused (no such frame there, not a frame, another board), or no answer. */
export type WorkMadeResult = "made" | "refused" | "absent";

/** A provider's reply to `made`, as the consumer reads it: `{ ok: true }` kept, `{ ok: false }` refused, anything else no answer. */
export function parseWorkFeedbackMadeAnswer(v: unknown): WorkMadeResult {
  const o = rec(v);
  if (!o || typeof o.ok !== "boolean") return "absent";
  return o.ok ? "made" : "refused";
}

// ------------------------------------------------------------------ 1.6 on Creative: how the talk is going

/** 1.6: the call that asks Creative how a talk Canvas started ("Talk it over") is going, by the talk's key (Creative). */
export const WORK_FEEDBACK_TALK_CALL = "talk";
/** The feature a 1.6 provider that answers `talk` says it has. */
export const WORK_FEEDBACK_TALK_FEATURE = "talk";
/** The most cards an answer may count; more than that is not believed. */
export const WORK_TALK_LIMITS = { cards: COUNT_MAX } as const;

/**
 * What a provider says of a talk: no session was started for that key here (or it is no longer listed), or one was, with how
 * many of its cards about the talk's parts there are and how many are done, when it could read them. Counts only.
 */
export type WorkTalkAnswer = { started: false } | { started: true; cards?: number; done?: number; back?: Record<string, unknown> };
/**
 * What came of a `talk`: none started, started (with counts when Creative could read them, and 1.8 its way back when asked for),
 * or no answer (older, absent, late).
 */
export type WorkTalk = { state: "none" } | { state: "started"; cards?: number; done?: number; back?: Record<string, unknown> } | { state: "absent" };

/** The `talk` call's args, as a provider reads them: exactly `{ key }`, a talk's key (16 letters and digits). Null otherwise. */
export function parseWorkFeedbackTalkAsk(args: unknown): string | null {
  return parseWorkFeedbackTalkArgs(args)?.key ?? null;
}

/**
 * The `talk` call's args with 1.8's ask for the way back: exactly `{ key }` or `{ key, back: true }` (nothing else, `back` only
 * as `true`). Null otherwise; never throws.
 */
export function parseWorkFeedbackTalkArgs(args: unknown): { key: string; back: boolean } | null {
  try {
    const o = rec(args);
    if (!o) return null;
    const back = exactly(o, ["key", "back"]);
    if (!back && !exactly(o, ["key"])) return null;
    if (back && o.back !== true) return null;
    const key = parseWorkSketchKey(o.key);
    return key ? { key, back } : null;
  } catch {
    return null;
  }
}

/** Counts read strictly: whole numbers, `done` at most `cards`, `cards` at most the limit. Null otherwise. */
const talkCounts = (cards: unknown, done: unknown): { cards: number; done: number } | null =>
  typeof cards === "number" && Number.isInteger(cards) && cards >= 0 && cards <= WORK_TALK_LIMITS.cards
  && typeof done === "number" && Number.isInteger(done) && done >= 0 && done <= cards ? { cards, done } : null;

/**
 * What a provider's handler gave, as it goes on the wire: `{ ok: true, started, cards?, done? }`, else `{ ok: false }`. 1.8: with
 * `back` asked for, a started talk's way back goes too, when the handler gave one that is words only.
 */
function talkReply(v: unknown, withBack = false): { ok: true; started: boolean; cards?: number; done?: number; back?: Record<string, unknown> } | { ok: false } {
  const o = rec(v);
  if (!o || typeof o.started !== "boolean") return { ok: false };
  if (!o.started) return { ok: true, started: false };
  const n = talkCounts(o.cards, o.done);
  const back = withBack ? wordsBack(o.back) : null;
  return { ok: true, started: true, ...(n ?? {}), ...(back ? { back } : {}) };
}

/**
 * A provider's reply to `talk`, as the consumer reads it: exactly `{ ok: true, started: false }`, `{ ok: true, started: true }` or
 * `{ ok: true, started: true, cards, done }` with whole counts, `done` at most `cards`. 1.8, only with `{ back: true }` (the consumer
 * asked for it): a started reply may also carry `back`, words only, within its size. Anything else is no answer; never throws.
 */
export function parseWorkFeedbackTalk(v: unknown, o2: { back?: boolean } = {}): WorkTalk {
  try {
    const o = rec(v);
    if (o?.ok !== true || typeof o.started !== "boolean") return { state: "absent" };
    if (!o.started) return exactly(o, ["ok", "started"]) ? { state: "none" } : { state: "absent" };
    const hasBack = o2.back === true && "back" in o;
    const back = hasBack ? wordsBack(o.back) : null;
    if (hasBack && !back) return { state: "absent" };
    const withBack = back ? { back } : {};
    if (exactly(o, hasBack ? ["ok", "started", "back"] : ["ok", "started"])) return { state: "started", ...withBack };
    if (!exactly(o, hasBack ? ["ok", "started", "cards", "done", "back"] : ["ok", "started", "cards", "done"])) return { state: "absent" };
    const n = talkCounts(o.cards, o.done);
    return n ? { state: "started", ...n, ...withBack } : { state: "absent" };
  } catch {
    return { state: "absent" };
  }
}

// ------------------------------------------------------------------ 1.7 on Canvas: the boards that show a session

/** 1.7: the call that asks Canvas which boards on this device show a Creative session's cards (Canvas). */
export const WORK_FEEDBACK_BOARDS_CALL = "boards";
/** The feature a 1.7 provider that answers `boards` says it has. */
export const WORK_FEEDBACK_BOARDS_FEATURE = "boards";
/** At most 8 boards, each named in at most 120 characters, with a way back of at most 512 characters of JSON. */
export const WORK_BOARDS_LIMITS = { boards: 8, name: 120, backChars: 512 } as const;

/** A Creative session's id, as Creative's `SESSION_ID` and Canvas's way back to a session take it. */
const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;

/**
 * One board that shows the session: its name in words, whether it shows an older version of the session's cards (left out when
 * the provider cannot tell), and its way back, which the asker reads again by its own rule before it opens anything.
 */
export interface WorkBoardShown { name: string; older?: boolean; back: Record<string, unknown> }
/** What came of a `boards`: the boards (none is an answer too), or no answer (older, absent, late, could not tell). */
export type WorkBoards = { state: "known"; boards: WorkBoardShown[] } | { state: "absent" };

/** The `boards` call's args, as a provider reads them: exactly `{ session }`, a session's id. Null otherwise. */
export function parseWorkFeedbackBoardsAsk(args: unknown): string | null {
  try {
    const o = rec(args);
    return o && exactly(o, ["session"]) && typeof o.session === "string" && SESSION_ID.test(o.session) ? o.session : null;
  } catch {
    return null;
  }
}

/**
 * A way back as it may travel: a plain object of words only (a Canvas link's `go` and `board`; 1.8, a Creative session's `session`,
 * `title` and `kind`), within its size. The receiver reads it again by its own rule before it opens anything.
 */
function wordsBack(v: unknown): Record<string, unknown> | null {
  const o = rec(v);
  if (!o || !Object.keys(o).length || !Object.values(o).every((x) => typeof x === "string" && x !== "")) return null;
  return jsonLen(o) <= WORK_BOARDS_LIMITS.backChars ? { ...o } : null;
}
const boardBack = wordsBack;

/** What a provider's handler gave, as it goes on the wire: each board's name cut, `older` only as a boolean, at most 8. */
function boardsReply(v: unknown): { ok: true; boards: WorkBoardShown[] } | { ok: false } {
  if (!Array.isArray(v)) return { ok: false };
  const boards: WorkBoardShown[] = [];
  for (const raw of v) {
    if (boards.length >= WORK_BOARDS_LIMITS.boards) break;
    const o = rec(raw);
    const name = typeof o?.name === "string" ? cut(line(o.name), WORK_BOARDS_LIMITS.name) : "";
    const back = boardBack(o?.back);
    if (!name || !back) continue;
    boards.push({ name, ...(typeof o?.older === "boolean" ? { older: o.older } : {}), back });
  }
  return { ok: true, boards };
}

/**
 * A provider's reply to `boards`, as the consumer reads it: exactly `{ ok: true, boards }`, at most 8, each exactly `{ name, back }`
 * or `{ name, older, back }` with a one-line name of at most 120 characters, `older` a boolean and `back` words only. Anything else
 * is no answer; never throws.
 */
export function parseWorkFeedbackBoards(v: unknown): WorkBoards {
  const absent: WorkBoards = { state: "absent" };
  try {
    const o = rec(v);
    if (o?.ok !== true || !exactly(o, ["ok", "boards"]) || !Array.isArray(o.boards) || o.boards.length > WORK_BOARDS_LIMITS.boards) return absent;
    const boards: WorkBoardShown[] = [];
    for (const raw of o.boards) {
      const b = rec(raw);
      if (!b || !(exactly(b, ["name", "back"]) || exactly(b, ["name", "older", "back"]))) return absent;
      if (typeof b.name !== "string" || b.name !== line(b.name) || !b.name || b.name.length > WORK_BOARDS_LIMITS.name) return absent;
      if ("older" in b && typeof b.older !== "boolean") return absent;
      const back = boardBack(b.back);
      if (!back) return absent;
      boards.push({ name: b.name, ...(typeof b.older === "boolean" ? { older: b.older } : {}), back });
    }
    return { state: "known", boards };
  } catch {
    return absent;
  }
}

// ------------------------------------------------------------------ 1.8: the talk in Where this app is

/** 1.8: the call that asks Canvas for the key of the talk about the frame an app was made from (Canvas). */
export const WORK_FEEDBACK_TALK_KEY_CALL = "talk-key";
/** The feature a 1.8 Canvas that answers `talk-key` says it has. */
export const WORK_FEEDBACK_TALK_KEY_FEATURE = "talk-key";
/** The feature a 1.8 Creative whose `talk` answers the session's way back, when asked with `back: true`, says it has. */
export const WORK_FEEDBACK_TALK_BACK_FEATURE = "talk-back";

/** What a provider says of the talk about an app's sketch: its key, or that there is none (`{}`). */
export type WorkTalkKeyAnswer = { key?: string };
/** What came of a `talk-key`: the talk's key, no talk about that app's sketch here, or no answer (older, absent, late). */
export type WorkTalkKey = { state: "known"; key: string } | { state: "none" } | { state: "absent" };

/** The `talk-key` call's args, as a provider reads them: exactly `{ project }`, a Builder project id. Null otherwise; never throws. */
export function parseWorkFeedbackTalkKeyAsk(args: unknown): string | null {
  try {
    const o = rec(args);
    return o && exactly(o, ["project"]) && typeof o.project === "string" && PROJECT.test(o.project) ? o.project : null;
  } catch {
    return null;
  }
}

/** What a provider's handler gave, as it goes on the wire: `{ ok: true, key }`, `{ ok: true }` for none, else `{ ok: false }`. */
function talkKeyReply(v: unknown): { ok: true; key?: string } | { ok: false } {
  const o = rec(v);
  if (!o || !(exactly(o, []) || exactly(o, ["key"]))) return { ok: false };
  if (!("key" in o)) return { ok: true };
  const key = parseWorkSketchKey(o.key);
  return key ? { ok: true, key } : { ok: false };
}

/**
 * A provider's reply to `talk-key`, as the consumer reads it: exactly `{ ok: true, key }` with a talk's key (16 letters and digits),
 * or `{ ok: true }` for none. Anything else is no answer; never throws.
 */
export function parseWorkFeedbackTalkKey(v: unknown): WorkTalkKey {
  try {
    const o = rec(v);
    if (o?.ok !== true) return { state: "absent" };
    if (exactly(o, ["ok"])) return { state: "none" };
    if (!exactly(o, ["ok", "key"])) return { state: "absent" };
    const key = parseWorkSketchKey(o.key);
    return key ? { state: "known", key } : { state: "absent" };
  } catch {
    return { state: "absent" };
  }
}

// ------------------------------------------------------------------ 1.9: the talk finds its board everywhere

/** 1.9: the call that asks Canvas which board here holds the frame a talk is about, by the talk's key (Canvas). */
export const WORK_FEEDBACK_TALK_BOARD_CALL = "talk-board";
/** The feature a 1.9 Canvas that answers `talk-board` says it has. */
export const WORK_FEEDBACK_TALK_BOARD_FEATURE = "talk-board";

/** The board that holds a talk's frame: its name in words and Canvas's way back to the frame. */
export interface WorkTalkBoardShown { name: string; back: Record<string, unknown> }
/** What a provider says of a talk's board: the board, or that no board it can read holds the talk (`{}`). */
export type WorkTalkBoardAnswer = { board?: WorkTalkBoardShown };
/** What came of a `talk-board`: the board, no board here holds it, or no answer (older, absent, late, could not tell). */
export type WorkTalkBoard = { state: "known"; board: WorkTalkBoardShown } | { state: "none" } | { state: "absent" };

/** The `talk-board` call's args, as a provider reads them: exactly `{ key }`, a talk's key. Null otherwise; never throws. */
export function parseWorkFeedbackTalkBoardAsk(args: unknown): string | null {
  try {
    const o = rec(args);
    return o && exactly(o, ["key"]) ? parseWorkSketchKey(o.key) : null;
  } catch {
    return null;
  }
}

/** A board as it may travel: exactly `{ name, back }`, a one-line name of at most 120 and a way back of words only. Null otherwise. */
function talkBoardShown(v: unknown, strictName: boolean): WorkTalkBoardShown | null {
  const b = rec(v);
  if (!b || !exactly(b, ["name", "back"]) || typeof b.name !== "string") return null;
  const name = strictName ? b.name : cut(line(b.name), WORK_BOARDS_LIMITS.name);
  if (!name || name !== line(name) || name.length > WORK_BOARDS_LIMITS.name) return null;
  const back = wordsBack(b.back);
  return back ? { name, back } : null;
}

/** What a provider's handler gave, as it goes on the wire: `{ ok: true, board }`, `{ ok: true }` for none, else `{ ok: false }`. */
function talkBoardReply(v: unknown): { ok: true; board?: WorkTalkBoardShown } | { ok: false } {
  const o = rec(v);
  if (!o || !(exactly(o, []) || exactly(o, ["board"]))) return { ok: false };
  if (!("board" in o)) return { ok: true };
  const board = talkBoardShown(o.board, false);
  return board ? { ok: true, board } : { ok: false };
}

/**
 * A provider's reply to `talk-board`, as the consumer reads it: exactly `{ ok: true, board }` with the board exactly `{ name, back }`
 * (a one-line name of at most 120 characters, a way back of words only), or `{ ok: true }` for none. Anything else is no answer;
 * never throws.
 */
export function parseWorkFeedbackTalkBoard(v: unknown): WorkTalkBoard {
  try {
    const o = rec(v);
    if (o?.ok !== true) return { state: "absent" };
    if (exactly(o, ["ok"])) return { state: "none" };
    if (!exactly(o, ["ok", "board"])) return { state: "absent" };
    const board = talkBoardShown(o.board, true);
    return board ? { state: "known", board } : { state: "absent" };
  } catch {
    return { state: "absent" };
  }
}

// ------------------------------------------------------------------ 1.10: live across apps

/** 1.10: the call that asks Creative how many people are in a talk's session right now, by the talk's key (Creative). */
export const WORK_FEEDBACK_TALK_LIVE_CALL = "talk-live";
/** The feature a 1.10 Creative that answers `talk-live` says it has. */
export const WORK_FEEDBACK_TALK_LIVE_FEATURE = "talk-live";
/** The largest count an answer may carry; a provider says at most this many. */
export const WORK_TALK_LIVE_LIMITS = { here: 999 } as const;

/** What a provider says of who is in a talk's session now: how many (`here`), or `{}` when it cannot see who is there. */
export type WorkTalkLiveAnswer = { here?: number };
/**
 * What came of a `talk-live`: a count Creative confirmed now (`known`, 0 included), Creative answered but cannot see who is there
 * (`unseen`), or no answer (older, absent, late, could not tell). Only `known` with `here` of 1 or more says anyone is there; nothing
 * else says nobody is.
 */
export type WorkTalkLive = { state: "known"; here: number } | { state: "unseen" } | { state: "absent" };

/** The `talk-live` call's args, as a provider reads them: exactly `{ key }`, a talk's key. Null otherwise; never throws. */
export function parseWorkFeedbackTalkLiveAsk(args: unknown): string | null {
  try {
    const o = rec(args);
    return o && exactly(o, ["key"]) ? parseWorkSketchKey(o.key) : null;
  } catch {
    return null;
  }
}

/** A handler's count as it goes on the wire: a finite number, rounded and kept within 0 and the limit. Null for anything else. */
export function workTalkLiveCount(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(WORK_TALK_LIVE_LIMITS.here, Math.max(0, Math.round(v)));
}

/** What a provider's handler gave, as it goes on the wire: `{ ok: true, here }`, `{ ok: true }` when it cannot see, else `{ ok: false }`. */
function talkLiveReply(v: unknown): { ok: true; here?: number } | { ok: false } {
  const o = rec(v);
  if (!o || !(exactly(o, []) || exactly(o, ["here"]))) return { ok: false };
  if (!("here" in o)) return { ok: true };
  const here = workTalkLiveCount(o.here);
  return here === null ? { ok: false } : { ok: true, here };
}

/**
 * A provider's reply to `talk-live`, as the consumer reads it: exactly `{ ok: true, here }` with `here` a whole number from 0 to 999,
 * or exactly `{ ok: true }` (Creative cannot see who is there). Anything else is no answer; never throws.
 */
export function parseWorkFeedbackTalkLive(v: unknown): WorkTalkLive {
  try {
    const o = rec(v);
    if (o?.ok !== true) return { state: "absent" };
    if (exactly(o, ["ok"])) return { state: "unseen" };
    if (!exactly(o, ["ok", "here"])) return { state: "absent" };
    const here = o.here;
    return typeof here === "number" && Number.isInteger(here) && here >= 0 && here <= WORK_TALK_LIVE_LIMITS.here ? { state: "known", here } : { state: "absent" };
  } catch {
    return { state: "absent" };
  }
}

/** How many people a `talk-live` answer says are there now, only when it confirmed at least one; null otherwise (never "nobody"). */
export const workTalkLiveHere = (live: WorkTalkLive | null | undefined): number | null => (live?.state === "known" && live.here >= 1 ? live.here : null);

// ------------------------------------------------------------------ 1.11: live in the review too

/** 1.11: the call that asks Creative how many people are in the review a sketch was sent to, by the sketch's key (Creative). */
export const WORK_FEEDBACK_REVIEW_LIVE_CALL = "review-live";
/** The feature a 1.11 Creative that answers `review-live` says it has. */
export const WORK_FEEDBACK_REVIEW_LIVE_FEATURE = "review-live";

/**
 * Which review `review-live` asks about: the sketch's key, and (Builder only) the review session its row names, so the count is
 * said only when the sketch's review is that session.
 */
export interface WorkReviewLiveAsk { sketch: string; session?: string }

/**
 * The `review-live` call's args, as a provider reads them: exactly `{ sketch }` (a sketch's key) or exactly `{ sketch, session }`
 * (with a session id as a way back names it). Null otherwise; never throws.
 */
export function parseWorkFeedbackReviewLiveAsk(args: unknown): WorkReviewLiveAsk | null {
  try {
    const o = rec(args);
    if (!o) return null;
    const sketch = parseWorkSketchKey(o.sketch);
    if (!sketch) return null;
    if (exactly(o, ["sketch"])) return { sketch };
    if (!exactly(o, ["sketch", "session"]) || typeof o.session !== "string" || !SESSION_ID.test(o.session)) return null;
    return { sketch, session: o.session };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 1.12 on Canvas: what the board has of a session

/** 1.12: the call that asks Canvas for the sticky notes in a Creative session's frames on the board (Canvas). */
export const WORK_FEEDBACK_BOARD_CALL = "board";
/** The feature a 1.12 provider that answers `board` says it has. */
export const WORK_FEEDBACK_BOARD_FEATURE = "board";
/** At most 120 notes of 300 characters, each in a frame named in at most 120, the whole answer within the link's state size. */
export const WORK_BOARD_NOTES_LIMITS = { notes: 120, text: 300, lane: 120 } as const;

/** One sticky note in a session's frame: an opaque id, its words, the frame's name, when it was last written (ms). */
export interface WorkBoardNote { id: string; text: string; lane: string; at: number }
/** What came of a `board`: the notes (none is an answer too), or no answer (older, absent, late, could not tell). */
export type WorkBoardNotes = { state: "known"; notes: WorkBoardNote[] } | { state: "absent" };

/** The `board` call's args, as a provider reads them: exactly `{ session }`, as for `boards`. Null otherwise. */
export const parseWorkFeedbackBoardAsk = (args: unknown): string | null => parseWorkFeedbackBoardsAsk(args);

/** A note as it may travel, or null: an id, one line of words and a frame's name within their limits, a time. */
function boardNote(v: unknown, strict: boolean): WorkBoardNote | null {
  const o = rec(v);
  if (!o || (strict && !exactly(o, ["id", "text", "lane", "at"]))) return null;
  if (typeof o.id !== "string" || !NOTE_ID.test(o.id) || typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < 0) return null;
  if (typeof o.text !== "string" || typeof o.lane !== "string") return null;
  const text = strict ? o.text : cut(line(o.text), WORK_BOARD_NOTES_LIMITS.text);
  const lane = strict ? o.lane : cut(line(o.lane), WORK_BOARD_NOTES_LIMITS.lane);
  if (!text || !lane || text !== line(text) || lane !== line(lane)) return null;
  if (text.length > WORK_BOARD_NOTES_LIMITS.text || lane.length > WORK_BOARD_NOTES_LIMITS.lane) return null;
  return { id: o.id, text, lane, at: Math.round(o.at) };
}

/**
 * What a provider's handler gave, as it goes on the wire: each note cut to one line, the most recently written first, at most
 * 120, and only as many as fit the link's state size (the newest kept).
 */
function boardNotesReply(v: unknown): { ok: true; notes: WorkBoardNote[] } | { ok: false } {
  if (!Array.isArray(v)) return { ok: false };
  const all = v.flatMap((raw) => { const n = boardNote(raw, false); return n ? [n] : []; }).sort((a, b) => b.at - a.at);
  const notes: WorkBoardNote[] = [];
  const budget = LINK_LIMITS.stateChars - 40;
  let size = 0;
  for (const n of all) {
    if (notes.length >= WORK_BOARD_NOTES_LIMITS.notes) break;
    const len = jsonLen(n) + 1;
    if (size + len > budget) break;
    notes.push(n);
    size += len;
  }
  return { ok: true, notes };
}

/**
 * A provider's reply to `board`, as the consumer reads it: exactly `{ ok: true, notes }`, at most 120, each exactly
 * `{ id, text, lane, at }` with one-line words within their limits. Anything else is no answer; never throws.
 */
export function parseWorkFeedbackBoardNotes(v: unknown): WorkBoardNotes {
  const absent: WorkBoardNotes = { state: "absent" };
  try {
    const o = rec(v);
    if (o?.ok !== true || !exactly(o, ["ok", "notes"]) || !Array.isArray(o.notes) || o.notes.length > WORK_BOARD_NOTES_LIMITS.notes) return absent;
    const notes: WorkBoardNote[] = [];
    for (const raw of o.notes) {
      const n = boardNote(raw, true);
      if (!n) return absent;
      notes.push(n);
    }
    return { state: "known", notes };
  } catch {
    return absent;
  }
}

export interface ServeOptions {
  /** How long a call waits for a fresh answer before it answers with the last one (or nothing). Below the shell's 2.5 s. */
  deadlineMs?: number;
  /** How long a fresh answer is reused before it is read again. */
  freshMs?: number;
  now?: () => number;
}

type NotesAnswer = (project: string) => WorkFeedback | null | Promise<WorkFeedback | null>;
/** What a 1.1 provider does: read the notes, and mark one (true when it found the note among that project's and marked it). */
export interface WorkFeedbackHandlers {
  notes: NotesAnswer;
  answered?: (a: FeedbackAnswer) => boolean | Promise<boolean>;
  /**
   * 1.2: bring the board (or the review session) up to date with `u.outline`. Counts when it did (or found nothing to change),
   * null when it would not (nothing from that project here, view only, a board's history open, presenting, a session that ended).
   * It must not change anything once `until` (ms, by `now`) has passed: the call has already been answered "not done" by then.
   */
  update?: (u: WorkOutlineUpdate, until: number) => WorkUpdateCounts | null | Promise<WorkUpdateCounts | null>;
  /**
   * 1.3: put `q.question` to the newest review session from `q.project` (Creative), or pin it on the newest arrival from it on
   * the board (Canvas). The question's opaque id when it did, null when it would not (nothing from that project here, view only,
   * ended, the board's history or presenting, too many open questions). Nothing may change once `until` has passed.
   */
  ask?: (q: WorkQuestion, until: number) => string | null | Promise<string | null>;
  /**
   * 1.4: `update` understands `screen` (the app's parts in page order). Says so with the feature `screen`; without it, a call
   * that carries a screen is refused, as a 1.3 provider would.
   */
  screen?: boolean;
  /**
   * 1.5: keep frame `m.frame` as the sketch of the app `m.project` made from it (Canvas). True when it did (or already had),
   * false when it would not (no such frame on that board, not a frame, a board that is not open here). Says so with the feature
   * `made`. Nothing may change once `until` has passed.
   */
  made?: (m: WorkMade, until: number) => boolean | Promise<boolean>;
  /**
   * 1.5 on Creative (The review follows the sketch into the app): take the review session started about sketch `m.sketchKey` as
   * the review session of the app `m.project`. True when it did (or already had), false when it would not (no session here with
   * that sketch, view only). Says so with the feature `made`, and `made` is then read with Creative's args. Nothing may change once
   * `until` has passed.
   */
  reviewMade?: (m: WorkReviewMade, until: number) => boolean | Promise<boolean>;
  /**
   * 1.6 on Creative (How the talk is going): whether a session was started here for the talk with this key and is still listed,
   * and how its cards about the talk's parts are going, counts only. Null when it cannot tell (no device record to read). Says so
   * with the feature `talk`. It only reads.
   */
  talk?: (key: string, o: { back: boolean }) => WorkTalkAnswer | null | Promise<WorkTalkAnswer | null>;
  /**
   * 1.8 on Creative: `talk` answers a started talk's way back (`back`, words only) when asked with `back: true`. Says so with the
   * feature `talk-back`; without it, a `talk` that asks for `back` is answered `{ ok: false }`.
   */
  talkBack?: boolean;
  /**
   * 1.8 on Canvas (The talk in Where this app is): the key of the newest talk this device sent about a frame it keeps as the sketch
   * of this Builder app, `{ key }`, or `{}` when there is none. Null when it cannot tell. Says so with the feature `talk-key`. It only
   * reads.
   */
  talkKey?: (project: string) => WorkTalkKeyAnswer | null | Promise<WorkTalkKeyAnswer | null>;
  /**
   * 1.7 on Canvas (The board knows the session): the boards on this device that show this Creative session's cards, newest first,
   * each with its name, `older` when it can tell, and its way back. Null when it cannot tell. Says so with the feature `boards`. It
   * only reads; it should answer before `until` (ms, by `now`), or the call has already been answered `{ ok: false }`.
   */
  boards?: (session: string, until: number) => readonly WorkBoardShown[] | null | Promise<readonly WorkBoardShown[] | null>;
  /**
   * 1.9 on Canvas (The talk finds its board everywhere): the board here that holds a frame carrying the talk with this key, its name
   * and the way back to the frame, `{ board }`, or `{}` when no board Canvas can read holds it. Null when it cannot tell. Says so with
   * the feature `talk-board`. It only reads.
   */
  talkBoard?: (key: string) => WorkTalkBoardAnswer | null | Promise<WorkTalkBoardAnswer | null>;
  /**
   * 1.10 on Creative (Live across apps): how many people are in the session of the talk with this key right now, `{ here }`, from
   * the presence of a session room already open here only, or `{}` when it cannot see who is there. Null when it cannot tell. Says
   * so with the feature `talk-live`. It only reads, and must never open a room to look.
   */
  talkLive?: (key: string) => WorkTalkLiveAnswer | null | Promise<WorkTalkLiveAnswer | null>;
  /**
   * 1.11 on Creative (Live in the review too): how many people are in the review session the sketch with this key was sent to, right
   * now, `{ here }`, from a session room already open here only, or `{}` when it cannot see who is there (or, with `session`, when the
   * sketch's review is not that session). Null when it cannot tell. Says so with the feature `review-live`. It only reads, and must
   * never open a room to look.
   */
  reviewLive?: (ask: WorkReviewLiveAsk) => WorkTalkLiveAnswer | null | Promise<WorkTalkLiveAnswer | null>;
  /**
   * 1.12 on Canvas (The board comes back): the sticky notes in the frames this Creative session's newest arrival put down on the
   * board Creative would open, as words, frame names and times. Null when it cannot tell. Says so with the feature `board`. It
   * only reads; it should answer before `until` (ms, by `now`), or the call has already been answered `{ ok: false }`.
   */
  board?: (session: string, until: number) => readonly WorkBoardNote[] | null | Promise<readonly WorkBoardNote[] | null>;
}

/**
 * Serve `work.feedback.<app>`: `answer` gets the Builder project (already checked) and returns what came back for it, or null
 * when this app recorded nothing from that project. Reading may take longer than a call may wait (opening a stored room), so a
 * slow answer is kept for the next call and this call gets the last answer. Close the returned provider when the lab goes off.
 * Given `{ notes, answered }`, it also answers `answered` with `{ ok }` (and says it has the `answered` feature); a mark that
 * went through makes the next `notes` read again rather than reuse a kept answer.
 */
export function serveWorkFeedback(
  link: Pick<MiniLink, "provide">, app: WorkFeedbackApp,
  handlers: NotesAnswer | WorkFeedbackHandlers, o: ServeOptions = {},
): LinkProvider {
  const answer = typeof handlers === "function" ? handlers : handlers.notes;
  const mark = typeof handlers === "function" ? undefined : handlers.answered;
  const bring = typeof handlers === "function" ? undefined : handlers.update;
  const put = typeof handlers === "function" ? undefined : handlers.ask;
  const screens = typeof handlers === "function" ? false : handlers.screen === true && !!handlers.update;
  const keep = typeof handlers === "function" ? undefined : handlers.made;
  const follow = typeof handlers === "function" ? undefined : handlers.reviewMade;
  const tell = typeof handlers === "function" ? undefined : handlers.talk;
  const shown = typeof handlers === "function" ? undefined : handlers.boards;
  const backs = typeof handlers === "function" ? false : handlers.talkBack === true && !!handlers.talk;
  const keyOf = typeof handlers === "function" ? undefined : handlers.talkKey;
  const boardOf = typeof handlers === "function" ? undefined : handlers.talkBoard;
  const liveOf = typeof handlers === "function" ? undefined : handlers.talkLive;
  const reviewOf = typeof handlers === "function" ? undefined : handlers.reviewLive;
  const sticky = typeof handlers === "function" ? undefined : handlers.board;
  const deadlineMs = o.deadlineMs ?? 2000, freshMs = o.freshMs ?? 5000, now = o.now ?? Date.now;
  const kept = new Map<string, { at: number; value: WorkFeedback | null }>();
  const reading = new Map<string, Promise<WorkFeedback | null>>();
  const forget = (project: string) => {
    kept.delete(project);
    reading.delete(project);
  };
  const read = (project: string): Promise<WorkFeedback | null> => {
    let p = reading.get(project);
    if (p) return p;
    p = Promise.resolve().then(() => answer(project)).then((out) => (out ? parseWorkFeedback(out) : null), () => null).then((value) => {
      // A confirmed mark or update can invalidate this read while it is still running.
      if (reading.get(project) !== p) return value;
      kept.set(project, { at: now(), value });
      // Only a handful of projects are ever asked about; keep the newest few.
      if (kept.size > 16) kept.delete(kept.keys().next().value as string);
      return value;
    }).finally(() => { if (reading.get(project) === p) reading.delete(project); });
    reading.set(project, p);
    return p;
  };
  const marked = async (args: unknown): Promise<{ ok: boolean }> => {
    const a = parseWorkFeedbackAnswer(args);
    if (!a || !mark) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), deadlineMs); });
    const attempt = Promise.resolve().then(() => mark(a)).then((confirmed) => {
      if (confirmed !== true) return false;
      // Invalidate only on confirmation, even if the caller already received the deadline reply.
      forget(a.project);
      return true;
    }, () => false);
    const ok = await Promise.race([attempt, late]);
    clearTimeout(timer);
    return { ok };
  };
  const updated = async (args: unknown): Promise<{ ok: boolean; added: number; gone: number }> => {
    const no = { ok: false, added: 0, gone: 0 };
    const u = parseWorkFeedbackUpdate(args);
    if (!u || !bring || (u.screen && !screens)) return no;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof no>((resolve) => { timer = setTimeout(() => resolve(no), deadlineMs); });
    const attempt = Promise.resolve().then(() => bring(u, now() + deadlineMs)).then((out) => {
      const added = count(out?.added), gone = count(out?.gone);
      if (added === null || gone === null) return no;
      // The update was confirmed, even if the caller already received the deadline reply.
      forget(u.project);
      return { ok: true, added, gone };
    }).catch(() => no);
    const reply = await Promise.race([attempt, late]);
    clearTimeout(timer);
    return reply;
  };
  const asked = async (args: unknown): Promise<{ ok: true; id: string } | { ok: false }> => {
    const q = parseWorkFeedbackQuestion(args);
    if (!q || !put) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const id = await Promise.race([Promise.resolve().then(() => put(q, now() + deadlineMs)).catch(() => null), late]);
    clearTimeout(timer);
    if (typeof id !== "string" || !NOTE_ID.test(id)) return { ok: false };
    // What was kept for this project no longer says the truth about the session.
    kept.delete(q.project);
    return { ok: true, id };
  };
  const adopted = async (args: unknown): Promise<{ ok: boolean }> => {
    const m = parseWorkFeedbackMade(args);
    if (!m || !keep) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), deadlineMs); });
    const ok = await Promise.race([Promise.resolve().then(() => keep(m, now() + deadlineMs)).then((v) => v === true, () => false), late]);
    clearTimeout(timer);
    // What was kept for this project no longer says the truth: the sketch's comments come home now.
    if (ok) kept.delete(m.project);
    return { ok };
  };
  const followed = async (args: unknown): Promise<{ ok: boolean }> => {
    const m = parseWorkFeedbackReviewMade(args);
    if (!m || !follow) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), deadlineMs); });
    const ok = await Promise.race([Promise.resolve().then(() => follow(m, now() + deadlineMs)).then((v) => v === true, () => false), late]);
    clearTimeout(timer);
    // The session's cards are this project's notes now.
    if (ok) kept.delete(m.project);
    return { ok };
  };
  const told = async (args: unknown): Promise<ReturnType<typeof talkReply>> => {
    const a = parseWorkFeedbackTalkArgs(args);
    // Only a provider that says `talk-back` is asked for the way back.
    if (!a || !tell || (a.back && !backs)) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => tell(a.key, { back: a.back })).catch(() => null), late]);
    clearTimeout(timer);
    return talkReply(out, a.back);
  };
  const keyed = async (args: unknown): Promise<ReturnType<typeof talkKeyReply>> => {
    const project = parseWorkFeedbackTalkKeyAsk(args);
    if (!project || !keyOf) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => keyOf(project)).catch(() => null), late]);
    clearTimeout(timer);
    return talkKeyReply(out);
  };
  const found = async (args: unknown): Promise<ReturnType<typeof talkBoardReply>> => {
    const key = parseWorkFeedbackTalkBoardAsk(args);
    if (!key || !boardOf) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => boardOf(key)).catch(() => null), late]);
    clearTimeout(timer);
    return talkBoardReply(out);
  };
  const counted = async (args: unknown): Promise<ReturnType<typeof talkLiveReply>> => {
    const key = parseWorkFeedbackTalkLiveAsk(args);
    if (!key || !liveOf) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => liveOf(key)).catch(() => null), late]);
    clearTimeout(timer);
    return talkLiveReply(out);
  };
  const reviewCounted = async (args: unknown): Promise<ReturnType<typeof talkLiveReply>> => {
    const ask = parseWorkFeedbackReviewLiveAsk(args);
    if (!ask || !reviewOf) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => reviewOf(ask)).catch(() => null), late]);
    clearTimeout(timer);
    return talkLiveReply(out);
  };
  const listed = async (args: unknown): Promise<ReturnType<typeof boardsReply>> => {
    const session = parseWorkFeedbackBoardsAsk(args);
    if (!session || !shown) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => shown(session, now() + deadlineMs)).catch(() => null), late]);
    clearTimeout(timer);
    return boardsReply(out);
  };
  const stickies = async (args: unknown): Promise<ReturnType<typeof boardNotesReply>> => {
    const session = parseWorkFeedbackBoardAsk(args);
    if (!session || !sticky) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => sticky(session, now() + deadlineMs)).catch(() => null), late]);
    clearTimeout(timer);
    return boardNotesReply(out);
  };
  const features = [
    ...(mark ? [WORK_FEEDBACK_ANSWER_FEATURE] : []), ...(bring ? [WORK_FEEDBACK_UPDATE_FEATURE] : []), ...(put ? [WORK_FEEDBACK_ASK_FEATURE] : []),
    ...(screens ? [WORK_FEEDBACK_SCREEN_FEATURE] : []), ...(keep || follow ? [WORK_FEEDBACK_MADE_FEATURE] : []), ...(tell ? [WORK_FEEDBACK_TALK_FEATURE] : []),
    ...(shown ? [WORK_FEEDBACK_BOARDS_FEATURE] : []), ...(backs ? [WORK_FEEDBACK_TALK_BACK_FEATURE] : []), ...(keyOf ? [WORK_FEEDBACK_TALK_KEY_FEATURE] : []),
    ...(boardOf ? [WORK_FEEDBACK_TALK_BOARD_FEATURE] : []), ...(liveOf ? [WORK_FEEDBACK_TALK_LIVE_FEATURE] : []),
    ...(reviewOf ? [WORK_FEEDBACK_REVIEW_LIVE_FEATURE] : []), ...(sticky ? [WORK_FEEDBACK_BOARD_FEATURE] : []),
  ];
  return link.provide(WORK_FEEDBACK_LINKS[app], {
    version: WORK_FEEDBACK_VERSION,
    ...(features.length ? { features } : {}),
    onCall: async (name, args) => {
      if (name === WORK_FEEDBACK_ANSWER_CALL) return marked(args);
      if (name === WORK_FEEDBACK_UPDATE_CALL) return bring ? updated(args) : null;
      if (name === WORK_FEEDBACK_ASK_CALL) return put ? asked(args) : null;
      // Creative's `made` has its own args (a sketch's key); Canvas's names a frame.
      if (name === WORK_FEEDBACK_MADE_CALL) return follow ? followed(args) : keep ? adopted(args) : null;
      if (name === WORK_FEEDBACK_TALK_CALL) return tell ? told(args) : null;
      if (name === WORK_FEEDBACK_BOARDS_CALL) return shown ? listed(args) : null;
      if (name === WORK_FEEDBACK_TALK_KEY_CALL) return keyOf ? keyed(args) : null;
      if (name === WORK_FEEDBACK_TALK_BOARD_CALL) return boardOf ? found(args) : null;
      if (name === WORK_FEEDBACK_TALK_LIVE_CALL) return liveOf ? counted(args) : null;
      if (name === WORK_FEEDBACK_REVIEW_LIVE_CALL) return reviewOf ? reviewCounted(args) : null;
      if (name === WORK_FEEDBACK_BOARD_CALL) return sticky ? stickies(args) : null;
      if (name !== WORK_FEEDBACK_CALL) return null;
      const project = parseWorkFeedbackAsk(args);
      if (!project) return null;
      const last = kept.get(project);
      if (last && now() - last.at < freshMs) return last.value;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), deadlineMs); });
      const out = await Promise.race([read(project), late]);
      clearTimeout(timer);
      return out === "late" ? kept.get(project)?.value ?? null : out;
    },
  });
}

/** What came back from each app; null where nothing did (no provider, nothing recorded, an error or a timeout). */
export type WorkFeedbackBack = Record<WorkFeedbackApp, WorkFeedback | null>;

export interface WorkFeedbackSource {
  /** Ask Canvas and Creative what came back for this Builder project. Never throws. */
  ask(project: string): Promise<WorkFeedbackBack>;
  /**
   * 1.1: tell the app a note came from that it was dealt with (`done`), or not after all. True only when that app marked it;
   * false for no provider, a 1.0 provider, a note it no longer finds, an error or a timeout. Never throws.
   */
  answer(project: string, app: WorkFeedbackApp, id: string, done: boolean): Promise<boolean>;
  /**
   * 1.2: ask `app` (Canvas when left out) to bring what this project was sent to up to date with `outline` (sent as
   * `fitWorkOutline` makes it): Canvas the board, Creative the review session. "absent" for no provider, a provider without the
   * `update` feature, an error or a timeout; "refused" when the app would not; never throws. 1.4: `screen`, the app's parts in
   * page order, goes along (cut by `fitWorkUpdate`) only to an app that says `screen`, else the call goes without it.
   */
  update(project: string, outline: WorkOutline, app?: WorkFeedbackApp, screen?: readonly WorkScreenPart[] | null): Promise<WorkBoardUpdate>;
  /**
   * 1.3: whether `app` (Creative when left out) is there and says it takes questions (the feature `ask`). False for no provider,
   * an older app, an error or a timeout; never throws. Builder offers to ask a place only when this is true for it.
   */
  asks(app?: WorkFeedbackApp): Promise<boolean>;
  /**
   * 1.4: whether `app` (Canvas when left out) is there and says its `update` takes the app's parts in page order (the feature
   * `screen`). False for no provider, an older app, an error or a timeout; never throws. Builder counts a change of page order
   * alone as making the board behind only when this is true for it.
   */
  screens(app?: WorkFeedbackApp): Promise<boolean>;
  /**
   * 1.3: put one question (parsed by `parseWorkQuestion`) to `app` (Creative when left out): the review session from this
   * project, or the board it was put on. "absent" for no provider, an app without `ask`, a bad question or project, an error or
   * a timeout; "refused" when the app would not; never throws.
   */
  question(project: string, question: string, app?: WorkFeedbackApp): Promise<WorkAsked>;
  /**
   * 1.5: tell Canvas which frame became the app `m.project` (read again by `parseWorkFeedbackMade`). "absent" for no provider, a
   * Canvas without the feature `made`, bad args, an error or a timeout; "refused" when Canvas would not; never throws.
   */
  made(m: WorkMade): Promise<WorkMadeResult>;
  /**
   * 1.5 on Creative: tell Creative that the app `m.project` was made from the sketch it reviewed under `m.sketchKey` (sent as
   * `fitWorkReviewMade` makes it). "absent" for no provider, a Creative without the feature `made`, bad args, an error or a
   * timeout; "refused" when Creative would not; never throws.
   */
  reviewMade(m: WorkReviewMade): Promise<WorkMadeResult>;
  /**
   * 1.6 on Creative: ask how the talk with this key is going (`parseWorkFeedbackTalk`). "absent" for a bad key, no provider, a
   * Creative without the feature `talk`, an error or a timeout, so the asker goes on as it did before; never throws. 1.8: with
   * `back`, a Creative that says `talk-back` is asked for the session's way back too; an older one is asked as before, without it.
   */
  talk(key: string, o?: { back?: boolean }): Promise<WorkTalk>;
  /**
   * 1.8 on Canvas: ask for the key of the talk about the frame the app `project` was made from (`parseWorkFeedbackTalkKey`).
   * "absent" for a bad project, no provider, a Canvas without the feature `talk-key`, an error or a timeout; never throws.
   */
  talkKey(project: string): Promise<WorkTalkKey>;
  /**
   * 1.7 on Canvas: ask which boards on this device show this Creative session's cards (`parseWorkFeedbackBoards`). "absent" for a
   * bad session id, no provider, a Canvas without the feature `boards`, an error or a timeout, so the asker goes on as it did
   * before; never throws.
   */
  boards(session: string): Promise<WorkBoards>;
  /**
   * 1.9 on Canvas: ask which board here holds the frame the talk with this key is about (`parseWorkFeedbackTalkBoard`). "absent" for
   * a bad key, no provider, a Canvas without the feature `talk-board`, an error or a timeout; never throws.
   */
  talkBoard(key: string): Promise<WorkTalkBoard>;
  /**
   * 1.10 on Creative: ask how many people are in the session of the talk with this key right now (`parseWorkFeedbackTalkLive`).
   * "absent" for a bad key, no provider, a Creative without the feature `talk-live`, an error or a timeout; never throws.
   */
  talkLive(key: string): Promise<WorkTalkLive>;
  /**
   * 1.11 on Creative: ask how many people are in the review the sketch with this key was sent to, right now; with `session`, only
   * when that review is the session (`parseWorkFeedbackTalkLive`, the same answer as `talk-live`). "absent" for a bad key or session,
   * no provider, a Creative without the feature `review-live`, an error or a timeout; never throws.
   */
  reviewLive(sketch: string, session?: string): Promise<WorkTalkLive>;
  /**
   * 1.12 on Canvas: ask for the sticky notes in this Creative session's frames on the board (`parseWorkFeedbackBoardNotes`).
   * "absent" for a bad session id, no provider, a Canvas without the feature `board`, an error or a timeout; never throws.
   */
  boardNotes(session: string): Promise<WorkBoardNotes>;
  /** Close the links, until the next ask opens them again. */
  rest(): void;
}

/**
 * The consumer side, for Builder: opens both links the first time it asks, waits (at most WORK_FEEDBACK_TIMEOUT_MS) for the shell
 * to say whether a provider is there, and asks each. `link` is null on a host without links: nothing ever comes back.
 */
export function workFeedbackSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkFeedbackSource {
  const timeoutMs = o.timeoutMs ?? WORK_FEEDBACK_TIMEOUT_MS;
  const open = new Map<WorkFeedbackApp, { c: LinkConsumer; known: Promise<LinkStatus>; off: () => void }>();
  const consumer = (app: WorkFeedbackApp) => {
    let held = open.get(app);
    if (held || !link) return held;
    const c = link.consume(WORK_FEEDBACK_LINKS[app], { range: WORK_FEEDBACK_RANGE });
    let off: () => void = () => {};
    const known = new Promise<LinkStatus>((resolve) => {
      const timer = setTimeout(() => resolve(c.status), timeoutMs);
      off = c.on("status", (s) => { clearTimeout(timer); resolve(s); });
    });
    held = { c, known, off: () => off() };
    open.set(app, held);
    return held;
  };
  const one = async (app: WorkFeedbackApp, project: string): Promise<WorkFeedback | null> => {
    try {
      const held = consumer(app);
      if (!held) return null;
      await held.known;
      if (held.c.status.state !== "up") return null;
      return parseWorkFeedback(await held.c.call(WORK_FEEDBACK_CALL, { project }, timeoutMs));
    } catch {
      return null;
    }
  };
  return {
    async ask(project) {
      if (!PROJECT.test(project)) return { canvas: null, creative: null };
      const [canvas, creative] = await Promise.all([one("canvas", project), one("creative", project)]);
      return { canvas, creative };
    },
    async answer(project, app, id, done) {
      if (!PROJECT.test(project) || !NOTE_ID.test(id) || !WORK_FEEDBACK_APPS.includes(app)) return false;
      try {
        const held = consumer(app);
        if (!held) return false;
        await held.known;
        if (held.c.status.state !== "up") return false;
        return parseWorkFeedbackAnswered(await held.c.call(WORK_FEEDBACK_ANSWER_CALL, { project, id, done: done === true }, timeoutMs));
      } catch {
        return false;
      }
    },
    async update(project, outline, app = "canvas", screen = null) {
      const absent: WorkBoardUpdate = { state: "absent" };
      if (!PROJECT.test(project) || !WORK_FEEDBACK_APPS.includes(app)) return absent;
      try {
        const held = consumer(app);
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // A provider that says what it has and does not have `update` is older: nothing to ask.
        if (st.state !== "up" || (st.peer && !st.peer.features.includes(WORK_FEEDBACK_UPDATE_FEATURE))) return absent;
        const sent = fitWorkUpdate(outline, screen && st.peer?.features.includes(WORK_FEEDBACK_SCREEN_FEATURE) ? screen : null);
        return parseWorkFeedbackUpdated(await held.c.call(WORK_FEEDBACK_UPDATE_CALL, { project, outline: sent.outline, ...(sent.screen ? { screen: sent.screen } : {}) }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async asks(app = "creative") {
      if (!WORK_FEEDBACK_APPS.includes(app)) return false;
      try {
        const held = consumer(app);
        if (!held) return false;
        await held.known;
        const st = held.c.status;
        return st.state === "up" && !!st.peer?.features.includes(WORK_FEEDBACK_ASK_FEATURE);
      } catch {
        return false;
      }
    },
    async screens(app = "canvas") {
      if (!WORK_FEEDBACK_APPS.includes(app)) return false;
      try {
        const held = consumer(app);
        if (!held) return false;
        await held.known;
        const st = held.c.status;
        return st.state === "up" && !!st.peer?.features.includes(WORK_FEEDBACK_SCREEN_FEATURE);
      } catch {
        return false;
      }
    },
    async question(project, question, app = "creative") {
      const absent: WorkAsked = { state: "absent" };
      const q = parseWorkQuestion(question);
      if (!PROJECT.test(project) || !q || !WORK_FEEDBACK_APPS.includes(app)) return absent;
      try {
        const held = consumer(app);
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only an app that says it takes questions is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_ASK_FEATURE)) return absent;
        return parseWorkFeedbackAsked(await held.c.call(WORK_FEEDBACK_ASK_CALL, { project, question: q }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async made(m) {
      const args = parseWorkFeedbackMade(m);
      if (!args) return "absent";
      try {
        const held = consumer("canvas");
        if (!held) return "absent";
        await held.known;
        const st = held.c.status;
        // Only a Canvas that says it takes `made` is told: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_MADE_FEATURE)) return "absent";
        return parseWorkFeedbackMadeAnswer(await held.c.call(WORK_FEEDBACK_MADE_CALL, args, timeoutMs));
      } catch {
        return "absent";
      }
    },
    async reviewMade(m) {
      const args = fitWorkReviewMade(m);
      if (!args) return "absent";
      try {
        const held = consumer("creative");
        if (!held) return "absent";
        await held.known;
        const st = held.c.status;
        // Only a Creative that says it takes `made` is told: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_MADE_FEATURE)) return "absent";
        return parseWorkFeedbackMadeAnswer(await held.c.call(WORK_FEEDBACK_MADE_CALL, args, timeoutMs));
      } catch {
        return "absent";
      }
    },
    async talk(key, o) {
      const absent: WorkTalk = { state: "absent" };
      const k = parseWorkSketchKey(key);
      if (!k) return absent;
      try {
        const held = consumer("creative");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Creative that says it answers `talk` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_TALK_FEATURE)) return absent;
        const back = o?.back === true && st.peer.features.includes(WORK_FEEDBACK_TALK_BACK_FEATURE);
        return parseWorkFeedbackTalk(await held.c.call(WORK_FEEDBACK_TALK_CALL, back ? { key: k, back: true } : { key: k }, timeoutMs), { back });
      } catch {
        return absent;
      }
    },
    async talkKey(project) {
      const absent: WorkTalkKey = { state: "absent" };
      if (typeof project !== "string" || !PROJECT.test(project)) return absent;
      try {
        const held = consumer("canvas");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Canvas that says it has `talk-key` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_TALK_KEY_FEATURE)) return absent;
        return parseWorkFeedbackTalkKey(await held.c.call(WORK_FEEDBACK_TALK_KEY_CALL, { project }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async boards(session) {
      const absent: WorkBoards = { state: "absent" };
      if (typeof session !== "string" || !SESSION_ID.test(session)) return absent;
      try {
        const held = consumer("canvas");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Canvas that says it answers `boards` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_BOARDS_FEATURE)) return absent;
        return parseWorkFeedbackBoards(await held.c.call(WORK_FEEDBACK_BOARDS_CALL, { session }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async talkBoard(key) {
      const absent: WorkTalkBoard = { state: "absent" };
      const k = parseWorkSketchKey(key);
      if (!k) return absent;
      try {
        const held = consumer("canvas");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Canvas that says it has `talk-board` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_TALK_BOARD_FEATURE)) return absent;
        return parseWorkFeedbackTalkBoard(await held.c.call(WORK_FEEDBACK_TALK_BOARD_CALL, { key: k }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async talkLive(key) {
      const absent: WorkTalkLive = { state: "absent" };
      const k = parseWorkSketchKey(key);
      if (!k) return absent;
      try {
        const held = consumer("creative");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Creative that says it has `talk-live` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_TALK_LIVE_FEATURE)) return absent;
        return parseWorkFeedbackTalkLive(await held.c.call(WORK_FEEDBACK_TALK_LIVE_CALL, { key: k }, timeoutMs));
      } catch {
        return absent;
      }
    },
    async reviewLive(sketch, session) {
      const absent: WorkTalkLive = { state: "absent" };
      const k = parseWorkSketchKey(sketch);
      if (!k || (session !== undefined && (typeof session !== "string" || !SESSION_ID.test(session)))) return absent;
      try {
        const held = consumer("creative");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Creative that says it has `review-live` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_REVIEW_LIVE_FEATURE)) return absent;
        const args = session === undefined ? { sketch: k } : { sketch: k, session };
        return parseWorkFeedbackTalkLive(await held.c.call(WORK_FEEDBACK_REVIEW_LIVE_CALL, args, timeoutMs));
      } catch {
        return absent;
      }
    },
    async boardNotes(session) {
      const absent: WorkBoardNotes = { state: "absent" };
      if (typeof session !== "string" || !SESSION_ID.test(session)) return absent;
      try {
        const held = consumer("canvas");
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // Only a Canvas that says it answers `board` is asked: an older one would answer the unknown call with nothing.
        if (st.state !== "up" || !st.peer?.features.includes(WORK_FEEDBACK_BOARD_FEATURE)) return absent;
        return parseWorkFeedbackBoardNotes(await held.c.call(WORK_FEEDBACK_BOARD_CALL, { session }, timeoutMs));
      } catch {
        return absent;
      }
    },
    rest() {
      for (const held of open.values()) { held.off(); try { held.c.close(); } catch { /* the bridge is gone */ } }
      open.clear();
    },
  };
}
