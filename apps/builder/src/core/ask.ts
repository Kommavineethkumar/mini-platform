// Ask the board and the session (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Ask the board and the session").
// Feedback used to flow one way: the person building the app could read what the board and the review session said, but not
// ask them anything. Now, at the top of the notes list (opened from the strip's Read or its count, or its "Ask"), one small
// field puts one question (one line, at most 140 characters) to the places that take questions, over `work.feedback.canvas`
// and `work.feedback.creative` (call `ask`). Canvas pins it on the board as a comment thread from Builder, Creative adds it to
// the review session as a card from Builder; what people answer there comes home as notes tied to it, and the list groups them
// under the question: "Should sign-up come before the tour? · 2 answers".
//
// With both a board and a review session that take questions, two quiet toggles, "Board" and "Review session", say where to
// ask (both on at first; at least one stays on). With one, there is no choice and the field names the place.
//
// Pure: the question as it may be sent, where it may go and the words for that, the book of questions asked (the newest few per
// app, on this device), and the list's grouping of answers under their question.
import { parseWorkQuestion, WORK_QUESTION_MAX, type WorkAsked, type WorkFeedbackApp } from "@mini/sdk";
import type { HomeNote } from "./feedback";

/** Where this device keeps the questions asked, per app (project). */
export const ASKS_KEY = "mini.builder.asks.v1";
/** At most this many apps are remembered, the newest, and this many questions each, the newest (five, asked in both places). */
export const ASKS_LIMITS = { projects: 40, questions: 10 } as const;
/** The longest question the field takes. */
export const QUESTION_MAX = WORK_QUESTION_MAX;
/** Where a question can go: the board the app was put on (Canvas), the review session started from it (Creative). */
export type AskPlace = WorkFeedbackApp;
/** The order places are named in. */
export const ASK_PLACES: readonly AskPlace[] = ["canvas", "creative"];
/** The toggles' words, when both places can be asked. */
export const PLACE_TOGGLE: Readonly<Record<AskPlace, string>> = { canvas: "Board", creative: "Review session" };

const has = (to: readonly AskPlace[], p: AskPlace) => to.includes(p);
const both = (to: readonly AskPlace[]) => has(to, "canvas") && has(to, "creative");
/** The places, in their order, each once. */
export const askPlaces = (to: Iterable<AskPlace>): AskPlace[] => { const set = new Set(to); return ASK_PLACES.filter((p) => set.has(p)); };

/** "the board", "the review session", "the board and the review session". */
const placeWords = (to: readonly AskPlace[]) => (both(to) ? "the board and the review session" : has(to, "canvas") ? "the board" : "the review session");
/** The field's words, by where it asks: "Ask the board…", "Ask the review session…", "Ask the board and the review session…". */
export const askPlaceholder = (to: readonly AskPlace[]): string => `Ask ${placeWords(to)}…`;
/** The field's name and the strip's "Ask" read out: "Ask the board", "Ask the review session", or both. */
export const askLabel = (to: readonly AskPlace[]): string => `Ask ${placeWords(to)}`;
/** The field's words when it asks only the review session (as before the board could be asked). */
export const ASK_PLACEHOLDER = askPlaceholder(["creative"]);
export const ASK_WORDS = "Ask";
/** What the strip's live region says once the question went in, by where: "Asked on the board and in the review session. …". */
export const askedLine = (to: readonly AskPlace[]): string =>
  `Asked ${both(to) ? "on the board and in the review session" : has(to, "canvas") ? "on the board" : "in the review session"}. Answers will come back here.`;
/** The line once the review session alone took it. */
export const ASKED_LINE = askedLine(["creative"]);
/** What it says when Creative would not take it (a view-only or ended session, or three questions still waiting). */
export const ASK_REFUSED_LINE = "The review session can't take a question now.";
/**
 * What it says when Creative did not answer: Builder's own observation, never a claim about Creative ("isn't open" was one; it
 * may be older, have its lab off, or be late). Say only what was confirmed (docs/design/trail.md).
 */
export const ASK_ABSENT_LINE = "Creative didn't answer. Open it and try again.";
/** What it says when Canvas would not take it (a view-only board, its history, presenting, or three questions still open). */
export const BOARD_ASK_REFUSED_LINE = "The board can't take a question now.";
/** What it says when Canvas did not answer, in the same way. */
export const BOARD_ASK_ABSENT_LINE = "Canvas didn't answer. Open it and try again.";

/** What one press did, per place it asked. */
export type AskResults = Partial<Record<AskPlace, WorkAsked>>;

/**
 * What the line says after Ask, and whether every place it asked took the question. All went: "Asked on the board and in the
 * review session. Answers will come back here." A part that did not go: what went first, then why the other did not, in plain
 * words, as the in-step line says it.
 */
export function askSaid(results: AskResults): { text: string; ok: boolean } {
  const asked = ASK_PLACES.filter((p) => results[p]?.state === "asked");
  const failed = ASK_PLACES.filter((p) => results[p] && results[p]?.state !== "asked");
  const why = failed.map((p) => (p === "canvas"
    ? results[p]?.state === "refused" ? BOARD_ASK_REFUSED_LINE : BOARD_ASK_ABSENT_LINE
    : results[p]?.state === "refused" ? ASK_REFUSED_LINE : ASK_ABSENT_LINE));
  return { text: [...(asked.length ? [askedLine(asked)] : []), ...why].join(" "), ok: failed.length === 0 && asked.length > 0 };
}
/** How long a line about a question stays. */
export const ASKED_MS = 5000;
/** A group's heading when its question was asked on another device, or is no longer among the newest kept here. */
export const EARLIER_QUESTION = "An earlier question";

/** What the list says when it opens from "Ask the session" with nothing come back yet. */
export const NO_NOTES_LINE = "No notes yet.";
/** The strip's action when there are no notes but the board or the review session takes questions (named in full by `askLabel`). */
export const ASK_SESSION_WORDS = "Ask";
/** The heading over the questions sent here that nothing has answered yet. */
export const WAITING_HEADING = "Waiting for answers";

/**
 * A question asked here: the opaque id the place gave it, its words and when, and where it went (the board, or the review
 * session when left out, as questions were kept before the board could be asked); `answered` once an answer to it has come
 * back (so it never reads as waiting again after its answers are marked done). A question asked in both places is kept once
 * for each, with the same words and time.
 */
export interface AskedQuestion { id: string; text: string; at: number; to?: "canvas"; answered?: true }
export type AskBook = { project: string; questions: AskedQuestion[] }[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** What the field holds, as it may be sent: one line, spaces at the ends dropped, 1 to 140 characters; null otherwise. */
export const questionOf = (typed: string): string | null => parseWorkQuestion(typed);

const readQuestion = (v: unknown): AskedQuestion | null => {
  const o = v as { id?: unknown; text?: unknown; at?: unknown; to?: unknown; answered?: unknown } | null;
  if (!o || typeof o.id !== "string" || !ID.test(o.id) || typeof o.at !== "number" || !Number.isFinite(o.at)) return null;
  const text = parseWorkQuestion(o.text);
  if (!text) return null;
  return { id: o.id, text, at: o.at, ...(o.to === "canvas" ? { to: "canvas" as const } : {}), ...(o.answered === true ? { answered: true as const } : {}) };
};

/** Where a kept question went. */
export const askedTo = (q: Pick<AskedQuestion, "to">): AskPlace => q.to ?? "creative";

/** The book as stored: well-formed entries only, each app once (the last kept), the newest apps last. */
export function readAskBook(stored: unknown): AskBook {
  const list = Array.isArray((stored as { projects?: unknown } | null)?.projects) ? (stored as { projects: unknown[] }).projects : [];
  const by = new Map<string, AskedQuestion[]>();
  for (const e of list) {
    const o = e as { project?: unknown; questions?: unknown } | null;
    if (!o || typeof o.project !== "string" || !PROJECT.test(o.project) || !Array.isArray(o.questions)) continue;
    by.delete(o.project);
    by.set(o.project, o.questions.map(readQuestion).filter((q): q is AskedQuestion => q !== null).slice(-ASKS_LIMITS.questions));
  }
  return [...by].map(([project, questions]) => ({ project, questions })).slice(-ASKS_LIMITS.projects);
}

/** The questions asked about `project` here, oldest first. */
export const asksFor = (book: AskBook, project: string | null | undefined): AskedQuestion[] =>
  project ? book.find((e) => e.project === project)?.questions ?? [] : [];

/** The book with `q` kept for `project`, the newest five; that app becomes the newest. */
export function keepAsk(book: AskBook, project: string, q: AskedQuestion): AskBook {
  if (!PROJECT.test(project) || !readQuestion(q)) return book;
  const questions = [...asksFor(book, project).filter((x) => x.id !== q.id), q].slice(-ASKS_LIMITS.questions);
  return [...book.filter((e) => e.project !== project), { project, questions }].slice(-ASKS_LIMITS.projects);
}

/** The book with every question of `project` that one of `notes` answers marked answered; the same book when nothing changes. */
export function markAnswered(book: AskBook, project: string | null | undefined, notes: readonly HomeNote[]): AskBook {
  const ids = new Set(notes.map((n) => n.answers).filter((a): a is string => !!a));
  const asked = asksFor(book, project);
  if (!project || !ids.size || !asked.some((q) => !q.answered && ids.has(q.id))) return book;
  const questions = asked.map((q) => (!q.answered && ids.has(q.id) ? { ...q, answered: true as const } : q));
  return book.map((e) => (e.project === project ? { project, questions } : e));
}

/** The questions sent here that nothing has answered yet, newest first: "Waiting for answers". */
export const waitingQuestions = (asked: readonly AskedQuestion[], notes: readonly HomeNote[]): AskedQuestion[] =>
  asked.filter((q) => !q.answered && !notes.some((n) => n.answers === q.id)).sort((a, b) => b.at - a.at);

/** One question waiting, once however many places it went to, with the places still waiting for their first answer. */
export interface WaitingQuestion { id: string; text: string; at: number; to: AskPlace[] }
/** The same question asked in both places at once: its words and time. */
const askedTogether = (q: Pick<AskedQuestion, "text" | "at">) => `${q.at}\n${q.text}`;

/** `waitingQuestions`, a question asked in both places shown once, with where it still waits: newest first. */
export function waitingByQuestion(asked: readonly AskedQuestion[], notes: readonly HomeNote[]): WaitingQuestion[] {
  const out = new Map<string, WaitingQuestion>();
  for (const q of waitingQuestions(asked, notes)) {
    const k = askedTogether(q);
    const w = out.get(k);
    if (w) w.to = askPlaces([...w.to, askedTo(q)]);
    else out.set(k, { id: q.id, text: q.text, at: q.at, to: [askedTo(q)] });
  }
  return [...out.values()];
}

/** Where a waiting question went, in words: "On the board", "In the review session", "On the board and in the review session". */
export const waitingWhere = (to: readonly AskPlace[]): string =>
  both(to) ? "On the board and in the review session" : has(to, "canvas") ? "On the board" : "In the review session";

/** What is stored: a versioned record, so a later shape can be told apart. */
export const storedAsks = (book: AskBook) => ({ v: 1, projects: book });

/** One row of the notes list: a note on its own, or a question with the notes that answer it. */
export type ListRow = { kind: "note"; note: HomeNote } | { kind: "question"; id: string; text: string; answers: HomeNote[] };

/**
 * The list in the order it shows: notes newest first, as they come; the notes that answer one question gathered under it, the
 * group standing where its newest answer would (the oldest answer first under the question, as a conversation reads). A
 * question with no answer yet is not shown: the list holds what came back.
 */
export function listRows(notes: readonly HomeNote[], asked: readonly AskedQuestion[]): ListRow[] {
  const rows: ListRow[] = [];
  const groups = new Map<string, Extract<ListRow, { kind: "question" }>>();
  for (const n of notes) {
    if (!n.answers) { rows.push({ kind: "note", note: n }); continue; }
    // A question asked on the board and in the review session at once is one group: each answer says where it came from.
    const q = asked.find((x) => x.id === n.answers);
    const k = q ? askedTogether(q) : `id:${n.answers}`;
    let g = groups.get(k);
    if (!g) {
      g = { kind: "question", id: n.answers, text: q?.text ?? EARLIER_QUESTION, answers: [] };
      groups.set(k, g);
      rows.push(g);
    }
    g.answers.push(n);
  }
  for (const g of groups.values()) g.answers.sort((a, b) => a.at - b.at);
  return rows;
}

/** The notes in the order the list shows them, for moving the focus after one leaves. */
export const rowNotes = (rows: readonly ListRow[]): HomeNote[] => rows.flatMap((r) => (r.kind === "note" ? [r.note] : r.answers));

/** "1 answer", "2 answers". */
export const answerCount = (n: number): string => (n === 1 ? "1 answer" : `${n} answers`);

/** A group's heading: "Should sign-up come before the tour? · 2 answers". */
export const questionHeading = (row: Pick<Extract<ListRow, { kind: "question" }>, "text" | "answers">): string => `${row.text} · ${answerCount(row.answers.length)}`;
