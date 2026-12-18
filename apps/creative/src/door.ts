// Knock first (part of Invite people, Labs): a host can ask people to knock before they see a shared session's board,
// and let them in one at a time or all at once.
//
// It travels in presence, beside the session's own signal (liveExtra.ts), so nothing is written to the board or the list:
// - the host shares `creative.door`: when they closed it, who is in, and who heard "Not now" (and when);
// - someone outside shares `creative.knock`: when they last knocked.
// While nobody shares a closed door, the door is open. A host who leaves takes the door with them, so it opens again.
//
// This is a courtesy, not a lock: anyone in the workspace or project can still read the session's cards. Creative says
// so to the host in plain words, and never calls it private.
import type { CollabPeerLike } from "@mini/kit";

export const DOOR_KEY = "creative.door";
export const KNOCK_KEY = "creative.knock";

/** How long "Not now" holds before that person can knock again. */
export const NOT_NOW_MS = 20_000;
/** At most this many people are kept on the door's lists; presence stays small. */
export const DOOR_MAX = 48;

/** What a host shares while the door is closed. */
export interface Door { since: number; in: string[]; no: { id: string; at: number }[] }
/** What someone outside shares once they knock. */
export interface Knock { at: number }

type LiveLike = Readonly<Record<string, unknown>> | null | undefined;
type Peer = Pick<CollabPeerLike, "id" | "name" | "hue" | "role"> & { live?: LiveLike };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The closed door a person shares, or null when theirs is open or what they share is not a door. */
export function doorOf(live: LiveLike): Door | null {
  const d = live?.[DOOR_KEY];
  if (!d || typeof d !== "object") return null;
  const { since, in: inside, no } = d as { since?: unknown; in?: unknown; no?: unknown };
  if (!isTime(since) || !Array.isArray(inside)) return null;
  const ids = inside.filter(isId).slice(0, DOOR_MAX);
  const nos = Array.isArray(no)
    ? no.filter((n): n is { id: string; at: number } => !!n && typeof n === "object" && isId((n as { id?: unknown }).id) && isTime((n as { at?: unknown }).at)).slice(0, DOOR_MAX)
    : [];
  return { since, in: ids, no: nos.map((n) => ({ id: n.id, at: n.at })) };
}

/** When a person last knocked, or null. */
export function knockOf(live: LiveLike): Knock | null {
  const k = live?.[KNOCK_KEY];
  if (!k || typeof k !== "object") return null;
  const { at } = k as { at?: unknown };
  return isTime(at) ? { at } : null;
}

/** Who keeps the door: of everyone sharing a closed door (me included), the one who closed it first. Null: it is open. */
export function keeperOf<P extends Peer>(people: readonly P[]): { peer: P; door: Door } | null {
  let best: { peer: P; door: Door } | null = null;
  for (const p of people) {
    const door = doorOf(p.live);
    if (door && (!best || door.since < best.door.since || (door.since === best.door.since && p.id < best.peer.id))) best = { peer: p, door };
  }
  return best;
}

export type DoorSide =
  | { kind: "open" }
  | { kind: "keeper" }
  | { kind: "in" }
  | { kind: "outside"; keeper: Peer; knocked: boolean; notNowUntil: number | null };

/**
 * Where this person stands. `mine` is my own closed door if I share one, `myKnock` my own knock; `people` is everyone
 * else here. Someone I share a door with (me in two windows) is me.
 */
export function doorSide(me: string, mine: Door | null, myKnock: Knock | null, people: readonly Peer[], now: number): DoorSide {
  if (mine) return { kind: "keeper" };
  const k = keeperOf(people.filter((p) => p.id !== me));
  if (!k) return { kind: "open" };
  if (k.door.in.includes(me)) return { kind: "in" };
  const no = k.door.no.filter((n) => n.id === me).reduce((a, n) => Math.max(a, n.at), 0);
  const heldNo = no > 0 && (!myKnock || myKnock.at <= no) && now - no < NOT_NOW_MS;
  return { kind: "outside", keeper: k.peer, knocked: !!myKnock && myKnock.at > no, notNowUntil: heldNo ? no + NOT_NOW_MS : null };
}

/** Who is knocking at my door now, first knock first: not in, and not already told "Not now" since they knocked. */
export function knocking<P extends Peer>(door: Door, me: string, people: readonly P[]): (P & { knock: Knock })[] {
  const seen = new Set<string>();
  const out: (P & { knock: Knock })[] = [];
  for (const p of people) {
    if (p.id === me || seen.has(p.id) || door.in.includes(p.id)) continue;
    const knock = knockOf(p.live);
    if (!knock) continue;
    const no = door.no.filter((n) => n.id === p.id).reduce((a, n) => Math.max(a, n.at), 0);
    if (knock.at <= no) continue;
    seen.add(p.id);
    out.push({ ...p, knock });
  }
  return out.sort((a, b) => a.knock.at - b.knock.at);
}

/** A door closed now: everyone already here (and me) stays in. */
export function closeDoor(me: string, here: readonly string[], now: number): Door {
  return { since: now, in: [...new Set([me, ...here])].slice(0, DOOR_MAX), no: [] };
}

/** The door with these people let in. Their "Not now" goes. Oldest first out when the list is full. */
export function letIn(door: Door, ids: readonly string[]): Door {
  const add = ids.filter((id) => !door.in.includes(id));
  if (!add.length) return door;
  return { ...door, in: [...door.in, ...add].slice(-DOOR_MAX), no: door.no.filter((n) => !ids.includes(n.id)) };
}

/** The door with "Not now" said to this person. */
export function notNow(door: Door, id: string, now: number): Door {
  return { ...door, no: [...door.no.filter((n) => n.id !== id), { id, at: now }].slice(-DOOR_MAX) };
}

/** Whether this person joined as a guest: they can look and react, and the workspace decides whether they can write. */
export const isGuest = (p: Pick<CollabPeerLike, "role">): boolean => p.role === "guest" || p.role === "viewer";

// ---------------------------------------------------------------- words

export const KNOCK_FIRST = "Knock first";
export const KNOCK_FIRST_SUB = "People who come in knock, and you let them in. Everyone here now stays in.";
export const KNOCK_COURTESY = "This asks people to wait while you're here. It is not a lock: anyone who can open the session can still read its cards.";

export const atTheDoor = (name: string): string => `${name} is at the door`;
export const atTheDoorMany = (n: number): string => `${n} people are at the door`;
export const LET_IN = "Let in";
export const NOT_NOW = "Not now";
export const LET_EVERYONE_IN = "Let everyone in";
export const letInSaid = (names: readonly string[]): string =>
  names.length === 1 ? `${names[0]} is in.` : names.length === 2 ? `${names[0]} and ${names[1]} are in.` : `${names.length} people are in.`;

export const doorTitle = (host: string): string => `${host} asks people to knock`;
export const DOOR_KNOCK = "Knock";
export const DOOR_WAITING = "Knocked. Waiting for the host to let you in.";
export const DOOR_NOT_NOW = "Not just yet. You can knock again in a moment.";
export const DOOR_GUEST = "You're joining as a guest. You can look and react; whether you can add cards is up to the workspace.";
export const DOOR_BACK = "Back to sessions";
export const doorHere = (n: number): string => (n === 1 ? "1 person is inside" : `${n} people are inside`);
export const LET_IN_YOU = "You're in";
