// Several votes on a card (Labs): with a vote limit, each person can put up to three of their votes on one card, so the
// board shows how strongly people feel as well as how many. A person's votes on a card stay one entry, `n` saying how
// many; the board counts them the same with the lab on or off, and the lab only adds the way to put more on.

import { VOTE_STACK_MAX, type CardView, type VoteRules } from "./model";

export const COINS_SETTING = "labsCoins";

/** Whether Settings › Labs › Several votes on a card is on. */
export function coinsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[COINS_SETTING] === true;
}

/** How many of this person's votes are on the card: 0 when none. */
export const mineOn = (c: Pick<CardView, "mine" | "mineN">): number => (c.mine ? (c.mineN ?? 1) : 0);

/** Whether more votes can go on a card: only with a vote limit, while this person has some left, up to the most. */
export function canAddVote(c: Pick<CardView, "mine" | "mineN">, rules: VoteRules, left: number | null): boolean {
  return rules.votes > 0 && left !== null && left > 0 && mineOn(c) >= 1 && mineOn(c) < VOTE_STACK_MAX;
}

/** How a card's coins read, beside its vote: "2 of your votes" for a screen reader and the title. */
export const yourVotesText = (n: number): string => (n === 1 ? "1 of your votes" : `${n} of your votes`);

/** What the vote button does now, for its label: put one on, take one back, or take the last back. */
export function voteLabel(n: number, short: string, votes: string): string {
  if (n === 0) return `Vote for ${short}, ${votes}`;
  if (n === 1) return `Take back your vote for ${short}, ${votes}`;
  return `Take back one of your ${n} votes for ${short}, ${votes}`;
}

/** The label of the button that adds one more. */
export const addVoteLabel = (n: number, short: string): string => `Put another vote on ${short}, you have ${n} on it`;

/** What is said once a vote is added or taken back: "3 of your votes on Weekly demo." */
export function coinsSaid(n: number, short: string): string {
  return n === 0 ? `Took back your vote for ${short}` : `${n === 1 ? "1 of your votes is" : `${n} of your votes are`} on ${short}`;
}
