// "Ask people to read this" (labs, `labsNoteReads`): what is shared, what a value from a teammate must look like to be read,
// and who has read a note as it is now. No view here. docs/design/note-reads.md.
//
//   a.<note>.<asker>    what one person asked: which note, whom, by when. Asking again changes this one entry
//   r.<note>.<reader>   one person's answer: that they read it, when, and a short sketch of the words they read
//
// One entry for each person's answer, so two people answering at once never write over each other. They are kept in a room of
// their own beside the team's notes (as comments/ does). Each entry is only ever written by the person it names, so one whose
// last writer (stamped by the portal) is somebody else is not counted. The ids are made from the note's and the person's, so
// asking or answering twice is the same entry.
import { shortHash } from "@mini/types/itemDiscussion";
import { nameOf, type Author, type Entry } from "../comments/model";
import { addDays, dateOf, daysBetween } from "../todos/model";

export { nameOf };
export const READS_ROOM = "note-reads";
/** The most people one person can ask to read one note. */
export const MAX_ASKED = 100;
/** An answer nobody asks for any more may be cleared away after this long. */
export const OLD_MS = 30 * 86_400_000;

/** Someone who was asked, and when: asking them again moves the time. */
export interface Asked extends Author { at: number }
export interface AskValue { t: "ask"; v: 1; note: string; to: Asked[]; /** The day it should be read by, YYYY-MM-DD. */ day?: string; by: Author; at: number }
export interface ReadValue { t: "read"; v: 1; note: string; /** `sketchOf` the text they read. */ text: string; by: Author; at: number }
export type Value = AskValue | ReadValue;

export const askKey = (note: string, asker: string): string => `a.${shortHash(note)}.${shortHash(asker)}`;
export const readKey = (note: string, reader: string): string => `r.${shortHash(note)}.${shortHash(reader)}`;

// ---------------------------------------------------------------- reading what somebody else may have written

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x < 8.64e15;
const isAuthor = (x: unknown): x is Author => isRec(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 256 && typeof x.name === "string" && x.name.length <= 400;
const isDay = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(dateOf(x).getTime()) && addDays(x, 0) === x;

/** Why this value cannot be read as the entry `id`, or null. The room's own check, for what goes out as for what comes in. */
export function problemWith(id: string, value: unknown): string | null {
  if (!isRec(value) || value.v !== 1) return "not a request or an answer";
  if (typeof value.note !== "string" || !value.note || value.note.length > 256) return "no note";
  if (!isAuthor(value.by) || !isTime(value.at)) return "no author or time";
  if (value.t === "read") return id !== readKey(value.note, value.by.id) ? "not this answer's name" : typeof value.text === "string" && SKETCH.test(value.text) ? null : "not what was read";
  if (value.t !== "ask" || id !== askKey(value.note, value.by.id)) return "not this request's name";
  if (value.day !== undefined && !isDay(value.day)) return "not a day";
  return Array.isArray(value.to) && value.to.length > 0 && value.to.length <= MAX_ASKED && value.to.every((p) => isAuthor(p) && isTime((p as Partial<Asked>).at)) ? null : "nobody asked";
}

// ---------------------------------------------------------------- the same text, or another one

const BUCKETS = 128, ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const SKETCH = /^[A-Za-z0-9_-]{128}$/;
/** So many words may differ (one put for another is two) before it is another version: a typo or a tick is not. */
const SAME = 4;
/** One of these turns a sentence round, so it is never a small change. */
const TURNS = new Set(["no", "not", "never", "cannot", "cant", "dont", "wont", "without"]);
const wordsOf = (text: string): string[] => text.normalize("NFKC").toLowerCase().replace(/^\s*[-*+] \[[ x]\] /gm, "").replace(/['’]/g, "").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];

/**
 * A note's words, counted in 128 places by what they are: enough to tell a small change from a real one, and nothing the words
 * can be read back from. Capitals, punctuation, spacing, Markdown marks, the order of the words and ticked boxes do not count;
 * a word with a digit in it (a date, a price) counts three times, and "not" five.
 */
export function sketchOf(text: string): string {
  const counts = new Array<number>(BUCKETS).fill(0);
  for (const w of wordsOf(text)) {
    let h = 2166136261;
    for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
    const at = ((h ^ (h >>> 15)) >>> 0) % BUCKETS;
    counts[at] = ((counts[at] ?? 0) + (TURNS.has(w) ? 5 : /\p{N}/u.test(w) ? 3 : 1)) % 64;
  }
  return counts.map((n) => ALPHABET.charAt(n)).join("");
}
/** Whether two sketches are of the same text but for a trivial change. */
export function sameText(a: string, b: string): boolean {
  let far = 0;
  for (let i = 0; i < BUCKETS; i++) { const d = Math.abs(ALPHABET.indexOf(a.charAt(i)) - ALPHABET.indexOf(b.charAt(i))); far += Math.min(d, 64 - d); }
  return far <= SAME;
}

// ---------------------------------------------------------------- who was asked, and who has read it

/** "read": as the note is now. "earlier": before it changed in more than a trivial way. */
export type State = "waiting" | "earlier" | "read";
export interface Reader { id: string; name: string; state: State; /** When they answered. */ at: number | null; /** The answer is not sent yet. */ pending: boolean }
export interface Ask { by: Author; mine: boolean; to: Asked[]; day?: string; at: number; pending: boolean }
export interface Reading {
  asks: Ask[];
  /** Everyone who was asked, by anybody: first those who have not read it. */
  people: Reader[];
  /** The requests that wait for my answer. */
  waiting: Ask[];
}

/** What the room holds about one note. */
export interface OfNote { asks: { v: AskValue; pending: boolean }[]; answers: Map<string, { v: ReadValue; pending: boolean }> }
/** Every note's requests and answers, read once. What is not by whom it says is left out. */
export function readAll(entries: readonly Entry[]): ReadonlyMap<string, OfNote> {
  const out = new Map<string, OfNote>();
  for (const e of entries) {
    if (problemWith(e.id, e.value) !== null) continue;
    const v = e.value as Value;
    if (e.by && e.by !== v.by.id) continue;
    const of: OfNote = out.get(v.note) ?? { asks: [], answers: new Map() };
    out.set(v.note, of);
    if (v.t === "ask") of.asks.push({ v, pending: !!e.pending }); else of.answers.set(v.by.id, { v, pending: !!e.pending });
  }
  return out;
}

const ORDER: Record<State, number> = { waiting: 0, earlier: 1, read: 2 };
/** Who has read a note whose text is `sketch` now, for `me`, the person here; null when nobody is asked to. */
export function readingOf(of: OfNote | undefined, sketch: string, me: string): Reading | null {
  if (!of?.asks.length) return null;
  const asks = of.asks.map(({ v, pending }): Ask => ({ by: v.by, mine: v.by.id === me, to: v.to, at: v.at, pending, ...(v.day ? { day: v.day } : {}) })).sort((a, b) => a.at - b.at);
  const people = new Map<string, Reader>();
  for (const p of asks.flatMap((a) => a.to)) {
    if (people.has(p.id)) continue;
    const answer = of.answers.get(p.id), name = nameOf(p);
    people.set(p.id, answer ? { id: p.id, name, state: sameText(answer.v.text, sketch) ? "read" : "earlier", at: answer.v.at, pending: answer.pending } : { id: p.id, name, state: "waiting", at: null, pending: false });
  }
  const mine = people.get(me);
  // Whoever read an earlier version is only asked again by a person, never by the text having changed.
  const waiting = mine && mine.state !== "read" ? asks.filter((a) => !a.mine && a.to.some((p) => p.id === me && (mine.at === null || p.at > mine.at))) : [];
  return { asks, people: [...people.values()].sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name)), waiting };
}

// ---------------------------------------------------------------- words

/** `by Friday`, `today`, `by tomorrow`, `by 12 January`; past days by their date. "" without a day. */
export function dayWords(day: string | undefined, today: string): string {
  if (!day) return "";
  const away = daysBetween(today, day), date = dateOf(day);
  if (away === 0) return "today";
  if (away === 1) return "by tomorrow";
  if (away > 1 && away < 7) return `by ${date.toLocaleDateString(undefined, { weekday: "long" })}`;
  return `by ${dateWords(day, today)}`;
}
export const dateWords = (day: string, today: string): string => dateOf(day).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });

/** `Priya asked you to read this by Friday`: with several who ask, the first day of any. */
export function askedWords(waiting: readonly Ask[], today: string): string {
  const names = [...new Set(waiting.map((a) => nameOf(a.by)))], day = waiting.flatMap((a) => a.day ?? []).sort()[0], when = dayWords(day, today);
  const who = names.length > 2 ? `${names.length} teammates` : names.join(" and ");
  return `${who} asked you to read this${when ? ` ${when}` : ""}`;
}
/** `3 of 5 have read it`, for the status bar. */
export function countWords(people: readonly Reader[]): string {
  const read = people.filter((p) => p.state === "read").length, one = people[0];
  if (people.length === 1 && one) return read ? `${one.name} has read it` : one.state === "earlier" ? `${one.name} read an earlier version` : `${one.name} has not read it yet`;
  return read === people.length ? `All ${read} have read it` : `${read} of ${people.length} have read it`;
}

// ---------------------------------------------------------------- asking, and room for more

/** My request with `more` people on it: those asked before stay as they were, and whoever is in `more` is asked now. */
export function withPeople(was: Ask | undefined, more: readonly Author[], now: number): Asked[] {
  const asked = new Map<string, Asked>((was?.to ?? []).map((p) => [p.id, p]));
  for (const p of more) { asked.delete(p.id); asked.set(p.id, { id: p.id, name: p.name.slice(0, 400), at: now }); }
  return [...asked.values()];
}

/** What may go when the room is nearly full: what belongs to notes that are gone, and old answers nobody asks for any more. */
export function clearable(entries: readonly Entry[], exists: (note: string) => boolean, now: number): string[] {
  const asked = new Set(entries.flatMap((e) => (e.id.startsWith("a.") ? [e.id.split(".")[1]] : [])));
  return entries.flatMap((e) => {
    const v = e.value as Partial<Value> | null;
    if (typeof v?.note !== "string") return [];
    return !exists(v.note) || (e.id.startsWith("r.") && !asked.has(e.id.split(".")[1]) && now - (v.at ?? now) > OLD_MS) ? [e.id] : [];
  });
}
