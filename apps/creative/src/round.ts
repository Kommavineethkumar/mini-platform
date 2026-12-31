// Writing round (Labs): a few quiet minutes in which everyone writes on their own, and nobody reads anyone else yet.
// The idea comes from vibrant.design's "Letterfield Lamp-Lit Writing" by Anirudh Pareek
// (https://vibrant.design/feed/sfggeag-letterfield-lamp-lit-writing), a dark, warm writing surface where only the words
// being written are lit. Nothing is copied. What is Mini's own:
// - it is a group's lamp, not one writer's: whoever runs the session starts a round of 3, 5 or 10 minutes for everyone;
// - while the round is on, the cards other people write go face down at the foot of their lane, as a small pile that says
//   how many and from whom, never what, so the first idea in the room cannot pull the others towards it;
// - the lane you are writing in is lit warm, like the one desk lamp left on, and the rest of the board dims a little;
// - a thin lamp line drains as the time goes, with the time left in words, and the round counts as people write
//   ("7 cards from 3 people so far"), so the room can feel it filling without reading a word;
// - when the time is up, or whoever runs it finishes early, the cards turn over into their lanes one after another, in
//   the order they were written, and the session hears it once: "The round is over. 7 cards from 3 people turned over."
// Face down is a courtesy, not a lock: the cards are in the session as always, and anyone with the lab off sees them.
import type { Card, Entry, Item, Person } from "./model";
import { inRoomTime, writtenAt } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). */
export const ROUND_SETTING = "labsRound";
/** The lab is on only when the setting is exactly `true`. */
export function roundLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[ROUND_SETTING] === true;
}

/** The one place in a session that holds its writing round. */
export const ROUND_ID = "round";
/** How long a round can be, in minutes. */
export const ROUND_MINUTES = [3, 5, 10] as const;
/** The longest a stored round may run: room for a later version to offer longer ones than this one shows. */
export const MAX_ROUND_MS = 60 * 60_000;

/** A writing round: when it starts and ends, who started it and when it was written. Finishing early writes it again
 *  with an earlier end. */
export interface Round { t: "round"; starts: number; ends: number; by: Person; at: number }

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Why a value cannot be stored as a round; null when it can. Only its own keys: nothing else rides along. */
export function roundProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => k !== "t" && k !== "starts" && k !== "ends" && k !== "by" && k !== "at")) return "The writing round cannot be read.";
  if (!isTime(x.starts) || !isTime(x.ends) || x.ends <= x.starts || x.ends - x.starts > MAX_ROUND_MS) return "The writing round's times cannot be read.";
  return null;
}

/** The session's round, read from its room: null when there is none or it cannot be read. */
export function roundOf(entries: Iterable<Entry<Item>>): Round | null {
  for (const e of entries) if (e.id === ROUND_ID && e.value.t === "round") return inRoomTime(e.value, e.at);
  return null;
}

/** Whether the round is on at `now`: started and not yet over. */
export const roundOn = (r: Round | null, now: number): r is Round => r !== null && r.starts <= now && now < r.ends;

/** A new round of `minutes`, starting now. */
export const newRound = (minutes: number, by: Person, now: number): Round => ({ t: "round", starts: now, ends: now + minutes * 60_000, by, at: now });

/** The same round, finished now. A round finished before it began still ends after it starts. */
export const finished = (r: Round, by: Person, now: number): Round => ({ t: "round", starts: r.starts, ends: Math.max(r.starts + 1, now), by, at: now });

/** A card someone else wrote while the round is on: it stays face down for this person until the round is over. A card an
 *  app wrote is not anyone's writing, and a card written before the round (even if edited during it) was already read. */
export function isFaceDown(card: Card, r: Round, me: string, mine = false, taken?: number): boolean {
  // Names off (Labs): a card with no name is someone's writing too; `mine` says it is this person's own.
  const others = card.by !== undefined ? card.by.id !== me : card.anon === true && !mine;
  const at = writtenAt(card.at, taken);
  return others && at >= r.starts && at < r.ends;
}

/** One face-down card, as much as the pile may tell: its lane, who wrote it and when. Never its words. */
export interface Down { id: string; lane: string; by: string; at: number }

/**
 * The face-down cards of a round that is on, in the order they were written. Empty when the round is not on. `mine`: the
 * anonymous cards this person wrote (Names off, Labs). A card with no name goes face down naming nobody.
 */
export function downOf(entries: Iterable<Entry<Item>>, r: Round | null, me: string, now: number, mine?: ReadonlySet<string>): Down[] {
  if (!roundOn(r, now)) return [];
  const out: Down[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card" && isFaceDown(v, r, me, mine?.has(e.id), e.at)) out.push({ id: e.id, lane: v.lane, by: v.by?.name ?? "", at: v.at });
  }
  return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The room as this person reads it while the round is on: face-down cards left out (and so their votes, reactions and
 *  stacks with them). The same array when nothing is face down, so nothing downstream redraws. */
export function withoutDown<T extends Entry<Item>>(entries: T[], down: readonly Down[]): T[] {
  if (down.length === 0) return entries;
  const ids = new Set(down.map((d) => d.id));
  return entries.filter((e) => !ids.has(e.id));
}

/** One lane's pile: how many face down and who wrote them, each name once, in the order they first wrote. */
export interface Pile { n: number; from: string[] }
export function pilesOf(down: readonly Down[]): Map<string, Pile> {
  const piles = new Map<string, Pile>();
  for (const d of down) {
    const p = piles.get(d.lane) ?? { n: 0, from: [] };
    p.n++;
    if (d.by !== "" && !p.from.includes(d.by)) p.from.push(d.by);
    piles.set(d.lane, p);
  }
  return piles;
}

/** The cards written in the round so far, by anyone, this person's own included: how many and by how many people. */
export function roundCount(entries: Iterable<Entry<Item>>, r: Round | null): { cards: number; people: number; unnamed?: number } {
  if (r === null) return { cards: 0, people: 0 };
  let cards = 0, unnamed = 0;
  const people = new Set<string>();
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "card") continue;
    const at = writtenAt(v.at, e.at);
    if (at < r.starts || at >= r.ends) continue;
    // Names off (Labs): a card with no name counts, but says nothing of how many people wrote.
    if (v.by === undefined) { if (v.anon === true) { cards++; unnamed++; } continue; }
    cards++;
    people.add(v.by.id);
  }
  return unnamed > 0 ? { cards, people: people.size, unnamed } : { cards, people: people.size };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** "7 cards from 3 people", "1 card from 1 person", "No cards yet". */
export function countText(c: { cards: number; people: number; unnamed?: number }): string {
  if (c.cards === 0) return "No cards yet";
  // With any card written without a name, how many people wrote would help place them: only the cards are counted.
  if (c.unnamed) return plural(c.cards, "card", "cards");
  return `${plural(c.cards, "card", "cards")} from ${plural(c.people, "person", "people")}`;
}

/** The time left, in words for the round's line: "4 min left", "1 min left", "40 sec left". */
export function leftText(ms: number): string {
  if (!(ms > 0)) return "Time is up";
  // Under a minute it counts in tens of seconds; the last few seconds of a minute still read as a minute, never "60 sec".
  if (ms <= 50_000) return `${Math.ceil(ms / 10_000) * 10} sec left`;
  return `${Math.ceil(ms / 60_000)} min left`;
}

/** The time left as a clock, for the bar's tabular digits: "4:59", "0:07". */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A pile's words, for its label: "3 cards face down, from Ben and Asha". */
export function pileText(p: Pile): string {
  const names = p.from.length <= 1 ? p.from.join("") : `${p.from.slice(0, -1).join(", ")} and ${p.from[p.from.length - 1]}`;
  return `${plural(p.n, "card", "cards")} face down${names ? `, from ${names}` : ""}`;
}

/** How a round's length reads in the menu: "3 minutes". */
export const minutesText = (n: number): string => plural(n, "minute", "minutes");

/** What the session hears when the round ends. */
export function overText(c: { cards: number; people: number; unnamed?: number }): string {
  return c.cards === 0 ? "The round is over. Nobody wrote a card." : `The round is over. ${countText(c)} turned over.`;
}
