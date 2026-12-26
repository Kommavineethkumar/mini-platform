// Parking lot (Labs): a card that is good but not for now goes into the session's parking lot instead of being deleted,
// and comes back when its time comes. The idea comes from vibrant.design's "Sardine Tin Mini-Projects" by Anni Wang
// (https://vibrant.design/feed/ee7afuq-sardine-tin-mini-projects), a page of small projects as numbered tickets spilling
// out of an open tin, with a "Surprise me" die. Nothing is copied. What is Mini's own:
// - it is the facilitator's parking lot, which every good session keeps: "park it" moves a card off the board without
//   losing it, so the room can move on without anyone feeling their idea was thrown away;
// - each parked card is a numbered ticket ("No. 03") that keeps its lane, who wrote it and who parked it, and its votes
//   stay with it, ready for when it comes back;
// - parking the top card of a stack parks the whole stack, and bringing the cards back puts the stack together again;
// - "Surprise me" draws one ticket at random and brings it back into its lane, for when a session needs a nudge;
// - near the end of a session with an end time, the lot says how many cards are still parked, once, so they are looked
//   at before everyone leaves, which is when a parking lot is meant to be gone through;
// - the summary lists the parked cards under their own heading, so nothing parked is lost when the session is copied.
// Parked is a place, not a lock: anyone who can write in the session can park a card or bring it back, and with the lab
// off every card shows on the board as before.
import { LIMITS, oneLine, type Card, type Entry, type Item, type Lane, type Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const PARK_SETTING = "labsPark";
/** The lab is on only when the setting is exactly `true`. */
export function parkLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[PARK_SETTING] === true;
}

/** A card put in the parking lot: which card, who parked it and when. Bringing it back deletes this entry. */
export interface Park { t: "park"; card: string; by: Person; at: number }
/** Where a card's parking is kept: one place per card, so parking it twice is still one ticket. */
export const parkId = (card: string): string => `p:${card}`;

/** How soon before a session's end the lot points out the cards still parked. */
export const LAST_CALL_MS = 5 * 60_000;

/** Why a value cannot be stored as a parking; null when it can. Who and when are checked with every other item. */
export function parkProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => k !== "t" && k !== "card" && k !== "by" && k !== "at")) return "The parked card cannot be read.";
  return typeof x.card === "string" && x.card.trim() !== "" && x.card.length <= LIMITS.id ? null : "The parking does not say which card it is for.";
}

/** One ticket in the lot: the card as it was parked, its number and where it goes back to. */
export interface Ticket {
  /** The card's id. */
  id: string;
  /** Its number in the lot, from 1, in the order the cards were parked. */
  no: number;
  card: Card;
  /** Who parked it, and when. */
  by: string;
  at: number;
}

/**
 * The tickets in the lot, numbered in the order the cards were parked. A parking counts only while its card is in the
 * session; a card deleted after it was parked leaves no ticket behind.
 */
export function ticketsOf(entries: Iterable<Entry<Item>>): Ticket[] {
  const cards = new Map<string, Card>();
  const parks: Park[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") cards.set(e.id, v);
    else if (v.t === "park" && e.id === parkId(v.card)) parks.push(v);
  }
  if (parks.length === 0) return [];
  const out: Ticket[] = [];
  parks.sort((a, b) => a.at - b.at || (a.card < b.card ? -1 : a.card > b.card ? 1 : 0));
  for (const p of parks) {
    const card = cards.get(p.card);
    if (card) out.push({ id: p.card, no: out.length + 1, card, by: p.by.name, at: p.at });
  }
  return out;
}

/** The session without its parked cards: the same array when nothing is parked, so nothing downstream redraws. Votes,
 *  reactions and stacks stay where they are kept and show again with the card. */
export function withoutParked<T extends Entry<Item>>(entries: T[], tickets: readonly Ticket[]): T[] {
  if (tickets.length === 0) return entries;
  const ids = new Set(tickets.map((t) => t.id));
  return entries.filter((e) => !ids.has(e.id));
}

/** A ticket's number as it is printed on it: "No. 03". */
export const ticketNo = (n: number): string => `No. ${String(n).padStart(2, "0")}`;

/** "1 card parked", "3 cards parked". */
export const parkedText = (n: number): string => (n === 1 ? "1 card parked" : `${n} cards parked`);

/** The lane a ticket goes back to, by its title; the first lane when its own is not in this kind of session. */
export function laneTitle(lanes: readonly Lane[], id: string): string {
  return (lanes.find((l) => l.id === id) ?? lanes[0])?.title ?? "";
}

/** What the session hears when a card is parked: "Parked: Weekly demo. 3 cards parked." */
export const parkSaid = (text: string, n: number): string => `Parked: ${oneLine(text, 60)}. ${parkedText(n)}.`;

/** What the session hears when a ticket comes back: "No. 02 is back in Ideas: Weekly demo." */
export const backSaid = (t: Pick<Ticket, "no" | "card">, lane: string): string => `${ticketNo(t.no)} is back in ${lane}: ${oneLine(t.card.text, 60)}.`;

/** One ticket drawn at random. `rand` gives a number from 0 up to 1, as Math.random does. */
export function drawOne<T>(tickets: readonly T[], rand: () => number = Math.random): T | null {
  if (tickets.length === 0) return null;
  const i = Math.min(tickets.length - 1, Math.max(0, Math.floor(rand() * tickets.length)));
  return tickets[i] ?? null;
}

/** Whether the session is in its last minutes: it has an end time, has not ended, and ends within LAST_CALL_MS. */
export const lastCall = (ends: number | undefined, now: number): boolean => ends !== undefined && now < ends && ends - now <= LAST_CALL_MS;

/** The line the lot shows in a session's last minutes: "The session ends soon. 2 cards are still parked." */
export const lastCallText = (n: number): string => `The session ends soon. ${n === 1 ? "1 card is" : `${n} cards are`} still parked.`;

/** The summary's part for the lot, after the lanes: nothing when no card is parked. Votes are left out, as the lanes
 *  leave them out while the votes are hidden; a parked card's votes are shown when it is back. */
export function parkedSummary(tickets: readonly Ticket[], lanes: readonly Lane[]): string {
  if (tickets.length === 0) return "";
  const out = ["", "## Parked for later", ""];
  for (const t of tickets) out.push(`- ${t.card.text.replace(/\s+/g, " ").trim()} (${laneTitle(lanes, t.card.lane)})`);
  return `${out.join("\n")}\n`;
}
