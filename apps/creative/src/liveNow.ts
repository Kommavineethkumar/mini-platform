// Live now (part of What's happening, Labs): Home shows which sessions people are in right now, who, since when, and what
// they are doing, like the live rooms of Vinny's "Apps made together" prototype ("Live room · 23 min · Ana & Kenji are
// building · Kenji is wiring the RSVP table · Hop in").
//
// How it knows: while someone has a session open with the switch on, their window says so in its presence on the list of
// sessions (the room Home already follows), under `live.here`: which session, since when, and, while they write, where.
// Presence lasts only while the window is open, so nothing is stored and a closed window drops out by itself.
import { whoText } from "./activity";
import type { Person } from "./model";

/** Welcome home's setting (Labs, first-run stream): while it is on, its "On now" tiles are Home's live area. */
export const WELCOME_SETTING = "labsWelcome";

/** The key under a peer's presence `live` on the list of sessions. */
export const HERE_KEY = "here";
/** A "doing" longer than this is cut: it is a short phrase ("writing in Ideas"), never a card's words. */
export const DOING_MAX = 48;

/** Cards counted at most: a number past this is not a board anyone keeps. */
export const CARDS_MAX = 10_000;

/** `knock`: the person keeps the session's door closed (Knock first), so others knock rather than walk in. */
export interface Here { session: string; since: number; doing?: string; cards?: number; knock?: true }

/** What a peer on the list of sessions says about where they are, or null when it says nothing readable. */
export function hereOf(peer: { live?: unknown }): Here | null {
  const live = peer.live;
  if (!live || typeof live !== "object") return null;
  const h = (live as Record<string, unknown>)[HERE_KEY];
  if (!h || typeof h !== "object") return null;
  const { session, since, doing, cards, knock } = h as Record<string, unknown>;
  if (typeof session !== "string" || session.length === 0 || session.length > 80) return null;
  if (typeof since !== "number" || !Number.isFinite(since)) return null;
  const d = typeof doing === "string" ? doing.trim().slice(0, DOING_MAX) : "";
  const n = typeof cards === "number" && Number.isInteger(cards) && cards >= 0 && cards <= CARDS_MAX ? cards : undefined;
  return { session, since, ...(d ? { doing: d } : {}), ...(n !== undefined ? { cards: n } : {}), ...(knock === true ? { knock: true as const } : {}) };
}

export interface InRoom extends Person { hue: number; since: number; doing?: string; cards?: number }
/** `cards`: how many cards the board has, the most anyone in it says (someone just in may not have them all yet). */
/** `knock`: someone in it keeps its door closed, so the way in is a knock. */
export interface LiveRoom { session: string; since: number; people: InRoom[]; cards?: number; knock?: true }

/**
 * The sessions people are in right now, from the peers on the list: me left out, each person once per session (their
 * earliest window), sessions the list does not have left out. Busiest first, then the longest going.
 */
export function liveRooms(peers: readonly { id: string; name: string; hue: number; live?: unknown }[], me: string, known: ReadonlySet<string>, now = Date.now()): LiveRoom[] {
  const rooms = new Map<string, Map<string, InRoom>>();
  const knocks = new Set<string>();
  for (const p of peers) {
    if (!p.id || p.id === me) continue;
    const h = hereOf(p);
    if (!h || !known.has(h.session)) continue;
    const since = Math.min(h.since, now);
    const people = rooms.get(h.session) ?? new Map<string, InRoom>();
    const was = people.get(p.id);
    if (!was || since < was.since || (!was.doing && h.doing)) {
      people.set(p.id, { id: p.id, name: p.name, hue: p.hue, since: was ? Math.min(was.since, since) : since, ...(h.doing ?? was?.doing ? { doing: h.doing ?? was?.doing } : {}), ...(was?.cards !== undefined ? { cards: was.cards } : {}) });
    }
    const person = people.get(p.id);
    if (person && h.cards !== undefined && (person.cards === undefined || h.cards > person.cards)) person.cards = h.cards;
    if (h.knock) knocks.add(h.session);
    rooms.set(h.session, people);
  }
  const out: LiveRoom[] = [];
  for (const [session, people] of rooms) {
    const list = [...people.values()].sort((a, b) => a.since - b.since || a.name.localeCompare(b.name));
    const counts = list.flatMap((p) => (p.cards === undefined ? [] : [p.cards]));
    out.push({ session, since: list[0]?.since ?? now, people: list, ...(counts.length ? { cards: Math.max(...counts) } : {}), ...(knocks.has(session) ? { knock: true as const } : {}) });
  }
  return out.sort((a, b) => b.people.length - a.people.length || a.since - b.since || a.session.localeCompare(b.session));
}

/** "Kenji is here", "Ana and Kenji are here", "4 people are here". */
export function peopleText(people: readonly Person[]): string {
  return `${whoText(people)} ${people.length === 1 ? "is" : "are"} here`;
}

/** What someone in the room is doing, the newest to start first: "Kenji is writing in Ideas". Null when nobody says. */
export function doingText(people: readonly InRoom[]): string | null {
  const doing = people.filter((p) => p.doing);
  const first = doing[doing.length - 1];
  return first ? `${first.name.trim() || "Someone"} is ${first.doing}` : null;
}

/** How long the room has been going: "just now", "23 min", "1 hr 5 min". */
export function sinceText(since: number, now: number): string {
  const m = Math.floor(Math.max(0, now - since) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} hr ${m % 60} min` : `${h} hr`;
}

/** What my window says, given where I am writing: a lane's Add box, a card, or nowhere. */
export function doingOf(at: { lane: string } | { card: string } | null, laneTitle: (id: string) => string | undefined): string | undefined {
  if (!at) return undefined;
  if ("card" in at) return "changing a card";
  const title = laneTitle(at.lane);
  return title ? `writing in ${title}`.slice(0, DOING_MAX) : "writing";
}
