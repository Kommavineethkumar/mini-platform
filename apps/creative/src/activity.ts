// What's happening (Labs): a session's activity as one calm line in the header, and a short list of what just happened.
//
// Everything here is read from what the session already shares: the cards and votes in the room, who is here (presence),
// and the live session's hands, spotlight and timer. Nothing new is stored. This file is the pure part: it turns two
// pictures of the session ("sights") into happenings, folds a burst of the same kind of happening into one ("Kenji added
// 3 cards to Ideas"), and words them.
//
// The idea comes from the prototype "Apps made together" (Vinny's live-building design), whose live rooms say what is
// going on in a sentence ("Kenji is wiring the RSVP table"). Mini's own turn: the line beats in the colour of whoever
// acted, a burst becomes one sentence that counts up in place, and coming back to the window (or arriving late) is told
// as one line too, never as a pile of notifications.
import { CARD_APP_NAME, oneLine, type Board, type Entry, type Item, type Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const ACTIVITY_SETTING = "labsActivity";
/** The lab is on only when the setting is exactly `true`. */
export function activityLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[ACTIVITY_SETTING] === true;
}

/** Happenings of one kind this close together read as one. */
export const MERGE_MS = 6000;
/** The list keeps this many. */
export const LOG_MAX = 40;
/** A late arrival is told about at most this many earlier happenings. */
export const HISTORY_MAX = 12;
/** A card that turns up this long after it was written came in late (sent from offline, or turned over after a round). */
export const LATE_MS = 20_000;

export type HappeningKind = "joined" | "left" | "card" | "moved" | "vote" | "hand" | "spotlight" | "timer";

export interface Happening {
  /** Steady across merges: the key of the first happening folded into it. */
  key: string;
  kind: HappeningKind;
  /** Who did it, first one first, each once. Empty for a card an app wrote. */
  who: Person[];
  /** How many times (cards added, votes given). */
  count: number;
  /** The lane's title, while every card in the burst went to the same lane. */
  lane?: string;
  /** The last card it was about, by id, to show it. */
  card?: string;
  /** That card's words, short, while the burst is about one card. */
  words?: string;
  /** What wrote a card that carries no person: the app, or "Someone" with names off. */
  app?: string;
  /** Minutes, for a timer. */
  minutes?: number;
  /** Cards that came in late (see LATE_MS). */
  late?: boolean;
  /** When it last grew, and when it began. */
  at: number;
  first: number;
  /** Told from the session's history to someone who arrived after it happened. */
  past?: boolean;
}

/** A picture of the session, as much of it as activity is told from. */
export interface Sight {
  cards: ReadonlyMap<string, { lane: string; by?: Person; at: number; text: string; app?: string }>;
  votes: ReadonlyMap<string, { card: string; by: Person; at: number }>;
  people: ReadonlyMap<string, Person>;
  hands: ReadonlySet<string>;
  spotlight: string | null;
  /** The running timer's start, and its length in minutes; null when none runs. */
  timer: { startedAt: number; minutes: number } | null;
  host: Person | null;
}

export interface LiveBits {
  hands: readonly Person[];
  spotlight: string | null;
  timer: { startedAt: number; endsAt: number } | null;
  host: Person | null;
}

/** Who a card put in with names off is from: a person who gave no name, never an app. */
const UNSIGNED = "Someone";
const NO_LIVE: LiveBits = { hands: [], spotlight: null, timer: null, host: null };

/** Reads a sight from the board's entries (the ones shown: cards face down in a round are not in them), the people here
 *  and the live session. */
export function sightOf(entries: readonly Entry<Item>[], people: readonly Person[], live: LiveBits = NO_LIVE): Sight {
  const cards = new Map<string, { lane: string; by?: Person; at: number; text: string; app?: string }>();
  const votes = new Map<string, { card: string; by: Person; at: number }>();
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") cards.set(e.id, { lane: v.lane, ...(v.by ? { by: v.by } : {}), at: v.at, text: v.text, ...(v.fromApp ? { app: CARD_APP_NAME[v.fromApp.app] } : v.anon ? { app: UNSIGNED } : {}) });
    else if (v.t === "vote") votes.set(e.id, { card: v.card, by: v.by, at: v.at });
  }
  const here = new Map<string, Person>();
  for (const p of people) if (p.id) here.set(p.id, { id: p.id, name: p.name });
  const t = live.timer;
  return {
    cards, votes, people: here,
    hands: new Set(live.hands.map((h) => h.id)),
    spotlight: live.spotlight,
    timer: t ? { startedAt: t.startedAt, minutes: Math.max(1, Math.round((t.endsAt - t.startedAt) / 60_000)) } : null,
    host: live.host,
  };
}

export interface Telling {
  me: string;
  /** Votes are hidden: who voted and on what is not told. */
  veiled: boolean;
  /** The cards I put in without my name (Names off): only this device knows they are mine. */
  mine?: ReadonlySet<string>;
  laneTitle: (id: string) => string | undefined;
  now: number;
}

const short = (text: string) => oneLine(text, 36);

/** What changed from `a` to `b`, as single happenings (not yet folded). Nothing I did myself is told. */
export function happeningsBetween(a: Sight, b: Sight, t: Telling): Happening[] {
  const out: Happening[] = [];
  const one = (h: Omit<Happening, "first" | "count"> & { count?: number }): void => { out.push({ count: 1, ...h, first: h.at }); };
  for (const [id, p] of b.people) if (!a.people.has(id) && id !== t.me) one({ key: `j:${id}:${t.now}`, kind: "joined", who: [p], at: t.now });
  for (const [id, p] of a.people) if (!b.people.has(id) && id !== t.me) one({ key: `l:${id}:${t.now}`, kind: "left", who: [p], at: t.now });
  for (const [id, c] of b.cards) {
    const was = a.cards.get(id);
    if (!was) {
      if (c.by?.id === t.me || t.mine?.has(id)) continue;
      one({
        key: `c:${id}`, kind: "card", who: c.by ? [c.by] : [], lane: t.laneTitle(c.lane), card: id, words: short(c.text), at: t.now,
        ...(c.app ? { app: c.app } : {}), ...(t.now - c.at > LATE_MS ? { late: true } : {}),
      });
    } else if (was.lane !== c.lane) {
      // A move is not signed: whoever moved it is not in the card. Say it without a name rather than guess.
      one({ key: `m:${id}:${t.now}`, kind: "moved", who: [], lane: t.laneTitle(c.lane), card: id, words: short(c.text), at: t.now });
    }
  }
  if (!t.veiled) {
    for (const [id, v] of b.votes) {
      if (a.votes.has(id) || v.by.id === t.me || !b.cards.has(v.card)) continue;
      const card = b.cards.get(v.card);
      one({ key: `v:${id}`, kind: "vote", who: [v.by], card: v.card, ...(card ? { words: short(card.text) } : {}), at: t.now });
    }
  }
  for (const id of b.hands) {
    if (a.hands.has(id) || id === t.me) continue;
    const p = b.people.get(id);
    if (p) one({ key: `h:${id}:${t.now}`, kind: "hand", who: [p], at: t.now });
  }
  if (b.spotlight && b.spotlight !== a.spotlight && b.host?.id !== t.me) {
    const card = b.cards.get(b.spotlight);
    if (card) one({ key: `s:${b.spotlight}:${t.now}`, kind: "spotlight", who: b.host ? [b.host] : [], card: b.spotlight, words: short(card.text), at: t.now });
  }
  if (b.timer && b.timer.startedAt !== a.timer?.startedAt && b.host?.id !== t.me) {
    one({ key: `t:${b.timer.startedAt}`, kind: "timer", who: b.host ? [b.host] : [], minutes: b.timer.minutes, at: t.now });
  }
  return out;
}

/** The kinds that fold into one when they come close together. A hand, a spotlight or a timer is always its own. */
const FOLDS: ReadonlySet<HappeningKind> = new Set(["joined", "left", "card", "moved", "vote"]);

function samePeople(a: readonly Person[], b: readonly Person[]): Person[] {
  const out = [...a];
  for (const p of b) if (!out.some((q) => q.id === p.id)) out.push(p);
  return out;
}

/**
 * Adds happenings to the log, newest last. A happening of the same kind within MERGE_MS of the last one folds into it:
 * the people are joined, the count goes up, the lane is kept only while it is the same. The log keeps LOG_MAX.
 */
export function foldIn(log: readonly Happening[], fresh: readonly Happening[], max = LOG_MAX): Happening[] {
  if (fresh.length === 0) return log as Happening[];
  const out = [...log];
  for (const h of fresh) {
    const last = out[out.length - 1];
    if (last && FOLDS.has(h.kind) && last.kind === h.kind && h.at - last.at <= MERGE_MS && !!last.past === !!h.past && (last.app ?? "") === (h.app ?? "") && !!last.late === !!h.late) {
      out[out.length - 1] = {
        ...last,
        who: samePeople(last.who, h.who),
        count: last.count + h.count,
        ...(last.lane === h.lane ? {} : { lane: undefined }),
        card: h.card ?? last.card,
        words: last.card === h.card ? last.words : undefined,
        at: h.at,
      };
      if (out[out.length - 1].lane === undefined) delete out[out.length - 1].lane;
      if (out[out.length - 1].words === undefined) delete out[out.length - 1].words;
    } else out.push(h);
  }
  return out.slice(-max);
}

/**
 * What happened before I arrived, from the cards and votes already in the session (people coming and going leave no trace,
 * so they are not told). Folded the same way, by when each was written, and the newest HISTORY_MAX kept.
 */
export function historyOf(entries: readonly Entry<Item>[], board: Board, t: Omit<Telling, "now">): Happening[] {
  const onBoard = new Map<string, string>();
  for (const l of board.lanes) for (const c of l.cards) onBoard.set(c.id, c.card.text);
  const raw: Happening[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card" && onBoard.has(e.id) && v.by?.id !== t.me && !t.mine?.has(e.id)) {
      raw.push({ key: `c:${e.id}`, kind: "card", who: v.by ? [v.by] : [], count: 1, lane: t.laneTitle(v.lane), card: e.id, words: short(v.text), at: v.at, first: v.at, past: true, ...(v.fromApp ? { app: CARD_APP_NAME[v.fromApp.app] } : v.anon ? { app: UNSIGNED } : {}) });
    } else if (v.t === "vote" && !t.veiled && onBoard.has(v.card) && v.by.id !== t.me) {
      raw.push({ key: `v:${e.id}`, kind: "vote", who: [v.by], count: 1, card: v.card, words: short(onBoard.get(v.card) ?? ""), at: v.at, first: v.at, past: true });
    }
  }
  raw.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  return foldIn([], raw, Number.MAX_SAFE_INTEGER).slice(-HISTORY_MAX);
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Asha", "Asha and Ben", "Asha, Ben and Cleo", "3 people". */
export function whoText(who: readonly Person[]): string {
  const names = who.map((p) => p.name.trim() || "Someone");
  if (names.length === 0) return "Someone";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names.length} people`;
}

/** One happening in a sentence, with no full stop: "Kenji added "Dark mode" to Ideas", "Asha and Ben voted 4 times". */
export function happeningText(h: Happening): string {
  const who = whoText(h.who);
  const quoted = h.words ? `“${h.words}”` : "";
  switch (h.kind) {
    case "joined": return `${who} joined`;
    case "left": return `${who} left`;
    case "hand": return `${who} raised a hand`;
    case "timer": return `${h.who.length ? who : "The host"} started a ${h.minutes ?? 1} min timer`;
    case "spotlight": return `${h.who.length ? who : "The host"} put ${quoted || "a card"} on screen`;
    case "moved": {
      const what = h.count === 1 ? quoted || "a card" : plural(h.count, "card", "cards");
      return h.lane ? `${what[0].toUpperCase()}${what.slice(1)} moved to ${h.lane}` : `${plural(h.count, "card", "cards")} moved`;
    }
    case "vote": {
      if (h.count === 1) return `${who} voted for ${quoted || "a card"}`;
      return `${who} voted ${h.count} times`;
    }
    case "card": {
      const by = h.who.length ? who : h.app ?? "An app";
      const what = h.count === 1 ? quoted || "a card" : plural(h.count, "card", "cards");
      if (h.late) return `${what === quoted ? what : what[0].toUpperCase() + what.slice(1)} came in from ${by}${h.lane ? ` in ${h.lane}` : ""}`;
      return `${by} added ${what}${h.lane ? ` to ${h.lane}` : ""}`;
    }
  }
}

/** How long ago, briefly: "now", "40 s", "3 min", "2 hr". */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 10) return "now";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr`;
}

/** A count of what a run of happenings brought: "3 cards and 2 votes, from Asha and Ben". Null when it brought nothing
 *  worth a line (only comings and goings count as nothing). */
export function tallyText(list: readonly Happening[]): string | null {
  let cards = 0, votes = 0, hands = 0, joined: Person[] = [];
  let who: Person[] = [];
  for (const h of list) {
    if (h.kind === "card") { cards += h.count; who = samePeople(who, h.who); }
    else if (h.kind === "vote") { votes += h.count; who = samePeople(who, h.who); }
    else if (h.kind === "hand") hands += 1;
    else if (h.kind === "joined") joined = samePeople(joined, h.who);
  }
  const parts = [
    cards ? plural(cards, "card", "cards") : "",
    votes ? plural(votes, "vote", "votes") : "",
    hands ? plural(hands, "hand raised", "hands raised") : "",
  ].filter(Boolean);
  if (parts.length === 0) return joined.length ? `${whoText(joined)} joined` : null;
  const list2 = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return who.length ? `${list2}, from ${whoText(who)}` : list2;
}

/** The line for someone coming back: "While you were away: 3 cards and 2 votes, from Asha and Ben". */
export function awayText(list: readonly Happening[]): string | null {
  const t = tallyText(list);
  return t ? `While you were away: ${t}` : null;
}

/** The line for someone who arrives late: "So far: 12 cards and 8 votes, from 4 people". */
export function soFarText(entries: readonly Entry<Item>[], board: Board, me: string, veiled: boolean): string | null {
  const onBoard = new Set<string>();
  for (const l of board.lanes) for (const c of l.cards) onBoard.add(c.id);
  let cards = 0, votes = 0;
  const who = new Map<string, Person>();
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card" && onBoard.has(e.id) && v.by?.id !== me) { cards += 1; if (v.by) who.set(v.by.id, v.by); }
    else if (v.t === "vote" && !veiled && onBoard.has(v.card) && v.by.id !== me) { votes += 1; who.set(v.by.id, v.by); }
  }
  if (cards + votes === 0) return null;
  const parts = [cards ? plural(cards, "card", "cards") : "", votes ? plural(votes, "vote", "votes") : ""].filter(Boolean).join(" and ");
  return `So far: ${parts}${who.size ? `, from ${whoText([...who.values()])}` : ""}`;
}

// ---------------------------------------------------------------- who is writing

/** What a person's presence `editing` says they are writing in: a lane's add box, or a card. */
export type WritingAt = { lane: string } | { card: string };
export const writingKey = (w: WritingAt): string => ("lane" in w ? `lane:${w.lane}` : `card:${w.card}`);
export function writingOf(editing: string | undefined): WritingAt | null {
  if (!editing) return null;
  if (editing.startsWith("lane:") && editing.length > 5) return { lane: editing.slice(5) };
  if (editing.startsWith("card:") && editing.length > 5) return { card: editing.slice(5) };
  return null;
}

/** "Kenji is writing", "Kenji and Asha are writing", "3 people are writing". */
export function writingText(who: readonly Person[]): string {
  return `${whoText(who)} ${who.length === 1 ? "is" : "are"} writing`;
}
