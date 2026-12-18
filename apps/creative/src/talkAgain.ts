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
// Pure, but for `talkSessionIn` and `keepTalkIn`, which are handed this device's kv.
import type { Kv } from "@mini/sdk";
import { HANDOFF_KEY } from "./handoff";
import { laneOf, SESSION_ID, validItem, type Card, type Kind } from "./model";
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
