// "Is this still right?" on a card of a shared deck: what a person knows changes, and a card goes on saying what it said. Whoever
// doubts one asks, everyone who has the deck sees it with the answer, and it ends when somebody changes the card or says it is
// right. Pure; useWays.ts reads and writes the room.
//
// One entry a card, `q:<card>`, in the room of the ways to remember it (ways.ts). It is about what the card said then (`as`):
// once the card says something else, the question is answered and no old "checked" stands under a new answer.
import type { Pair } from "./decks";
import { pageProblem } from "./page";
import { cleanWho, isDay, saying, shortWho, TAG } from "./team";
import { wantedProblem } from "./wanted";
import { tidyWay, WAY_MAX, wayProblem } from "./ways";

/** `ask`: what looks off, in a line. It may be "". `from` and `who` are the person who asks: a question that Undo puts back is
 *  written by somebody else, and still theirs. */
export interface AskValue { ask: string; from: string; who: string; as: string }
/** `right` is the day on which somebody said so. */
export interface RightValue { right: number; from: string; who: string; as: string }
export type Check = AskValue | RightValue;

export const checkEntry = (card: string): string => `q:${card}`;
const SAID = /^[a-z0-9]{1,16}$/;

export function checkProblem(id: string, v: unknown): string | null {
  const { ask, right, from, who, as } = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof AskValue | keyof RightValue, unknown>>;
  if (!id.startsWith("q:") || !TAG.test(id.slice(2)) || !shortWho(who) || typeof from !== "string" || !from || from.length > 200 || typeof as !== "string" || !SAID.test(as)) return "not a question about a card";
  const one = right === undefined ? typeof ask === "string" && ask.length <= WAY_MAX && tidyWay(ask) === ask : ask === undefined && isDay(right);
  return one ? null : "not a question about a card";
}

/** Why a value of that room is none of what people leave there: a way to remember a card, this, a card without an answer, or the web page it is from. */
export const leftProblem = (id: string, v: unknown): string | null => (id.startsWith("q:") ? checkProblem(id, v) : id.startsWith("n:") ? wantedProblem(id, v) : id.startsWith("s:") ? pageProblem(id, v) : wayProblem(id, v));

/** The question or the answer that stands on a card as it is now. */
export function checkOf(entries: readonly { id: string; value: unknown }[], card: string, pair: Pair): Check | undefined {
  const value = entries.find((e) => e.id === checkEntry(card))?.value as Check | undefined;
  return value?.as === saying(pair) ? { ...value, who: cleanWho(value.who) } : undefined;
}
export const isAsked = (c: Check | undefined): c is AskValue => !!c && "ask" in c;
