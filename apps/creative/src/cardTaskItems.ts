// A card that became a task (cardTasks.ts): what the session's room keeps of it. Only which task it is and who made it: where
// the task stands lives on the Board and is never copied here. Kept apart from cardTasks.ts so the model can check these items
// without importing the rest, as answerItems.ts is.
import type { Person } from "./model";

/**
 * The one task a card has, at `cardTaskId`, so two people who press at once never make two. `making`: someone took the place
 * and their task is on its way; `made`: `task` is its id on the Board. `title`: the words the task was made with.
 */
export type CardTask = { t: "task"; card: string; title: string; by: Person; at: number } & ({ state: "making" } | { state: "made"; task: string });

/** A card's task as it is read (cardTasks.ts `tasksOf`). `from`: the card was made from this very task, as its own source says. That is
 *  never written: the room keeps only the tasks made from a card. */
export type CardTaskHere = CardTask & { from?: true };
/** One that is made, so there is a task to ask the Board about. */
export type MadeCardTask = Extract<CardTaskHere, { state: "made" }>;

export const CARD_TASK_PREFIX = "task:";
export const cardTaskId = (card: string): string => `${CARD_TASK_PREFIX}${card}`;
/** The longest title the Board takes. */
export const TASK_TITLE_MAX = 200;

const KEYS: readonly string[] = ["t", "card", "title", "by", "at", "state", "task"];
const isText = (x: unknown, max: number): boolean => typeof x === "string" && x.trim() !== "" && x.length <= max;

/** Why a value cannot be stored as a card's task; null when it can. (`by` and `at` are checked by the model.) Strict: nothing else rides along. */
export function cardTaskProblem(x: Record<string, unknown>): string | null {
  if (!Object.keys(x).every((k) => KEYS.includes(k)) || !isText(x.title, TASK_TITLE_MAX)) return "The card's task cannot be read.";
  if (!isText(x.card, 256)) return "The task does not say which card it is from.";
  return (x.state === "making" && x.task === undefined) || (x.state === "made" && isText(x.task, 200)) ? null : "The card's task does not say which task it is.";
}
