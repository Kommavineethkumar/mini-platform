// Answers on a card (answers.ts): what an answer is in a session's room, and how it is read. Kept apart from answers.ts so
// the model can check these items without importing the rest (answers.ts imports the model), as helperItems.ts is.
import type { ChangedMark, Person } from "./model";

/**
 * One person's answer to one card. Each is an entry of its own under `answerId`, so two people answering at once never
 * collide, and pressing Send twice, or answering from two windows, still leaves one answer. `edited`: when its writer last
 * changed the words. `changed`: dealt with in Builder, as a card's own mark (feedbackLink.ts); null when taken back.
 */
export interface Answer { t: "answer"; card: string; text: string; by: Person; at: number; edited?: number; changed?: ChangedMark | null }

export const ANSWER_PREFIX = "a:";
export const answerId = (card: string, person: string): string => `${ANSWER_PREFIX}${card}:${person}`;
/** The longest answer: as long as a card. */
export const ANSWER_MAX = 500;

const KEYS: readonly string[] = ["t", "card", "text", "by", "at", "edited", "changed"];
const BAD = "The answer cannot be read.";
const isTime = (x: unknown): boolean => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Why a value cannot be stored as an answer; null when it can. (`by`, `at` and the mark are checked by the model, as for
 *  every item a person writes.) Strict: nothing else rides along. */
export function answerProblem(x: Record<string, unknown>): string | null {
  if (!Object.keys(x).every((k) => KEYS.includes(k))) return BAD;
  if (typeof x.card !== "string" || x.card.trim() === "" || x.card.length > 256) return "The answer does not say which card it is for.";
  if (typeof x.text !== "string" || x.text.trim() === "") return "Write an answer first.";
  if (x.text.length > ANSWER_MAX) return `Keep an answer under ${ANSWER_MAX} characters.`;
  return x.edited === undefined || isTime(x.edited) ? null : BAD;
}

/** Whether an answer stands under its own id: one place for each person and card, and no answer in someone else's name. */
export const answerInPlace = (id: string, x: { card?: unknown; by?: unknown }): boolean =>
  id === answerId(String(x.card), String((x.by as Person | undefined)?.id));
