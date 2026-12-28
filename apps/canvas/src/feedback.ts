// Feedback on frames: comment threads pinned to a frame's stable id, in a second room beside the canvas so the
// shapes' room keeps its own limits. Pure: what an entry may hold, how entries become threads, and the ops that
// change them. A thread and each reply are separate entries, so two people replying at once never collide;
// resolving changes one field, which the room merges field by field.
import { COLLAB_LIMITS } from "@mini/types";
import { isShapeId, type ShapeId } from "./model";

export const FEEDBACK_ROOM = "canvas-feedback";
/** The longest comment or reply, in characters: a paragraph, well inside the room's entry size. */
export const MAX_COMMENT = 2000;
export const MAX_NAME = 120;
/** The longest app name a "Changed in Builder" mark keeps. */
export const MAX_CHANGED_APP = 80;

/**
 * Closing the loop (Trail, Labs): the thread's comment was dealt with in Builder. Only when and, if the hand-off kept one, the
 * Builder app's name; never who pressed Done. `null` is "taken back" (a field edit cannot remove a key).
 */
export interface ChangedMark { at: number; app?: string }

/**
 * Ask the board (Trail, Labs; askLink.ts): a thread that an app opened rather than a person, a question Builder put to the
 * board. When, the app, and `ask: true`; never who. A thread with it has no author, and a thread never has both.
 */
export interface AppMark { app: "builder"; at: number; ask: true }

export interface Author { id: string; name: string }
/** A thread's first comment. `frame` is the frame's id: the thread follows it through moves, resizes and reparenting. */
export interface Thread {
  kind: "thread";
  frame: ShapeId;
  /** Who wrote it. Absent only on a question from an app (`fromApp`), which no person wrote. */
  author?: Author;
  text: string;
  created: number;
  /** Ask the board (Trail, Labs): the thread is a question from Builder, written by no person. Never with an author. */
  fromApp?: AppMark;
  /** Who closed the thread and when; null while it is open. */
  resolved: { by: Author; at: number } | null;
  /**
   * Review round (Labs): the exact shape inside `frame` the comment is pinned to. Optional, so a Canvas without the lab
   * still shows the thread on its frame, and a pin whose shape was deleted falls back to the frame.
   */
  shape?: ShapeId;
  /** Closing the loop (Trail, Labs): marked "Changed in Builder"; absent or null when it is not. One per thread. */
  changed?: ChangedMark | null;
  /** Whom this thread asks to look (asks.ts). Optional: a Canvas from before it shows the thread as any other. */
  ask?: Ask | null;
}
/**
 * One teammate asked to look, one per thread; asking someone else takes its place. Answered is not kept here: it is a reply of
 * theirs after `after` (or any, when there was none yet), so a Canvas from before asks answers by an ordinary reply.
 */
export interface Ask {
  to: Author; by: Author; at: number;
  /** The id their notice in the board's chat was sent under, so its line there can open this thread. */
  note: string;
  /** The last reply there was when they were asked. */
  after?: ReplyId;
  /** When they said they are on it. */
  on?: number;
  /** The ids of the notices before this one, when the same question was asked again: their lines open this thread too. */
  earlier?: string[];
}
export type VersionId = `v:${string}`;
export const isVersionId = (id: unknown): id is VersionId => typeof id === "string" && /^v:[a-z0-9]{8,32}$/.test(id);
export interface ReviewRevision { version: VersionId; source: ShapeId; target: ShapeId }
export interface Reply { kind: "reply"; thread: ThreadId; author: Author; text: string; created: number; reviewRevision?: ReviewRevision }
export type Note = Thread | Reply;
export type ThreadId = `t:${string}`;
export type ReplyId = `r:${string}`;

const NOTE_ID = /^([tr]):[a-z0-9]{8,32}$/;
export const isThreadId = (s: unknown): s is ThreadId => typeof s === "string" && NOTE_ID.test(s) && s[0] === "t";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;

function authorProblem(a: unknown): string | null {
  if (!isRecord(a) || typeof a.id !== "string" || typeof a.name !== "string") return "the author is malformed";
  if (!a.id || a.id.length > MAX_NAME || a.name.length > MAX_NAME) return "the author is malformed";
  return null;
}

/** What a comment's text may be: something to say, and not too much of it. */
export function textProblem(text: string): string | null {
  if (!text.trim()) return "the comment is empty";
  if (text.length > MAX_COMMENT) return `the comment is longer than ${MAX_COMMENT} characters`;
  return null;
}

/** The room's `validate`: a teammate's malformed write is refused, never shown. */
export function validNote(id: string, value: unknown): string | null {
  const m = NOTE_ID.exec(id);
  if (!m) return "not a comment id";
  if (!isRecord(value)) return "not a comment";
  const kind = m[1] === "t" ? "thread" : "reply";
  if (value.kind !== kind) return "the kind does not match the id";
  // A question from an app has no author, and nothing written by a person carries an app's mark.
  if (value.fromApp !== undefined) {
    if (kind !== "thread" || !isAppMark(value.fromApp)) return "the app mark is malformed";
    if (value.author !== undefined) return "a question from an app has no author";
  } else {
    const who = authorProblem(value.author);
    if (who) return who;
  }
  if (typeof value.text !== "string") return "the text is missing";
  const text = textProblem(value.text);
  if (text) return text;
  if (!isTime(value.created)) return "the time is malformed";
  const revision = value.reviewRevision;
  if (revision !== undefined && (kind !== "reply" || !isRecord(revision) || Object.keys(revision).length !== 3 ||
      !isVersionId(revision.version) || !isShapeId(revision.source) || !isShapeId(revision.target) || revision.source === revision.target)) {
    return "the review revision is malformed";
  }
  if (kind === "reply") return isThreadId(value.thread) ? null : "the reply belongs to no thread";
  if (!isShapeId(value.frame)) return "the frame id is malformed";
  if (value.shape !== undefined && !isShapeId(value.shape)) return "the pinned shape id is malformed";
  const r = value.resolved;
  if (r !== null && (!isRecord(r) || authorProblem(r.by) || !isTime(r.at))) return "the resolution is malformed";
  const c = value.changed;
  if (c !== undefined && c !== null && !isChangedMark(c)) return "the Builder mark is malformed";
  if (value.ask !== undefined && value.ask !== null && !isAsk(value.ask)) return "the ask is malformed";
  return null;
}

/** What a later Canvas adds to an ask is let through: refusing it would hide the whole thread here. */
/** The most earlier notices of one question that are kept. */
export const EARLIER_MAX = 5;
export function isAsk(a: unknown): a is Ask {
  return isRecord(a) && !authorProblem(a.to) && !authorProblem(a.by) && isTime(a.at) && typeof a.note === "string" && /^[A-Za-z0-9-]{8,64}$/.test(a.note) &&
    (a.after === undefined || (typeof a.after === "string" && NOTE_ID.test(a.after) && a.after[0] === "r")) && (a.on === undefined || isTime(a.on)) &&
    (a.earlier === undefined || (Array.isArray(a.earlier) && a.earlier.length <= EARLIER_MAX && a.earlier.every((n) => typeof n === "string" && n.length <= 64)));
}

/** An app's mark on a question: exactly Builder, a time and `ask: true`; nothing else, so no person can ride along in it. */
export function isAppMark(c: unknown): c is AppMark {
  return isRecord(c) && Object.keys(c).length === 3 && c.app === "builder" && isTime(c.at) && c.ask === true;
}

/** A mark holds a time and maybe an app's name, nothing else: no person can ride along in it. */
export function isChangedMark(c: unknown): c is ChangedMark {
  if (!isRecord(c) || !isTime(c.at) || Object.keys(c).some((k) => k !== "at" && k !== "app")) return false;
  return c.app === undefined || (typeof c.app === "string" && c.app.trim() !== "" && c.app.length <= MAX_CHANGED_APP);
}

export interface ThreadView {
  id: ThreadId;
  value: Thread;
  replies: { id: ReplyId; value: Reply }[];
  pending?: true;
  /** The frame is gone (deleted, or no longer a frame): the thread stays, marked, and comes back with the frame. */
  orphan: boolean;
  /** What the person asked last wrote in answer from their inbox (asks.ts `withReplies`), where it is a line of the board's chat. */
  inbox?: { text: string; at: number };
}

/**
 * Entries as threads, oldest first, each with its replies in confirmed room order when available. `isFrame` says whether an id is a frame on
 * the canvas now. A reply whose thread is missing is not shown: threads are never removed, so only a malformed
 * write leaves one.
 */
export function threads(entries: Iterable<{ id: string; value: Note; pending?: unknown; seq?: number }>, isFrame: (id: ShapeId) => boolean): ThreadView[] {
  const out = new Map<ThreadId, ThreadView>();
  const replies: { id: ReplyId; value: Reply; order: number }[] = [];
  for (const { id, value, pending, seq } of entries) {
    if (value.kind === "thread") out.set(id as ThreadId, { id: id as ThreadId, value, replies: [], orphan: !isFrame(value.frame), ...(pending === true ? { pending: true } : {}) });
    else replies.push({ id: id as ReplyId, value,
      order: !pending && seq !== undefined && Number.isSafeInteger(seq) && seq > 0 ? seq : Infinity });
  }
  const byTime = <T extends { id: string; value: { created: number } }>(a: T, b: T) => a.value.created - b.value.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Reply entries are append-only, so a room sequence is more reliable than the sender's clock. Thread entries can
  // be updated when resolved, so keep their original creation order. Unconfirmed replies follow the confirmed ones.
  for (const { id, value } of replies.sort((a, b) => a.order === b.order ? byTime(a, b) : a.order - b.order)) {
    out.get(value.thread)?.replies.push({ id, value });
  }
  return [...out.values()].sort(byTime);
}

export interface FrameTally { open: number; total: number }
/** Per frame on the canvas, how many threads it has and how many are still open: what its marker shows. */
export function tally(views: readonly ThreadView[]): Map<ShapeId, FrameTally> {
  const out = new Map<ShapeId, FrameTally>();
  for (const v of views) {
    if (v.orphan) continue;
    const t = out.get(v.value.frame) ?? { open: 0, total: 0 };
    t.total++;
    if (v.pending || !v.value.resolved) t.open++;
    out.set(v.value.frame, t);
  }
  return out;
}

/** Whether the room can take `n` more entries. The room counts every live entry against one limit. */
export const roomHas = (entries: number, n = 1, max: number = COLLAB_LIMITS.roomEntries) => entries + n <= max;

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** A fresh id: random, so two people commenting at once never pick the same one. */
export function noteId<K extends "t" | "r">(kind: K, rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): `${K}:${string}` {
  let s = "";
  for (const b of rand(16)) s += ID_CHARS[b % ID_CHARS.length];
  return `${kind}:${s}`;
}

export function newThread(frame: ShapeId, author: Author, text: string, now: number, shape?: ShapeId): Thread {
  return { kind: "thread", frame, author: cleanAuthor(author), text, created: now, resolved: null, ...(shape && shape !== frame ? { shape } : {}) };
}
export function newReply(thread: ThreadId, author: Author, text: string, now: number): Reply {
  return { kind: "reply", thread, author: cleanAuthor(author), text, created: now };
}
const cleanAuthor = (a: Author): Author => ({ id: a.id.slice(0, MAX_NAME), name: a.name.slice(0, MAX_NAME) });

/** The one field a resolve or reopen changes; the room merges it alone, so it never undoes a concurrent edit. */
export const resolution = (by: Author | null, now: number): Pick<Thread, "resolved"> => ({ resolved: by ? { by: cleanAuthor(by), at: now } : null });
