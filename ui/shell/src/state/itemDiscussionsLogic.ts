// Item discussions, as pure functions (docs/design/collaboration-framework.md, "Discussions"): what counts as unread, how the index
// is kept up to date, read marks, and the words shown. `itemDiscussions.ts` feeds these; no signals and no fetch here. What an
// entry may say, how it changes and how rows are ordered is `sdk/types/discussionIndex.ts`, shared with Platform tools.
import type { CollabScope } from "@mini/types";
import { parseEntry, type Decision, type DiscussionEntry } from "@mini/types/discussionIndex";
import type { SharedInfo, SharedItem } from "@mini/types/sharedItem";
import type { CoreDoc, CoreEntry } from "./coreRooms";
import { hasWords } from "./words";

export { DECISIONS_MAX, ID, actor, applyChange, decidedRows, decisionsFull, entryValue, doneWords, listRows, parseEntry, time, withWords, type Actor, type Decision, type DiscussionChange, type DiscussionEntry, type ListFilter, type TaskFrom, TASKS_MAX, resolvedWords } from "@mini/types/discussionIndex";

/** The item a discussion is about, and where. */
export interface DiscussedItem extends SharedItem { appId: string; viewId?: string; scope: CollabScope }

const COUNT_MAX = 1_000_000_000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= COUNT_MAX ? v : null);

/** What was decided in one place: about a shared item, or in a meeting or poll (decidedStore.ts). */
export type DecidedRow = Pick<DiscussionEntry, "id" | "app" | "title"> & { decided: (Omit<Decision, "seq"> & Partial<Pick<Decision, "seq">>)[] };
/** The decisions that have every word of `q`: in what was decided, what it was before, who marked it, or the item it is about. All of them without words. */
export const findDecided = <R extends DecidedRow>(rows: readonly R[], q: string, appName: (id: string) => string): R[] =>
  q.trim() ? rows.flatMap((e) => { const decided = e.decided.filter((d) => hasWords(q, [d.text, d.was?.text, d.by.name, e.title, appName(e.app)])); return decided.length ? [{ ...e, decided }] : []; }) : [...rows];

/** The decisions as plain text to paste somewhere else: by item, everyone by name and every day with its year, because "you" and "today" mean nothing there. */
export function decidedText(rows: readonly DecidedRow[], place: string, appName: (id: string) => string): string {
  const day = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
  const who = (d: Omit<Decision, "was" | "seq">) => `${d.by.name}${d.via ? ` via ${d.via}` : ""}, ${day(d.at)}`;
  return [`Decisions in ${place}`, ...rows.map((e) => [`${e.title} (${appName(e.app)})`, ...e.decided.map((d) => `- ${d.text} (${who(d)})${d.was ? `\n  Before: ${d.was.text} (${who(d.was)})` : ""}`)].join("\n"))].join("\n\n");
}

/** What I have not read: messages past my mark; my own last message means I had seen everything before it. */
export const unreadIn = (e: Pick<DiscussionEntry, "count" | "lastSeq" | "last">, readSeq: number, me: string | undefined): number =>
  e.last.id === me ? 0 : Math.min(e.count, Math.max(0, e.lastSeq - readSeq));

/** What an app and the pane header are told about an item. Someone who may not write can still read one that exists. */
export function infoFor(e: DiscussionEntry | undefined, canWrite: boolean, readSeq: number, me: string | undefined): SharedInfo {
  return { available: canWrite || !!e, comments: e?.count ?? 0, unread: e ? unreadIn(e, readSeq, me) : 0, resolved: !!e?.resolved };
}

const sameInfo = (a: SharedInfo | undefined, b: SharedInfo): boolean =>
  !!a && a.available === b.available && a.comments === b.comments && a.unread === b.unread && a.resolved === b.resolved && a.asks?.length === b.asks?.length;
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

/**
 * The person left the place and came back while a read of what is new since `since` was under way: the room they came back to is
 * empty, and the answer holds only the newest of it. It is left aside, and the whole room is read.
 */
export const startedOver = (since: number, now: { status: string } | null | undefined): boolean => since > 0 && !!now && now.status !== "ready";

/** An event's changes start past the next one we wait for, so something was missed and has to be read. */
export const missedOps = (head: number, doc: CoreDoc, count: number): boolean => doc.head > head && doc.head - count > head;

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

/** The mark for a conversation; 0 for none. Its id is a teammate's word, so only a mark that was put there counts. */
export const seqIn = (marks: Marks | undefined, conversation: string): number => (marks && Object.hasOwn(marks, conversation) ? marks[conversation] : 0);

/** One mark moved forward, never back. The newest are kept: a mark that moves goes to the end. */
export function markSeq(all: Record<string, Marks>, who: string, conversation: string, seq: number): Record<string, Marks> {
  const mine = all[who] ?? {};
  if (seqIn(mine, conversation) >= seq) return all;
  const { [conversation]: _old, ...rest } = mine;
  return { ...all, [who]: Object.fromEntries([...Object.entries(rest), [conversation, seq] as const].slice(-MARKS_MAX)) };
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "Discussion, 3 comments, 1 unread": the count button's name. */
export const countLabel = (i: SharedInfo): string => ["Discussion", plural(i.comments, "comment"), ...(i.unread ? [`${i.unread} unread`] : []), ...(i.resolved ? ["resolved"] : [])].join(", ");
