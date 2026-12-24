// Bring cards from another project (Labs, `labsCarry`; the other way of carry.ts): in a session, one press reads the lists of
// sessions in the person's other places, a second one the cards of the session they pick, and the ones they tick are added here as
// their own. Nothing is written there, and nothing read is kept. The shell does the reading (`mini.places`), decides whose words may
// come (a team's stay in its organisation), and says when it will not; here, what could not come is only left out of sight.
//
// What the session there hides from this person stays hidden: its cards are read as its own board reads them (`pickFrom`). Never
// brought: who wrote or voted, votes and any order made from them, answers, reactions, comments, links to tasks, ids.
// Pure: the screen (BringSheet.tsx) and the tests share these functions.
import type { Context } from "@mini/types";
import type { CollabScope } from "@mini/types/collab";
import type { LookAnswer } from "@mini/sdk";
import { BREAKOUT_ID, breakoutOf, breakoutOn, cardTables, joinsOf, seatsOf, withoutOtherTables } from "./breakout";
import { askedOut, CALM_ID, calmOf, mayJoin, withoutCalm } from "./calm";
import { CARRY_LIMITS, carryCard, hasPictures, laneIn, type CarryCard } from "./carry";
import type { Place, Seen } from "./elsewhere";
import { boardOf, fold, LANES, validItem, type Entry, type Item, type Kind, type Lane, type Listed, type SessionList } from "./model";
import { ticketsOf, withoutParked } from "./park";
import { downOf, ROUND_ID, roundOf, withoutDown } from "./round";

export const BRING = "Bring cards from another project…";
export const BRING_TITLE = "Bring cards from another project";
export const BRING_MAX = CARRY_LIMITS.cards;

export const NONE_TO_BRING = "No sessions to bring cards from yet.";
export const NO_CARDS_THERE = "This session has no cards to bring.";
export const GONE_THERE = "This session cannot be opened now.";
export const CARDS_FAILED = "The cards could not be read.";
export const BRING_FAILED = "The cards could not be added";

type Here = Pick<CollabScope, "kind" | "account" | "orgId">;

/** Whether cards from `there` may come here: the shell's own rule (`mayGo`), so that no session is offered that it would refuse. */
export function mayCome(there: Context, here: Here): boolean {
  return !there.account || (!!there.org && there.account === here.account && there.org === here.orgId);
}

/** The places whose cards may come here, and the others. */
export function comingFrom(seen: Seen, here: Here): { seen: Seen; stay: Place[] } {
  const places = seen.places.filter((p) => mayCome(p.context, here));
  return { seen: { ...seen, places }, stay: seen.places.filter((p) => !places.includes(p)) };
}

/** Said once under the list when places were left out. A personal workspace is in no organisation, so nothing there is "another" one. */
export const stayWords = (here: Here): string => (here.kind === "personal" ? "Cards of a team stay in its organisation." : "Cards of another organisation stay there.");

/** A place's sessions to bring cards from: on now, then the most recent; one still to come has the least to bring. */
export const bringRows = (list: SessionList): Listed[] => [...list.now, ...list.earlier, ...list.next];

/** A card there, under an id that is only this sheet's. */
export interface PickCard { key: string; card: CarryCard }
export interface PickLane { lane: Lane; cards: PickCard[] }
export interface PickBoard { lanes: PickLane[]; cards: number; /** Pictures and files, which stay there. */ media: number }

/** An id Creative gives a card, a picture or a file: the entries about something else are named after it. */
const CARD_LIKE = /^[A-Za-z0-9-]+$/;
/** What says what is hidden. When it was too large to come along, what it hides cannot be known. */
const HIDES = (id: string): boolean => id === CALM_ID || id === BREAKOUT_ID || id === ROUND_ID || /^(?:cp|cc|bj):/.test(id);

/**
 * The cards of a session there that this person sees on its board: without the ones face down in a writing round, hidden by the host,
 * written at another table or parked, in the order they were written. The effects are honoured whatever this person's own Labs say.
 * Null when the host closed the session to them, or when what it hides could not be read.
 * `me`: who the person is there; undefined in a workspace of their own, where everything is theirs.
 */
export function pickFrom(answer: Extract<LookAnswer, { ok: true }>, kind: Kind, me: string | undefined, now: number): PickBoard | null {
  const large = answer.large ?? [];
  // More was left out than the large ones: a session past the bounds, where what hides a card may be among what is missing.
  if (large.some(HIDES) || (answer.more ?? 0) > large.length) return null;
  const all: Entry<Item>[] = [];
  for (const { id, value } of answer.entries) if (validItem(id, value) === null) all.push({ id, value: value as Item });
  const calm = calmOf(all);
  let seen: Entry<Item>[] = [...withoutCalm(all, calm)];
  if (me !== undefined) {
    if (askedOut(calm, me) || !mayJoin(calm, me, null)) return null;
    seen = withoutDown(seen, downOf(seen, roundOf(all), me, now));
    const tables = breakoutOf(all), joins = joinsOf(all);
    if (breakoutOn(tables, now)) seen = withoutOtherTables(seen, cardTables(seen, tables, joins), seatsOf(tables, joins).get(me)?.id ?? "all");
  }
  seen = withoutParked(seen, ticketsOf(seen));
  const board = boardOf(seen, kind, me ?? "");
  let n = 0, media = large.filter((id) => CARD_LIKE.test(id) && !calm.cards.has(id)).length;
  const lanes = board.lanes.map(({ lane, cards }): PickLane => {
    const words = cards.filter((c) => !hasPictures([c]) && c.card.text.trim() !== "");
    media += cards.filter((c) => hasPictures([c])).length;
    return { lane, cards: words.map(({ card }) => ({ key: `c${n++}`, card: { ...carryCard(card), lane: lane.id } })) };
  });
  return { lanes: lanes.filter((l) => l.cards.length > 0), cards: n, media };
}

/** Only the cards whose words hold every word typed. */
export function findPicks(lanes: readonly PickLane[], typed: string): PickLane[] {
  const words = fold(typed).split(" ").filter(Boolean);
  if (words.length === 0) return [...lanes];
  return lanes.map((l) => ({ ...l, cards: l.cards.filter(({ card }) => { const t = fold(card.text); return words.every((w) => t.includes(w)); }) })).filter((l) => l.cards.length > 0);
}

export const mediaWords = (n: number): string => (n === 0 ? "" : n === 1 ? "1 picture or file stays there." : `${n} pictures and files stay there.`);
export const tooManyWords = (n: number): string => `Bring at most ${BRING_MAX} cards at a time. Untick ${n - BRING_MAX} to go on.`;

const lane = (kind: Kind, id: string): string => LANES[kind].find((l) => l.id === id)?.title ?? "";
/** Where cards go whose lane a session of this kind does not have, or "" when each has its own here. */
export const straysWords = (cards: readonly CarryCard[], kind: Kind): string =>
  cards.some((c) => laneIn(kind, c.lane) !== c.lane) ? `Cards whose lane is not here go to ${LANES[kind][0]?.title}.` : "";

/** Why these cards cannot be added now: the host locked a lane they go to. "" when they can. */
export function lockedWords(cards: readonly CarryCard[], kind: Kind, isLocked: (lane: string) => boolean): string {
  const ids = [...new Set(cards.map((c) => laneIn(kind, c.lane)))].filter(isLocked);
  return ids.length === 0 ? "" : `${ids.map((id) => lane(kind, id)).join(" and ")} ${ids.length === 1 ? "is" : "are"} locked here for now, so no cards can go there.`;
}
