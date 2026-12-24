// Item discussions, as pure functions (docs/design/collaboration-framework.md, "Discussions"): what a teammate's index entry may
// say, how a change is put on top of the newest one, what counts as unread, how rows are ordered, and the words shown.
// `itemDiscussions.ts` feeds these; no signals and no fetch here.
//
// The index (room `items` under app id `core`) is a hint that makes counts and the list cheap. Any teammate's Mini can write it,
// so each field is checked, an entry counts only under its own item's id, and the messages on the Portal are what is true.
import type { CollabScope } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseSharedItem, type SharedInfo, type SharedItem } from "@mini/types/sharedItem";
import type { CoreDoc, CoreEntry } from "./coreRooms";

/** Who did something, and what to call them. */
export interface Actor { id: string; name: string }

export interface DiscussionEntry extends SharedItem {
  /** Its id in the index. */
  id: string;
  app: string;
  view?: string;
  conversation: string;
  /** Messages, and the seq of the newest one. */
  count: number;
  lastSeq: number;
  lastAt: number;
  last: Actor;
  resolved?: { by: Actor; at: number };
  /** Handed over: who it is with, and who handed it. */
  with?: { to: Actor; by: Actor; at: number };
  /** The entry's place in the room, for `ifSeq`. */
  seq: number;
}

/** The item a discussion is about, and where. */
export interface DiscussedItem extends SharedItem { appId: string; viewId?: string; scope: CollabScope }

const NAME_MAX = 80;
const COUNT_MAX = 1_000_000_000;
/** An app's, a view's, a person's or a conversation's id, as it may stand in an entry. */
export const ID = /^[A-Za-z0-9_.-]{1,128}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= COUNT_MAX ? v : null);
export const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 8.64e15 ? v : null);
/** A name a teammate's Mini wrote: one line, no hidden characters, not endless. */
const cleanName = (v: unknown): string => parseSharedItem({ key: "n", title: v })?.title.slice(0, NAME_MAX) ?? "A teammate";
export const actor = (id: unknown, name: unknown): Actor | null => (typeof id === "string" && ID.test(id) ? { id, name: cleanName(name) } : null);

/** An index entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseEntry(e: Pick<CoreEntry, "id" | "value" | "seq">): DiscussionEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || typeof v.conversation !== "string" || !ID.test(v.conversation)) return null;
  const item = parseSharedItem(v);
  // Under another id it would be a second entry for one item, or one that hides another's.
  if (!item || e.id !== discussionEntryId(v.app, item.key)) return null;
  const lastSeq = count(v.lastSeq), n = count(v.count), lastAt = time(v.lastAt), last = actor(v.lastBy, v.lastByName);
  if (lastSeq === null || n === null || lastAt === null || !last) return null;
  const r = isObj(v.resolved) ? v.resolved : null, w = isObj(v.with) ? v.with : null;
  const rBy = r && actor(r.by, r.byName), rAt = r && time(r.at);
  const wTo = w && actor(w.to, w.toName), wBy = w && actor(w.by, w.byName), wAt = w && time(w.at);
  return {
    id: e.id, app: v.app, key: item.key, title: item.title, conversation: v.conversation, count: Math.min(n, lastSeq), lastSeq, lastAt, last, seq: e.seq,
    ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}),
    ...(rBy && rAt !== null ? { resolved: { by: rBy, at: rAt } } : {}),
    ...(wTo && wBy && wAt !== null ? { with: { to: wTo, by: wBy, at: wAt } } : {}),
  };
}

/** The entry as it is written: flat, one version. */
export function entryValue(e: DiscussionEntry): Record<string, unknown> {
  return {
    v: 1, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, conversation: e.conversation,
    count: e.count, lastSeq: e.lastSeq, lastAt: e.lastAt, lastBy: e.last.id, lastByName: e.last.name,
    ...(e.resolved ? { resolved: { by: e.resolved.by.id, byName: e.resolved.by.name, at: e.resolved.at } } : {}),
    ...(e.with ? { with: { to: e.with.to.id, toName: e.with.to.name, by: e.with.by.id, byName: e.with.by.name, at: e.with.at } } : {}),
  };
}

export type DiscussionChange =
  /** A message was sent: its seq, and by whom. */
  | { kind: "said"; seq: number; at: number; by: Actor }
  /** What the Portal says the newest message is, when the entry says otherwise. */
  | { kind: "heal"; seq: number; at: number; by: Actor }
  | { kind: "resolve"; at: number; by: Actor }
  | { kind: "reopen" }
  /** Handed over, with the message that says so. */
  | { kind: "hand"; seq: number; at: number; by: Actor; to: Actor }
  | { kind: "done" };

/**
 * The entry after a change. A change is put on whatever the newest entry says, so two people writing at once keep both: the
 * later message wins, and neither a message nor "Done" undoes someone's Resolve. Handing over opens a resolved item again.
 */
export function applyChange(current: DiscussionEntry | null, base: { app: string; view?: string; key: string; title: string; conversation: string }, c: DiscussionChange): DiscussionEntry {
  const from: DiscussionEntry = current ?? { ...base, id: discussionEntryId(base.app, base.key), count: 0, lastSeq: 0, lastAt: 0, last: { id: "", name: "" }, seq: 0 };
  const next: DiscussionEntry = { ...from, title: base.title, conversation: base.conversation, ...(base.view ? { view: base.view } : {}) };
  if ((c.kind === "said" || c.kind === "hand") && c.seq > from.lastSeq || c.kind === "heal") {
    next.lastSeq = next.count = c.seq; next.lastAt = c.at; next.last = c.by;
  }
  if (c.kind === "resolve") next.resolved = { by: c.by, at: c.at };
  if (c.kind === "reopen" || c.kind === "hand") delete next.resolved;
  if (c.kind === "done") delete next.with;
  if (c.kind === "hand") next.with = { to: c.to, by: c.by, at: c.at };
  return next;
}

/** What I have not read: messages past my mark; my own last message means I had seen everything before it. */
export const unreadIn = (e: Pick<DiscussionEntry, "count" | "lastSeq" | "last">, readSeq: number, me: string | undefined): number =>
  e.last.id === me ? 0 : Math.min(e.count, Math.max(0, e.lastSeq - readSeq));

/** What an app and the pane header are told about an item. Someone who may not write can still read one that exists. */
export function infoFor(e: DiscussionEntry | undefined, canWrite: boolean, readSeq: number, me: string | undefined): SharedInfo {
  return { available: canWrite || !!e, comments: e?.count ?? 0, unread: e ? unreadIn(e, readSeq, me) : 0, resolved: !!e?.resolved };
}

const sameInfo = (a: SharedInfo | undefined, b: SharedInfo): boolean =>
  !!a && a.available === b.available && a.comments === b.comments && a.unread === b.unread && a.resolved === b.resolved;
/** `next`, or `was` itself when nothing in it changed, so nobody is told twice. */
export const keepInfos = (was: ReadonlyMap<string, SharedInfo>, next: ReadonlyMap<string, SharedInfo>): ReadonlyMap<string, SharedInfo> =>
  was.size === next.size && [...next].every(([k, v]) => sameInfo(was.get(k), v)) ? was : next;

/**
 * A core room's entries after a read of it or an event from it, each checked by `parse`. What arrived while a whole read was
 * under way is newer than its head and stays; an entry never goes back to an older one.
 */
export function patchEntries<T extends { id: string; seq: number }>(cur: ReadonlyMap<string, T>, doc: CoreDoc, parse: (e: CoreEntry) => T | null): ReadonlyMap<string, T> {
  const next = new Map(doc.whole ? [...cur].filter(([, e]) => e.seq > doc.head) : cur);
  for (const id of doc.gone) next.delete(id);
  for (const raw of doc.entries) {
    if ((next.get(raw.id)?.seq ?? -1) > raw.seq) continue;
    const e = parse(raw);
    if (e) next.set(e.id, e); else next.delete(raw.id);
  }
  return next;
}
export const patchIndex = (cur: ReadonlyMap<string, DiscussionEntry>, doc: CoreDoc): ReadonlyMap<string, DiscussionEntry> => patchEntries(cur, doc, parseEntry);

/** What this window holds of a core room: its entries, and the room's seq they stand at. */
export interface Held<T> { head: number; entries: ReadonlyMap<string, T> }
/**
 * What is held after a read that asked for the changes after `since` (0: everything). Events that came while it was under way may
 * have got further than the answer. They had all of it, so it is left aside: it could bring back what was deleted after it was
 * made. Everything, when only changes were asked for, means the room was started over: nothing known from before counts.
 */
export function afterRead<T extends { id: string; seq: number }>(cur: Held<T>, since: number, doc: CoreDoc, parse: (e: CoreEntry) => T | null): Held<T> {
  if (!doc.whole && doc.head <= cur.head) return cur;
  const from: Held<T> = doc.whole && since > 0 ? { head: 0, entries: new Map() } : cur;
  return { head: Math.max(from.head, doc.head), entries: patchEntries(from.entries, doc, parse) };
}

/** An event's changes start past the next one we wait for, so something was missed and has to be read. */
export const missedOps = (head: number, doc: CoreDoc, count: number): boolean => doc.head > head && doc.head - count > head;

// ---------------------------------------------------------------- the list

export type ListFilter = "open" | "resolved";
/** The list's rows: what is with me first, then the newest talk first. */
export function listRows(entries: Iterable<DiscussionEntry>, filter: ListFilter, me: string | undefined): DiscussionEntry[] {
  const mine = (e: DiscussionEntry) => (me && e.with?.to.id === me ? 0 : 1);
  return [...entries].filter((e) => !!e.resolved === (filter === "resolved")).sort((a, b) => mine(a) - mine(b) || b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1));
}

// ---------------------------------------------------------------- read marks

/** The most conversations a read mark is kept for on this computer. */
export const MARKS_MAX = 500;
export type Marks = Readonly<Record<string, number>>;
export const marksKey = (account: string, me: string): string => `${account}|${me}`;

/** Marks as stored on this computer; anything else in there is dropped. */
export function parseMarks(raw: unknown): Record<string, Marks> {
  const out: Record<string, Marks> = {};
  if (isObj(raw)) for (const [who, marks] of Object.entries(raw)) {
    if (isObj(marks)) out[who] = Object.fromEntries(Object.entries(marks).filter((m): m is [string, number] => !!count(m[1])));
  }
  return out;
}

/** One mark moved forward, never back. The newest are kept: a mark that moves goes to the end. */
export function markSeq(all: Record<string, Marks>, who: string, conversation: string, seq: number): Record<string, Marks> {
  const mine = all[who] ?? {};
  if ((mine[conversation] ?? 0) >= seq) return all;
  const { [conversation]: _old, ...rest } = mine;
  return { ...all, [who]: Object.fromEntries([...Object.entries(rest), [conversation, seq] as const].slice(-MARKS_MAX)) };
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "Discussion, 3 comments, 1 unread": the count button's name. */
export const countLabel = (i: SharedInfo): string => ["Discussion", plural(i.comments, "comment"), ...(i.unread ? [`${i.unread} unread`] : []), ...(i.resolved ? ["resolved"] : [])].join(", ");
/** "With Priya, from Sara", with "you" for whoever is reading. */
export function withWords(w: NonNullable<DiscussionEntry["with"]>, me: string | undefined): string {
  const to = w.to.id === me ? "you" : w.to.name, by = w.by.id === me ? "you" : w.by.name;
  return w.to.id === w.by.id ? `With ${to}` : `With ${to}, from ${by}`;
}
