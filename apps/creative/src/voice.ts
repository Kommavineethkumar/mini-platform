// One voice for a live session (Labs, "Hear live sessions calmly"; LiveVoice.tsx draws it).
//
// A live session is busy: cards land, votes come in, people react, the host puts a card on screen, time runs out. A
// sighted person takes that in at a glance. A screen reader has one line at a time, and a board that speaks every change
// as it happens talks over the person, and over itself. So everything Creative says about a live session goes through
// one voice, which:
//   - keeps three levels: an alert interrupts (time is up), a status answers what this person just did or tells a turn
//     of the session (it has started), and news is what other people are doing, which may wait;
//   - says news no closer than GAP_MS apart, and folds news of one kind in one place into one line while it waits
//     ("Asha and Ben added 3 cards to Ideas"), so a burst is one sentence, not ten;
//   - past CROWD lines waiting, says one line for the lot and leaves the detail to Recently said;
//   - holds news while the person is typing, and says it once they pause, so a card is never written over;
//   - lets each person choose how much news to hear (everything, only what is about them, none), kept on this device;
//   - keeps what it said, and what it held back, so Recently said can list it.
// It is plain code with an injected clock, so it can be tested without a screen.

import type { Board } from "./model";
import { oneLine } from "./model";

export type SayLevel = "alert" | "status" | "news";
/** How much of other people's news to hear. Alerts and answers to your own actions are always said. */
export type Hear = "all" | "mine" | "none";
export const HEARS: readonly Hear[] = ["all", "mine", "none"];

/** Something to tell a screen reader. */
export interface Say {
  /** The words, as said when this is the only one of its kind waiting. */
  text: string;
  /** "status" when left out. */
  level?: SayLevel;
  /** News of the same topic in the same place, waiting together, is said as one line. */
  topic?: string;
  /** Who did it: a name, for the folded line. */
  who?: string;
  /** Where: a lane's title, for the folded line. */
  where?: string;
  /** The folded line for several of this topic: the distinct names, how many things, where. */
  fold?: (who: readonly string[], count: number, where: string | undefined) => string;
  /** About this person (their card, their name): heard even when they chose "Only what is about me". */
  aboutMe?: boolean;
  /** A card it is about, so Recently said can take the keyboard there. */
  card?: string;
}

/** A line in Recently said. */
export interface Said {
  id: number;
  text: string;
  at: number;
  level: SayLevel;
  /** False when it was kept quiet: by the person's choice, or folded into a line for a crowd of news. */
  heard: boolean;
  card?: string;
}

/** What the screen should put in a live region. `seq` grows each time, so the same words are said again. */
export interface Spoken { region: "polite" | "assertive"; text: string; seq: number }

export interface VoiceClock { now(): number; later(f: () => void, ms: number): () => void }
const REAL_CLOCK: VoiceClock = {
  now: () => Date.now(),
  later: (f, ms) => { const t = setTimeout(f, ms); return () => clearTimeout(t); },
};

/** News is said no closer together than this. */
export const GAP_MS = 1400;
/** A status waits only this long after the last line, so two quick answers are not run together. */
export const STATUS_GAP_MS = 350;
/** News waits until the person has stopped typing for this long. */
export const TYPING_QUIET_MS = 2500;
/** Said before news that waited while the person was typing. */
export const WHILE_YOU_WROTE = "While you wrote: ";
/** More lines of news than this, waiting at once, are said as one line. */
export const CROWD = 3;
/** How many lines Recently said keeps. */
export const HISTORY = 40;
/** The same news words again within this long are not said twice. */
export const SAME_MS = 4000;

interface Group { topic: string | undefined; where: string | undefined; first: Say; who: string[]; count: number; aboutMe: boolean; card?: string }

export interface Voice {
  /** Tell it. Alerts go out at once; the rest wait their turn. */
  say(s: Say): void;
  /** The person typed in a field: news waits until they pause. */
  typing(): void;
  hear(): Hear;
  setHear(h: Hear): void;
  /** Newest first. */
  history(): readonly Said[];
  /** What to put in a live region, and that the history changed. */
  on(f: (spoken: Spoken | null) => void): () => void;
  dispose(): void;
}

export function createVoice(clock: VoiceClock = REAL_CLOCK, hear: Hear = "all"): Voice {
  let level: Hear = hear;
  const statuses: Say[] = [];
  let news: Group[] = [];
  let said: Said[] = [];
  let nextId = 1;
  let seq = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  let lastTyped = Number.NEGATIVE_INFINITY;
  // News held back while the person typed is said with "While you wrote:" in front, so they know it is not new.
  let heldForTyping = false;
  const recent = new Map<string, number>();
  let cancel: (() => void) | null = null;
  let wakeAt = 0;
  const listeners = new Set<(s: Spoken | null) => void>();

  const emit = (s: Spoken | null) => { for (const f of listeners) f(s); };
  const keep = (text: string, lvl: SayLevel, heard: boolean, card?: string) => {
    said = [{ id: nextId++, text, at: clock.now(), level: lvl, heard, card }, ...said].slice(0, HISTORY);
  };
  const speak = (region: Spoken["region"], text: string) => {
    seq += 1;
    if (region === "polite") lastAt = clock.now();
    emit({ region, text, seq });
  };
  const wake = (ms: number) => {
    const at = clock.now() + ms;
    if (cancel && wakeAt <= at) return;
    cancel?.();
    wakeAt = at;
    cancel = clock.later(() => { cancel = null; pump(); }, ms);
  };
  const textOf = (g: Group) => (g.count > 1 && g.first.fold ? g.first.fold(unique(g.who), g.count, g.where) : g.first.text);

  function pump() {
    const now = clock.now();
    const s = statuses[0];
    if (s) {
      const wait = lastAt + STATUS_GAP_MS - now;
      if (wait > 0) { wake(wait); return; }
      statuses.shift();
      keep(s.text, "status", true, s.card);
      speak("polite", s.text);
      if (statuses.length > 0 || news.length > 0) wake(STATUS_GAP_MS);
      return;
    }
    if (news.length === 0) return;
    const quiet = lastTyped + TYPING_QUIET_MS - now;
    const gap = lastAt + GAP_MS - now;
    const wait = Math.max(quiet, gap);
    if (quiet > 0) heldForTyping = true;
    if (wait > 0) { wake(wait); return; }
    const lead = heldForTyping ? WHILE_YOU_WROTE : "";
    heldForTyping = false;
    if (news.length > CROWD) {
      const groups = news;
      news = [];
      const names = unique(groups.flatMap((g) => g.who));
      const count = groups.reduce((n, g) => n + g.count, 0);
      for (const g of groups) keep(textOf(g), "news", false, g.card);
      const line = lead + crowdText(count, names);
      keep(line, "news", true);
      speak("polite", line);
      return;
    }
    const g = news.shift();
    if (!g) return;
    const text = lead + textOf(g);
    const said = recent.get(text);
    recent.set(text, now);
    keep(text, "news", said === undefined || now - said >= SAME_MS, g.card);
    if (said === undefined || now - said >= SAME_MS) speak("polite", text);
    if (news.length > 0) wake(GAP_MS);
  }

  return {
    say(s) {
      const text = s.text.trim();
      if (!text) return;
      const lvl = s.level ?? "status";
      if (lvl === "alert") { keep(text, "alert", true, s.card); speak("assertive", text); return; }
      if (lvl === "status") { statuses.push({ ...s, text }); pump(); return; }
      if (level === "none" || (level === "mine" && !s.aboutMe)) { keep(text, "news", false, s.card); emit(null); return; }
      const same = s.topic !== undefined ? news.find((g) => g.topic === s.topic && g.where === s.where && g.first.fold === s.fold) : undefined;
      if (same) {
        if (s.who) same.who.push(s.who);
        same.count += 1;
        same.aboutMe ||= !!s.aboutMe;
        same.card = s.card ?? same.card;
      } else {
        news.push({ topic: s.topic, where: s.where, first: { ...s, text }, who: s.who ? [s.who] : [], count: 1, aboutMe: !!s.aboutMe, card: s.card });
      }
      pump();
    },
    typing() {
      lastTyped = clock.now();
    },
    hear: () => level,
    setHear(h) { level = h; if (h === "none") news = []; else if (h === "mine") news = news.filter((g) => g.aboutMe); },
    history: () => said,
    on(f) { listeners.add(f); return () => listeners.delete(f); },
    dispose() { cancel?.(); cancel = null; listeners.clear(); },
  };
}

function unique(names: readonly string[]): string[] { return [...new Set(names)]; }

/** "Asha", "Asha and Ben", "Asha, Ben and Cy", "4 people". */
export function namesText(names: readonly string[]): string {
  const u = unique(names);
  if (u.length === 0) return "Someone";
  if (u.length === 1) return u[0] ?? "Someone";
  if (u.length === 2) return `${u[0]} and ${u[1]}`;
  if (u.length === 3) return `${u[0]}, ${u[1]} and ${u[2]}`;
  return `${u.length} people`;
}

/** The one line for a crowd of news. */
export function crowdText(count: number, names: readonly string[]): string {
  const who = unique(names);
  const from = who.length === 0 ? "" : who.length > 3 ? ` from ${who.length} people` : ` from ${namesText(who)}`;
  return `${count} changes${from}. Recently said lists them.`;
}

const cards = (n: number) => (n === 1 ? "a card" : `${n} cards`);

export const addedFold = (who: readonly string[], n: number, where: string | undefined) => `${namesText(who)} added ${cards(n)}${where ? ` to ${where}` : ""}`;
export const movedFold = (_who: readonly string[], n: number, where: string | undefined) => `${n === 1 ? "A card" : `${n} cards`} moved${where ? ` to ${where}` : ""}`;
export const removedFold = (_who: readonly string[], n: number) => `${n === 1 ? "A card was" : `${n} cards were`} taken off the board`;
export const votedFold = (who: readonly string[], n: number) => `${namesText(who)} voted, ${n === 1 ? "1 new vote" : `${n} new votes`}`;
export const votedMineFold = (who: readonly string[], n: number) => `${namesText(who)} voted for your cards, ${n === 1 ? "1 vote" : `${n} votes`}`;
export const reactedFold = (who: readonly string[]) => `${namesText(who)} reacted`;

/** What the voice needs to remember of a card between two boards. */
export interface Seen { lane: string; text: string; voters: readonly string[]; by: string | undefined }

/** The board as the voice remembers it. */
export function seenOf(board: Board): Map<string, Seen> {
  const m = new Map<string, Seen>();
  for (const l of board.lanes) for (const c of l.cards) m.set(c.id, { lane: l.lane.title, text: c.card.text, voters: c.voters, by: c.card.by?.id });
  return m;
}

/**
 * What other people did between two boards, as news. My own changes are said by the status line as I make them, so
 * news leaves out cards I wrote and votes I cast; the card I am on is left out too, since a move or an edit I make there
 * is mine. While votes are hidden, `veiled` keeps them out.
 */
export function boardNews(before: ReadonlyMap<string, Seen>, after: Board, me: { id: string; name: string }, opts: { current?: string | null; veiled?: boolean } = {}): Say[] {
  const out: Say[] = [];
  const now = new Set<string>();
  for (const l of after.lanes) {
    for (const c of l.cards) {
      now.add(c.id);
      if (c.id === opts.current) continue;
      const was = before.get(c.id);
      const by = c.card.by;
      const who = by?.name ?? (c.card.fromApp ? c.card.fromApp.app : undefined);
      const mineCard = by?.id === me.id;
      if (!was) {
        if (mineCard) continue;
        out.push({ text: `${who ?? "Someone"} added a card to ${l.lane.title}: ${oneLine(c.card.text, 60)}`, level: "news", topic: "added", who, where: l.lane.title, fold: addedFold, card: c.id });
        continue;
      }
      if (was.lane !== l.lane.title) {
        out.push({ text: `${mineCard ? "Your card" : "A card"} moved to ${l.lane.title}: ${oneLine(c.card.text, 60)}`, level: "news", topic: "moved", where: l.lane.title, fold: movedFold, aboutMe: mineCard, card: c.id });
      }
      if (!opts.veiled) {
        const fresh = c.voters.filter((v) => v !== me.name && !was.voters.includes(v));
        for (const v of fresh) {
          out.push(mineCard
            ? { text: `${v} voted for your card: ${oneLine(c.card.text, 60)}`, level: "news", topic: "voted-mine", who: v, fold: votedMineFold, aboutMe: true, card: c.id }
            : { text: `${v} voted for ${oneLine(c.card.text, 60)}`, level: "news", topic: "voted", who: v, fold: votedFold, card: c.id });
        }
      }
    }
  }
  for (const [id, was] of before) {
    if (now.has(id) || id === opts.current || was.by === me.id) continue;
    out.push({ text: `A card was taken off the board: ${oneLine(was.text, 60)}`, level: "news", topic: "removed", fold: removedFold });
  }
  return out;
}

// ---------------------------------------------------------------- the lab and the person's choice

export const VOICE_SETTING = "labsVoice";
/** Creative's `labsVoice` setting: on only when it is exactly true. */
export function voiceLab(settings: Record<string, unknown> | null | undefined): boolean {
  return settings?.[VOICE_SETTING] === true;
}

const HEAR_KEY = "creative.voice.hear";
/** How much news this person chose to hear, kept on this device. */
export function readHear(store: Pick<Storage, "getItem"> | undefined = safeStorage()): Hear {
  try { const v = store?.getItem(HEAR_KEY); return (HEARS as readonly string[]).includes(v ?? "") ? (v as Hear) : "all"; } catch { return "all"; }
}
export function writeHear(h: Hear, store: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
  try { store?.setItem(HEAR_KEY, h); } catch { /* private window: the choice lasts this visit */ }
}
function safeStorage(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

export const HEAR_LABEL: Record<Hear, string> = {
  all: "Everything people do",
  mine: "Only what is about me",
  none: "Nothing from other people",
};

// ---------------------------------------------------------------- the one voice on this screen

let current: Voice | null = null;
const changes = new Set<(v: Voice | null) => void>();
/** Set by LiveVoice.tsx while the lab is on and a session is open. */
export function setVoice(v: Voice | null): void { current = v; for (const f of changes) f(v); }
export function activeVoice(): Voice | null { return current; }
/** Called when the voice comes or goes. Returns an unsubscribe function. */
export function onVoice(f: (v: Voice | null) => void): () => void { changes.add(f); return () => changes.delete(f); }

/**
 * Tell the session's voice, when it is on. Returns false when it is off, so a caller keeps its own live region as the
 * fallback: `if (!say({ ... })) setMyLine(text)`.
 */
export function say(s: Say): boolean {
  if (!current) return false;
  current.say(s);
  return true;
}
