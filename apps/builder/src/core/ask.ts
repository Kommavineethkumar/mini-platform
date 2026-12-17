// Ask the session (Trail, Labs: Builder `labsTrail`; docs/design/trail.md "Ask the session"). Feedback used to flow one way: the
// person building the app could read what the review session said, but not ask it anything. Now, at the top of the notes list
// (opened from the strip's Read or its count), when the app has a review session and that Creative takes questions, one small
// field, "Ask the review session…", puts one question (one line, at most 140 characters) to the session over
// `work.feedback.creative` (call `ask`). Creative shows it as a card from Builder; the cards people put right under it come home
// as notes tied to it, and the list groups them under the question: "Should sign-up come before the tour? · 2 answers".
//
// Pure: the question as it may be sent, the book of questions asked (the newest few per app, on this device), and the list's
// grouping of answers under their question.
import { parseWorkQuestion, WORK_QUESTION_MAX } from "@mini/sdk";
import type { HomeNote } from "./feedback";

/** Where this device keeps the questions asked, per app (project). */
export const ASKS_KEY = "mini.builder.asks.v1";
/** At most this many apps are remembered, the newest, and this many questions each, the newest. */
export const ASKS_LIMITS = { projects: 40, questions: 5 } as const;
/** The longest question the field takes. */
export const QUESTION_MAX = WORK_QUESTION_MAX;
/** The field's words. */
export const ASK_PLACEHOLDER = "Ask the review session…";
export const ASK_WORDS = "Ask";
/** What the strip's live region says once the question went in. */
export const ASKED_LINE = "Asked. Answers will come back here.";
/** What it says when Creative would not take it (a view-only or ended session, or three questions still waiting). */
export const ASK_REFUSED_LINE = "The review session can't take a question now.";
/** What it says when Creative did not answer. */
export const ASK_ABSENT_LINE = "Creative isn't open. Open it and try again.";
/** How long a line about a question stays. */
export const ASKED_MS = 5000;
/** A group's heading when its question was asked on another device, or is no longer among the newest kept here. */
export const EARLIER_QUESTION = "An earlier question";

/** What the list says when it opens from "Ask the session" with nothing come back yet. */
export const NO_NOTES_LINE = "No notes yet.";
/** The strip's action when there are no notes but the review session takes questions. */
export const ASK_SESSION_WORDS = "Ask the session";
/** The heading over the questions sent here that nothing has answered yet. */
export const WAITING_HEADING = "Waiting for answers";

/**
 * A question asked here: the opaque id Creative gave it, its words and when; `answered` once an answer to it has come back (so
 * it never reads as waiting again after its answers are marked done).
 */
export interface AskedQuestion { id: string; text: string; at: number; answered?: true }
export type AskBook = { project: string; questions: AskedQuestion[] }[];

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** What the field holds, as it may be sent: one line, spaces at the ends dropped, 1 to 140 characters; null otherwise. */
export const questionOf = (typed: string): string | null => parseWorkQuestion(typed);

const readQuestion = (v: unknown): AskedQuestion | null => {
  const o = v as { id?: unknown; text?: unknown; at?: unknown } | null;
  if (!o || typeof o.id !== "string" || !ID.test(o.id) || typeof o.at !== "number" || !Number.isFinite(o.at)) return null;
  const text = parseWorkQuestion(o.text);
  if (!text) return null;
  return (o as { answered?: unknown }).answered === true ? { id: o.id, text, at: o.at, answered: true } : { id: o.id, text, at: o.at };
};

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
    let g = groups.get(n.answers);
    if (!g) {
      g = { kind: "question", id: n.answers, text: asked.find((q) => q.id === n.answers)?.text ?? EARLIER_QUESTION, answers: [] };
      groups.set(n.answers, g);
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
