// Answers on a card. A card in a review's Questions lane, or one labelled Question in any session, asks something: people who
// can write answer it right there, and the answer stays on the card with its writer's name and time ("Ben: Yes, both sizes").
//
// - An answer is an ordinary item of the session's room (answerItems.ts), so everyone sees it as it is sent. One per person
//   and card: writing again changes yours. Only its writer changes or removes it.
// - A card with an answer reads "Answered", and its lane says how many are "still open". There is no separate "settled": a
//   question is open until somebody answers it, and removing the only answer opens it again.
// - A question Builder asked (askLink.ts) could already be answered by writing a card under it. Such a card still counts, so
//   the question reads "Answered" too, and it is not itself taken for a question unless it asks something.
// - Everything goes where the card goes: the recap and what is copied from it, and Delete with its Undo (model.ts removalOf).
//   An answer to Builder's own question goes home to Builder (feedbackLink.ts).
// - A Creative that does not know answers leaves them out (its model refuses the item, and the room skips it): its board is as
//   it was, and it cannot harm them.
//
// Everything here is pure; CardAnswers.tsx draws it and writes what people send.
import { answerProblem, type Answer } from "./answerItems";
import { answersOf } from "./answersRead";
import { dateText, laneOf, type Card, type Entry, type Item, type Kind } from "./model";

export * from "./answerItems";

/** An answer as its card shows it. */
export interface AnswerView { id: string; value: Answer; mine: boolean }

/** What a session asks and what was answered, by card id. */
export interface Questions {
  /** Every answer on a card that is there, first one first. */
  answers: ReadonlyMap<string, readonly AnswerView[]>;
  /** The cards that ask something. */
  asks: ReadonlySet<string>;
  /** The asking cards that have an answer. */
  answered: ReadonlySet<string>;
}
export const NO_QUESTIONS: Questions = { answers: new Map(), asks: new Set(), answered: new Set() };

/**
 * Whether a card asks something: labelled Question, a question from Builder, or in the Questions lane of a review.
 * `answering`: it was written under a question from Builder, so it answers that one unless its words ask something.
 */
export function asksSomething(card: Card, kind: Kind, answering = false): boolean {
  if (card.label === "question" || card.fromApp?.ask) return true;
  if (card.fromApp || laneOf(card, kind).id !== "question") return false;
  return !answering || /[?？؟]\s*$/u.test(card.text);
}

const signature = new WeakMap<Questions, string>();
const signed = (q: Questions): string => {
  let s = signature.get(q);
  if (s === undefined) {
    s = JSON.stringify([[...q.answers].map(([, l]) => l), [...q.asks], [...q.answered]]);
    signature.set(q, s);
  }
  return s;
};

/** The session's questions and answers. `last` is handed back when nothing about them changed, so a vote redraws none of it. */
export function questionsOf(entries: readonly Entry<Item>[], kind: Kind, me: string, last: Questions = NO_QUESTIONS): Questions {
  const cards = new Map<string, Card>();
  const answers = new Map<string, AnswerView[]>();
  let asked = false;
  for (const { id, value } of entries) if (value.t === "card") { cards.set(id, value); if (value.fromApp?.ask) asked = true; }
  for (const { id, value } of entries) {
    if (value.t !== "answer" || !cards.has(value.card) || answerProblem(value as unknown as Record<string, unknown>) !== null) continue;
    const list = answers.get(value.card), view = { id, value, mine: value.by.id === me };
    if (list) list.push(view); else answers.set(value.card, [view]);
  }
  for (const list of answers.values()) list.sort((a, b) => a.value.at - b.value.at || (a.id < b.id ? -1 : 1));
  // Which cards answer a question from Builder by where they stand: read only while there is such a question.
  const placed = asked ? answersOf(entries) : new Map<string, string>();
  const settled = new Set(placed.values());
  const asks = new Set<string>(), answered = new Set<string>();
  for (const [id, card] of cards) {
    if (!asksSomething(card, kind, placed.has(id))) continue;
    asks.add(id);
    if (answers.has(id) || settled.has(id)) answered.add(id);
  }
  const next: Questions = { answers, asks, answered };
  return signed(next) === signed(last) ? last : next;
}

/** How many of these cards still wait for an answer. */
export const openIn = (q: Questions, cards: Iterable<{ id: string }>): number => {
  let n = 0;
  for (const { id } of cards) if (q.asks.has(id) && !q.answered.has(id)) n++;
  return n;
};
/** What a lane says while questions in it are open. The Questions lane says of itself what they are. */
export const openText = (n: number, lane: string): string =>
  n === 0 ? "" : lane === "question" ? `${n} still open` : n === 1 ? "1 question still open" : `${n} questions still open`;

/** When an answer was written, short: its time today, else its date. */
export function answerTime(at: number, now: number, locale?: string): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString();
  return dateText(at, today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" }, locale);
}

/** An answer on one line, as the recap and what is copied from it say it: "Ben: Yes, both sizes". */
export const answerLine = (a: Pick<Answer, "by" | "text">): string => `${a.by.name}: ${a.text.replace(/\s+/g, " ").trim()}`;
/** A card's answers on one line each, for the recap. */
export const answerLines = (answers: ReadonlyMap<string, readonly AnswerView[]>) => (card: string): string[] =>
  (answers.get(card) ?? []).map((a) => answerLine(a.value));
