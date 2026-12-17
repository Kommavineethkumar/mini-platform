// `work.cards` v1 (docs/design/trail.md, "New cards from the session"): the cards of a Creative session as they are now, so a
// board made from that session ("Put on a board") can bring in the cards people added after it was sent. A frame link
// (docs/INTEGRATION.md), relayed by the shell: Creative serves `work.cards.creative` and answers one call, `cards`, with
// `{ back }`, the session's way back as Trail keeps it (Creative reads it again by its own rule). Canvas only asks.
//
//   // the provider (Creative), only while its own Trail lab is on
//   const served = serveWorkCards(mini.link, (back) => cardsOf(back));
//
//   // the consumer (Canvas), only while a board with an arrival from a session is on screen
//   const source = workCardsSource(mini.link);
//   const now = await source.ask({ session: "s1", title: "Spring launch", kind: "brainstorm" });  // WorkCards | null
//   source.rest();
//
// What leaves the provider is text: each lane's title and each card's words, with an opaque id that stays the same for the
// same card (a hash, never a room entry's id or a person's id). Never a name, a vote, a count of votes, the vote order, a
// reaction, or a card an app wrote. Cards keep the order they were written in. The parsers are the boundary (INTEGRATION
// rule 4): they never throw and drop what cannot be trusted.
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";

export const WORK_CARDS_VERSION = "1.0.0";
export const WORK_CARDS_RANGE = "^1.0.0";
/** The link Creative serves. */
export const WORK_CARDS_LINK = "work.cards.creative";
/** The one call: a session's cards as they are now. */
export const WORK_CARDS_CALL = "cards";
/** How often a consumer asks while the board is on screen and focused. */
export const WORK_CARDS_POLL_MS = 60_000;
/** How long one ask may take (the shell answers a provider's command within the same time). */
export const WORK_CARDS_TIMEOUT_MS = 2500;
/**
 * What one answer may hold: Creative's hand-off limits ("Put on a board": 40 notes a lane, 150 in all, at most 8 lanes), lane
 * titles of 120 characters, a card's words up to Creative's 500, ids of 40, and the whole answer within the link's state size
 * (`LINK_LIMITS.stateChars`, 8 KB of JSON): the newest cards that fit are kept.
 */
export const WORK_CARDS_LIMITS = { lanes: 8, title: 120, cards: 40, total: 150, text: 500, id: 40, answerChars: LINK_LIMITS.stateChars } as const;

const CARD_ID = /^[A-Za-z0-9._:-]{1,40}$/;

/** One card: an opaque id (the same for the same card every time) and its words. */
export interface WorkCard { id: string; text: string }
/** One lane of the session, by its title, with its cards in the order they were written. */
export interface WorkCardLane { title: string; cards: WorkCard[] }
/** A session's cards as they are now, read at `at` (ms). */
export interface WorkCards { lanes: WorkCardLane[]; at: number }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** A card's words: line breaks kept (at most one blank line in a row), other control characters and runs of space folded. */
export const workCardWords = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  cut(s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), WORK_CARDS_LIMITS.text);

/** The call's args, as the provider reads them: exactly `{ back }`, a plain object within the call size. Null otherwise. */
export function parseWorkCardsAsk(args: unknown): Record<string, unknown> | null {
  const o = rec(args);
  if (!o || Object.keys(o).length !== 1) return null;
  const back = rec(o.back);
  return back && jsonLen(o) <= LINK_LIMITS.callArgsChars ? { ...back } : null;
}

/**
 * A short, stable, opaque id for a card, from what the provider keys it by (the session and the card's entry id): the
 * consumer can tell cards apart and remember which it has without learning the provider's ids.
 */
export function workCardId(...parts: readonly string[]): string {
  // Two FNV-1a passes with different seeds: 16 hex digits, enough to tell a session's cards apart.
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (const s of parts) for (let i = 0; i <= s.length; i++) { h ^= i < s.length ? s.charCodeAt(i) : 0x1f; h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  };
  return `c${fnv(0x9e3779b9)}${fnv(0x85ebca6b)}`;
}

/** A card as the provider has it, with when it was written (used to keep the newest, never sent). */
export interface WorkCardIn { id: string; text: string; at?: number }

/**
 * An answer within the limits, as a provider builds it: lanes in order (at most 8, titles on one line and cut, each title once),
 * each lane's newest 40 cards in the order they were written, the newest 150 in all, and then, while the answer is over the
 * link's size, the oldest card left out. A card with no words, or an id seen before, is left out.
 */
export function fitWorkCards(lanes: readonly { title: string; cards: readonly WorkCardIn[] }[], at: number): WorkCards {
  const titles = new Set<string>();
  const ids = new Set<string>();
  type Kept = { lane: number; i: number; at: number; card: WorkCard };
  const kept: Kept[] = [];
  const out: { title: string }[] = [];
  for (const raw of lanes) {
    if (out.length >= WORK_CARDS_LIMITS.lanes) break;
    const title = cut(line(String(raw.title ?? "")), WORK_CARDS_LIMITS.title);
    if (!title || titles.has(title)) continue;
    titles.add(title);
    const lane = out.length;
    out.push({ title });
    const cards = raw.cards.flatMap((c, i) => {
      const text = typeof c.text === "string" ? workCardWords(c.text) : "";
      if (!text || typeof c.id !== "string" || !CARD_ID.test(c.id) || ids.has(c.id)) return [];
      ids.add(c.id);
      return [{ lane, i, at: typeof c.at === "number" && Number.isFinite(c.at) ? c.at : i, card: { id: c.id, text } }];
    });
    kept.push(...cards.slice(-WORK_CARDS_LIMITS.cards));
  }
  // Newest last; the oldest go first when there is too much.
  kept.sort((a, b) => a.at - b.at || a.lane - b.lane || a.i - b.i);
  let list = kept.slice(-WORK_CARDS_LIMITS.total);
  const build = (l: readonly Kept[]): WorkCards => ({
    lanes: out.map((o, n) => ({ title: o.title, cards: l.filter((k) => k.lane === n).sort((a, b) => a.i - b.i).map((k) => k.card) })),
    at: Math.max(0, Math.round(Number.isFinite(at) ? at : 0)),
  });
  // Each card adds at most its own length and a comma; the oldest go until that bound fits, then the exact size is checked.
  let size = jsonLen(build([])) + list.reduce((n, k) => n + jsonLen(k.card) + 1, 0);
  let drop = 0;
  while (size > WORK_CARDS_LIMITS.answerChars && drop < list.length) size -= jsonLen(list[drop++]?.card) + 1;
  list = list.slice(drop);
  let answer = build(list);
  while (jsonLen(answer) > WORK_CARDS_LIMITS.answerChars && list.length) { list = list.slice(1); answer = build(list); }
  return answer;
}

/**
 * A provider's answer, as the consumer reads it. Never throws; anything it cannot trust is null (nothing to bring in). Only
 * `lanes` and `at` are read; each lane's `title` and `cards`, each card's `id` and `text` (anything else a card carries is
 * dropped). Too many lanes or cards, an answer over the link's size, a bad id, a card twice: null.
 */
export function parseWorkCards(v: unknown): WorkCards | null {
  try {
    const o = rec(v);
    if (!o || !Array.isArray(o.lanes) || o.lanes.length > WORK_CARDS_LIMITS.lanes || jsonLen(o) > WORK_CARDS_LIMITS.answerChars) return null;
    if (typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < 0) return null;
    const ids = new Set<string>();
    const titles = new Set<string>();
    const lanes: WorkCardLane[] = [];
    let total = 0;
    for (const raw of o.lanes) {
      const l = rec(raw);
      if (!l || typeof l.title !== "string" || !Array.isArray(l.cards) || l.cards.length > WORK_CARDS_LIMITS.cards) return null;
      const title = cut(line(l.title), WORK_CARDS_LIMITS.title);
      if (!title || titles.has(title)) return null;
      titles.add(title);
      const cards: WorkCard[] = [];
      for (const rc of l.cards) {
        const c = rec(rc);
        if (!c || typeof c.id !== "string" || !CARD_ID.test(c.id) || ids.has(c.id) || typeof c.text !== "string") return null;
        ids.add(c.id);
        const text = workCardWords(c.text);
        if (text) cards.push({ id: c.id, text });
      }
      total += cards.length;
      if (total > WORK_CARDS_LIMITS.total) return null;
      lanes.push({ title, cards });
    }
    return { lanes, at: Math.round(o.at) };
  } catch {
    return null;
  }
}

export interface ServeCardsOptions {
  /** How long a call waits for a fresh answer before it answers with the last one (or nothing). Below the shell's 2.5 s. */
  deadlineMs?: number;
  now?: () => number;
}

/**
 * Serve `work.cards.creative`: `answer` gets the session's way back (to read again by the provider's own rule) and returns its
 * cards, or null when the provider would not say (a way back it would not open, a session not listed here, the lab off).
 * Reading may take longer than a call may wait (opening a stored room), so a slow answer is kept for the next call and this
 * call gets the last answer for the same way back. Close the returned provider when the lab goes off.
 */
export function serveWorkCards(
  link: Pick<MiniLink, "provide">,
  answer: (back: Record<string, unknown>) => WorkCards | null | Promise<WorkCards | null>,
  o: ServeCardsOptions = {},
): LinkProvider {
  const deadlineMs = o.deadlineMs ?? 2000;
  const kept = new Map<string, WorkCards | null>();
  const reading = new Map<string, Promise<WorkCards | null>>();
  const read = (key: string, back: Record<string, unknown>): Promise<WorkCards | null> => {
    let p = reading.get(key);
    if (p) return p;
    p = Promise.resolve().then(() => answer(back)).then((out) => (out ? parseWorkCards(out) : null), () => null).then((value) => {
      kept.delete(key);
      kept.set(key, value);
      // Only a handful of sessions are ever asked about; keep the newest few.
      if (kept.size > 16) kept.delete(kept.keys().next().value as string);
      return value;
    }).finally(() => reading.delete(key));
    reading.set(key, p);
    return p;
  };
  return link.provide(WORK_CARDS_LINK, {
    version: WORK_CARDS_VERSION,
    onCall: async (name, args) => {
      if (name !== WORK_CARDS_CALL) return null;
      const back = parseWorkCardsAsk(args);
      if (!back) return null;
      const key = JSON.stringify(back);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => { timer = setTimeout(() => resolve("late"), deadlineMs); });
      const out = await Promise.race([read(key, back), late]);
      clearTimeout(timer);
      return out === "late" ? kept.get(key) ?? null : out;
    },
  });
}

export interface WorkCardsSource {
  /** The session's cards now, by its way back; null for no provider, nothing to say, an error or a timeout. Never throws. */
  ask(back: Record<string, unknown>): Promise<WorkCards | null>;
  /** Close the link, until the next ask opens it again. */
  rest(): void;
}

/**
 * The consumer side, for Canvas: opens `work.cards.creative` the first time it asks, waits (at most WORK_CARDS_TIMEOUT_MS) for
 * the shell to say whether a provider is there, and asks. `link` is null on a host without links: nothing ever comes back.
 */
export function workCardsSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkCardsSource {
  const timeoutMs = o.timeoutMs ?? WORK_CARDS_TIMEOUT_MS;
  let held: { c: LinkConsumer; known: Promise<LinkStatus>; off: () => void } | null = null;
  const consumer = () => {
    if (held || !link) return held;
    const c = link.consume(WORK_CARDS_LINK, { range: WORK_CARDS_RANGE });
    let off: () => void = () => {};
    const known = c.status.state === "up" ? Promise.resolve(c.status) : new Promise<LinkStatus>((resolve) => {
      const timer = setTimeout(() => resolve(c.status), timeoutMs);
      off = c.on("status", (s) => { clearTimeout(timer); resolve(s); });
    });
    held = { c, known, off: () => off() };
    return held;
  };
  return {
    async ask(back) {
      const args = { back };
      if (!rec(back) || jsonLen(args) > LINK_LIMITS.callArgsChars) return null;
      try {
        const h = consumer();
        if (!h) return null;
        await h.known;
        if (h.c.status.state !== "up") return null;
        return parseWorkCards(await h.c.call(WORK_CARDS_CALL, args, timeoutMs));
      } catch {
        return null;
      }
    },
    rest() {
      if (!held) return;
      held.off();
      try { held.c.close(); } catch { /* the bridge is gone */ }
      held = null;
    },
  };
}
