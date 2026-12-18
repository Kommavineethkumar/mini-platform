// Pick the talk up again (Trail, Labs: Creative `labsTrail`, no switch of its own; docs/design/trail.md "Pick the talk up again").
// "Talk it over" on a board (talkOver.ts) starts a review session here about a frame, with one card per difference between the
// saved sketch and the frame. Pressed again for the same frame, Canvas now picks that talk up rather than starting another.
//
// Canvas cannot learn which session it started, so it works as "The review follows the sketch into the app" does
// (reviewFollows.ts): its hand-off carries the talk's random key, `talk: { v: 1, key, add? }`, and this device notes, when the
// session starts, which session that key started (`mini.creative.talks.v1`). A later hand-off with the same key:
//
// - finds the session on this device by the key, and only when the session is listed in this workspace now; it then opens
//   that session in place of the start sheet, adding the seeded cards whose words `add` lists (none: "Open the talk"), each
//   still about its part, in To change, at most 12, and none whose words a card in the session already has;
// - finds nothing (no such key here, the session deleted or in another workspace): the start sheet is offered as before, with
//   every seeded card, and the new session is noted against the key, so the next press opens it.
//
// Read strictly, as `seeded` is: anything but exactly `{ v: 1, key }` or `{ v: 1, key, add }`, a key of 16 letters and digits, and
// `add` at most 12 lines of words, is no talk at all (the hand-off starts a new session, never a refusal). Only from Canvas, only
// for a review, and only with the lab on. An older Creative ignores `talk` and starts a new session with every card.
//
// How the talk is going (docs/design/trail.md "How the talk is going"): Canvas asks over `work.feedback.creative` (`talk`, 1.6)
// with the same key whether a session was started for it and is still listed here, and how its cards are going. `talkProgress`
// counts the session's cards people wrote about a part of the screen (the talk's seeded cards are exactly such cards; a card
// with no part is a remark, not a difference) and how many of them are done: in the lane where a kind keeps what is settled
// (a review's Works well, a build's Done, a brainstorm's Decided; a meeting has none), or marked "Changed in Builder". Counts
// only, never words, names, ids, votes or people.
//
// The talk travels with the board (docs/design/trail.md "The talk travels with the board"): the record above is only this device's,
// so another device that opened the same talk ("Open the talk" on the board, Builder's Open) could not find the session. Now the
// session carries the talk's key in the list of sessions this workspace shares (`talk` on the session's listing, model.ts): the
// key alone, no card words, no person. A talk's session is found by that listing first, falling back to this device's record:
//
// - one rule for two sessions with the same key (two people started it before the list synced): the earliest listed one, by
//   when it was made, then by its id, the same answer on every device; nothing starts a third;
// - a session found only by this device's record (started before the key was listed) gets the key on its listing when it is
//   opened again here, so other devices find it from then on;
// - only a session still listed in this workspace counts, as before.
//
// Pure, but for `talkSessionIn`, `talkSessionHere` and `keepTalkIn`, which are handed this device's kv, and `listTalkOn`, which
// is handed the list's room.
import type { Kv } from "@mini/sdk";
import { HANDOFF_KEY } from "./handoff";
import { laneOf, sessionProblem, SESSION_ID, validItem, type Card, type Kind, type SessionInfo } from "./model";
import { SEED_LIMITS, type SeedCard } from "./talkOver";

export const TALKS_KEY = "mini.creative.talks.v1";
export const TALKS_LIMITS = { entries: 40, add: SEED_LIMITS.cards, text: SEED_LIMITS.text } as const;
export const TALK_V = 1;

/** The talk a hand-off names: its key and, when picking it up again, the words of the cards to add. */
export interface TalkArrival { key: string; add?: string[] }
/** One talk started here: its key, the session it started, when. */
export interface TalkStarted { key: string; session: string; at: number }

const KEY = /^[A-Za-z0-9]{16}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const exactly = (r: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []) =>
  keys.every((k) => k in r) && Object.keys(r).every((k) => keys.includes(k) || optional.includes(k));
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A card's words as compared: spacing and case aside. */
export const talkWords = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The hand-off's `talk` field read strictly, or null. */
export function readTalk(v: unknown): TalkArrival | null {
  const t = rec(v);
  if (!t || !exactly(t, ["v", "key"], ["add"]) || t.v !== TALK_V || typeof t.key !== "string" || !KEY.test(t.key)) return null;
  if (!("add" in t)) return { key: t.key };
  const add = t.add;
  if (!Array.isArray(add) || add.length > TALKS_LIMITS.add) return null;
  if (!add.every((a) => typeof a === "string" && a.trim().length > 0 && a.length <= TALKS_LIMITS.text)) return null;
  return { key: t.key, add: [...(add as string[])] };
}

/** The talk a "Talk it over" from Canvas named: only from Canvas and only for a review. Null when it named none. */
export function arrivalTalk(params: unknown): TalkArrival | null {
  const h = rec(rec(params)?.[HANDOFF_KEY]);
  if (h?.from !== "canvas" || h.kind !== "review" || h.talk === undefined) return null;
  return readTalk(h.talk);
}

/** The seeded cards to add to a talk picked up again: those whose words `add` lists, in their order, once each. */
export function seedsToAdd(seeds: readonly SeedCard[] | null | undefined, add: readonly string[] | undefined): SeedCard[] {
  if (!seeds?.length || !add?.length) return [];
  const want = new Set(add.map(talkWords));
  const out: SeedCard[] = [];
  for (const s of seeds) {
    const w = talkWords(s.text);
    if (!want.has(w)) continue;
    want.delete(w);
    out.push(s);
  }
  return out;
}

/**
 * The seeded cards a session does not have yet: none whose words a card in it already has (or an earlier seed has), at most 12,
 * in their order. `entries` is the session's room as read.
 */
export function unseenSeeds(seeds: readonly SeedCard[], entries: Iterable<{ value: unknown }>): SeedCard[] {
  const had = new Set<string>();
  for (const e of entries) {
    const c = rec(e.value);
    if (c?.t === "card" && typeof c.text === "string") had.add(talkWords(c.text));
  }
  const out: SeedCard[] = [];
  for (const s of seeds) {
    if (out.length >= SEED_LIMITS.cards) break;
    const w = talkWords(s.text);
    if (had.has(w)) continue;
    had.add(w);
    out.push(s);
  }
  return out;
}

// ------------------------------------------------------------------ which session a talk started, on this device

function readStarted(v: unknown): TalkStarted | null {
  const o = rec(v);
  if (!o || !exactly(o, ["key", "session", "at"]) || typeof o.key !== "string" || !KEY.test(o.key)) return null;
  if (typeof o.session !== "string" || !SESSION_ID.test(o.session) || !isTime(o.at)) return null;
  return { key: o.key, session: o.session, at: Math.round(o.at) };
}

/** The record as stored (`{ v: 1, talks }`): well-formed entries only, one per key (the last kept), the newest last. */
export function readTalks(stored: unknown): TalkStarted[] {
  const o = rec(stored);
  if (o?.v !== 1 || !Array.isArray(o.talks)) return [];
  const by = new Map<string, TalkStarted>();
  for (const raw of o.talks.slice(-TALKS_LIMITS.entries * 2)) {
    const r = readStarted(raw);
    if (!r) continue;
    by.delete(r.key);
    by.set(r.key, r);
  }
  return [...by.values()].slice(-TALKS_LIMITS.entries);
}
/** The record with `r` kept as the newest, replacing any with the same key. A bad entry is not kept. */
export function keepTalk(list: readonly TalkStarted[], r: TalkStarted): TalkStarted[] {
  const read = readStarted(r);
  return read ? [...list.filter((e) => e.key !== read.key), read].slice(-TALKS_LIMITS.entries) : [...list];
}
export const storedTalks = (list: readonly TalkStarted[]) => ({ v: 1 as const, talks: [...list] });

/** The session the talk with this key started on this device, or null (none, or the kv cannot be read). */
export async function talkSessionIn(kv: Pick<Kv, "get"> | undefined, key: string): Promise<string | null> {
  if (!kv) return null;
  try { return readTalks(await kv.get(TALKS_KEY)).find((e) => e.key === key)?.session ?? null; } catch { return null; }
}

/** Keep on this device that the talk with this key started `session`. Quiet when it cannot be kept. */
export async function keepTalkIn(kv: Pick<Kv, "get" | "set"> | undefined, key: string, session: string, at: number = Date.now()): Promise<void> {
  if (!kv || !KEY.test(key) || !SESSION_ID.test(session)) return;
  try { await kv.set(TALKS_KEY, storedTalks(keepTalk(readTalks(await kv.get(TALKS_KEY)), { key, session, at }))); } catch { /* the next talk starts a new session */ }
}

// ------------------------------------------------------------------ which session a talk started, in the list of sessions

/** A listed session's talk key (`talk`), read strictly: 16 letters and digits. Null otherwise. */
export function talkKeyOf(info: unknown): string | null {
  const t = rec(info)?.talk;
  return typeof t === "string" && KEY.test(t) ? t : null;
}

/** A listing as read from the list's room: a valid session id and a valid session, or null. */
function listedAt(e: { id: string; value: unknown }): number | null {
  if (!SESSION_ID.test(e.id) || sessionProblem(e.value) !== null) return null;
  return (e.value as SessionInfo).at;
}

/** Earliest first: when the session was made, then its id. */
const earlier = (a: { id: string; at: number }, b: { id: string; at: number } | null): boolean => !b || a.at < b.at || (a.at === b.at && a.id < b.id);

/**
 * The session a talk is in, as this device can tell: the earliest of those listed with its key and the one this device's record
 * names, counting only sessions still listed in `sessions` (the list's room as read). Null when there is none.
 */
export function talkSessionOf(key: string, mine: string | null, sessions: Iterable<{ id: string; value: unknown }>): string | null {
  if (!KEY.test(key)) return null;
  let best: { id: string; at: number } | null = null;
  for (const e of sessions) {
    const at = listedAt(e);
    if (at === null || (talkKeyOf(e.value) !== key && e.id !== mine)) continue;
    if (earlier({ id: e.id, at }, best)) best = { id: e.id, at };
  }
  return best?.id ?? null;
}

/** `talkSessionOf` with this device's record read from its kv (none when it cannot be read). */
export async function talkSessionHere(kv: Pick<Kv, "get"> | undefined, key: string, sessions: Iterable<{ id: string; value: unknown }>): Promise<string | null> {
  return talkSessionOf(key, await talkSessionIn(kv, key), sessions);
}

/** The list's room as `listTalkOn` uses it. */
export interface TalkListRoom {
  readonly readOnly: boolean;
  get(id: string): { value: SessionInfo } | undefined;
  patch(id: string, fields: Partial<SessionInfo>, base: SessionInfo): Promise<unknown>;
}

/**
 * Put the talk's key on a listed session that carries none (one found only by this device's record), so every device that lists it
 * finds it. Merged with any other change to the listing; quiet when it cannot be written (the record here still finds it).
 */
export async function listTalkOn(room: TalkListRoom | null | undefined, session: string, key: string): Promise<boolean> {
  const info = room?.get(session)?.value;
  if (!room || room.readOnly || !info || !KEY.test(key) || "talk" in info || sessionProblem(info) !== null) return false;
  try { await room.patch(session, { talk: key }, info); return true; } catch { return false; }
}

// ------------------------------------------------------------------ how the talk is going

/** The lane where each kind of session keeps what is settled: a card there is done. A meeting has none. */
export const DONE_LANE: Record<Kind, string | null> = { review: "good", build: "done", brainstorm: "decided", meeting: null };

/**
 * How a talk's session is going, counts only: the cards people wrote about a part of the screen (`about`; never a card an app
 * wrote), and how many of them are done, in the kind's settled lane (`DONE_LANE`, by the lane the card shows in) or marked
 * "Changed in Builder". `entries` is the session's room as read; anything that is not a valid card is left out.
 */
export function talkProgress(kind: Kind, entries: Iterable<{ id: string; value: unknown }>): { cards: number; done: number } {
  const settled = DONE_LANE[kind];
  let cards = 0, done = 0;
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null) continue;
    const c = e.value as Card;
    if (c.t !== "card" || c.fromApp || !c.about) continue;
    cards++;
    if (c.changed || (settled !== null && laneOf(c, kind).id === settled)) done++;
  }
  return { cards, done };
}

// ------------------------------------------------------------------ live across apps (docs/design/trail.md "Live across apps")

/** What the live count reads of a session room a session screen here has open: its state, the presence it holds, who this device is. */
export interface LiveRoom {
  status: string;
  presence(): readonly { id?: string; session?: string }[];
  freshPresence?(): readonly { id?: string; session?: string }[];
  scope: { self?: { id?: string } | null };
}

/** The most a live count says; more than that is said as this many. */
export const TALK_LIVE_MAX = 999;

/**
 * How many people are in a session right now, from a room this Creative already has open (never one opened to look, which would
 * put the person in it): one per person, however many windows or devices they have, by their id, or by their connection where a
 * peer has no id. This device's person counts only while the session screen is on screen here (`hidden` false): a hidden frame
 * sends no heartbeat, so the others no longer see them in it. Null when it cannot be known (no room open here, or one that is not
 * live: loading, offline, closed, access removed). A count only: no names, ids, colours or anything else leaves this function.
 */
export function talkLiveCount(room: LiveRoom | null | undefined, hidden: boolean): number | null {
  if (room?.status !== "live") return null;
  let peers: readonly { id?: string; session?: string }[];
  try { peers = room.freshPresence?.() ?? room.presence(); } catch { return null; }
  const people = new Set<string>();
  const self = typeof room.scope?.self?.id === "string" ? room.scope.self.id.trim() : "";
  if (self && !hidden) people.add(`user:${self}`);
  for (const p of peers) {
    const id = typeof p?.id === "string" ? p.id.trim() : "";
    if (id) people.add(`user:${id}`);
    else if (typeof p?.session === "string" && p.session.trim()) people.add(`session:${p.session}`);
  }
  return Math.min(people.size, TALK_LIVE_MAX);
}
