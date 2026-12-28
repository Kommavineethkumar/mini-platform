// Comments on the text (labs, `labsNoteComments`): what is shared, what a value from a teammate must look like to be read,
// and what the panel makes of it. No view here. docs/design/note-text-comments.md.
//
//   t.<id>          a comment: which note, which words (anchor.ts), what was said, by whom and when
//   r.<id>.<reply>  a reply to it: one entry each, so two people answering at once never write over each other
//   s.<id>          whether it is resolved, by whom and when
//
// A suggested change is a comment that also holds other words for the ones it is about (`suggest`), and its state says how it
// was decided (`how`). A Mini from before suggestions leaves both unread: it shows a comment ("Suggested a change") that can
// be answered and resolved, so what is added here must stay something its check lets through.
//
// Words that their writer changed say when (`edited`) and whom they name now and did not before (`added`), and keep the time they
// were first written in `at`. An older Mini leaves both unread and shows the new words.
//
// They are kept in a room of their own beside the team's notes (the room "notes" holds notes and nothing else), so the text
// of a note, its merging and every older version of Notes know nothing of them. Each entry is only ever written by the
// person it names, so one whose last writer (stamped by the portal) is somebody else is not shown.
import { encodeMentions, segments, type Person } from "@mini/sdk/conversations";
import { userAddress } from "@mini/types";
import { MAX_QUOTE, NEAR, type Anchor, type Place } from "./anchor";
import type { Fit } from "./suggest";

export const COMMENTS_ROOM = "note-comments";
export const MAX_TEXT = 4_000;
/** The most words a suggestion can put in place of others. */
export const MAX_SUGGEST = 2_000;
/** What a suggestion says when no reason was given, so a Mini that knows no suggestions still shows words. */
export const ONLY_SUGGESTED = "Suggested a change";
/** Teammates one comment can name. */
const MAX_TO = 20;
/** A thread that has been resolved this long may be cleared away. */
export const OLD_MS = 30 * 86_400_000;

export interface Author { id: string; name: string }
/** On words their writer changed: when, and the people the change named for the first time. */
interface Changed { edited?: number; added?: Author[] }
export interface ThreadValue extends Changed { t: "thread"; v: 1; note: string; /** The words of the note it is about. */ about: Anchor; text: string; /** The teammates `text` names. */ to?: Author[]; by: Author; at: number; /** Its writer took the words back while there were replies. */ gone?: true; /** What to put in place of the words: a suggested change. "" takes them out. */ suggest?: string }
export interface ReplyValue extends Changed { t: "reply"; on: string; text: string; to?: Author[]; by: Author; at: number; /** Written with a decision on the suggestion, which its writer is told of anyway. */ deciding?: true }
/** `accepting`: decided, and the words are on their way into the note. It is said to be accepted once they are there. */
export type How = "accepting" | "accepted" | "declined";
export interface StateValue { t: "state"; on: string; resolved: boolean; by: Author; at: number; how?: How }
export type Value = ThreadValue | ReplyValue | StateValue;
/** An entry of the room, as the SDK hands it out. */
export interface Entry { id: string; value: unknown; by: string; at: number; pending?: true }

const ID = /^[a-z0-9]{8,24}$/;
export const threadKey = (id: string): string => `t.${id}`;
export const replyKey = (id: string, reply: string): string => `r.${id}.${reply}`;
export const stateKey = (id: string): string => `s.${id}`;
export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

// ---------------------------------------------------------------- reading what somebody else may have written

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x < 8.64e15;
const isAuthor = (x: unknown): x is Author => isRec(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 256 && typeof x.name === "string" && x.name.length <= 400;
const isPeople = (x: unknown): x is Author[] => Array.isArray(x) && x.length <= MAX_TO && x.every(isAuthor);
const isWords = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_TEXT && x.trim().length > 0;
const isNear = (x: unknown): x is string => typeof x === "string" && x.length <= NEAR;

/** Why this value cannot be read as the entry `id`, or null. The room's own check, for what goes out as for what comes in. */
export function problemWith(id: string, value: unknown): string | null {
  if (!isRec(value)) return "not a comment";
  const [kind, on, reply, ...more] = id.split(".");
  if (!on || !ID.test(on) || more.length || (kind === "r") !== (reply !== undefined) || (reply !== undefined && !ID.test(reply))) return "not a comment's name";
  if (!isAuthor(value.by) || !isTime(value.at)) return "no author or time";
  if ((value.to !== undefined && !isPeople(value.to)) || (value.added !== undefined && !isPeople(value.added))) return "not the people it names";
  if (value.edited !== undefined && !isTime(value.edited)) return "not when it was changed";
  // How it was decided may be said in a word a newer Mini has: it is resolved all the same.
  if (kind === "s") return value.t === "state" && value.on === on && typeof value.resolved === "boolean" && (value.how === undefined || (typeof value.how === "string" && value.how.length <= 20)) ? null : "not a state";
  if (kind === "r") return value.t === "reply" && value.on === on && isWords(value.text) ? null : "not a reply";
  if (kind !== "t" || value.t !== "thread" || value.v !== 1) return "not a comment";
  if (value.gone === true ? value.text !== "" : value.gone !== undefined || !isWords(value.text)) return "no words";
  if (value.suggest !== undefined && (typeof value.suggest !== "string" || value.suggest.length > MAX_SUGGEST)) return "not a suggestion";
  if (typeof value.note !== "string" || !value.note || value.note.length > 256) return "no note";
  const a = value.about;
  if (!isRec(a) || typeof a.quote !== "string" || !a.quote.trim() || a.quote.length > MAX_QUOTE) return "no words it is about";
  return isNear(a.before) && isNear(a.after) && typeof a.alone === "boolean" && typeof a.at === "number" && Number.isInteger(a.at) && a.at >= 0 ? null : "not where it is";
}

// Written as escapes: letters that turn the reading direction round, or show nothing, could make words or a name read as another.
const HIDDEN = /(?![\t\n])[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
/** Words as they are drawn: nothing in them can turn the text around them or hide. */
export const drawn = (text: string): string => text.replace(HIDDEN, "");
export const nameOf = (a: { name: string }): string => { const n = drawn(a.name).replace(/\s+/g, " ").trim(); return n ? (n.length > 60 ? `${n.slice(0, 59)}…` : n) : "A teammate"; };
/** The words a comment is about on one line, short. */
export const shortQuote = (quote: string, most = 90): string => { const q = drawn(quote).replace(/\s+/g, " ").trim(); return q.length > most ? `${q.slice(0, most - 1).trimEnd()}…` : q; };

// ---------------------------------------------------------------- threads

export interface Note { /** The entry it is kept in. */ key: string; text: string; to: Author[]; by: Author; at: number; /** When its writer last changed the words. */ edited?: number; mine: boolean; /** Written here and not sent yet. */ pending: boolean }
export interface Thread {
  id: string;
  note: string;
  about: Anchor;
  /** A suggested change: what to put in place of the words it is about ("" takes them out). Gone with its first words. */
  suggest?: string;
  /** Its first words; null once their writer has deleted them. Empty for a suggestion without a reason. */
  first: Note | null;
  by: Author;
  replies: Note[];
  resolved: { by: Author; at: number; how?: How } | null;
  at: number;
  last: number;
}

/** When it was written, by the portal's clock once it is there, so a wrong clock here does not put it out of order. Words changed since keep that time in `at`: the entry's own is when they were changed. */
const timeOf = (value: { at: number; edited?: number }, e: Entry): number => (e.pending || !isTime(e.at) ? value.at : value.edited ? Math.min(value.at, e.at) : e.at);

const HOW: readonly How[] = ["accepting", "accepted", "declined"];
/** The threads in `entries`, oldest first; `me` is the person here. What cannot be read, or is not by whom it says, is left out. */
export function threadsOf(entries: readonly Entry[], me: string): Thread[] {
  const threads = new Map<string, Thread>(), replies: [string, Note][] = [];
  const read = entries.flatMap((e) => (problemWith(e.id, e.value) === null && (!e.by || e.by === (e.value as Value).by.id) ? [{ e, v: e.value as Value }] : []));
  const note = (e: Entry, v: ThreadValue | ReplyValue): Note => ({ key: e.id, text: v.text, to: v.to ?? [], by: v.by, at: timeOf(v, e), ...(v.edited ? { edited: v.edited } : {}), mine: v.by.id === me, pending: !!e.pending });
  for (const { e, v } of read) {
    if (v.t === "thread") {
      // Once its words are gone the entry's own time is when that was done.
      const first = v.gone ? null : note(e, v), at = first?.at ?? v.at;
      const suggest = first ? v.suggest : undefined;
      if (first && suggest !== undefined && first.text === ONLY_SUGGESTED) first.text = "";
      threads.set(e.id.slice(2), { id: e.id.slice(2), note: v.note, about: v.about, ...(suggest !== undefined ? { suggest } : {}), first, by: v.by, replies: [], resolved: null, at, last: at });
    } else if (v.t === "reply") replies.push([v.on, note(e, v)]);
  }
  for (const [on, n] of replies) { const t = threads.get(on); if (t) { t.replies.push(n); t.last = Math.max(t.last, n.at); } }
  for (const { e, v } of read) if (v.t === "state" && v.resolved) { const t = threads.get(v.on); if (t) t.resolved = { by: v.by, at: timeOf(v, e), ...(t.suggest !== undefined && v.how && HOW.includes(v.how) ? { how: v.how } : {}) }; }
  const out = [...threads.values()].filter((t) => t.first || t.replies.length);
  for (const t of out) t.replies.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export const notesOf = (t: Thread): Note[] => (t.first ? [t.first, ...t.replies] : t.replies);
/** A teammate named me in it, and I have not answered since. */
export function forMe(t: Thread, me: string): boolean {
  if (t.resolved) return false;
  const all = notesOf(t);
  for (let i = all.length - 1; i >= 0 && !all[i]?.mine; i--) if (all[i]?.to.some((p) => p.id === me)) return true;
  return false;
}

/** A thread and where its words are in the note as it is on screen; null when they are not there any more. */
export interface Here { thread: Thread; at: Place | null; /** Whether a suggestion can go into the note as it reads now. */ fit?: Fit }
/** In the order of the note, and what is about words that were removed after it, oldest first. */
export const inOrder = (list: readonly Here[]): Here[] => [...list].sort((a, b) => (a.at && b.at ? a.at.from - b.at.from || a.thread.at - b.thread.at : a.at ? -1 : b.at ? 1 : a.thread.at - b.thread.at));

// ---------------------------------------------------------------- naming a teammate

/** What is being written: the words as they show ("@Asha"), and the people picked from the list. */
export interface Draft { text: string; picked: Person[] }
export const EMPTY: Draft = { text: "", picked: [] };
/** The words and the people as they are sent. A name that was typed and not picked, or changed since, names nobody. */
export function toSend(d: Draft): { text: string; to?: Author[] } {
  const text = encodeMentions(d.text.trim(), d.picked), named = new Set(segments(text).flatMap((s) => ("mention" in s ? [s.mention as string] : [])));
  const to = d.picked.filter((p, i) => named.has(p.address) && d.picked.findIndex((x) => x.address === p.address) === i).slice(0, MAX_TO).map((p) => ({ id: p.address.slice("user:".length), name: p.name }));
  return { text, ...(to.length ? { to } : {}) };
}
/** The words of `n` as they are put back in the box, to change them. */
export function draftOf(n: Pick<Note, "text" | "to">): Draft {
  const picked: Person[] = [];
  const text = segments(n.text).map((s) => {
    if ("text" in s) return s.text;
    const name = nameOf(n.to.find((p) => userAddress(p.id) === s.mention) ?? { name: "" });
    if (!picked.some((p) => p.address === s.mention)) picked.push({ address: s.mention, name });
    return `@${name}`;
  }).join("");
  return { text, picked };
}
/** `was` with the words of `d` in place of its own; null when that changes nothing. `at`: when it was first written, by the portal's clock. `waiting`: the words there were have not been sent yet. */
export function reworded<V extends ThreadValue | ReplyValue>(was: V, d: Draft, at: number, now: number, waiting = false): V | null {
  const sent = d.text.trim() ? toSend(d) : was.t === "thread" && was.suggest !== undefined ? { text: ONLY_SUGGESTED } : null;
  if (!sent || sent.text === was.text) return null;
  const { to = [], added: before, edited, ...rest } = was;
  // Nobody has read them, so the words are simply what is sent.
  if (waiting && !edited) return { ...rest, ...sent } as V;
  const told = waiting ? to.filter((p) => !before?.some((x) => x.id === p.id)) : to;
  const added = (sent.to ?? []).filter((p) => p.id !== was.by.id && !told.some((x) => x.id === p.id));
  return { ...rest, ...sent, at, edited: now, ...(added.length ? { added } : {}) } as V;
}
/** Letters left before it is too long to send; the way a person is named counts, not only what shows. */
export const roomLeft = (d: Draft): number => MAX_TEXT - toSend(d).text.length;
export type Piece = { text: string } | { name: string; me: boolean };
/** The words as they are drawn, each person by name. */
export const piecesOf = (n: Pick<Note, "text" | "to">, me: string): Piece[] => segments(n.text).map((s): Piece => {
  if ("text" in s) return { text: drawn(s.text) };
  const id = (s.mention as string).slice(s.mention.indexOf(":") + 1);
  return { name: nameOf(n.to.find((p) => p.id === id) ?? { name: "" }), me: id === me };
});
export const wordsOf = (n: Pick<Note, "text" | "to">, me: string): string => piecesOf(n, me).map((p) => ("text" in p ? p.text : `@${p.name}`)).join("");

// ---------------------------------------------------------------- room for more

export interface Space { /** Close enough to full that something should be cleared. */ near: boolean; full: boolean }
export function spaceOf(entries: readonly Entry[], limits: { entries: number; bytes: number }): Space {
  let bytes = 0;
  for (const e of entries) { const s = JSON.stringify(e.value) ?? ""; let wide = 0; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) wide++; bytes += s.length + wide * 2 + e.id.length; }
  return { near: Math.max(entries.length / limits.entries, bytes / limits.bytes) >= 0.9, full: entries.length > limits.entries - 5 || bytes > limits.bytes - 64 * 1024 };
}
/** What may be cleared: threads resolved for over a month with nothing said since, and what is left of notes and threads that are gone. */
export function clearable(entries: readonly Entry[], threads: readonly Thread[], hasNote: (id: string) => boolean, now: number): string[] {
  const old = now - OLD_MS, done = new Set(threads.filter((t) => (t.resolved ? Math.max(t.resolved.at, t.last) : hasNote(t.note) ? now : t.last) < old).map((t) => t.id));
  const known = new Set(entries.filter((e) => e.id.startsWith("t.")).map((e) => e.id.slice(2)));
  return entries.filter((e) => { const on = e.id.split(".")[1] ?? ""; return done.has(on) || (!known.has(on) && isTime(e.at) && e.at < old); }).map((e) => e.id);
}

/** The entries of the comments on `gone`, and on notes that are not there (`hasNote`) where nothing was said for over a month. */
export function ofDeleted(entries: readonly Entry[], gone: string | null, hasNote: (id: string) => boolean, now: number): string[] {
  const on = (e: Entry) => e.id.split(".")[1] ?? "", last = new Map<string, number>(), notes = new Map<string, string>();
  for (const e of entries) {
    last.set(on(e), Math.max(last.get(on(e)) ?? 0, isTime(e.at) ? e.at : now));
    if (e.id.startsWith("t.")) notes.set(on(e), (e.value as ThreadValue).note);
  }
  const out = new Set([...notes].filter(([id, note]) => note === gone || (!hasNote(note) && (last.get(id) ?? now) < now - OLD_MS)).map(([id]) => id));
  return entries.filter((e) => out.has(on(e))).map((e) => e.id);
}

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "3 comments, 2 suggestions, 1 for you"; `suggested` of the `open` ones are suggestions. */
export const countWords = (open: number, mine: number, suggested = 0): string => [...(open > suggested ? [count(open - suggested, "comment")] : []), ...(suggested ? [count(suggested, "suggestion")] : []), ...(mine ? [`${mine} for you`] : [])].join(", ");
