// Present a board (Labs): the host walks the room through the board, one stop at a time, and everyone's view goes with
// them. A stop is a card, a stack of cards that say the same thing, or a whole lane. The host picks the path (every card,
// one stop per lane, or the cards with the most votes, then reorders or drops stops), presses Start, and moves on with
// the arrow keys. Everyone with the lab on sees the stop big, in the middle of the window, and the board softly behind it.
//
// What is Mini's own, past a slide deck made from the board:
// - the deck is the board itself: nothing is copied out, a card edited while it is shown changes on the stage, and a card
//   deleted mid-show is passed over in words, not shown as a hole;
// - each stop flies out of its place on the board and back into it, so the room never loses where it is on the board;
// - the room answers while it plays: reactions rise over the stage, every stop keeps the room's answer, and the show
//   ends on the stops the room answered most (counted on each screen, never stored);
// - "Your card is up": the person who wrote the card on stage gets a quiet line saying so, so the host can hand them the
//   word without a call-out (never on an anonymous card);
// - anyone may step out with Explore on my own and look around the board; a small chip says where the show is and
//   Rejoin flies them back in, the words Mini's Browser walkthrough already uses;
// - each stop is also put "on screen" with the live session's spotlight, so people with the lab off still see the card.
//
// Stored: one entry, "show", with the path, which stop is on, and whether the show is on. Who is exploring on their own is
// presence only (`creative.show`), gone when they leave.
import { oneLine, writerOf, type Board, type CardView } from "./model";
import type { CardRecord } from "./cardRecord";
import { MAX_STOPS, type Stop, type StopKind } from "./showItems";
import type { Stacks } from "./stacks";

/** Creative's own Labs switch, in its manifest (default off). */
export const PRESENT_SETTING = "labsPresent";
/** The lab is on only when the setting is exactly `true`. */
export function presentLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[PRESENT_SETTING] === true;
}

/** How many cards "Most votes" puts on the path. */
export const TOP_STOPS = 10;
/** The presence `live` key under which this window says it is exploring on its own. */
export const ASIDE_KEY = "creative.show";

export { endShow, MAX_STOPS, moveTo, SHOW_ID, showOf, showProblem, startShow, STOP_KINDS, type Show, type Stop, type StopKind } from "./showItems";

// ---------------------------------------------------------------- what a stop shows

/** One card as a stop shows it. `byId` is only there when a person wrote it, to tell them their card is up. */
export interface StopCard { id: string; text: string; by: string; byId?: string; /** A record of an app the team made (cardRecord.ts). */ record?: CardRecord }

/** A stop as the stage draws it: its words, the lane it is in, and the cards it holds (one for a card). */
export interface StopView {
  key: string;
  k: StopKind;
  /** What the stop is called in the path and on the stage: the card's words, the stack's name, the lane's title. */
  title: string;
  lane: string;
  cards: StopCard[];
  /** What the live session puts on screen for this stop: the card, the stack's top card, or nothing for a lane. */
  spot: string | null;
}

const cardOf = (c: CardView): StopCard => ({ id: c.id, text: c.card.text, by: writerOf(c.card), ...(c.card.by ? { byId: c.card.by.id } : {}), ...(c.card.record ? { record: c.card.record } : {}) });

/** How many cards a lane stop shows at once. More are counted, not drawn. */
export const LANE_CARDS = 9;

/**
 * A stop as it stands on the board now, or null when what it names is no longer there (a deleted card, a stack that came
 * apart into one card is shown as that card).
 */
export function viewOf(stop: Stop, board: Board, stacks?: Stacks, names?: ReadonlyMap<string, string>): StopView | null {
  const key = `${stop.k}:${stop.id}`;
  if (stop.k === "lane") {
    const l = board.lanes.find((x) => x.lane.id === stop.id);
    if (!l) return null;
    const cards = l.cards.filter((c) => !stacks?.under.has(c.id)).map(cardOf);
    return { key, k: "lane", title: l.lane.title, lane: l.lane.title, cards, spot: null };
  }
  for (const l of board.lanes) {
    const c = l.cards.find((x) => x.id === stop.id);
    if (!c) continue;
    const pile = stop.k === "stack" ? stacks?.piles.get(c.id) : undefined;
    if (!pile?.length) return { key, k: "card", title: c.card.text, lane: l.lane.title, cards: [cardOf(c)], spot: c.id };
    const under = pile.map((id) => l.cards.find((x) => x.id === id)).filter((x): x is CardView => x !== undefined);
    return { key, k: "stack", title: names?.get(c.id) ?? oneLine(c.card.text, 60), lane: l.lane.title, cards: [cardOf(c), ...under.map(cardOf)], spot: c.id };
  }
  return null;
}

// ---------------------------------------------------------------- paths

export const PATH_KINDS = ["cards", "lanes", "votes"] as const;
export type PathKind = (typeof PATH_KINDS)[number];
export const PATH_TEXT: Record<PathKind, string> = { cards: "Every card", lanes: "One stop per lane", votes: "Most votes" };

/**
 * A path to start from. Every card goes lane by lane, a stack being one stop; one stop per lane leaves out empty lanes;
 * most votes takes the cards with votes, most first, up to TOP_STOPS (never while votes are hidden: the order would tell).
 */
export function suggestPath(board: Board, kind: PathKind, stacks?: Stacks, veiled = false): Stop[] {
  const own = (c: CardView): Stop => ({ k: stacks?.piles.get(c.id)?.length ? "stack" : "card", id: c.id });
  const tops = board.lanes.flatMap((l) => l.cards.filter((c) => !stacks?.under.has(c.id)));
  if (kind === "lanes") return board.lanes.filter((l) => l.cards.length > 0).map((l) => ({ k: "lane" as const, id: l.lane.id })).slice(0, MAX_STOPS);
  if (kind === "votes") {
    if (veiled) return [];
    const votes = new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c.votes] as const)));
    // A stack counts the votes of every card in it, as its "N more like this" does.
    const total = (c: CardView) => c.votes + (stacks?.piles.get(c.id) ?? []).reduce((n, id) => n + (votes.get(id) ?? 0), 0);
    return tops.map((c) => ({ c, v: total(c) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, TOP_STOPS).map((x) => own(x.c));
  }
  return tops.map(own).slice(0, MAX_STOPS);
}

/** Which paths there are to choose from: "Most votes" only once a card has a vote and the votes are shown. */
export function pathKinds(board: Board, veiled: boolean): PathKind[] {
  return board.votes > 0 && !veiled ? [...PATH_KINDS] : ["cards", "lanes"];
}

/** A stop moved one place up (-1) or down (1) on the path; the same path when it cannot move. */
export function moveStop(stops: readonly Stop[], i: number, by: -1 | 1): Stop[] {
  const j = i + by;
  if (i < 0 || i >= stops.length || j < 0 || j >= stops.length) return [...stops];
  const out = [...stops];
  [out[i], out[j]] = [out[j] as Stop, out[i] as Stop];
  return out;
}

// ---------------------------------------------------------------- words

export const PRESENT_LABEL = "Present the board";
export const START_TEXT = "Start presenting";
export const END_TEXT = "End the show";
export const EXPLORE_TEXT = "Explore on my own";
export const REJOIN_TEXT = "Rejoin";
export const YOUR_CARD_TEXT = "Your card is up";
export const GONE_TEXT = "This stop is no longer on the board.";
export const SHOW_FAILED = "The show could not be moved on. Try again.";

/** "Stop 3 of 8". */
export const stepText = (step: number, total: number): string => `Stop ${step + 1} of ${total}`;
/** Who is presenting, for the stage's label and the chip: "Ana is presenting", "You are presenting". */
export const presentingText = (name: string, mine: boolean): string => (mine ? "You are presenting" : `${name.trim() || "The host"} is presenting`);
/** How many people are exploring on their own, for the host. */
export const asideText = (n: number): string => (n === 1 ? "1 person is exploring on their own" : `${n} people are exploring on their own`);

/** What one stop is, on one line, for the path list and the "Next" preview. */
export function stopLine(v: StopView | null): string {
  if (!v) return "No longer on the board";
  if (v.k === "lane") return `${v.title} · ${cardsText(v.cards.length)}`;
  if (v.k === "stack") return `${oneLine(v.title, 50)} · stack of ${v.cards.length}`;
  return oneLine(v.title, 60);
}
const cardsText = (n: number): string => (n === 1 ? "1 card" : `${n} cards`);

/** What a screen reader hears as a stop comes on. Names are left out of a card with no one's name on it. */
export function stopSaid(v: StopView | null, step: number, total: number): string {
  const at = stepText(step, total);
  if (!v) return `${at}. ${GONE_TEXT}`;
  if (v.k === "lane") return `${at}: the ${v.title} lane, ${cardsText(v.cards.length)}.`;
  if (v.k === "stack") return `${at}: ${oneLine(v.title, 80)}, a stack of ${v.cards.length} in ${v.lane}.`;
  const by = v.cards[0]?.by;
  return `${at}: ${oneLine(v.title, 120)}${by ? `, by ${by}` : ""}, in ${v.lane}.`;
}

/** How big the stage draws a card's words: the shorter the words, the larger the type. */
export const sizeOf = (text: string): "short" | "medium" | "long" => (text.length <= 60 ? "short" : text.length <= 200 ? "medium" : "long");

// ---------------------------------------------------------------- the room's answer

/** Reactions counted per stop (by its key), on this screen only. */
export type Tally = ReadonlyMap<string, number>;

export function addReaction(tally: Tally, key: string, n = 1): Map<string, number> {
  const out = new Map(tally);
  out.set(key, (out.get(key) ?? 0) + n);
  return out;
}

/** The stops the room answered most, most first, at most `max`, only those with an answer. */
export function topAnswered(tally: Tally, max = 3): { key: string; n: number }[] {
  return [...tally].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, max).map(([key, n]) => ({ key, n }));
}

/** The heat of a stop's answer, 0 to 1, against how many people are here: a full room answering twice is all lit. */
export const warmth = (n: number, people: number): number => Math.max(0, Math.min(1, n / Math.max(2, people * 2)));

// ---------------------------------------------------------------- exploring on your own

/** Whether a peer's presence `live` says they are exploring on their own. */
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export function asideOf(live: Readonly<Record<string, unknown>> | null | undefined): boolean {
  const v = live?.[ASIDE_KEY];
  return isRecord(v) && v.aside === true;
}
