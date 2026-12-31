// Keep the room calm (Labs): quiet tools for the host of a live session, for the moments when something goes wrong.
// Stream 48 of Vinny's Creative work, in the spirit of his "Apps made together" prototype: a room you hop into should
// feel safe to hop into. What is Mini's own:
// - nothing here is a punishment. Every step is undone with one press, the host sees what is in effect in one place, and
//   the words the person affected reads are kind ("The host paused your reactions for now"), never "muted" or "kicked";
// - the room is not told who was paused or asked to leave: dignity first. Only a locked board or lane is said to everyone,
//   because people need to know why they cannot add a card;
// - pausing the board is a breath, not a wall: votes and reactions still count, and the board says so;
// - a hidden card goes from everyone's board; its writer is told kindly, once, and the host can bring it back;
// - someone asked to leave keeps what they wrote before; only what they would write after it stays off the board.
//
// A room has no per-person permission (see `@mini/sdk` live.ts), so these are courtesies Creative keeps on every screen,
// like "only the host ends it": anyone running a build of Creative without them is not stopped. Nothing here is secret or
// cannot be undone. Everything in this file is pure; CalmRoom.tsx draws it.
import type { Card, Entry, Item, Person } from "./model";
import { writtenAt } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). It gates the host's tools; the effects are honoured always. */
export const CALM_SETTING = "labsCalmRoom";
/** The lab is on only when the setting is exactly `true`. */
export function calmLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[CALM_SETTING] === true;
}

/** The one place in a session that holds the board's locks and who may join. */
export const CALM_ID = "calm";
/** Where one person's pause or ask to leave is kept. */
export const calmPersonId = (person: string): string => `cp:${person}`;
/** Where one hidden card is kept. */
export const calmCardId = (card: string): string => `cc:${card}`;

/** Who may come into the session: anyone who has it, or only the people who were here when the host closed it. */
export const JOINS = ["anyone", "here"] as const;
export type Join = (typeof JOINS)[number];

/** The board as the host left it: the whole board paused, some lanes locked, and who may join. */
export interface CalmRoom { t: "calm"; paused: boolean; lanes: string[]; join: Join; allowed: string[]; by: Person; at: number }
/** One person: reactions paused, asked to leave (from `at`), or both. With neither, the entry is removed. */
export interface CalmPerson { t: "calmp"; person: Person; quiet: boolean; out: boolean; by: Person; at: number }
/** One card hidden from the board. `writer` is who wrote it, so they can be told; absent for a card an app wrote. */
export interface CalmCard { t: "calmc"; card: string; writer?: string; by: Person; at: number }
export type CalmItem = CalmRoom | CalmPerson | CalmCard;

export const CALM_LIMITS = { lanes: 12, lane: 64, allowed: 400, id: 256, name: 120 } as const;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): x is Person => isRecord(x) && Object.keys(x).length === 2 && isText(x.id, CALM_LIMITS.id) && isText(x.name, CALM_LIMITS.name);
const only = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
const ROOM_KEYS = ["t", "paused", "lanes", "join", "allowed", "by", "at"];
const PERSON_KEYS = ["t", "person", "quiet", "out", "by", "at"];
const CARD_KEYS = ["t", "card", "writer", "by", "at"];

/** Whether `t` is one of this file's kinds. */
export const isCalmKind = (t: unknown): boolean => t === "calm" || t === "calmp" || t === "calmc";

/** Why a value cannot be stored as one of these; null when it can. Its own keys only: nothing else rides along. The
 *  writer and time (`by`, `at`) are checked with every other item in model.ts. */
export function calmProblem(x: Record<string, unknown>): string | null {
  if (x.t === "calm") {
    if (!only(x, ROOM_KEYS) || typeof x.paused !== "boolean" || !(JOINS as readonly unknown[]).includes(x.join)) return "The room's locks cannot be read.";
    if (!Array.isArray(x.lanes) || x.lanes.length > CALM_LIMITS.lanes || !x.lanes.every((l) => isText(l, CALM_LIMITS.lane))) return "The locked lanes cannot be read.";
    if (!Array.isArray(x.allowed) || x.allowed.length > CALM_LIMITS.allowed || !x.allowed.every((a) => isText(a, CALM_LIMITS.id))) return "Who may join cannot be read.";
    return null;
  }
  if (x.t === "calmp") {
    if (!only(x, PERSON_KEYS) || !isPerson(x.person) || typeof x.quiet !== "boolean" || typeof x.out !== "boolean") return "What the host asked of this person cannot be read.";
    return x.quiet || x.out ? null : "What the host asked of this person cannot be read.";
  }
  if (x.t === "calmc") {
    if (!only(x, CARD_KEYS) || !isText(x.card, CALM_LIMITS.id)) return "The hidden card cannot be read.";
    return x.writer === undefined || isText(x.writer, CALM_LIMITS.id) ? null : "The hidden card cannot be read.";
  }
  return "This is not a card.";
}

/** Each of these lives under its own id, and those ids hold nothing else. Null when `id` and `value` belong together. */
export function calmPlace(id: string, value: { t?: unknown }): string | null {
  const v = value as Partial<CalmItem>;
  if (v.t === "calm" || id === CALM_ID) return v.t === "calm" && id === CALM_ID ? null : id === CALM_ID ? "This place holds the room's locks." : "The room's locks have their own place in a session.";
  if (v.t === "calmp" || id.startsWith("cp:")) return v.t === "calmp" && id === calmPersonId((v as CalmPerson).person.id) ? null : "What the host asked of a person has its own place.";
  if (v.t === "calmc" || id.startsWith("cc:")) return v.t === "calmc" && id === calmCardId((v as CalmCard).card) ? null : "A hidden card has its own place.";
  return null;
}

// ---------------------------------------------------------------- reading the room

/** What is in effect in a session, read from its room. */
export interface Calm {
  room: CalmRoom | null;
  /** By person id. */
  people: ReadonlyMap<string, CalmPerson>;
  /** By card id. */
  cards: ReadonlyMap<string, CalmCard>;
}
export const NO_CALM: Calm = { room: null, people: new Map(), cards: new Map() };

export function calmOf(entries: Iterable<Entry<Item | CalmItem>>): Calm {
  let room: CalmRoom | null = null;
  let people: Map<string, CalmPerson> | null = null;
  let cards: Map<string, CalmCard> | null = null;
  for (const { id, value: v, at: taken } of entries) {
    if (v.t === "calm" && id === CALM_ID) room = v;
    else if (v.t === "calmp" && id === calmPersonId(v.person.id)) { people = people ?? new Map(); const at = writtenAt(v.at, taken); people.set(v.person.id, at === v.at ? v : { ...v, at }); }
    else if (v.t === "calmc" && id === calmCardId(v.card)) { cards = cards ?? new Map(); cards.set(v.card, v); }
  }
  if (!room && !people && !cards) return NO_CALM;
  return { room, people: people ?? NO_CALM.people, cards: cards ?? NO_CALM.cards };
}

/** Anything at all in effect. */
export const calmAny = (c: Calm): boolean =>
  c.people.size > 0 || c.cards.size > 0 || (c.room !== null && (c.room.paused || c.room.lanes.length > 0 || c.room.join !== "anyone"));

/** The people whose reactions are paused (and those asked to leave: they are not here to react). */
export function quietIds(c: Calm): ReadonlySet<string> {
  const out = new Set<string>();
  for (const p of c.people.values()) if (p.quiet || p.out) out.add(p.person.id);
  return out;
}

/** The host's ask for this person to leave, if there is one. */
export const askedOut = (c: Calm, person: string): CalmPerson | null => {
  const p = c.people.get(person);
  return p?.out ? p : null;
};

/** Whether a lane is locked, and who locked it: by the whole board being paused, or the lane itself. */
export function lockOf(c: Calm, lane: string): { by: string; board: boolean } | null {
  const r = c.room;
  if (!r) return null;
  if (r.paused) return { by: r.by.name, board: true };
  return r.lanes.includes(lane) ? { by: r.by.name, board: false } : null;
}

/**
 * Whether `me` may come in: always the host and whoever set the rule; otherwise anyone, unless the host let in only the
 * people who were here then. Someone asked to leave is answered by `askedOut`, not here.
 */
export function mayJoin(c: Calm, me: string, host: string | null): boolean {
  const r = c.room;
  if (!r || r.join === "anyone") return true;
  return me === host || me === r.by.id || r.allowed.includes(me);
}

/**
 * The room as this board shows it: hidden cards left out, the cards someone wrote after they were asked to leave left
 * out, and the card reactions of anyone whose reactions are paused left out. Votes and the rest stay as they are. Returns
 * `entries` itself when nothing changes, so a board that has nothing in effect redraws nothing.
 */
export function withoutCalm<T extends Item>(entries: readonly Entry<T>[], c: Calm): readonly Entry<T>[] {
  if (c === NO_CALM || (c.cards.size === 0 && c.people.size === 0)) return entries;
  const quiet = quietIds(c);
  const keep = (e: Entry<T>): boolean => {
    const v = e.value as Item;
    if (v.t === "card") {
      if (c.cards.has(e.id)) return false;
      const out = v.by ? askedOut(c, v.by.id) : null;
      return !out || writtenAt(v.at, e.at) < out.at;
    }
    if (v.t === "react") return !quiet.has(v.by.id);
    return true;
  };
  return entries.every(keep) ? entries : entries.filter(keep);
}

// ---------------------------------------------------------------- what the host writes

/** The room's locks with `change` made, starting from what is there (or nothing). */
export function roomWith(c: Calm, change: Partial<Pick<CalmRoom, "paused" | "lanes" | "join" | "allowed">>, by: Person, now: number): CalmRoom {
  const was = c.room ?? { t: "calm" as const, paused: false, lanes: [], join: "anyone" as Join, allowed: [], by, at: now };
  const next: CalmRoom = { t: "calm", paused: was.paused, lanes: was.lanes, join: was.join, allowed: was.allowed, ...change, by, at: now };
  // Anyone may join again: the list of who was here goes with the rule.
  if (next.join === "anyone") next.allowed = [];
  next.lanes = [...new Set(next.lanes)].slice(0, CALM_LIMITS.lanes);
  next.allowed = [...new Set(next.allowed)].slice(0, CALM_LIMITS.allowed);
  return next;
}

/** Whether the room entry says nothing any more, so it can be taken out rather than kept empty. */
export const roomEmpty = (r: CalmRoom): boolean => !r.paused && r.lanes.length === 0 && r.join === "anyone";

/** The lane's lock turned on or off. */
export const laneLocked = (c: Calm, lane: string, on: boolean, by: Person, now: number): CalmRoom => {
  const lanes = (c.room?.lanes ?? []).filter((l) => l !== lane);
  return roomWith(c, { lanes: on ? [...lanes, lane] : lanes }, by, now);
};

/** One person's entry with `change`, or null when it would ask nothing any more (so it is removed). */
export function personWith(c: Calm, person: Person, change: Partial<Pick<CalmPerson, "quiet" | "out">>, by: Person, now: number): CalmPerson | null {
  const was = c.people.get(person.id);
  const quiet = change.quiet ?? was?.quiet ?? false;
  const out = change.out ?? was?.out ?? false;
  if (!quiet && !out) return null;
  // The ask to leave keeps its first time, so what they wrote before it stays on the board.
  const at = was?.out && out ? was.at : now;
  return { t: "calmp", person: { id: person.id, name: person.name }, quiet, out, by, at };
}

/** A card hidden from the board, saying who wrote it so they can be told. */
export const hiddenCard = (id: string, card: Pick<Card, "by">, by: Person, now: number): CalmCard =>
  card.by ? { t: "calmc", card: id, writer: card.by.id, by, at: now } : { t: "calmc", card: id, by, at: now };

// ---------------------------------------------------------------- words

/** What is in effect, one short line each, for the host's chip and panel. `laneTitle` names a lane by its id. */
export function inEffect(c: Calm, laneTitle: (id: string) => string): string[] {
  const lines: string[] = [];
  const r = c.room;
  if (r?.paused) lines.push("Board paused");
  else if (r && r.lanes.length > 0) lines.push(r.lanes.length === 1 ? `${laneTitle(r.lanes[0] ?? "")} locked` : `${r.lanes.length} lanes locked`);
  if (r && r.join === "here") lines.push("Closed to new people");
  const quiet = [...c.people.values()].filter((p) => p.quiet && !p.out).length;
  const out = [...c.people.values()].filter((p) => p.out).length;
  if (quiet > 0) lines.push(quiet === 1 ? "1 person's reactions paused" : `${quiet} people's reactions paused`);
  if (out > 0) lines.push(out === 1 ? "1 person asked to leave" : `${out} people asked to leave`);
  if (c.cards.size > 0) lines.push(c.cards.size === 1 ? "1 card hidden" : `${c.cards.size} cards hidden`);
  return lines;
}

/** The chip's count: how many things are in effect. */
export const effectCount = (c: Calm): number => inEffect(c, () => "").length;

/** What a paused board says to everyone. */
export const PAUSED_TEXT = "The host paused the board for a moment.";
export const PAUSED_SUB = "Votes and reactions still count.";
/** What a locked lane says at its foot, where its add field was. */
export const lockedLaneText = (by: string): string => `${by} locked this lane. You can still vote.`;
/** What the person whose reactions are paused reads, and only they. */
export const QUIET_TEXT = "The host paused your reactions for now. Everything else works as before.";
/** What the writer of a hidden card reads, once. */
export const hiddenText = (n: number): string => n === 1 ? "The host hid one of your cards from the board." : `The host hid ${n} of your cards from the board.`;
/** What someone asked to leave reads, on a screen of its own. */
export const OUT_TITLE = "The host asked you to step out of this session.";
export const OUT_SUB = "What you wrote before stays on the board. If this was a mistake, ask the host, then try again.";
/** What someone arriving after the host closed the session reads. */
export const CLOSED_TITLE = "This session isn't taking new people right now.";
export const CLOSED_SUB = "The host has kept it to the people already there. Ask the host, then try again.";
/** The Labs name of the tools, also the host's menu row and the panel's title. */
export const CALM_TITLE = "Keep the room calm";
