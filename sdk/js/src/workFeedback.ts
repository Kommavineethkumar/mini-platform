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

export const WORK_FEEDBACK_VERSION = "1.3.0";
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
/** What `update` carries. */
export interface WorkOutlineUpdate { project: string; outline: WorkOutline }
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

/** The `update` call's args, as a provider reads them: exactly `{ project, outline }`, within the call size. Null otherwise. */
export function parseWorkFeedbackUpdate(args: unknown): WorkOutlineUpdate | null {
  const o = rec(args);
  if (!o || !exactly(o, ["project", "outline"]) || jsonLen(o) > WORK_OUTLINE_LIMITS.argsChars) return null;
  const { project } = o;
  if (typeof project !== "string" || !PROJECT.test(project)) return null;
  const outline = parseWorkOutline(o.outline);
  return outline ? { project, outline } : null;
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
  const deadlineMs = o.deadlineMs ?? 2000, freshMs = o.freshMs ?? 5000, now = o.now ?? Date.now;
  const kept = new Map<string, { at: number; value: WorkFeedback | null }>();
  const reading = new Map<string, Promise<WorkFeedback | null>>();
  const read = (project: string): Promise<WorkFeedback | null> => {
    let p = reading.get(project);
    if (p) return p;
    p = Promise.resolve().then(() => answer(project)).then((out) => (out ? parseWorkFeedback(out) : null), () => null).then((value) => {
      kept.set(project, { at: now(), value });
      // Only a handful of projects are ever asked about; keep the newest few.
      if (kept.size > 16) kept.delete(kept.keys().next().value as string);
      return value;
    }).finally(() => reading.delete(project));
    reading.set(project, p);
    return p;
  };
  const marked = async (args: unknown): Promise<{ ok: boolean }> => {
    const a = parseWorkFeedbackAnswer(args);
    if (!a || !mark) return { ok: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), deadlineMs); });
    const ok = await Promise.race([Promise.resolve().then(() => mark(a)).then((v) => v === true, () => false), late]);
    clearTimeout(timer);
    // What was kept for this project no longer says the truth about this note.
    if (ok) kept.delete(a.project);
    return { ok };
  };
  const updated = async (args: unknown): Promise<{ ok: boolean; added: number; gone: number }> => {
    const no = { ok: false, added: 0, gone: 0 };
    const u = parseWorkFeedbackUpdate(args);
    if (!u || !bring) return no;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
    const out = await Promise.race([Promise.resolve().then(() => bring(u, now() + deadlineMs)).catch(() => null), late]);
    clearTimeout(timer);
    const added = count(out?.added), gone = count(out?.gone);
    if (added === null || gone === null) return no;
    // What was kept for this project no longer says the truth about the board.
    kept.delete(u.project);
    return { ok: true, added, gone };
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
  const features = [
    ...(mark ? [WORK_FEEDBACK_ANSWER_FEATURE] : []), ...(bring ? [WORK_FEEDBACK_UPDATE_FEATURE] : []), ...(put ? [WORK_FEEDBACK_ASK_FEATURE] : []),
  ];
  return link.provide(WORK_FEEDBACK_LINKS[app], {
    version: WORK_FEEDBACK_VERSION,
    ...(features.length ? { features } : {}),
    onCall: async (name, args) => {
      if (name === WORK_FEEDBACK_ANSWER_CALL) return marked(args);
      if (name === WORK_FEEDBACK_UPDATE_CALL) return bring ? updated(args) : null;
      if (name === WORK_FEEDBACK_ASK_CALL) return put ? asked(args) : null;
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
   * `update` feature, an error or a timeout; "refused" when the app would not; never throws.
   */
  update(project: string, outline: WorkOutline, app?: WorkFeedbackApp): Promise<WorkBoardUpdate>;
  /**
   * 1.3: whether `app` (Creative when left out) is there and says it takes questions (the feature `ask`). False for no provider,
   * an older app, an error or a timeout; never throws. Builder offers to ask a place only when this is true for it.
   */
  asks(app?: WorkFeedbackApp): Promise<boolean>;
  /**
   * 1.3: put one question (parsed by `parseWorkQuestion`) to `app` (Creative when left out): the review session from this
   * project, or the board it was put on. "absent" for no provider, an app without `ask`, a bad question or project, an error or
   * a timeout; "refused" when the app would not; never throws.
   */
  question(project: string, question: string, app?: WorkFeedbackApp): Promise<WorkAsked>;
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
    async update(project, outline, app = "canvas") {
      const absent: WorkBoardUpdate = { state: "absent" };
      if (!PROJECT.test(project) || !WORK_FEEDBACK_APPS.includes(app)) return absent;
      try {
        const held = consumer(app);
        if (!held) return absent;
        await held.known;
        const st = held.c.status;
        // A provider that says what it has and does not have `update` is older: nothing to ask.
        if (st.state !== "up" || (st.peer && !st.peer.features.includes(WORK_FEEDBACK_UPDATE_FEATURE))) return absent;
        return parseWorkFeedbackUpdated(await held.c.call(WORK_FEEDBACK_UPDATE_CALL, { project, outline: fitWorkOutline(outline) }, timeoutMs));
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
    rest() {
      for (const held of open.values()) { held.off(); try { held.c.close(); } catch { /* the bridge is gone */ } }
      open.clear();
    },
  };
}
