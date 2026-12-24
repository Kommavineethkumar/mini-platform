// "What is in the way": the open blockers of a shared project in one place, who is helping with each, and which are cleared. Pure:
// useOpenBlockers.ts keeps the room and BlockerList.tsx draws the list.
//
// The blockers themselves stay in the check-ins. A person's latest check-in is their word on what is in their way, so a blocker it
// no longer lists has left the list, without a word. An update in another form says nothing about blockers and changes nothing.
// A blocker is the same one when the same person wrote the same words (bullets, case and punctuation aside, sameWords()). A
// reworded one is a new one: nothing here guesses. Written day after day it is one line, and it counts from the first day.
//
// The project's shared room "blockers" (this app's own) holds two kinds of entry. "help": one for each person and blocker, so two
// people who offer at once never write over each other. "cleared": one for each blocker, and it counts only when the Portal
// recorded it from the person who wrote the blocker. They know best whether it still holds them up, and a real problem that
// somebody else takes off the list is worse than one that stays until their next check-in. Both hold for the blocker as it stood
// then: the same words in a later check-in are open again, and need a new offer. More kinds are in askHelp.ts, whom the person who is
// blocked asked and what those people said, and in meet.ts, the meeting it will be talked about in.
import { isCapped, parseCheckin, sameWords } from "./checkinBody";
import type { Update } from "./core";
import { blockersOf, hash, type BlockerTask, type Thread } from "./replies";
import { listNames, written } from "./round";
import type { AskValue, AnswerValue } from "./askHelp";
import type { MeetValue, StillValue } from "./meet";

export const ROOM = "blockers";
/** Whoever has not checked in for this long says nothing about today. */
export const RECENT_MS = 7 * 86_400_000;
const NAME_MAX = 80, WORDS_MAX = 400, ID_MAX = 200;

/** `who` wrote the blocker, `words` is how sameWords() reads it. `name`: what to call whoever wrote this entry. */
export interface WayValue { kind: "help" | "cleared"; who: string; words: string; name: string }
export interface WayEntry { id: string; value: WayValue; seq: number; by: string; at: number; pending?: true }
/** The room also holds whom somebody asked for help and what they said (askHelp.ts), and the meetings it was brought to (meet.ts). */
export type RoomValue = WayValue | AskValue | AnswerValue | MeetValue | StillValue;
export interface RoomEntry extends Omit<WayEntry, "value"> { value: RoomValue }
/** When an entry was written. What is still on its way was pressed just now, whatever this device's clock says. */
export const when = (e: Pick<RoomEntry, "at" | "pending">): number => e.pending ? Infinity : e.at;

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;

/** One blocker of one person, whichever check-in it is in. */
export const wayKey = (who: string, words: string): string => hash(`${who}\n${words}`);
export const clearedId = (key: string): string => `c:${key}`;
/** One entry for each person and blocker: two windows of one person meet in it, two people never do. */
export const helpId = (key: string, by: string): string => `h:${key}~${by}`;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function wayProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<keyof WayValue, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.who, ID_MAX) || !text(v.words, WORDS_MAX) || !text(v.name, NAME_MAX, 0)) return "not about a blocker";
  const key = wayKey(v.who, v.words);
  return (v.kind === "cleared" && id === clearedId(key)) || (v.kind === "help" && id.startsWith(helpId(key, "")) && id.length > helpId(key, "").length) ? null : "not this blocker’s entry";
}

export interface Helper { id: string; name: string; mine: boolean }
export interface OpenBlocker {
  key: string; who: string; name: string; mine: boolean; words: string; text: string;
  /** When it was first written, of the check-ins in a row that list it. */
  since: number;
  /** What was written about it before this is about an earlier time it was in the way. */
  from: number;
  /** When its writer last said that it is in the way: their latest check-in. */
  told: number;
  /** In the order they offered. */
  helpers: Helper[];
  /** The check-ins in a row that list it, the newest first. */
  updates: string[];
}
/** `cleared`: what the latest check-ins still list and its writer has cleared since, as `<person>:<words>`. */
export interface WayList { open: OpenBlocker[]; cleared: Set<string> }
export const inCleared = (list: WayList, b: Pick<OpenBlocker, "who" | "text">): boolean => list.cleared.has(`${b.who}:${sameWords(b.text)}`);

/** What is still in the way, the longest standing first. `nameOf`: what the project calls a user id, when it knows them. */
export function openBlockers(feed: readonly Update[], entries: readonly RoomEntry[], me: string, nameOf: (id: string) => string | undefined, now: number): WayList {
  const people = new Map<string, Update[]>(), byId = new Map(entries.map(e => [e.id, e])), out: WayList = { open: [], cleared: new Set() };
  for (const { who, ...u } of written(feed, -Infinity)) if (parseCheckin(u.body)) people.set(who, [u, ...(people.get(who) ?? [])]);
  const helps = new Map<string, RoomEntry[]>();
  for (const e of entries) {
    const key = wayKey(e.value.who, e.value.words);
    if (e.value.kind === "help" && e.id === helpId(key, e.by)) helps.set(key, [...(helps.get(key) ?? []), e]);
  }
  const capped = isCapped(feed, true);
  for (const [who, checkins] of people) {
    const [latest] = checkins;
    if (!latest || now - latest.createdAt >= RECENT_MS) continue;
    const listed = checkins.map(u => ({ u, blockers: new Map(blockersOf(u).map(b => [b.words, b])) }));
    for (const { words, text: line } of listed[0]?.blockers.values() ?? []) {
      const key = wayKey(who, words), end = byId.get(clearedId(key)), cleared = end?.by === who ? when(end) : -Infinity;
      const stop = listed.findIndex(c => !c.blockers.has(words) || c.u.createdAt <= cleared), run = stop < 0 ? listed : listed.slice(0, stop), first = run.at(-1);
      if (!first) { out.cleared.add(`${who}:${sameWords(line)}`); continue; }
      // Older check-ins that list it may not be loaded any more. An offer made then still stands.
      const from = stop < 0 && capped ? cleared : first.u.createdAt;
      const helpers = (helps.get(key) ?? []).filter(e => e.by !== who && when(e) >= from).sort((a, b) => when(a) - when(b) || a.id.localeCompare(b.id))
        .map(e => ({ id: e.by, name: nameOf(e.by) || e.value.name || "Someone", mine: e.by === me }));
      out.open.push({ key, who, name: latest.author?.name.trim() || nameOf(who) || "Someone", mine: who === me, words, text: line, since: first.u.createdAt, from, told: latest.createdAt, helpers, updates: run.map(c => c.u.id) });
    }
  }
  out.open.sort((a, b) => a.since - b.since || a.name.localeCompare(b.name) || a.text.localeCompare(b.text));
  return out;
}

/** The Board's task made from it, under whichever of its check-ins, the newest first. */
export const taskOf = (b: Pick<OpenBlocker, "updates" | "words">, thread: (on: string) => Thread): (BlockerTask & { state: "made" }) | undefined =>
  b.updates.flatMap(id => thread(id).tasks).find((t): t is BlockerTask & { state: "made" } => t.state === "made" && t.words === b.words);

/** "Ben is helping", "You and Ben are helping", or nothing while nobody is. */
export function helpWords(helpers: readonly Helper[]): string {
  const names = [...helpers.filter(h => h.mine).map(() => "You"), ...helpers.filter(h => !h.mine).map(h => h.name)];
  return !names.length ? "" : `${listNames(names)} ${names.length === 1 && names[0] !== "You" ? "is" : "are"} helping`;
}

/** The most of a blocker's words that show while the list is folded. */
export const SHORT_MAX = 160;
export const isLong = (b: Pick<OpenBlocker, "text">): boolean => b.text.length > SHORT_MAX;
export const shortText = (words: string): string => words.length <= SHORT_MAX ? words : `${words.slice(0, SHORT_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;

// ------------------------------------------------------------------ keeping the room from filling up

const DAY = 86_400_000, NEARLY_FULL = 0.9;
/**
 * My own entries that no page goes by any more, never anyone else's: about a blocker that is not in anybody's latest check-in, a
 * month after they were written, or once every check-in they could be about is too old for the list when the room is nearly full.
 */
export function outdated(entries: readonly RoomEntry[], me: string, list: WayList, now: number, limit: number): { id: string; seq: number }[] {
  const live = new Set(list.open.map(b => b.key)), keep = entries.length >= limit * NEARLY_FULL ? RECENT_MS + DAY : 30 * DAY;
  return entries.filter(e => e.by === me && !e.pending && !live.has(wayKey(e.value.who, e.value.words)) && now - e.at > keep).map(e => ({ id: e.id, seq: e.seq }));
}
