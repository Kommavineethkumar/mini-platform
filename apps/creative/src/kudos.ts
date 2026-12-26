// Kudos (Labs): a thank-you that lasts. Reactions are a quick feeling about a card, gone from mind a minute later; kudos are
// the slower gesture, given to a person (for a card of theirs, or for being there), with a stamp and a line of your own,
// and they stay: in the session, where everyone sees them land, and on the person's kudos wall, which outlives the session.
//
// The idea comes from the "Apps made together" prototype (Vinny's own reference, its profile page's kudos wall of tilted,
// tinted notes, "Pin it"). What is Mini's own:
// - kudos are given during the live session, not pinned later on a profile: you thank someone for the card on the board,
//   and the card's words go with the note, so the wall remembers what you were thanked for, and where;
// - each note carries one of five stamps (Thank you, Bright idea, Made it clearer, Saved the day, Brave question), each with
//   its own warm colour, so a wall reads at a glance like a sheet of stamps rather than a list of messages;
// - landing is a moment: everyone sees the note drift in and settle into the session's kudos count; the person thanked gets
//   the warm one, a soft glow rising from the edges and the stamp pressed onto the note, and keeps it with one press;
// - you cannot give kudos to yourself, and a note is one line: it is a thank-you, not a review.
//
// Off by default: Creative's own `labsKudos` setting, also in Settings › Labs.
import type { Entry, Person } from "./model";
import { onDevice } from "./kept";

/** Creative's own Labs switch, in its manifest (default off). */
export const KUDOS_SETTING = "labsKudos";
/** The lab is on only when the setting is exactly `true`. */
export function kudosLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[KUDOS_SETTING] === true;
}

/** The room that keeps every kudos of a workspace or project: the walls are read from here. */
export const KUDOS_ROOM = "kudos";

/** The stamps a note can carry, in the order the sheet offers them. */
export const STAMPS = ["thanks", "idea", "clearer", "rescue", "brave"] as const;
export type Stamp = (typeof STAMPS)[number];
export const isStamp = (x: unknown): x is Stamp => typeof x === "string" && (STAMPS as readonly string[]).includes(x);
/** Each stamp's words, as the note and the screen reader say them. */
export const STAMP_TEXT: Record<Stamp, string> = {
  thanks: "Thank you",
  idea: "Bright idea",
  clearer: "Made it clearer",
  rescue: "Saved the day",
  brave: "Brave question",
};
/** Each stamp's icon: the stamp is never told by its colour alone. */
export const STAMP_ICON: Record<Stamp, string> = { thanks: "sun", idea: "zap", clearer: "eye", rescue: "star", brave: "flag" };
/** Each stamp's hue (oklch), warm first: the note's paper is a pale tint of it, the stamp a deeper one. */
export const STAMP_HUE: Record<Stamp, number> = { thanks: 70, idea: 95, clearer: 195, rescue: 30, brave: 300 };

/** A note is one line of at most this many characters. */
export const NOTE_MAX = 140;
/** The words of a card a kudos is for, kept with it so the note still says what it was for after the card changes. */
export const QUOTE_MAX = 140;
/** The longest session title the wall keeps beside a note. */
export const TITLE_MAX = 120;
const ID_MAX = 256;
const NAME_MAX = 120;

/** One kudos, as a session keeps it: who thanked whom, with which stamp, when, and optionally a line and the card it was for. */
export interface Kudos {
  t: "kudos"; to: Person; by: Person; at: number; stamp: Stamp;
  note?: string;
  /** The card it was for, by its entry id in the session, and its words when the kudos was given. */
  card?: string; quote?: string;
}
/** One kudos as the wall keeps it: the same, and which session it was given in. */
export interface WallKudos extends Kudos { session: string; title: string }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isLine = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max && !/[\n\r]/.test(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person =>
  isRecord(x) && Object.keys(x).length === 2 && isLine(x.id, ID_MAX) && isLine(x.name, NAME_MAX);

const KUDOS_KEYS = new Set(["t", "to", "by", "at", "stamp", "note", "card", "quote"]);
const WALL_KEYS = new Set([...KUDOS_KEYS, "session", "title"]);

/** Why a value cannot be kept as a kudos in a session; null when it can. Only its own keys: nothing else rides along. */
export function kudosProblem(x: Record<string, unknown>, keys: ReadonlySet<string> = KUDOS_KEYS): string | null {
  if (x.t !== "kudos" || Object.keys(x).some((k) => !keys.has(k))) return "The kudos cannot be read.";
  if (!isPerson(x.to) || !isPerson(x.by) || !isTime(x.at)) return "The kudos does not say who it is from and for.";
  if (x.to.id === x.by.id) return "Kudos are for someone else.";
  if (!isStamp(x.stamp)) return "Choose one of the stamps.";
  if (x.note !== undefined && !isLine(x.note, NOTE_MAX)) return `Keep the note to one line of up to ${NOTE_MAX} characters.`;
  if ((x.card === undefined) !== (x.quote === undefined)) return "The kudos does not say which card it was for.";
  if (x.card !== undefined && (!isLine(x.card, ID_MAX) || !isLine(x.quote, QUOTE_MAX))) return "The card the kudos was for cannot be read.";
  return null;
}

/** Why a value cannot be kept on the wall; null when it can. */
export function wallProblem(x: unknown): string | null {
  if (!isRecord(x)) return "The kudos cannot be read.";
  const p = kudosProblem(x, WALL_KEYS);
  if (p !== null) return p;
  if (!isLine(x.session, 64) || !isLine(x.title, TITLE_MAX)) return "The kudos does not say which session it was given in.";
  return null;
}
/** The wall room's `validate` option, also checking that a kudos lives under a kudos id. */
export const validWall = (id: string, value: unknown): string | null => (id.startsWith("kd:") ? wallProblem(value) : "This place holds kudos only.");

/** Where a kudos is kept: by whom, when, and a few random letters so two given in the same moment never collide. */
export function kudosId(by: string, at: number, random: number): string {
  return `kd:${by}:${at.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/** A line of text as a note keeps it: one line, spaces folded, cut to `max` with an ellipsis. */
export function oneLineOf(text: string, max: number): string {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** The kudos to write for a card or a person: what the sheet hands in, made exact. Null when it cannot be given. */
export function kudosOf(by: Person, to: Person, stamp: Stamp, note: string, at: number, card?: { id: string; text: string }): Kudos | null {
  if (!to.id || to.id === by.id) return null;
  const k: Kudos = { t: "kudos", to: { id: to.id, name: to.name }, by: { id: by.id, name: by.name }, at, stamp };
  const line = oneLineOf(note, NOTE_MAX);
  if (line) k.note = line;
  const quote = card ? oneLineOf(card.text, QUOTE_MAX) : "";
  if (card && quote) { k.card = card.id; k.quote = quote; }
  return kudosProblem(k as unknown as Record<string, unknown>) === null ? k : null;
}

/** The same kudos for the wall, with its session. */
export function onWall(k: Kudos, session: string, title: string): WallKudos {
  return { ...k, session, title: oneLineOf(title, TITLE_MAX) || "Untitled session" };
}

/** The kudos among a room's entries, newest first. Anything else in the room is passed over. */
export function kudosIn<T extends Kudos = Kudos>(entries: Iterable<Entry<unknown>>): Entry<T>[] {
  const out: Entry<T>[] = [];
  for (const e of entries) {
    const v = e.value as { t?: unknown };
    if (v && v.t === "kudos" && e.id.startsWith("kd:")) out.push(e as Entry<T>);
  }
  return out.sort((a, b) => b.value.at - a.value.at || (a.id < b.id ? -1 : 1));
}

/** The kudos that have come in since `seen` (the ids already there), oldest first: the order they should land in. */
export function arrivals<T extends Kudos>(kudos: readonly Entry<T>[], seen: ReadonlySet<string>): Entry<T>[] {
  return kudos.filter((e) => !seen.has(e.id)).sort((a, b) => a.value.at - b.value.at);
}

/** How many land one after another; any more are told together in one line. */
export const LAND_MAX = 3;

/** One person's place in the session's kudos: how many they were given, and their stamps, most given first. */
export interface Credit { person: Person; count: number; stamps: Stamp[] }

/**
 * Who was thanked in a session, most first (ties by who was thanked first): for the session's kudos sheet and for a wrap-up's
 * credits. A person is known by id; the name is the newest one a kudos gave them.
 */
export function creditsOf(kudos: readonly Entry<Kudos>[]): Credit[] {
  const by = new Map<string, { person: Person; count: number; first: number; newest: number; stamps: Map<Stamp, number> }>();
  for (const { value: k } of kudos) {
    const c = by.get(k.to.id) ?? { person: k.to, count: 0, first: k.at, newest: k.at, stamps: new Map<Stamp, number>() };
    c.count++;
    if (k.at >= c.newest) { c.newest = k.at; c.person = k.to; }
    c.first = Math.min(c.first, k.at);
    c.stamps.set(k.stamp, (c.stamps.get(k.stamp) ?? 0) + 1);
    by.set(k.to.id, c);
  }
  return [...by.values()]
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .map((c) => ({
      person: c.person,
      count: c.count,
      stamps: [...c.stamps.entries()].sort((a, b) => b[1] - a[1] || STAMPS.indexOf(a[0]) - STAMPS.indexOf(b[0])).map(([s]) => s),
    }));
}

/** "1 kudos" reads wrong to some and "1 kudo" to others; the count says it plainly either way. */
export const kudosCount = (n: number): string => (n === 1 ? "1 kudos" : `${n} kudos`);

/** What the screen reader hears when a kudos lands, and what the note says in words. */
export function landedText(k: Kudos, me: string): string {
  const from = k.by.id === me ? "You" : k.by.name;
  const to = k.to.id === me ? "you" : k.to.name;
  const why = k.quote ? ` for “${k.quote}”` : "";
  const note = k.note ? `: “${k.note}”` : "";
  return `${from} gave ${to} kudos, ${STAMP_TEXT[k.stamp]}${why}${note}`;
}

/** A note's small tilt, steady for its id, so a wall looks pinned by hand and the same on every device. */
export function tiltOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (((h >>> 0) % 7) - 3) * 0.6;
}

/** A wall: the kudos given to `me`, or given by `me`, newest first. */
export function wallOf(kudos: readonly Entry<WallKudos>[], me: string, side: "to" | "from"): Entry<WallKudos>[] {
  return kudos.filter((e) => (side === "to" ? e.value.to.id === me : e.value.by.id === me));
}

/** How many of a wall's notes came in the last 30 days of `now`. */
export function thisMonth(kudos: readonly Entry<Kudos>[], now: number): number {
  const since = now - 30 * 86_400_000;
  return kudos.filter((e) => e.value.at >= since).length;
}

/** Who can be thanked in a session: the people here and the people who wrote its cards, but never me, each once. */
export function thankable(here: readonly Person[], writers: readonly Person[], me: string): Person[] {
  const out = new Map<string, Person>();
  for (const p of [...here, ...writers]) if (p.id && p.id !== me && p.name.trim() && !out.has(p.id)) out.set(p.id, p);
  return [...out.values()];
}

/** The wall's one line about you: how many came in the last 30 days, and the stamp you are thanked with most. */
export function wallLine(toMe: readonly Entry<Kudos>[], now: number): string {
  if (toMe.length === 0) return "Nobody has thanked you yet. When someone does, in any session, it is kept here.";
  const month = thisMonth(toMe, now);
  const counts = new Map<Stamp, number>();
  for (const { value } of toMe) counts.set(value.stamp, (counts.get(value.stamp) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || STAMPS.indexOf(a[0]) - STAMPS.indexOf(b[0]))[0]?.[0] ?? "thanks";
  const recent = month === 0 ? "None in the last 30 days" : `${kudosCount(month)} in the last 30 days`;
  return `${kudosCount(toMe.length)} in all. ${recent}. Most often: ${STAMP_TEXT[top]}.`;
}

/** Who thanked you most, most first (ties by who thanked you first), at most `max` people: the faces at the top of the wall. */
export function thankedBy(toMe: readonly Entry<Kudos>[], max = 3): Person[] {
  const by = new Map<string, { person: Person; count: number; first: number }>();
  for (const { value: k } of toMe) {
    const c = by.get(k.by.id) ?? { person: k.by, count: 0, first: k.at };
    c.count++;
    c.first = Math.min(c.first, k.at);
    by.set(k.by.id, c);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.first - b.first).slice(0, max).map((c) => c.person);
}

/** Where this device keeps when you last looked at your wall, per person: the notes after that are new. */
export const WALL_SEEN_KEY = "creative.kudos.seen";
export function wallSeen(me: string): number {
  try {
    const raw = JSON.parse(onDevice.getItem(WALL_SEEN_KEY) ?? "{}") as unknown;
    const at = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[me] : undefined;
    return isTime(at) ? at : 0;
  } catch { return 0; /* storage is off or not ours: everything reads as seen once opened */ }
}
export function markWallSeen(me: string, at: number): void {
  try {
    const raw = JSON.parse(onDevice.getItem(WALL_SEEN_KEY) ?? "{}") as unknown;
    const kept: Record<string, number> = isRecord(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => isTime(v))) as Record<string, number> : {};
    kept[me] = at;
    onDevice.setItem(WALL_SEEN_KEY, JSON.stringify(kept));
  } catch { /* no storage: the wall just shows nothing as new */ }
}
/** How many notes to you came in after `seen`. */
export const newSince = (toMe: readonly Entry<Kudos>[], seen: number): number => toMe.filter((e) => e.value.at > seen).length;
